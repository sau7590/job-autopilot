import { describe, expect, it } from "vitest";
import { buildChecks, filterSelfTest, sampleWatchlist } from "@/cli/testRun";
import { linkedinPostsInput } from "@/agents/sources/apify";
import { claudeCost } from "@/lib/pricing";
import { DEFAULT_SETTINGS } from "@/config/defaults";
import type { ScanResult } from "@/agents/orchestrator";
import type { Job, WatchCompany } from "@/lib/types";

const job = (id: string, source: Job["source"], extra: Partial<Job> = {}): Job => ({
  id, source, sourceId: id, title: "Senior Forward Deployed Engineer", company: "Acme", location: "Remote - US", remote: true, url: "https://x", description: "", ...extra,
});

describe("test run", () => {
  it("filters handle the known examples", () => {
    expect(filterSelfTest(DEFAULT_SETTINGS).status).toBe("pass");
  });

  it("samples one company per job-board type plus a few careers pages", () => {
    const w = (ats: WatchCompany["ats"], slug: string): WatchCompany => ({ name: slug, ats, slug, tracks: ["fde"] });
    const list = [w("greenhouse", "a"), w("greenhouse", "b"), w("lever", "c"), w("other", "d.com"), w("other", "e.com")];
    const cache = new Map([["e.com", { careersUrl: "https://e.com/careers" }]]);
    const s = sampleWatchlist(list, cache, new Set(["greenhouse:b"]));
    expect(s.map((c) => c.slug)).toEqual(["b", "c", "e.com", "d.com"]);
  });

  it("turns a sample scan into pass, warn and fail checks", () => {
    const r: ScanResult = {
      startedAt: "", fetched: 3, afterDedupe: 3, newJobs: 3, passedRules: 1, passedAll: 1, dropped: { "outside the US": 1 },
      logs: [
        { source: "greenhouse", target: "acme", ok: true, count: 2, ms: 1 },
        { source: "indeed", target: "Rule #1", ok: false, count: 0, error: "boom", ms: 1 },
        { source: "linkedin_jobs", target: "Rule #9", ok: true, count: 1, ms: 1, ruleId: "rule:r9" },
      ],
      scored: [], autoApproved: [], scoreAttempts: 0, scoreErrors: { count: 0, samples: [] }, apifyCostUsd: 0, careerPages: [],
      pending: [job("greenhouse:1", "greenhouse", { postedAt: "2026-12-01" })],
      filtered: [{ job: job("greenhouse:2", "greenhouse", { location: "London" }), reason: "outside the US" },
        { job: job("linkedin_jobs:3", "linkedin_jobs", { ruleId: "rule:r9", easyApply: true }), reason: "too old" }],
    };
    const checks = buildChecks(r, DEFAULT_SETTINGS, new Set(["greenhouse", "indeed", "linkedin_jobs"]), [], "rule:r9");
    const by = Object.fromEntries(checks.map((c) => [c.key, c.status]));
    expect(by).toMatchObject({ greenhouse: "pass", indeed: "fail", lever: "skip", easy_apply: "pass", referrals: "warn", filters_self: "pass" });
  });
});

describe("costs", () => {
  it("prices Haiku 5.5 tokens including cache reads and writes", () => {
    expect(claudeCost({ input: 1e6, output: 1e6, cacheRead: 1e6, cacheWrite: 1e6, calls: 1, model: "claude-haiku-5-5" })).toBeCloseTo(0.1 + 0.5 + 0.01 + 0.125);
  });
  it("caps hiring posts per scan", () => {
    const i = linkedinPostsInput({ ...DEFAULT_SETTINGS, linkedinPostQueries: ["a", "b", "c", "d", "e", "f"] }, [], 100);
    expect(i.searchQueries).toHaveLength(4);
    expect(i.maxPosts).toBe(25);
  });
});
