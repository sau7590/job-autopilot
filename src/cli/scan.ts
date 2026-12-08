import { notFullTime, notInUs } from "@/agents/filter";
import { checkedRecently, discoverBoard, noBoardNote } from "@/agents/discover";
import type { SearchSettings, WatchCompany } from "@/lib/types";
/**
 * Background worker: one scan for every user. Runs hourly from GitHub Actions
 * (see .github/workflows/scan.yml), so long scans are not limited by web hosting timeouts.
 * Each user's scan hours (default 6 AM to 9 PM Central) and cadence decide whether this run scans for them.
 */
import { runScan } from "@/agents/orchestrator";
import { Scorer } from "@/agents/scorer";
import { inScanWindow, windowLabel } from "@/lib/schedule";
import { loadUsers, pageAll, recordWatchlistHealth, refreshReferrals, saveCareerPages, saveScan, serviceClient } from "@/lib/store";
import { claudeExtractor } from "@/agents/careerSite";
import { classifyCompanies } from "@/agents/expand";
import { contactsAt, networkCompanies } from "@/agents/referrals";
import { makeClaude } from "@/lib/claude";
import { limitSources } from "@/lib/sourceGroups";
import { runTest } from "@/cli/testRun";
import { fetchApifyUsage } from "@/agents/apifyAccount";
import { ProgressTracker } from "@/lib/progress";

function report(userId: string, r: Awaited<ReturnType<typeof runScan>>) {
  console.log(`\n=== user ${userId} ===`);
  console.log(`fetched ${r.fetched} | after dedupe ${r.afterDedupe} | new ${r.newJobs} | passed filters ${r.passedRules} | sent to Claude ${r.scoreAttempts} | scored ${r.scored.length} | 85+ ${r.scored.filter((s) => s.score >= 85).length} | 70-84 ${r.scored.filter((s) => s.score >= 70 && s.score < 85).length}`);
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
  const { data } = await db.from("jobs").select("title, company, location, source, score, track, posted_at")
    .eq("user_id", userId).gte("first_seen_at", since).not("score", "is", null).neq("status", "filtered").order("score", { ascending: false }).limit(30);
  const rows = data ?? [];
  const fde = rows.filter((j) => /forward.deployed|\bFDE\b/i.test(j.title)).length;
  console.log(`\ntop ${rows.length} scored jobs first seen in the last 24h (${fde} forward deployed):`);
  for (const j of rows) console.log(`  ${String(j.score).padStart(3)} ${j.track ?? "-"} | ${j.title} | ${j.company} | ${j.location ?? ""} | ${j.source}${j.posted_at ? ` | posted ${String(j.posted_at).slice(0, 10)}` : ""}`);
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
  const limit = Number(process.env.DISCOVER_PER_SCAN ?? 100);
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

/**
 * Jobs waiting for you or for a score that no longer fit (posted too long ago, outside the US, not full-time) move to
 * Filtered out, with the reason. Jobs you approved or applied to are never touched.
 */
async function cleanQueue(db: ReturnType<typeof serviceClient>, userId: string, s: SearchSettings) {
  const { data } = await db.from("jobs").select("id, source, title, location, description, employment_type, posted_at")
    .eq("user_id", userId).in("status", ["new", "pending"]).limit(5000);
  const cutoff = Date.now() - s.maxPostingAgeDays * 864e5;
  const byReason = new Map<string, string[]>();
  for (const j of data ?? []) {
    const job = { title: j.title, location: j.location ?? "", description: j.description ?? "", employmentType: j.employment_type ?? undefined };
    const reason = j.source !== "manual" && j.posted_at && new Date(j.posted_at).getTime() < cutoff ? "too old"
      : notInUs(job) ? "outside the US" : notFullTime(job) ? "not full-time" : null;
    if (reason) byReason.set(reason, [...(byReason.get(reason) ?? []), j.id]);
  }
  for (const [reason, ids] of byReason) {
    for (let i = 0; i < ids.length; i += 200) {
      const { error } = await db.from("jobs").update({ status: "filtered", status_at: new Date().toISOString(), filter_reason: reason })
        .eq("user_id", userId).in("id", ids.slice(i, i + 200));
      if (error) throw error;
    }
    console.log(`moved ${ids.length} waiting jobs to Filtered out: ${reason}`);
  }
}

/**
 * Grows the watchlist from your network: employers of your connections and companies you follow, judged once each by
 * Claude (Haiku, up to EXPAND_PER_SCAN names a scan, about a cent per 150). Relevant ones join as website-only companies;
 * board discovery and the careers-page reader take it from there.
 */
async function expandWatchlist(db: ReturnType<typeof serviceClient>, u: Awaited<ReturnType<typeof loadUsers>>[number]) {
  const counts = networkCompanies(u.connections);
  for (let i = 0; i < counts.length; i += 500) {
    const { error } = await db.from("company_candidates").upsert(counts.slice(i, i + 500).map((c) => ({ user_id: u.userId, norm: c.norm, name: c.name, connections: c.connections })),
      { onConflict: "user_id,norm" });
    if (error) throw error;
  }
  const limit = Number(process.env.EXPAND_PER_SCAN ?? 300);
  const todo = await pageAll<{ norm: string; name: string; connections: number; follows: boolean }>((a, b) =>
    db.from("company_candidates").select("norm, name, connections, follows").eq("user_id", u.userId).is("judged_at", null)
      .order("connections", { ascending: false }).order("follows", { ascending: false }).range(a, b), limit);
  if (!todo.length) return;
  const client = makeClaude();
  const watched = new Set(u.watchlist.map((w) => w.name.toLowerCase()));
  let added = 0;
  for (let i = 0; i < Math.min(todo.length, limit); i += 150) {
    const batch = todo.slice(i, i + 150);
    const judged = await classifyCompanies(client, batch);
    const now = new Date().toISOString();
    for (const [k, j] of judged.entries()) {
      if (!j.judged) continue;
      await db.from("company_candidates").update({ relevant: j.relevant, domain: j.domain || null, judged_at: now }).eq("user_id", u.userId).eq("norm", batch[k].norm);
      if (!j.relevant || !j.domain || watched.has(j.name.toLowerCase())) continue;
      const origin = batch[k].connections ? "connections" : "follows";
      const { error } = await db.from("watchlist").upsert({ user_id: u.userId, name: j.name, ats: "other", slug: j.domain, tracks: [], origin },
        { onConflict: "user_id,ats,slug", ignoreDuplicates: true });
      if (!error) { added++; watched.add(j.name.toLowerCase()); u.watchlist.push({ name: j.name, ats: "other", slug: j.domain, tracks: [] }); }
    }
  }
  console.log(`network watchlist: judged ${Math.min(todo.length, limit)} employers, added ${added} to the companies we watch`);
}

async function pool<T>(items: T[], n: number, fn: (t: T) => Promise<void>) {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) await fn(items[i++]); }));
}

async function main() {
  const db = serviceClient();
  const failures: string[] = [];
  console.log(`models: scorer ${process.env.SCORER_MODEL || "claude-opus-5-5 (default)"}, writer ${process.env.CLAUDE_MODEL || "claude-opus-5-5 (default)"}; Anthropic key ${process.env.ANTHROPIC_API_KEY ? "set" : "MISSING"}; Apify token ${process.env.APIFY_TOKEN ? "set" : "MISSING"}`);
  const manual = process.env.SCAN_TRIGGER === "manual";
  const test = process.env.SCAN_TRIGGER === "test";
  const onlyUser = process.env.SCAN_USER?.trim();
  const groups = (process.env.SCAN_SOURCES ?? "").split(",").map((x) => x.trim()).filter(Boolean);
  const force = !!process.env.FORCE_SCAN || manual;
  const users = (await loadUsers(db)).filter((u) => !onlyUser || u.userId === onlyUser);
  for (const u of users) {
    if (test) {
      if (!Object.keys(u.resumes).length) { console.log(`::warning::skip ${u.userId}: no resume saved yet`); continue; }
      await runTest(db, u, groups);
      continue;
    }
    if (!force && u.settings.autoScan === false) {
      console.log(`skip ${u.userId}: scheduled scans are off (manual scans only)`);
      continue;
    }
    if (!force && !inScanWindow(u.settings)) {
      console.log(`skip ${u.userId}: outside scan hours (${windowLabel(u.settings)})`);
      continue;
    }
    const { data: last } = await db.from("scan_runs").select("started_at").eq("user_id", u.userId).order("started_at", { ascending: false }).limit(1);
    const hoursSince = last?.[0] ? (Date.now() - new Date(last[0].started_at).getTime()) / 36e5 : Infinity;
    if (hoursSince < u.settings.cadenceHours - 0.25 && !force) {
      console.log(`skip ${u.userId}: last scan ${hoursSince.toFixed(1)}h ago`);
      continue;
    }
    if (!Object.keys(u.resumes).length) {
      console.log(`::warning::skip ${u.userId}: no resume saved yet (upload one in Settings)`);
      continue;
    }
    // Live progress for the portal (one row per user in scan_live, overwritten by each scan).
    const progress = new ProgressTracker(manual ? "manual" : "scheduled", async (p) => {
      const { error } = await db.from("scan_live").upsert({ user_id: u.userId, progress: p, updated_at: p.updatedAt });
      if (error) throw new Error(error.message);
    }, 3000, undefined, manual ? groups : []);
    try {
      const { data: recent } = await db.from("scan_runs").select("started_at, source_logs").eq("user_id", u.userId).order("started_at", { ascending: false }).limit(30);
      const lastRan = (source: string) => (recent ?? []).find((r) => (r.source_logs ?? []).some((l: { source: string; ok: boolean; target: string }) =>
        l.source === source && l.ok && !l.target.startsWith("skipped")))?.started_at ?? null;
      // A manual scan that includes LinkedIn or Indeed runs them now; their look-back still starts at the last run, so nothing is paid for twice.
      const lastLinkedinJobsAt = lastRan("linkedin_jobs"), lastIndeedAt = lastRan("indeed");
      // Per rule: newest scan where that rule's search succeeded (recent is newest first).
      const lastRuleRunAt: Record<string, string> = {};
      for (const r of recent ?? []) for (const l of (r.source_logs ?? []) as { source: string; ok: boolean; target: string; ruleId?: string }[]) {
        if (process.env.SCAN_FULL_LOOKBACK === "true") break;
        if (!l.ruleId || !l.ok || l.target.startsWith("skipped")) continue;
        lastRuleRunAt[`${l.source}:${l.ruleId}`] ??= r.started_at;
      }
      const settings = limitSources(u.settings, manual ? groups : []);
      // Growing the watchlist and finding job boards only helps the company sources, so a LinkedIn- or Indeed-only scan skips it.
      const companySources = !manual || !groups.length || groups.some((g) => ["ats", "boards", "sites"].includes(g));
      progress.set("prepare", { status: "running" });
      if (companySources) {
        await expandWatchlist(db, u).catch((e) => console.warn(`Network watchlist step failed: ${e.message}`));
        await discoverBoards(db, u).catch((e) => console.warn(`Board discovery failed: ${e.message}`));
      }
      await cleanQueue(db, u.userId, u.settings).catch((e) => console.warn(`Queue cleanup failed: ${e.message}`));
      const monthStart = new Date(); monthStart.setUTCDate(1); monthStart.setUTCHours(0, 0, 0, 0);
      const { data: monthRuns } = await db.from("scan_runs").select("apify_cost_usd").eq("user_id", u.userId).gte("started_at", monthStart.toISOString());
      const apifySpentThisMonthUsd = (monthRuns ?? []).reduce((a, r) => a + Number(r.apify_cost_usd ?? 0), 0);
      progress.set("prepare", { status: "done", ...(companySources ? {} : { note: "network companies and new job boards are only checked when company sources run" }) });
      const scorer = new Scorer({ resumes: u.resumes, tracks: u.settings.tracks, preferences: u.preferences, feedbackExamples: u.feedback });
      const result = await runScan({
        settings, watchlist: u.watchlist, connections: u.connections, seenIds: u.seenIds, knownIds: u.knownIds, backlog: u.backlog, apifySpentThisMonthUsd, scorer,
        lastLinkedinJobsAt, lastIndeedAt, lastRuleRunAt, forceSearch: force, pickedGroups: manual ? groups : [],
        careerCache: u.careerCache, careerExtractor: claudeExtractor(makeClaude()), maxCareerPagesByClaude: Number(process.env.CAREER_PAGES_BY_CLAUDE ?? 15),
        apifyToken: process.env.APIFY_TOKEN, progress, maxScoresPerScan: u.settings.maxScoresPerScan || Number(process.env.MAX_SCORES_PER_SCAN ?? 150),
      });
      progress.set("saving", { status: "running", note: `${result.scored.length} scored, ${result.pending.length} waiting, ${result.filtered.length} filtered out` });
      await saveScan(db, u.userId, result, u.settings.scoreThreshold, {
        trigger: manual ? "manual" : "scheduled",
        sources: Object.entries(settings.sources).filter(([, on]) => on).map(([k]) => k),
        llmTokens: { ...scorer.usage, model: process.env.SCORER_MODEL || "claude-opus-5-5" },
      });
      // Apify's own count of this month's usage and the plan limit, for the Costs tab.
      if (process.env.APIFY_TOKEN) {
        const usage = await fetchApifyUsage(process.env.APIFY_TOKEN).catch(() => null);
        if (usage) await db.from("scan_runs").update({ apify_usage: usage }).eq("user_id", u.userId).eq("started_at", result.startedAt);
      }
      await recordWatchlistHealth(db, u.userId, result.logs).catch((e) => console.warn(`Watchlist health not saved: ${e.message}`));
      await saveCareerPages(db, u.userId, result.careerPages).catch((e) => console.warn(`Careers pages not remembered: ${e.message}`));
      const refs = await refreshReferrals(db, u.userId, u.connections, contactsAt).catch((e) => { console.warn(`Referrals not refreshed: ${e.message}`); return 0; });
      if (refs) console.log(`referral contacts updated on ${refs} jobs`);
      progress.summarize({ fetched: result.fetched, newJobs: result.newJobs, passed: result.passedRules, scored: result.scored.length,
        strong: result.scored.filter((x) => x.score >= 70).length, waiting: result.pending.length });
      progress.set("saving", { status: "done" });
      await progress.finish();
      report(u.userId, result);
      await printTopJobs(db, u.userId).catch((e) => console.warn(`Top jobs not printed: ${e.message}`));
      if (result.scoreAttempts > 0 && result.scored.length === 0) failures.push(`user ${u.userId}: all ${result.scoreAttempts} Claude scoring calls failed`);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      await progress.finish(msg);
      throw e;
    }
  }
  if (!users.length) console.log("::warning::No user profiles found. Sign in to the portal and open Settings once.");
  if (failures.length) throw new Error(failures.join("; "));
}

main().catch((e) => { console.error(e); process.exit(1); });
