import { foreignOnly } from "@/agents/filter";
import { checkedRecently, discoverBoard, noBoardNote } from "@/agents/discover";
import type { WatchCompany } from "@/lib/types";
/**
 * Background worker: one scan for every user. Runs hourly from GitHub Actions
 * (see .github/workflows/scan.yml), so long scans are not limited by web hosting timeouts.
 * Each user's scan hours (default 6 AM to 9 PM Central) and cadence decide whether this run scans for them.
 */
import { runScan } from "@/agents/orchestrator";
import { Scorer } from "@/agents/scorer";
import { inScanWindow, windowLabel } from "@/lib/schedule";
import { loadUsers, recordWatchlistHealth, saveScan, serviceClient } from "@/lib/store";

function report(userId: string, r: Awaited<ReturnType<typeof runScan>>) {
  console.log(`\n=== user ${userId} ===`);
  console.log(`fetched ${r.fetched} | after dedupe ${r.afterDedupe} | new ${r.newJobs} | passed filters ${r.passedRules} | sent to Claude ${r.scoreAttempts} | scored ${r.scored.length} | A ${r.scored.filter((s) => s.grade === "A").length} | B ${r.scored.filter((s) => s.grade === "B").length}`);
  console.log("filtered out:", JSON.stringify(r.dropped));
  const bySource = new Map<string, { ok: number; fail: number; jobs: number; errors: Set<string> }>();
  for (const l of r.logs) {
    const e = bySource.get(l.source) ?? { ok: 0, fail: 0, jobs: 0, errors: new Set<string>() };
    if (l.ok) e.ok++; else { e.fail++; if (l.error) e.errors.add(l.error.slice(0, 200)); }
    e.jobs += l.count;
    bySource.set(l.source, e);
  }
  for (const [src, e] of bySource) console.log(`source ${src}: ${e.ok} ok, ${e.fail} failed, ${e.jobs} jobs${e.errors.size ? ` | errors: ${[...e.errors].slice(0, 3).join(" || ")}` : ""}`);
  if (!process.env.APIFY_TOKEN) console.log("::warning::APIFY_TOKEN is not set, so LinkedIn jobs, hiring posts and Workday career sites were skipped");
  const credit = r.logs.find((l) => l.error?.includes("out of credit"));
  if (credit) console.log(`::warning::${credit.error}`);
  if (r.scoreErrors.count) console.log(`::warning::${r.scoreErrors.count} Claude scoring calls failed: ${r.scoreErrors.samples.join(" || ")}`);
}

/** Prints the best jobs found in the last 24 hours, so a scan's log shows at a glance whether it is finding good jobs. */
async function printTopJobs(db: ReturnType<typeof serviceClient>, userId: string) {
  const since = new Date(Date.now() - 24 * 36e5).toISOString();
  const { data } = await db.from("jobs").select("title, company, location, source, score, grade, posted_at")
    .eq("user_id", userId).gte("first_seen_at", since).not("score", "is", null).order("score", { ascending: false }).limit(30);
  const rows = data ?? [];
  const fde = rows.filter((j) => /forward.deployed|\bFDE\b/i.test(j.title)).length;
  console.log(`\ntop ${rows.length} scored jobs first seen in the last 24h (${fde} forward deployed):`);
  for (const j of rows) console.log(`  ${String(j.score).padStart(3)} ${j.grade ?? "-"} | ${j.title} | ${j.company} | ${j.location ?? ""} | ${j.source}${j.posted_at ? ` | posted ${String(j.posted_at).slice(0, 10)}` : ""}`);
  const { data: bySource } = await db.from("jobs").select("source").eq("user_id", userId).gte("first_seen_at", since).limit(1000);
  const counts: Record<string, number> = {};
  for (const r of bySource ?? []) counts[r.source] = (counts[r.source] ?? 0) + 1;
  console.log("jobs first seen in the last 24h by source:", JSON.stringify(counts));
}

/**
 * Companies known only by their website need Apify to be read. Each scan looks for a free direct job board for up to
 * DISCOVER_PER_SCAN of them (careers-page links first, then name guesses), switches the ones it finds, and re-checks the rest weekly.
 */
async function discoverBoards(db: ReturnType<typeof serviceClient>, u: Awaited<ReturnType<typeof loadUsers>>[number]) {
  const limit = Number(process.env.DISCOVER_PER_SCAN ?? 40);
  const { data } = await db.from("watchlist").select("id, name, slug, last_error").eq("user_id", u.userId).eq("ats", "other");
  const due = (data ?? []).filter((r) => !checkedRecently(r.last_error)).slice(0, limit);
  if (!due.length) return;
  let switched = 0;
  await pool(due, 6, async (r) => {
    const found = await discoverBoard(r.name, r.slug, u.settings);
    if (found) {
      const { error } = await db.from("watchlist").update({ ats: found.ats, slug: found.slug, last_error: null }).eq("id", r.id);
      if (error) { console.warn(`Could not switch ${r.name}: ${error.message}`); return; }
      const w = u.watchlist.find((c) => c.ats === "other" && c.slug === r.slug);
      if (w) { w.ats = found.ats as WatchCompany["ats"]; w.slug = found.slug; }
      switched++;
      console.log(`board found: ${r.name} -> ${found.ats} ${found.slug} (${found.openings} openings, ${found.relevant} fit)`);
    } else {
      await db.from("watchlist").update({ last_error: noBoardNote() }).eq("id", r.id);
    }
  });
  const left = (data ?? []).length - switched;
  console.log(`board discovery: checked ${due.length} website-only companies, switched ${switched} to free feeds; ${left} still website-only`);
}

/** Jobs to review that turned out to be outside the US (scored before that filter existed) move to archived. */
async function archiveForeign(db: ReturnType<typeof serviceClient>, userId: string) {
  const { data } = await db.from("jobs").select("id, location").eq("user_id", userId).eq("status", "new").limit(1000);
  const ids = (data ?? []).filter((j) => foreignOnly(j.location ?? "")).map((j) => j.id);
  if (!ids.length) return;
  const { error } = await db.from("jobs").update({ status: "archived", status_at: new Date().toISOString() }).eq("user_id", userId).in("id", ids);
  if (error) throw error;
  console.log(`archived ${ids.length} jobs to review that are located only outside the US`);
}

async function pool<T>(items: T[], n: number, fn: (t: T) => Promise<void>) {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) await fn(items[i++]); }));
}

async function main() {
  const db = serviceClient();
  const failures: string[] = [];
  console.log(`models: scorer ${process.env.SCORER_MODEL || "claude-opus-5-5 (default)"}, writer ${process.env.CLAUDE_MODEL || "claude-opus-5-5 (default)"}; Anthropic key ${process.env.ANTHROPIC_API_KEY ? "set" : "MISSING"}; Apify token ${process.env.APIFY_TOKEN ? "set" : "MISSING"}`);
  const users = await loadUsers(db);
  for (const u of users) {
    if (!process.env.FORCE_SCAN && !inScanWindow(u.settings)) {
      console.log(`skip ${u.userId}: outside scan hours (${windowLabel(u.settings)})`);
      continue;
    }
    const { data: last } = await db.from("scan_runs").select("started_at").eq("user_id", u.userId).order("started_at", { ascending: false }).limit(1);
    const hoursSince = last?.[0] ? (Date.now() - new Date(last[0].started_at).getTime()) / 36e5 : Infinity;
    if (hoursSince < u.settings.cadenceHours - 0.25 && !process.env.FORCE_SCAN) {
      console.log(`skip ${u.userId}: last scan ${hoursSince.toFixed(1)}h ago`);
      continue;
    }
    if (!Object.keys(u.resumes).length) {
      console.log(`::warning::skip ${u.userId}: no resume saved yet (upload one in Settings)`);
      continue;
    }
    const { data: recent } = await db.from("scan_runs").select("started_at, source_logs").eq("user_id", u.userId).order("started_at", { ascending: false }).limit(30);
    const lastLinkedinJobsAt = (recent ?? []).find((r) => (r.source_logs ?? []).some((l: { source: string; ok: boolean; target: string }) =>
      l.source === "linkedin_jobs" && l.ok && !l.target.startsWith("skipped")))?.started_at ?? null;
    await discoverBoards(db, u).catch((e) => console.warn(`Board discovery failed: ${e.message}`));
    await archiveForeign(db, u.userId).catch((e) => console.warn(`Foreign job cleanup failed: ${e.message}`));
    const monthStart = new Date(); monthStart.setUTCDate(1); monthStart.setUTCHours(0, 0, 0, 0);
    const { data: monthRuns } = await db.from("scan_runs").select("apify_cost_usd").eq("user_id", u.userId).gte("started_at", monthStart.toISOString());
    const apifySpentThisMonthUsd = (monthRuns ?? []).reduce((a, r) => a + Number(r.apify_cost_usd ?? 0), 0);
    const scorer = new Scorer({ resumes: u.resumes, tracks: u.settings.tracks, preferences: u.preferences, feedbackExamples: u.feedback });
    const result = await runScan({
      settings: u.settings, watchlist: u.watchlist, connections: u.connections, seenIds: u.seenIds, backlog: u.backlog, lastLinkedinJobsAt: process.env.FORCE_SCAN ? null : lastLinkedinJobsAt, apifySpentThisMonthUsd, scorer,
      apifyToken: process.env.APIFY_TOKEN, maxScoresPerScan: u.settings.maxScoresPerScan || Number(process.env.MAX_SCORES_PER_SCAN ?? 150),
    });
    await saveScan(db, u.userId, result, u.settings.scoreThreshold);
    await recordWatchlistHealth(db, u.userId, result.logs).catch((e) => console.warn(`Watchlist health not saved: ${e.message}`));
    report(u.userId, result);
    await printTopJobs(db, u.userId).catch((e) => console.warn(`Top jobs not printed: ${e.message}`));
    if (result.scoreAttempts > 0 && result.scored.length === 0) failures.push(`user ${u.userId}: all ${result.scoreAttempts} Claude scoring calls failed`);
  }
  if (!users.length) console.log("::warning::No user profiles found. Sign in to the portal and open Settings once.");
  if (failures.length) throw new Error(failures.join("; "));
}

main().catch((e) => { console.error(e); process.exit(1); });
