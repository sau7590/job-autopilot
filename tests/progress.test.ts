import { describe, it, expect } from "vitest";
import { ProgressTracker, overallShare, type ScanProgress } from "@/lib/progress";
import { runScan } from "@/agents/orchestrator";
import { DEFAULT_SETTINGS } from "@/config/defaults";
import { fakeFetch, fixture } from "./helpers";

describe("scan progress", () => {
  it("tracks each step, saves throttled snapshots, and marks unstarted steps skipped at the end", async () => {
    const saved: ScanProgress[] = [];
    const t = new ProgressTracker("manual", async (p) => { saved.push(p); }, 10_000);
    t.set("boards", { status: "running", total: 4, done: 0, jobs: 0 });
    t.add("boards", 2, 30);
    expect(overallShare(t.state)).toBeGreaterThan(0);
    expect(overallShare(t.state)).toBeLessThan(1);
    t.set("boards", { status: "done" });
    await t.finish();
    const last = saved.at(-1)!;
    expect(last.finishedAt).toBeTruthy();
    expect(last.steps.find((s) => s.key === "boards")).toMatchObject({ status: "done", done: 2, jobs: 30 });
    expect(last.steps.find((s) => s.key === "indeed")).toMatchObject({ status: "skipped" });
    expect(saved.length).toBe(2); // first save at start, one at finish (the 10s throttle never fired)
    expect(overallShare(last)).toBe(1);
  });

  it("an error marks the running step failed and keeps the message", async () => {
    const saved: ScanProgress[] = [];
    const t = new ProgressTracker("scheduled", async (p) => { saved.push(p); }, 10_000);
    t.set("scoring", { status: "running", total: 10 });
    await t.finish("boom");
    expect(saved.at(-1)).toMatchObject({ error: "boom" });
    expect(saved.at(-1)!.steps.find((s) => s.key === "scoring")!.status).toBe("failed");
  });

  it("runScan reports job boards, skipped Apify sources and scoring", async () => {
    const t = new ProgressTracker("manual", async () => {}, 60_000);
    await runScan({
      settings: DEFAULT_SETTINGS,
      watchlist: [{ name: "Acme", ats: "greenhouse", slug: "acme", tracks: ["fde"] }],
      connections: [], seenIds: new Set(),
      scorer: { score: async (job) => ({ jobId: job.id, score: 70, fdeScore: 70, managerScore: 40, track: "fde", matchedSkills: [], missingSkills: [], seniorityFit: "match", workAuthFlag: false, summary: "" }) },
      fetcher: fakeFetch({ "boards/acme": fixture("greenhouse.json") }),
      now: new Date("2026-12-05T00:00:00Z"),
      progress: t,
    });
    await t.finish();
    const step = (k: string) => t.state.steps.find((s) => s.key === k)!;
    expect(step("boards")).toMatchObject({ status: "done", done: 1, total: 1 });
    expect(step("boards").jobs).toBeGreaterThan(0);
    expect(step("linkedin_jobs")).toMatchObject({ status: "skipped", note: "no Apify token set" });
    expect(step("scoring").status).toBe("done");
    expect(step("scoring").done).toBe(step("scoring").total);
  });
});
