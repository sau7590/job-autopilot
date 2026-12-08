import type { Job, ScoreResult, SearchSettings, SourceName, WatchCompany } from "@/lib/types";
import { noProgress, type ProgressReporter } from "@/lib/progress";
import type { Fetcher } from "@/lib/http";
import { fetchGreenhouse } from "./sources/greenhouse";
import { fetchLever } from "./sources/lever";
import { fetchAshby } from "./sources/ashby";
import { APIFY_ACTORS, linkedinPostsInput, mapLinkedinJob, mapLinkedinPost, runActor as runApifyActor, ApifyCreditError, POSTS_PER_SCAN, POST_AUTHORS_PER_RUN, linkedinRuleUrl, indeedInput, mapIndeedJob, placeLabel } from "./sources/apify";
import { DEFAULT_RULES } from "@/config/defaults";
import { enrichFromPage, readCareerSite, type Extractor, type PageCache } from "./careerSite";
import { fetchWorkday } from "./sources/workday";
import { fetchSmartRecruiters } from "./sources/smartrecruiters";
import { applyRules, dedupe, priority, titleReason } from "./filter";
import { contactsAt, postWatchList, type Connection } from "./referrals";

/** One line on the portal's Search transparency page. */
export interface SourceRunLog {
  source: SourceName;
  target: string; // company slug or query description
  ok: boolean;
  count: number;
  /** For a company feed: how many of its openings have a title that fits your roles (before place and date checks). */
  relevant?: number;
  error?: string;
  ms: number;
  /** The discovery rule this line ran, e.g. "rule:r1". */
  ruleId?: string;
}

export interface ScanResult {
  startedAt: string;
  logs: SourceRunLog[];
  fetched: number;
  afterDedupe: number;
  newJobs: number;
  passedRules: number;
  dropped: Record<string, number>;
  scored: (ScoreResult & { job: Job; referrals: Connection[] })[];
  autoApproved: string[];
  /** Jobs sent to Claude, and the errors seen when scoring failed (first few, de-duplicated). */
  scoreAttempts: number;
  scoreErrors: { count: number; samples: string[] };
  /** What Apify charged (or about what it charged) in this scan. */
  apifyCostUsd: number;
  /** Passed the filters but not scored yet (over the per-scan cap, or scoring failed). Kept so the next scan scores them. */
  pending: Job[];
  /** Found but filtered out, with the reason, so the portal can show everything that was looked at. */
  filtered: { job: Job; reason: string }[];
  /** Unique jobs (new or seen before) that pass your filters: the real size of your market right now. */
  passedAll: number;
  /** What was learned about each careers page this scan, to remember for the next one. */
  careerPages: { slug: string; careersUrl: string | null; pageHash: string | null; pageJobs: Job[] | null }[];
}

export interface ScanDeps {
  /** Source groups ticked on Run scan now (linkedin, indeed, ats, posts); empty or missing = all. Only used to explain skipped steps. */
  pickedGroups?: string[];
  /** Live progress for the portal's scan progress bars. */
  progress?: ProgressReporter;
  settings: SearchSettings;
  watchlist: WatchCompany[];
  connections: Connection[];
  /** Ids already stored, so each job is scored once. */
  seenIds: Set<string>;
  /** Every id stored, filtered ones included, so "new" in the funnel means never seen before. Defaults to seenIds. */
  knownIds?: Set<string>;
  scorer: { score(job: Job): Promise<ScoreResult | null> };
  apifyToken?: string;
  fetcher?: Fetcher;
  now?: Date;
  /** Jobs saved as "awaiting score" by earlier scans; they are scored before they expire from their source. */
  backlog?: Job[];
  /** When LinkedIn job search last ran OK; it is skipped until linkedinJobsEveryHours have passed. */
  lastLinkedinJobsAt?: string | null;
  /** When each discovery rule last ran OK on each source, keyed "linkedin_jobs:rule:r1". A rule that never ran looks back its full window. */
  lastRuleRunAt?: Record<string, string>;
  /** When the Indeed search last ran OK; same rule as LinkedIn. */
  lastIndeedAt?: string | null;
  /** Manual or forced scan: run LinkedIn and Indeed now even if they ran within linkedinJobsEveryHours. */
  forceSearch?: boolean;
  /** Apify spend so far this calendar month, checked against settings.apifyMonthlyBudgetUsd. */
  apifySpentThisMonthUsd?: number;
  /** What earlier scans remember about each website-only company's careers page (by watchlist slug). */
  careerCache?: Map<string, PageCache>;
  /** Reads job links from a careers page with Claude when it has no JobPosting data. Without it, such pages are skipped. */
  careerExtractor?: Extractor;
  /** Most careers pages Claude may read per scan (unchanged pages are free and don't count). */
  maxCareerPagesByClaude?: number;
  /** Cap on LLM calls per scan (budget guard). */
  maxScoresPerScan?: number;
  concurrency?: number;
}

async function timed<T>(fn: () => Promise<T>): Promise<[T | null, number, string | undefined]> {
  const t0 = Date.now();
  try {
    return [await fn(), Date.now() - t0, undefined];
  } catch (e) {
    return [null, Date.now() - t0, e instanceof Error ? e.message : String(e)];
  }
}

async function pool<T, R>(items: T[], n: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (i < items.length) {
        const idx = i++;
        out[idx] = await fn(items[idx]);
      }
    }),
  );
  return out;
}

/**
 * A job found by a remote-only search is remote, even when its listing shows the employer's city
 * (LinkedIn shows "New York City Metropolitan Area" for many remote jobs). Without this the place filter drops them.
 */
export function remoteFromRule(job: Job, place: string): Job {
  if (place !== "remote_us" || job.remote) return job;
  return { ...job, remote: true, location: /remote/i.test(job.location) ? job.location : `${job.location ? `${job.location} ` : ""}(Remote)`.trim() };
}

const ATS_SOURCES = new Set<string>(["greenhouse", "lever", "ashby", "workday", "smartrecruiters"]);

export async function collect(deps: ScanDeps): Promise<{ jobs: Job[]; logs: SourceRunLog[]; apifyCostUsd: number; careerPages: ScanResult["careerPages"] }> {
  const { settings: s, fetcher } = deps;
  const pr = deps.progress ?? noProgress;
  // Why a step didn't run: unticked on Run scan now, or switched off under Settings > Sources and cadence.
  const picked = (group: string) => !deps.pickedGroups?.length || deps.pickedGroups.includes(group) || ((group === "boards" || group === "sites") && deps.pickedGroups.includes("ats"));
  const offNote = (group: string) => !picked(group)
    ? "not ticked on Run scan now for this scan" : "switched off in Settings > Sources and cadence";
  const logs: SourceRunLog[] = [];
  const jobs: Job[] = [];
  const atsFns = {
    greenhouse: fetchGreenhouse, lever: fetchLever, ashby: fetchAshby,
    workday: (c: WatchCompany, f?: Fetcher) => fetchWorkday(c, f, s),
    smartrecruiters: (c: WatchCompany, f?: Fetcher) => fetchSmartRecruiters(c, f, s),
  } as const;

  const atsCompanies = deps.watchlist.filter((c) => c.ats !== "other" && s.sources[c.ats] !== false);
  if (atsCompanies.length) pr.set("boards", { status: "running", done: 0, total: atsCompanies.length, jobs: 0 });
  else pr.set("boards", { status: "skipped", note: deps.watchlist.some((c) => c.ats !== "other") && !Object.entries(s.sources).some(([k, on]) => on && k !== "career_pages" && ["greenhouse", "lever", "ashby", "workday", "smartrecruiters"].includes(k)) ? offNote("boards") : "no job-board companies on your watchlist" });
  await pool(atsCompanies, deps.concurrency ?? 8, async (c) => {
    const fn = atsFns[c.ats as keyof typeof atsFns];
    const [res, ms, error] = await timed(() => fn(c, fetcher));
    logs.push({ source: c.ats as SourceName, target: c.slug, ok: !error, count: res?.length ?? 0, error, ms });
    if (res) jobs.push(...res.map((j) => ({ ...j, ruleId: j.ruleId ?? "watchlist" })));
    pr.add("boards", 1, res?.length ?? 0);
  });
  if (atsCompanies.length) pr.set("boards", { status: "done" });

  // Website-only companies: read their own careers pages, free unless Claude has to read a changed page.
  const careerPages: ScanResult["careerPages"] = [];
  const websites = deps.watchlist.filter((c) => c.ats === "other");
  if (s.sources.career_pages && websites.length) {
    pr.set("career_pages", { status: "running", done: 0, total: websites.length, jobs: 0 });
    let claudeLeft = deps.maxCareerPagesByClaude ?? 25;
    await pool(websites, 6, async (c) => {
      const cache = deps.careerCache?.get(c.slug) ?? {};
      const extract = deps.careerExtractor && claudeLeft > 0 ? (async (...a: Parameters<Extractor>) => { claudeLeft--; return deps.careerExtractor!(...a); }) : undefined;
      const [r, ms, error] = await timed(() => readCareerSite(c, cache, fetcher, extract));
      logs.push({ source: "career_pages", target: c.slug, ok: !error && !!r?.careersUrl, count: r?.jobs.length ?? 0, ms, ruleId: "career_sites",
        error: error ?? (r && !r.careersUrl ? "careers page not found" : r?.method === "none" && !extract ? "page has no job data; waiting for a Claude read" : undefined) });
      if (r) {
        jobs.push(...r.jobs);
        careerPages.push({ slug: c.slug, careersUrl: r.careersUrl, pageHash: r.pageHash, pageJobs: r.method === "claude" || r.method === "cached" ? r.jobs : null });
      }
      pr.add("career_pages", 1, r?.jobs.length ?? 0);
    });
    pr.set("career_pages", { status: "done" });
  } else pr.set("career_pages", { status: "skipped", note: !s.sources.career_pages ? offNote("sites") : "no website-only companies on your watchlist" });

  let apifyCost = 0;
  const budget = s.apifyMonthlyBudgetUsd ?? 10;
  if (!deps.apifyToken || budget <= 0) {
    const note = !deps.apifyToken ? "no Apify token set" : "Apify budget is $0 in Settings";
    for (const k of ["linkedin_jobs", "indeed", "linkedin_posts"] as const) pr.set(k, { status: "skipped", note });
  }
  if (deps.apifyToken && budget > 0) {
    const token = deps.apifyToken;
    const spentBefore = deps.apifySpentThisMonthUsd ?? 0;
    const overBudget = () => spentBefore + apifyCost >= budget;
    const skipBudget = (source: SourceName) =>
      logs.push({ source, target: `skipped: Apify budget for this month reached ($${(spentBefore + apifyCost).toFixed(2)} of $${budget})`, ok: true, count: 0, ms: 0 });
    // Once Apify says it is out of credit, don't start (or pay for) any more runs this scan.
    let outOfCredit: Error | null = null;
    const runActor: typeof runApifyActor = async (...args) => {
      if (outOfCredit) throw outOfCredit;
      const [actor, input, tok, f, timeout, poll] = args;
      try { return await runApifyActor(actor, input, tok, f, timeout, poll, (usd) => { apifyCost += usd; }); }
      catch (e) { if (e instanceof ApifyCreditError) outOfCredit = e; throw e; }
    };
    // Discovery rules run first: LinkedIn is the cheapest per useful job, Indeed costs almost nothing.
    const now = (deps.now ?? new Date()).getTime();
    const every = s.linkedinJobsEveryHours || 24;
    const rules = (s.discoveryRules?.length ? s.discoveryRules : DEFAULT_RULES).filter((r) => r.enabled && r.keywords.trim());
    const ruleLabel = (r: (typeof rules)[number]) => `Rule #${r.n}: ${r.keywords} · ${placeLabel(r.place)}${r.easyApplyOnly ? " · Easy Apply only" : ""}`;
    const searchSource = async (source: "linkedin_jobs" | "indeed", lastAt: string | null | undefined, run: (r: (typeof rules)[number], hours: number) => Promise<Job[]>) => {
      const mine = rules.filter((r) => (source === "indeed" ? r.sources.indeed : r.sources.linkedin));
      if (!s.sources[source] || !mine.length) { pr.set(source, { status: "skipped", note: !s.sources[source] ? offNote(source === "indeed" ? "indeed" : "linkedin") : "no rules use it" }); return; }
      const since = lastAt ? (now - new Date(lastAt).getTime()) / 36e5 : Infinity;
      if (since < every - 0.5 && !deps.forceSearch) {
        logs.push({ source, target: `skipped: last ran ${since.toFixed(1)}h ago, runs every ${every}h`, ok: true, count: 0, ms: 0 });
        pr.set(source, { status: "skipped", note: `last ran ${since.toFixed(1)}h ago, runs every ${every}h` });
        return;
      }
      pr.set(source, { status: "running", done: 0, total: mine.length, jobs: 0 });
      let failed = 0;
      await pool(mine, 4, async (r) => {
        if (overBudget()) { skipBudget(source); pr.add(source, 1); return; }
        // Ask only for what is new since the last run (plus 4 hours of overlap), never more than the rule's own window.
        // Each rule keeps its own clock, so a new or edited rule first looks back its whole window (up to your posted-within cutoff).
        const ruleLast = deps.lastRuleRunAt?.[`${source}:rule:${r.id}`];
        const ruleSince = ruleLast ? (now - new Date(ruleLast).getTime()) / 36e5 : Infinity;
        const windowDays = Math.min(r.postedWithinDays, s.maxPostingAgeDays || 14);
        const hours = Math.max(1, Math.min(windowDays * 24, ruleSince + 4));
        const [res, ms, error] = await timed(() => run(r, hours));
        logs.push({ source, target: ruleLabel(r), ok: !error, count: res?.length ?? 0, error, ms, ruleId: `rule:${r.id}` });
        if (res) jobs.push(...res);
        if (error) failed++;
        pr.add(source, 1, res?.length ?? 0);
      });
      pr.set(source, failed === mine.length ? { status: "failed", note: "every search failed" } : { status: "done", ...(failed ? { note: `${failed} of ${mine.length} searches failed` } : {}) });
    };
    await searchSource("linkedin_jobs", deps.lastLinkedinJobsAt, async (r, hours) =>
      (await runActor(APIFY_ACTORS.linkedinJobs, { urls: [linkedinRuleUrl(r, hours)], scrapeCompany: false, limitPerSource: r.maxResults }, token, fetcher, 600))
        .map((it) => mapLinkedinJob(it, `rule:${r.id}`)).filter((j): j is Job => !!j).map((j) => remoteFromRule(j, r.place)));
    await searchSource("indeed", deps.lastIndeedAt, async (r, hours) =>
      (await runActor(APIFY_ACTORS.indeedJobs, indeedInput(r, hours / 24), token, fetcher, 600))
        .map((it) => mapIndeedJob(it, `rule:${r.id}`)).filter((j): j is Job => !!j).map((j) => remoteFromRule(j, r.place)));
    if (s.sources.linkedin_posts) {
      // Recruiters and AI, data and engineering leaders among your 1st-degree connections, best first.
      const authors = postWatchList(deps.connections, 50).map((c) => c.url);
      // The scan's post budget (linkedinPostsPerScan, default 100) is split between your connections and public posts.
      const postBudget = s.linkedinPostsPerScan ?? POSTS_PER_SCAN;
      // Your own connections first: their posts are warm leads.
      const runs: [string, string[]][] = [];
      for (let i = 0; i < authors.length; i += POST_AUTHORS_PER_RUN) {
        const who = authors.slice(i, i + POST_AUTHORS_PER_RUN);
        runs.push([`hiring posts by connections ${i + 1}-${i + who.length} of ${authors.length}, last 24h`, who]);
      }
      const connectionRuns = runs.length;
      runs.push(["public hiring posts matching your searches, last 24h", []]);
      pr.set("linkedin_posts", { status: "running", done: 0, total: runs.length, jobs: 0 });
      for (const [target, who] of runs) {
        if (overBudget()) { skipBudget("linkedin_posts"); pr.set("linkedin_posts", { note: "stopped: Apify budget reached" }); break; }
        const [items, ms, error] = await timed(() => runActor(APIFY_ACTORS.linkedinPosts, linkedinPostsInput(s, who, !authors.length ? postBudget : who.length ? Math.max(5, Math.floor(postBudget / 2 / connectionRuns)) : Math.ceil(postBudget / 2)), token, fetcher));
        const ruleId = who.length ? "posts:connections" : "posts:public";
        const mapped = (items ?? []).map((it) => mapLinkedinPost(it)).filter((j): j is Job => !!j).map((j) => ({ ...j, ruleId }));
        logs.push({ source: "linkedin_posts", target, ok: !error, count: mapped.length, error, ms });
        jobs.push(...mapped);
        pr.add("linkedin_posts", 1, mapped.length);
      }
      pr.set("linkedin_posts", { status: "done" });
    } else pr.set("linkedin_posts", { status: "skipped", note: offNote("posts") });
  }
  return { jobs, logs, apifyCostUsd: Math.round(apifyCost * 10000) / 10000, careerPages };
}

export async function runScan(deps: ScanDeps): Promise<ScanResult> {
  const now = deps.now ?? new Date();
  const { jobs, logs, apifyCostUsd, careerPages } = await collect(deps);
  const unique = dedupe([...jobs, ...(deps.backlog ?? [])]);
  const uniqueIds = new Set(unique.map((j) => j.id));
  // Waiting jobs (for example from alert emails) that turned out to be the same as a company job board posting.
  const duplicates = (deps.backlog ?? []).filter((j) => !uniqueIds.has(j.id)).map((job) => ({ job, reason: "duplicate of the company's own posting" }));
  // Per company feed, count openings whose title fits, so the portal can show "845 openings, 97 match your roles".
  const relevantBy = new Map<string, number>();
  for (const j of jobs) {
    if (!ATS_SOURCES.has(j.source)) continue;
    if (titleReason(j, deps.settings)) continue;
    const key = j.id.split(":").slice(0, 2).join(":");
    relevantBy.set(key, (relevantBy.get(key) ?? 0) + 1);
  }
  for (const l of logs) if (l.ok && ATS_SOURCES.has(l.source)) l.relevant = relevantBy.get(`${l.source}:${l.target}`) ?? 0;
  // Filters run on every unique job, so "fit your filters" is the size of the market right now, not only what is new.
  let all = applyRules(unique, deps.settings, now);
  // Careers-page jobs read from a list of links have no description or date yet: read each new one that fits, then filter again.
  const thin = all.kept.filter((j) => j.source === "career_pages" && !j.description && !deps.seenIds.has(j.id));
  if (thin.length) {
    const full = new Map((await pool(thin.slice(0, 150), 6, (j) => enrichFromPage(j, deps.fetcher))).map((j) => [j.id, j]));
    all = applyRules(unique.map((j) => full.get(j.id) ?? j), deps.settings, now);
  }
  const isNew = (j: Job) => !deps.seenIds.has(j.id);
  const fresh = unique.filter(isNew);
  const kept = all.kept.filter(isNew);
  // Filtered jobs already stored stay as they are; only ones never seen before are written (keeps each scan's writes small).
  const dropped = all.dropped.filter((d) => isNew(d.job) && !deps.knownIds?.has(d.job.id));
  const droppedCounts: Record<string, number> = {};
  for (const d of dropped) droppedCounts[d.reason] = (droppedCounts[d.reason] ?? 0) + 1;

  // Score the most promising first (title match, place, freshness), up to the per-scan budget; the rest wait for the next scan.
  const rank = new Map(kept.map((j) => [j.id, priority(j, deps.settings, now)]));
  const queue = [...kept].sort((a, b) => rank.get(b.id)! - rank.get(a.id)! || (b.postedAt ?? "").localeCompare(a.postedAt ?? "")).slice(0, deps.maxScoresPerScan ?? 150);
  const errors: string[] = [];
  const pr = deps.progress ?? noProgress;
  pr.set("scoring", { status: "running", done: 0, total: queue.length, jobs: 0, note: `${kept.length} new jobs passed your filters` });
  const scoredRaw = await pool(queue, deps.concurrency ?? 8, async (job) => {
    const [r, , error] = await timed(() => deps.scorer.score(job));
    if (error) errors.push(error);
    else if (!r) errors.push("Claude declined or returned no parseable score");
    pr.add("scoring", 1, r ? 1 : 0);
    return r ? { r, job } : null;
  });
  pr.set("scoring", { status: "done", ...(kept.length > queue.length ? { note: `${kept.length - queue.length} more wait for the next scan` } : {}) });
  const scoredIds = new Set(scoredRaw.filter((x) => x).map((x) => x!.job.id));
  const pending = kept.filter((j) => !scoredIds.has(j.id));

  const scored: ScanResult["scored"] = [];
  for (const item of scoredRaw) {
    if (!item) continue;
    const referrals = contactsAt(item.job.company, deps.connections);
    // The score is Claude's alone; a referral is shown next to it, not mixed into it.
    scored.push({ ...item.r, job: item.job, referrals });
  }
  scored.sort((a, b) => b.score - a.score);

  const t = deps.settings.autoApproveThreshold;
  const autoApproved = t == null ? [] : scored.filter((x) => x.score >= t && !x.workAuthFlag).map((x) => x.jobId);

  return {
    startedAt: now.toISOString(),
    logs,
    fetched: jobs.length,
    afterDedupe: unique.length,
    newJobs: deps.knownIds ? unique.filter((j) => !deps.knownIds!.has(j.id)).length : fresh.length,
    passedRules: kept.length,
    dropped: droppedCounts,
    scored,
    autoApproved,
    scoreAttempts: queue.length,
    scoreErrors: { count: errors.length, samples: [...new Set(errors.map((e) => e.slice(0, 300)))].slice(0, 5) },
    pending,
    filtered: [...dropped, ...duplicates],
    passedAll: all.kept.length,
    careerPages,
    apifyCostUsd,
  };
}
