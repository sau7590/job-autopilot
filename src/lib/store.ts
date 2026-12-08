import { applyRules } from "@/agents/filter";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Job, SearchSettings, WatchCompany } from "@/lib/types";
import type { Connection } from "@/agents/referrals";
import type { ScanResult } from "@/agents/orchestrator";
import type { PageCache } from "@/agents/careerSite";
import { DEFAULT_SETTINGS, WATCHLIST_FIXES } from "@/config/defaults";
import { EVIDENCE_VALUE, strongerEvidence, type EasyApplyEvidence } from "@/lib/easyApply";

/** Service-role client for the background worker only. Never shipped to the browser. */
export function serviceClient(): SupabaseClient {
  const url = process.env.SUPABASE_URL, key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required");
  return createClient(url, key, { auth: { persistSession: false } });
}

export interface UserContext {
  userId: string;
  settings: SearchSettings;
  resumes: Record<string, string>;
  preferences: string;
  watchlist: WatchCompany[];
  connections: Connection[];
  seenIds: Set<string>;
  knownIds: Set<string>;
  careerCache: Map<string, PageCache>;
  backlog: Job[];
  feedback: { title: string; company: string; verdict: "good" | "bad"; note?: string }[];
}

/** Every row of a query: Supabase returns at most 1,000 rows per request, so read it in pages. */
export async function pageAll<T>(page: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>, max = 100000): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; from < max; from += 1000) {
    const { data, error } = await page(from, from + 999);
    if (error) throw error;
    out.push(...(data ?? []));
    if (!data || data.length < 1000) break;
  }
  return out;
}

export async function loadUsers(db: SupabaseClient): Promise<UserContext[]> {
  const { data: profiles, error } = await db.from("profiles").select("user_id, settings, resumes, preferences");
  if (error) throw error;
  const out: UserContext[] = [];
  for (const p of profiles ?? []) {
    const since60 = new Date(Date.now() - 60 * 864e5).toISOString();
    const [wl, conns, seen, known, fb, pend] = await Promise.all([
      pageAll<WatchCompany & { id: number; careers_url: string | null; page_hash: string | null; page_jobs: Job[] | null }>((a, b) =>
        db.from("watchlist").select("id, name, ats, slug, tracks, careers_url, page_hash, page_jobs").eq("user_id", p.user_id).eq("enabled", true).order("id").range(a, b)),
      pageAll<{ first_name: string; last_name: string; url: string; company: string; position: string }>((a, b) =>
        db.from("connections").select("first_name, last_name, url, company, position").eq("user_id", p.user_id).order("url").range(a, b)),
      // Filtered and not-yet-scored jobs are not "seen": they are looked at again, so loosened filters take effect.
      pageAll<{ id: string }>((a, b) => db.from("jobs").select("id").eq("user_id", p.user_id).not("status", "in", "(filtered,pending)").gte("first_seen_at", since60).order("id").range(a, b)),
      // Every job stored at all, so the funnel's "new" counts only jobs never seen before.
      pageAll<{ id: string }>((a, b) => db.from("jobs").select("id").eq("user_id", p.user_id).order("id").range(a, b)),
      db.from("jobs").select("title, company, feedback, feedback_note").eq("user_id", p.user_id).not("feedback", "is", null).order("status_at", { ascending: false }).limit(20),
      db.from("jobs").select("*").eq("user_id", p.user_id).eq("status", "pending").gte("first_seen_at", new Date(Date.now() - 21 * 864e5).toISOString()).limit(1000),
    ]);
    out.push({
      userId: p.user_id,
      settings: withApifyBudget({ ...DEFAULT_SETTINGS, ...(p.settings ?? {}), sources: { ...DEFAULT_SETTINGS.sources, ...(p.settings?.sources ?? {}) } }, p.settings),
      resumes: p.resumes ?? {},
      preferences: p.preferences ?? "",
      watchlist: await healWatchlist(db, wl.map(({ careers_url: _c, page_hash: _h, page_jobs: _j, ...w }) => w)),
      careerCache: new Map(wl.filter((w) => w.ats === "other").map((w) => [w.slug, { careersUrl: w.careers_url, pageHash: w.page_hash, pageJobs: w.page_jobs }])),
      connections: conns.map((c) => ({ firstName: c.first_name, lastName: c.last_name, url: c.url, company: c.company, position: c.position })),
      seenIds: new Set(seen.map((r) => r.id)),
      knownIds: new Set(known.map((r) => r.id)),
      backlog: (pend.data ?? []).map(rowToJob),
      feedback: (fb.data ?? []).map((r) => ({ title: r.title, company: r.company, verdict: r.feedback, note: r.feedback_note ?? undefined })),
    });
  }
  return out;
}

/** Rewrites saved watchlist rows that match a known-bad starter entry (see WATCHLIST_FIXES). Returns the corrected list. */
export async function healWatchlist(db: SupabaseClient, rows: (WatchCompany & { id: number })[]): Promise<WatchCompany[]> {
  const have = new Set(rows.map((r) => `${r.ats}:${r.slug}`));
  const out: WatchCompany[] = [];
  for (const r of rows) {
    const fix = WATCHLIST_FIXES[`${r.ats}:${r.slug}`];
    if (!fix) { out.push(r); continue; }
    const dup = have.has(`${fix.ats}:${fix.slug}`);
    const { error } = dup
      ? await db.from("watchlist").delete().eq("id", r.id)
      : await db.from("watchlist").update({ ats: fix.ats, slug: fix.slug, last_error: null }).eq("id", r.id);
    if (error) console.warn(`Could not fix watchlist entry ${r.name}: ${error.message}`);
    if (!dup) { out.push({ ...r, ...fix }); have.add(`${fix.ats}:${fix.slug}`); }
  }
  return out;
}

/** Stores the latest fetch error (or clears it) on each career-page feed row so Settings can show broken entries. */
export async function recordWatchlistHealth(db: SupabaseClient, userId: string, logs: ScanResult["logs"]) {
  const ats = logs.filter((l) => ["greenhouse", "lever", "ashby", "workday", "smartrecruiters"].includes(l.source));
  await Promise.all(ats.map((l) =>
    db.from("watchlist").update({ last_error: l.ok ? null : (l.error ?? "failed").slice(0, 300) })
      .eq("user_id", userId).eq("ats", l.source).eq("slug", l.target)));
}

/** Rebuilds a Job from a stored row (used for jobs waiting to be scored). */
export function rowToJob(r: Record<string, any>): Job {
  return {
    id: r.id, source: r.source, sourceId: r.id, title: r.title, company: r.company, location: r.location ?? "", remote: !!r.remote,
    url: r.url, applyUrl: r.apply_url ?? undefined, description: r.description ?? "", postedAt: r.posted_at ?? undefined,
    salaryMin: r.salary_min ?? undefined, salaryMax: r.salary_max ?? undefined, ats: r.ats ?? undefined, easyApply: r.easy_apply ?? undefined,
    ...(r.easy_apply_source ? { easyApplySource: r.easy_apply_source } : {}),
    ...(r.employment_type ? { employmentType: r.employment_type } : {}),
    ...(r.rule_id ? { ruleId: r.rule_id } : {}),
  };
}

export function jobRow(userId: string, j: Job) {
  return {
    user_id: userId, id: j.id, source: j.source, title: j.title, company: j.company, location: j.location, remote: j.remote,
    url: j.url, apply_url: j.applyUrl, description: j.description.slice(0, 20000), posted_at: j.postedAt ?? null,
    // Whole dollars: some boards give hourly pay with cents ("50.48"), and the columns are integers.
    salary_min: j.salaryMin != null ? Math.round(j.salaryMin) : null, salary_max: j.salaryMax != null ? Math.round(j.salaryMax) : null, ats: j.ats ?? null, easy_apply: j.easyApply ?? null,
    employment_type: j.employmentType ?? null, rule_id: j.ruleId ?? null,
  };
}

export interface ScanMeta {
  trigger: "scheduled" | "manual";
  /** Sources this run was allowed to use (a manual scan can pick them). */
  sources: string[];
  /** Claude tokens used scoring this scan. */
  llmTokens: { input: number; output: number; cacheRead: number; cacheWrite: number; calls: number; model?: string };
}

export async function saveScan(db: SupabaseClient, userId: string, r: ScanResult, threshold: number, meta?: ScanMeta) {
  const rows = r.scored.map((s) => ({
    ...jobRow(userId, s.job),
    score: s.score, grade: null, fde_score: s.fdeScore, manager_score: s.managerScore, track: s.track, reasons: [], matched_skills: s.matchedSkills,
    missing_skills: s.missingSkills, seniority_fit: s.seniorityFit, work_auth_flag: s.workAuthFlag, summary: s.summary,
    referral_names: s.referrals.map((c) => `${c.firstName} ${c.lastName} (${c.position})`),
    status: r.autoApproved.includes(s.jobId) ? "approved" : s.score >= threshold ? "new" : "archived",
    status_at: new Date().toISOString(),
  }));
  // Only jobs not stored before (or stored as filtered / awaiting score) reach here, so overwriting is safe.
  const scoredRows = [...new Map(rows.map((x) => [x.id, x])).values()];
  for (let i = 0; i < scoredRows.length; i += 200) {
    const { error } = await db.from("jobs").upsert(scoredRows.slice(i, i + 200), { onConflict: "user_id,id" });
    if (error) throw error;
  }
  const now = new Date().toISOString();
  const pending = r.pending.map((j) => ({ ...jobRow(userId, j), status: "pending", status_at: now, filter_reason: null }));
  const filtered = r.filtered.map(({ job, reason }) => ({ ...jobRow(userId, job), description: null, status: "filtered", status_at: now, filter_reason: reason }));
  try {
    // One write per id: a job can't be both waiting and filtered, and Postgres rejects a batch that names a row twice.
    const pendingIds = new Set(pending.map((x) => x.id));
    const uniq = (rows: Record<string, unknown>[]) => [...new Map(rows.map((x) => [x.id as string, x])).values()];
    for (const batch of [uniq(pending), uniq(filtered.filter((x) => !pendingIds.has(x.id)))] as Record<string, unknown>[][]) {
      for (let i = 0; i < batch.length; i += 500) {
        const { error } = await db.from("jobs").upsert(batch.slice(i, i + 500), { onConflict: "user_id,id" });
        if (error) throw error;
      }
    }
    // Filtered jobs not seen for a week have closed or moved; drop them so the table stays small.
    await db.from("jobs").delete().eq("user_id", userId).eq("status", "filtered").lt("status_at", new Date(Date.now() - 7 * 864e5).toISOString());
  } catch (e) {
    console.log(`::warning::Could not save filtered or waiting jobs (run supabase/migrations/004_all_jobs.sql): ${(e as { message?: string }).message ?? e}`);
  }
  await recordEasyApply(db, userId, evidenceOf([...r.scored.map((x) => x.job), ...r.pending, ...r.filtered.map((x) => x.job)]));
  const { error } = await db.from("scan_runs").insert({
    user_id: userId, started_at: r.startedAt, finished_at: new Date().toISOString(), fetched: r.fetched, after_dedupe: r.afterDedupe,
    new_jobs: r.newJobs, passed_rules: r.passedRules, scored: r.scored.length, auto_approved: r.autoApproved.length,
    dropped: r.dropped, source_logs: r.logs, apify_cost_usd: r.apifyCostUsd ?? 0,
    passed_all: r.passedAll, trigger: meta?.trigger ?? "scheduled", sources_run: meta?.sources ?? null, llm_tokens: meta?.llmTokens ?? null,
  });
  if (error) throw error;
}

/**
 * Settings saved before the Apify budget existed still have the costly Apify sources on (company websites, LinkedIn posts).
 * Until the user saves Settings with a budget, keep only the small daily LinkedIn job search.
 */
export function withApifyBudget(merged: SearchSettings, saved: Partial<SearchSettings> | null | undefined): SearchSettings {
  if (saved && typeof saved.apifyMonthlyBudgetUsd === "number") return merged;
  return { ...merged, sources: { ...merged.sources, career_pages: false, linkedin_posts: false } };
}

/**
 * Records Easy Apply evidence on stored jobs, keeping the strongest evidence each job has had (see src/lib/easyApply.ts).
 * Runs after the jobs are saved, so it also upgrades jobs that were stored before (an alert job later seen on a search
 * page, or opened with the helper). Never fails the caller: before migration 006 there is no easy_apply_source column.
 */
export async function recordEasyApply(db: SupabaseClient, userId: string, items: { id: string; evidence: EasyApplyEvidence }[]): Promise<number> {
  const byId = new Map(items.map((i) => [i.id, i.evidence]));
  if (!byId.size) return 0;
  try {
    const ids = [...byId.keys()];
    const current = new Map<string, string | null>();
    for (let i = 0; i < ids.length; i += 200) {
      const { data, error } = await db.from("jobs").select("id, easy_apply_source").eq("user_id", userId).in("id", ids.slice(i, i + 200));
      if (error) throw error;
      for (const r of data ?? []) current.set(r.id, r.easy_apply_source);
    }
    const groups = new Map<EasyApplyEvidence, string[]>();
    for (const [id, ev] of byId) if (current.has(id) && strongerEvidence(ev, current.get(id))) groups.set(ev, [...(groups.get(ev) ?? []), id]);
    let n = 0;
    for (const [ev, list] of groups) {
      for (let i = 0; i < list.length; i += 200) {
        const { error } = await db.from("jobs").update({ easy_apply: EVIDENCE_VALUE[ev], easy_apply_source: ev }).eq("user_id", userId).in("id", list.slice(i, i + 200));
        if (error) throw error;
        n += Math.min(200, list.length - i);
      }
    }
    return n;
  } catch (e) {
    console.log(`::warning::Could not record Easy Apply evidence (run supabase/migrations/006_easy_apply_evidence.sql): ${(e as { message?: string }).message ?? e}`);
    return 0;
  }
}

/**
 * Marks jobs as applied (LinkedIn showed "Applied" on the card or the job page) and records an application for each one
 * that has none, so they never come back into the review or apply queues.
 */
export async function markAppliedJobs(db: SupabaseClient, userId: string, ids: string[], note: string): Promise<number> {
  if (!ids.length) return 0;
  const { data: rows } = await db.from("jobs").select("id, company, title, track, status").eq("user_id", userId).in("id", ids);
  const todo = (rows ?? []).filter((r) => r.status !== "applied");
  if (!todo.length) return 0;
  const now = new Date().toISOString();
  const { data: apps } = await db.from("applications").select("job_id").eq("user_id", userId).in("job_id", todo.map((r) => r.id));
  const have = new Set((apps ?? []).map((a) => a.job_id));
  const fresh = todo.filter((r) => !have.has(r.id));
  if (fresh.length) await db.from("applications").insert(fresh.map((r) => ({
    user_id: userId, job_id: r.id, company: r.company, title: r.title, method: "manual", resume_version: r.track, applied_at: now, next_step: note,
  })));
  await db.from("jobs").update({ status: "applied", status_at: now }).eq("user_id", userId).in("id", todo.map((r) => r.id));
  return todo.length;
}

/** Jobs you saved yourself from a search page come back from Filtered out to Awaiting score: your search picked them. */
export async function reviveFiltered(db: SupabaseClient, userId: string, jobs: Job[]) {
  const ids = jobs.filter((j) => j.easyApplySource === "search_card").map((j) => j.id);
  if (!ids.length) return;
  await db.from("jobs").update({ status: "pending", status_at: new Date().toISOString(), filter_reason: null })
    .eq("user_id", userId).eq("status", "filtered").in("id", ids);
}

export const evidenceOf = (jobs: Job[]) => jobs.flatMap((j) => (j.easyApplySource ? [{ id: j.id, evidence: j.easyApplySource }] : []));

/**
 * Saves jobs found outside a scan (alert emails, a captured search page): the ones that pass the user's filters wait
 * to be scored (pending), the rest are kept as filtered. Returns how many passed.
 */
export async function saveFoundJobs(db: SupabaseClient, userId: string, found: Job[], unscoredNote: string, ruleId?: (j: Job) => string): Promise<number> {
  if (!found.length) return 0;
  const jobs = ruleId ? found.map((j) => ({ ...j, ruleId: j.ruleId ?? ruleId(j) })) : found;
  const { data: prof } = await db.from("profiles").select("settings").eq("user_id", userId).single();
  const settings = { ...DEFAULT_SETTINGS, ...(prof?.settings ?? {}) } as SearchSettings;
  const { kept, dropped } = applyRules(jobs, settings);
  const now = new Date().toISOString();
  const rows = [
    ...kept.map((j) => ({ ...jobRow(userId, j), status: "pending", status_at: now })),
    ...dropped.map(({ job, reason }) => ({ ...jobRow(userId, job), status: "filtered", status_at: now, filter_reason: reason })),
  ];
  const { error } = await db.from("jobs").upsert(rows, { onConflict: "user_id,id", ignoreDuplicates: true });
  await recordEasyApply(db, userId, evidenceOf(jobs));
  if (!error) await reviveFiltered(db, userId, jobs);
  if (!error) await markAppliedJobs(db, userId, jobs.filter((j) => j.appliedOnLinkedin).map((j) => j.id), "LinkedIn shows you applied (seen on a search page).");
  if (error) {
    // Before migration 004 there is no pending/filtered status: show the matching jobs unscored in To review instead.
    const fallback = kept.map((j) => ({ ...jobRow(userId, j), status: "new", status_at: now, summary: unscoredNote }));
    const r = await db.from("jobs").upsert(fallback, { onConflict: "user_id,id", ignoreDuplicates: true });
    if (r.error) throw new Error(r.error.message);
  }
  return kept.length;
}

/** Remembers each careers page: where it is, a fingerprint of its job links, and the jobs Claude read from it. */
export async function saveCareerPages(db: SupabaseClient, userId: string, pages: ScanResult["careerPages"]) {
  const now = new Date().toISOString();
  await Promise.all(pages.map((p) => db.from("watchlist").update({
    careers_url: p.careersUrl, page_hash: p.pageHash, page_checked_at: now,
    ...(p.pageJobs ? { page_jobs: p.pageJobs.map((j) => ({ ...j, description: "" })) } : {}),
  }).eq("user_id", userId).eq("ats", "other").eq("slug", p.slug)));
}

/** Puts current referral contacts on every job still in play, so connections imported later show up on older jobs. */
export async function refreshReferrals(db: SupabaseClient, userId: string, connections: Connection[], contactsAt: (company: string, c: Connection[]) => Connection[]) {
  if (!connections.length) return 0;
  const rows = await pageAll<{ id: string; company: string; referral_names: string[] | null }>((a, b) =>
    db.from("jobs").select("id, company, referral_names").eq("user_id", userId).in("status", ["new", "approved", "pending", "snoozed"]).order("id").range(a, b));
  let changed = 0;
  for (const r of rows) {
    const names = contactsAt(r.company, connections).map((c) => `${c.firstName} ${c.lastName} (${c.position})`);
    if (JSON.stringify(names) === JSON.stringify(r.referral_names ?? [])) continue;
    await db.from("jobs").update({ referral_names: names }).eq("user_id", userId).eq("id", r.id);
    changed++;
  }
  return changed;
}
