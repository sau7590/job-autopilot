import { describe, it, expect } from "vitest";
import { runScan } from "@/agents/orchestrator";
import { parseConnectionsCsv } from "@/agents/referrals";
import { DEFAULT_SETTINGS } from "@/config/defaults";
import { fakeFetch, fixture } from "./helpers";

describe("orchestrator end to end (sample data, no network, no LLM)", () => {
  const deps = () => ({
    settings: { ...DEFAULT_SETTINGS, autoApproveThreshold: 85 },
    watchlist: [
      { name: "Acme", ats: "greenhouse" as const, slug: "acme", tracks: ["fde" as const] },
      { name: "Acme", ats: "lever" as const, slug: "beta", tracks: ["fde" as const] },
      { name: "Gamma", ats: "ashby" as const, slug: "gamma", tracks: ["fde" as const] },
      { name: "Broken", ats: "greenhouse" as const, slug: "broken", tracks: ["fde" as const] },
    ],
    connections: parseConnectionsCsv(fixture("Connections.csv")),
    seenIds: new Set<string>(["lever:beta:abc-1"]),
    scorer: { score: async (job: { id: string; title: string }) => ({
      jobId: job.id, score: job.title.includes("Forward") ? 84 : 60, fdeScore: job.title.includes("Forward") ? 84 : 60, managerScore: 40, track: "fde" as const, matchedSkills: [],
      missingSkills: [], seniorityFit: "match" as const, workAuthFlag: false, summary: "" }) },
    fetcher: fakeFetch({ "boards/acme": fixture("greenhouse.json"), "postings/beta": fixture("lever.json"), "job-board/gamma": fixture("ashby.json") }),
    now: new Date("2026-12-05T00:00:00Z"),
  });

  it("collects, dedupes, filters, scores, boosts referrals and logs every source", async () => {
    const r = await runScan(deps());
    expect(r.logs).toHaveLength(4);
    expect(r.logs.find((l) => l.target === "broken")).toMatchObject({ ok: false, count: 0 });
    expect(r.fetched).toBe(8);
    expect(r.afterDedupe).toBe(7); // Lever "Senior Manager, ML" duplicates Greenhouse 103
    expect(r.newJobs).toBe(6); // abc-1 already seen
    expect(r.dropped).toEqual({ "excluded title keyword": 1, "title not relevant": 1, "not senior": 1, "too old": 1 }); // Ashby x2 was posted 34 days ago
    expect(r.passedAll).toBe(r.passedRules); // the only seen job (Lever abc-1) is over a year old
    expect(r.scored.every((x) => x.job.ruleId === "watchlist")).toBe(true);
    const fde = r.scored.find((s) => s.job.title.startsWith("Forward"))!;
    expect(fde.referrals.map((c) => c.firstName)).toEqual(["Priya"]);
    expect(fde.score).toBe(84); // Claude's score only; the referral is shown beside it
    expect(r.autoApproved).toEqual([]); // threshold 85
  });

  it("respects the per-scan scoring budget", async () => {
    const r = await runScan({ ...deps(), maxScoresPerScan: 1 });
    expect(r.scored).toHaveLength(1);
    expect(r.pending).toHaveLength(r.passedRules - 1); // the rest wait for the next scan
    expect(r.filtered.map((f) => f.reason).sort()).toEqual(["excluded title keyword", "not senior", "title not relevant", "too old"]);
  });

  it("scores jobs left waiting by an earlier scan", async () => {
    const waiting = { id: "manual:old", source: "manual" as const, sourceId: "x", title: "Forward Deployed Engineer, AI", company: "Zeta", location: "", remote: true, url: "https://z", description: "agents" };
    const r = await runScan({ ...deps(), backlog: [waiting] });
    expect(r.scored.some((s) => s.jobId === "manual:old")).toBe(true);
  });
});

describe("Apify monthly budget", () => {
  it("skips Apify runs once the month's budget is spent, without calling Apify", async () => {
    let called = 0;
    const fetcher = (async () => { called++; return new Response("{}", { status: 500 }); }) as unknown as typeof fetch;
    const r = await runScan({
      settings: { ...DEFAULT_SETTINGS, apifyMonthlyBudgetUsd: 10 }, watchlist: [], connections: [], seenIds: new Set<string>(),
      scorer: { score: async () => { throw new Error("no jobs expected"); } }, fetcher, apifyToken: "t", apifySpentThisMonthUsd: 10.2,
      now: new Date("2026-12-05T00:00:00Z"),
    });
    expect(called).toBe(0);
    expect(r.logs.find((l) => l.source === "linkedin_jobs")?.target).toMatch(/budget for this month reached/);
    expect(r.apifyCostUsd).toBe(0);
  });
});
