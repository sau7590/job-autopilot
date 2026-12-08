import { describe, it, expect } from "vitest";
import { runScan } from "@/agents/orchestrator";
import { indeedInput, isoDate, linkedinRuleUrl, mapIndeedJob } from "@/agents/sources/apify";
import { DEFAULT_RULES, DEFAULT_SETTINGS } from "@/config/defaults";
import { fakeFetch } from "./helpers";

const rule = { ...DEFAULT_RULES[0], keywords: "Forward Deployed Engineer", place: "remote_us" };

describe("discovery rules", () => {
  it("builds a full-time LinkedIn search for a rule, Easy Apply only when asked", () => {
    const url = linkedinRuleUrl(rule, 28);
    expect(url).toContain("keywords=Forward%20Deployed%20Engineer");
    expect(url).toContain("f_WT=2");
    expect(url).toContain("f_TPR=r100800");
    expect(url).toContain("f_JT=F");
    expect(url).not.toContain("f_AL");
    expect(linkedinRuleUrl({ ...rule, place: "dfw", easyApplyOnly: true }, 24)).toMatch(/distance=50.*f_AL=true/);
  });

  it("asks Indeed for the smallest window that covers the gap", () => {
    expect(indeedInput(rule, 1.2)).toMatchObject({ country: "us", title: "Forward Deployed Engineer", location: "remote", datePosted: "3" });
    expect(indeedInput({ ...rule, place: "dfw" }, 30)).toMatchObject({ location: "Dallas, TX", datePosted: "14" });
  });

  it("reads Indeed results with the same id as Indeed alert emails", () => {
    const j = mapIndeedJob({
      jobKey: "0123456789abcdef", title: "Senior Manager, AI", employer: { name: "Acme" }, location: { city: "Plano", admin1Code: "TX" },
      description: { text: "Lead the AI team." }, jobTypes: { abc: "Full-time" }, datePublished: 1733500000000,
    }, "rule:r5")!;
    expect(j).toMatchObject({ id: "indeed:0123456789abcdef", company: "Acme", location: "Plano, TX", employmentType: "Full-time", ruleId: "rule:r5", source: "indeed" });
    expect(j.url).toBe("https://www.indeed.com/viewjob?jk=0123456789abcdef");
    expect(j.postedAt).toBe(new Date(1733500000000).toISOString());
    expect(mapIndeedJob({ title: "x" })).toBeNull();
  });

  it("turns relative dates into ISO dates", () => {
    const now = new Date("2026-12-07T00:00:00Z");
    expect(isoDate("3 days ago", now)).toBe("2026-12-04T00:00:00.000Z");
    expect(isoDate("Just posted", now)).toBe(now.toISOString());
    expect(isoDate("nonsense")).toBeUndefined();
  });

  it("runs each enabled rule on LinkedIn and Indeed and tags its jobs with the rule", async () => {
    const run = (ds: string) => JSON.stringify({ data: { id: ds, status: "SUCCEEDED", defaultDatasetId: ds, usageTotalUsd: 0.01 } });
    const fetcher = fakeFetch({
      "linkedin-jobs-scraper/runs": run("li"), "indeed-jobs-scraper/runs": run("in"),
      "datasets/li/items": JSON.stringify([{ id: "9", title: "Forward Deployed Engineer", companyName: "Acme", link: "https://linkedin.com/jobs/view/9", location: "United States", workplaceType: "Remote", postedAt: "2026-12-06" }]),
      "datasets/in/items": JSON.stringify([{ jobKey: "aaaaaaaaaaaaaaaa", title: "Forward Deployed Engineer", companyName: "Beta", location: "Remote", datePublished: "2026-12-06", remoteWorkModel: { type: "REMOTE_ALWAYS" } }]),
    });
    const r = await runScan({
      settings: { ...DEFAULT_SETTINGS, discoveryRules: [rule, { ...rule, id: "off", n: 2, enabled: false }] },
      watchlist: [], connections: [], seenIds: new Set<string>(), apifyToken: "t", fetcher, now: new Date("2026-12-07T00:00:00Z"),
      scorer: { score: async (job) => ({ jobId: job.id, score: 80, fdeScore: 80, managerScore: 50, track: "fde", matchedSkills: [], missingSkills: [], seniorityFit: "match", workAuthFlag: false, summary: "" }) },
    });
    expect(r.logs.map((l) => [l.source, l.target, l.count])).toEqual([
      ["linkedin_jobs", "Rule #1: Forward Deployed Engineer · Remote, United States", 1],
      ["indeed", "Rule #1: Forward Deployed Engineer · Remote, United States", 1],
    ]);
    expect(r.scored.map((s) => s.job.ruleId)).toEqual(["rule:r1", "rule:r1"]);
    expect(r.apifyCostUsd).toBeCloseTo(0.02);
  });
});

import { remoteFromRule } from "@/agents/orchestrator";
import { applyRules as applyRulesForRemote } from "@/agents/filter";
describe("remote searches", () => {
  it("keeps a job from a remote-only search even when the listing shows a city", () => {
    const j = { id: "linkedin_jobs:1", source: "linkedin_jobs" as const, sourceId: "1", title: "Senior Manager, AI Engineering", company: "Acme",
      location: "New York City Metropolitan Area", remote: false, url: "https://x", description: "Full-time.", postedAt: new Date().toISOString() };
    expect(applyRulesForRemote([j], DEFAULT_SETTINGS).kept).toHaveLength(0);
    const r = remoteFromRule(j, "remote_us");
    expect(r.remote).toBe(true);
    expect(r.location).toBe("New York City Metropolitan Area (Remote)");
    expect(applyRulesForRemote([r], DEFAULT_SETTINGS).kept).toHaveLength(1);
    expect(remoteFromRule(j, "dfw").remote).toBe(false);
  });
});

import { dedupe as dedupeIds } from "@/agents/filter";
describe("dedupe", () => {
  it("keeps one copy of an id even when its details changed", () => {
    const a = { id: "linkedin_jobs:9", source: "linkedin_jobs" as const, sourceId: "9", title: "AI Manager", company: "Acme", location: "NYC", remote: false, url: "u", description: "" };
    expect(dedupeIds([a, { ...a, location: "NYC (Remote)", remote: true }])).toHaveLength(1);
  });
});

describe("dedupe across sites", () => {
  it("treats Remote - United States and United States as the same place and keeps the newest posted date", async () => {
    const { dedupe } = await import("@/agents/filter");
    const base = { company: "Reddit", title: "Senior Forward Deployed Engineer (AI Enablement)", url: "u", description: "", remote: true } as const;
    const gh = { ...base, id: "greenhouse:reddit:1", source: "greenhouse", sourceId: "1", location: "Remote - United States", postedAt: "2026-10-19T00:00:00Z" };
    const li = { ...base, id: "linkedin_jobs:9", source: "linkedin_jobs", sourceId: "9", company: "Reddit, Inc.", location: "United States", postedAt: "2026-12-06T00:00:00Z" };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const out = dedupe([gh, li] as any);
    expect(out).toHaveLength(1);
    expect(out[0].source).toBe("greenhouse");
    expect(out[0].postedAt).toBe("2026-12-06T00:00:00Z");
  });
});
