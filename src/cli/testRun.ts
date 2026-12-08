/**
 * Test run: checks every source and step on a small sample, and saves nothing to your jobs.
 * Started from the portal's Test run tab (GitHub Actions with SCAN_TRIGGER=test). Results go to test_runs.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { runScan, type ScanResult } from "@/agents/orchestrator";
import { Scorer } from "@/agents/scorer";
import { applyRules } from "@/agents/filter";
import { claudeExtractor } from "@/agents/careerSite";
import { contactsAt } from "@/agents/referrals";
import { fetchApifyUsage } from "@/agents/apifyAccount";
import { DEFAULT_RULES } from "@/config/defaults";
import { makeClaude } from "@/lib/claude";
import { limitSources } from "@/lib/sourceGroups";
import type { UserContext } from "@/lib/store";
import type { Job, SearchSettings, SourceName, WatchCompany } from "@/lib/types";

export type CheckStatus = "pass" | "warn" | "fail" | "skip";
export interface Sample { title: string; company: string; location: string; posted?: string; outcome: string }
export interface Check { key: string; group: string; label: string; status: CheckStatus; detail: string; samples?: Sample[] }

const SOURCE_LABEL: Record<string, string> = {
  greenhouse: "Greenhouse job boards", lever: "Lever job boards", ashby: "Ashby job boards", workday: "Workday career sites",
  smartrecruiters: "SmartRecruiters job boards", career_pages: "Company careers pages", linkedin_jobs: "LinkedIn job search",
  indeed: "Indeed job search", linkedin_posts: "LinkedIn hiring posts",
};
const SOURCE_GROUP: Record<string, string> = { linkedin_jobs: "linkedin", indeed: "indeed", linkedin_posts: "posts" };

/** One company of each job-board type, preferring ones that worked last time, plus a few careers pages. */
export function sampleWatchlist(watch: WatchCompany[], cache: UserContext["careerCache"], healthy: Set<string>): WatchCompany[] {
  const out: WatchCompany[] = [];
  for (const ats of ["greenhouse", "lever", "ashby", "workday", "smartrecruiters"] as const) {
    const all = watch.filter((c) => c.ats === ats);
    const pick = all.find((c) => healthy.has(`${ats}:${c.slug}`)) ?? all[0];
    if (pick) out.push(pick);
  }
  const sites = watch.filter((c) => c.ats === "other");
  const known = sites.filter((c) => cache.get(c.slug)?.careersUrl).slice(0, 3);
  const unknown = sites.filter((c) => !cache.get(c.slug)?.careersUrl).slice(0, 1);
  return [...out, ...known, ...unknown];
}

/** Known cases the filters must get right; any wrong answer means a filter is broken. */
export function filterSelfTest(s: SearchSettings, now = new Date()): Check {
  const day = 864e5;
  const base = { source: "greenhouse" as const, sourceId: "t", company: "Test Co", remote: false, url: "https://example.com", description: "Full-time role." };
  const recent = new Date(now.getTime() - 2 * day).toISOString();
  const cases: [string, Job, "keep" | "drop"][] = [
    ["US remote FDE, full-time, 2 days old", { ...base, id: "t:1", title: "Senior Forward Deployed Engineer", location: "Remote - United States", remote: true, postedAt: recent }, "keep"],
    ["London only", { ...base, id: "t:2", title: "Senior Forward Deployed Engineer", location: "London, United Kingdom", postedAt: recent }, "drop"],
    ["Contract role", { ...base, id: "t:3", title: "Senior Forward Deployed Engineer (Contract)", location: "Remote - United States", remote: true, employmentType: "Contract", postedAt: recent }, "drop"],
    ["Posted 30 days ago", { ...base, id: "t:4", title: "Senior Forward Deployed Engineer", location: "Remote - United States", remote: true, postedAt: new Date(now.getTime() - 30 * day).toISOString() }, "drop"],
    ["Unrelated title", { ...base, id: "t:5", title: "Senior Accountant", location: "Dallas, TX", postedAt: recent }, "drop"],
  ];
  const wrong: string[] = [];
  for (const [name, job, want] of cases) {
    const r = applyRules([job], s, now);
    const got = r.kept.length ? "keep" : "drop";
    if (got !== want) wrong.push(`${name}: expected ${want}, got ${got}${r.dropped[0] ? ` (${r.dropped[0].reason})` : ""}`);
  }
  return {
    key: "filters_self", group: "Filters", label: "Filters on known examples",
    status: wrong.length ? "fail" : "pass",
    detail: wrong.length ? wrong.join("; ") : `All ${cases.length} examples handled right: a US remote FDE job kept; London, contract, 30-day-old and unrelated jobs dropped.`,
  };
}

const sampleOf = (j: Job, outcome: string): Sample => ({ title: j.title, company: j.company, location: j.location, posted: j.postedAt?.slice(0, 10), outcome });

/** Turns a sample scan into pass/warn/fail checks. Exported for tests. */
export function buildChecks(r: ScanResult, s: SearchSettings, ran: Set<string>, connections: UserContext["connections"], easyRuleId?: string): Check[] {
  const checks: Check[] = [];
  const outcome = new Map<string, { job: Job; outcome: string }>();
  for (const x of r.scored) outcome.set(x.job.id, { job: x.job, outcome: `scored ${x.score}` });
  for (const j of r.pending) outcome.set(j.id, { job: j, outcome: "fits, would be scored" });
  for (const f of r.filtered) outcome.set(f.job.id, { job: f.job, outcome: `filtered: ${f.reason}` });
  const jobs = [...outcome.values()];

  for (const src of Object.keys(SOURCE_LABEL)) {
    const logs = r.logs.filter((l) => l.source === src && !l.target.startsWith("skipped"));
    const skipped = r.logs.find((l) => l.source === src && l.target.startsWith("skipped"));
    const label = SOURCE_LABEL[src];
    const group = "Sources";
    if (!ran.has(src)) { checks.push({ key: src, group, label, status: "skip", detail: "Not part of this test (unticked, or turned off in Settings)." }); continue; }
    const rateLimited = logs.length > 0 && logs.every((l) => !l.ok && /\b429\b/.test(l.error ?? ""));
    if (rateLimited) { checks.push({ key: src, group, label, status: "warn", detail: `${logs.map((l) => l.target).join(", ")}: the site asked us to slow down (429). This is usually temporary; the next scan retries.` }); continue; }
    if (!logs.length) {
      checks.push({ key: src, group, label, status: skipped ? "warn" : "skip", detail: skipped?.target ?? "Nothing to check: no company or rule uses this source." });
      continue;
    }
    const ok = logs.filter((l) => l.ok), found = logs.reduce((a, l) => a + l.count, 0);
    const mine = jobs.filter((x) => x.job.source === src);
    const kept = mine.filter((x) => !x.outcome.startsWith("filtered"));
    const status: CheckStatus = !ok.length ? "fail" : ok.length < logs.length || found === 0 ? "warn" : "pass";
    const targets = logs.map((l) => `${l.target}: ${l.ok ? `${l.count} found` : `failed (${l.error ?? "unknown error"})`}`).join("; ");
    checks.push({
      key: src, group, label, status,
      detail: `${targets}. ${kept.length} of ${mine.length} fit your filters.`,
      samples: [...kept.slice(0, 3), ...mine.filter((x) => x.outcome.startsWith("filtered")).slice(0, 2)].map((x) => sampleOf(x.job, x.outcome)),
    });
  }

  // Dates: every source except posts should say when a job was posted, or the 14-day rule can't work.
  const dated = jobs.filter((x) => x.job.source !== "linkedin_posts");
  if (dated.length) {
    const missing = dated.filter((x) => !x.job.postedAt);
    const share = missing.length / dated.length;
    checks.push({
      key: "posted_dates", group: "Filters", label: "Posted dates read", status: share > 0.3 ? "warn" : "pass",
      detail: `${dated.length - missing.length} of ${dated.length} jobs have a posted date.${missing.length ? ` Missing on: ${[...new Set(missing.map((x) => x.job.source))].join(", ")}.` : ""}`,
      samples: missing.slice(0, 3).map((x) => sampleOf(x.job, "no posted date")),
    });
  }
  checks.push(filterSelfTest(s));
  const reasons = Object.entries(r.dropped).sort((a, b) => b[1] - a[1]);
  checks.push({ key: "filters_real", group: "Filters", label: "Filters on this sample", status: "pass",
    detail: `${r.passedAll} of ${r.afterDedupe} unique jobs fit. Dropped: ${reasons.map(([k, n]) => `${k} ${n}`).join(", ") || "none"}.` });

  // Easy Apply: every job from an Easy Apply-only rule must be marked Easy Apply.
  if (easyRuleId && ran.has("linkedin_jobs")) {
    const fromRule = jobs.filter((x) => x.job.ruleId === easyRuleId);
    const marked = fromRule.filter((x) => x.job.easyApply);
    checks.push({
      key: "easy_apply", group: "Easy Apply", label: "Easy Apply jobs marked", status: !fromRule.length ? "warn" : marked.length === fromRule.length ? "pass" : "fail",
      detail: fromRule.length ? `${marked.length} of ${fromRule.length} jobs from the Easy Apply-only rule are marked Easy Apply.` : "The Easy Apply-only rule found no jobs in this sample.",
      samples: fromRule.slice(0, 3).map((x) => sampleOf(x.job, x.job.easyApply ? "Easy Apply" : "not marked")),
    });
  }

  // Scoring.
  const top = r.scored[0];
  checks.push({
    key: "scoring", group: "Scoring", label: "Claude scores jobs against both tracks",
    status: !r.scoreAttempts ? "warn" : r.scored.length === r.scoreAttempts ? "pass" : r.scored.length ? "warn" : "fail",
    detail: !r.scoreAttempts ? "No job in the sample fit your filters, so nothing was scored." :
      `${r.scored.length} of ${r.scoreAttempts} scored.${top ? ` Best: ${top.job.title} at ${top.job.company}: FDE ${top.fdeScore}, AI Manager ${top.managerScore}. Matches: ${top.matchedSkills.slice(0, 3).join(", ")}. Gaps: ${top.missingSkills.slice(0, 2).join(", ") || "none"}.` : ""}${r.scoreErrors.samples.length ? ` Errors: ${r.scoreErrors.samples.join("; ")}` : ""}`,
  });

  // Referrals: matching works when sample companies or watched companies have contacts.
  const withContacts = jobs.filter((x) => contactsAt(x.job.company, connections).length);
  const companies = new Set(jobs.map((x) => x.job.company.toLowerCase()));
  const known = new Set(withContacts.map((x) => x.job.company.toLowerCase()));
  const oneEach = [...new Map(withContacts.map((x) => [x.job.company.toLowerCase(), x])).values()];
  checks.push({
    key: "referrals", group: "Referrals", label: "Referral matching",
    status: !connections.length ? "warn" : "pass",
    detail: !connections.length ? "No LinkedIn connections loaded. Upload Connections.csv in Settings." :
      `${connections.length.toLocaleString()} connections loaded. You know someone at ${known.size} of the ${companies.size} companies in this sample (${withContacts.length} of ${jobs.length} jobs).`,
    samples: oneEach.slice(0, 3).map((x) => sampleOf(x.job, `knows ${contactsAt(x.job.company, connections).slice(0, 2).map((c) => `${c.firstName} ${c.lastName}`).join(", ")}`)),
  });
  return checks;
}

export async function runTest(db: SupabaseClient, u: UserContext, groups: string[]) {
  const { data: req } = await db.from("test_runs").select("id").eq("user_id", u.userId).eq("status", "requested").order("requested_at", { ascending: false }).limit(1);
  let id = req?.[0]?.id as number | undefined;
  if (id) await db.from("test_runs").update({ status: "running", started_at: new Date().toISOString() }).eq("id", id);
  else id = (await db.from("test_runs").insert({ user_id: u.userId, sources: groups, status: "running", started_at: new Date().toISOString() }).select("id").single()).data?.id;
  try {
    const { data: recent } = await db.from("scan_runs").select("source_logs").eq("user_id", u.userId).order("started_at", { ascending: false }).limit(1);
    const healthy = new Set<string>(((recent?.[0]?.source_logs ?? []) as { source: string; target: string; ok: boolean; count: number }[])
      .filter((l) => l.ok && l.count > 0).map((l) => `${l.source}:${l.target}`));
    const rules = (u.settings.discoveryRules?.length ? u.settings.discoveryRules : DEFAULT_RULES).filter((r) => r.enabled && r.keywords.trim());
    const plain = rules.find((r) => !r.easyApplyOnly), easy = rules.find((r) => r.easyApplyOnly);
    const testRules = [plain, easy].filter((r): r is NonNullable<typeof r> => !!r)
      .map((r) => ({ ...r, maxResults: 5, postedWithinDays: Math.min(r.postedWithinDays, 3), sources: { linkedin: r.sources.linkedin, indeed: r.sources.indeed && !r.easyApplyOnly } }));
    const settings: SearchSettings = limitSources({ ...u.settings, discoveryRules: testRules, linkedinPostsPerScan: 10 }, groups);
    const ran = new Set(Object.entries(settings.sources).filter(([, on]) => on).map(([k]) => k as SourceName));
    const monthStart = new Date(); monthStart.setUTCDate(1); monthStart.setUTCHours(0, 0, 0, 0);
    const { data: monthRuns } = await db.from("scan_runs").select("apify_cost_usd").eq("user_id", u.userId).gte("started_at", monthStart.toISOString());
    const scorer = new Scorer({ resumes: u.resumes, tracks: u.settings.tracks, preferences: u.preferences, feedbackExamples: u.feedback });
    const result = await runScan({
      settings, watchlist: sampleWatchlist(u.watchlist, u.careerCache, healthy), connections: u.connections,
      seenIds: new Set(), knownIds: new Set(), backlog: [], scorer, forceSearch: true,
      apifySpentThisMonthUsd: (monthRuns ?? []).reduce((a, r) => a + Number(r.apify_cost_usd ?? 0), 0),
      careerCache: u.careerCache, careerExtractor: claudeExtractor(makeClaude()), maxCareerPagesByClaude: 1,
      apifyToken: process.env.APIFY_TOKEN, maxScoresPerScan: 3,
    });
    const checks = buildChecks(result, settings, ran, u.connections, easy ? `rule:${easy.id}` : undefined);
    const apify = process.env.APIFY_TOKEN ? await fetchApifyUsage(process.env.APIFY_TOKEN).catch(() => null) : null;
    checks.push({
      key: "apify_account", group: "Accounts", label: "Apify account",
      status: !process.env.APIFY_TOKEN ? "fail" : !apify ? "warn" : apify.limitUsd != null && apify.usedUsd != null && apify.limitUsd - apify.usedUsd < 1 ? "fail" : "pass",
      detail: !process.env.APIFY_TOKEN ? "APIFY_TOKEN is not set in GitHub secrets." : !apify ? "Could not read usage from Apify." :
        `$${apify.usedUsd ?? "?"} used of $${apify.limitUsd ?? "?"} this billing month.`,
    });
    const { data: mail } = await db.from("emails").select("received_at").eq("user_id", u.userId).order("received_at", { ascending: false }).limit(1);
    const lastMail = mail?.[0]?.received_at as string | undefined;
    const mailDays = lastMail ? (Date.now() - new Date(lastMail).getTime()) / 864e5 : Infinity;
    checks.push({ key: "inbox", group: "Accounts", label: "Gmail job mail arriving", status: mailDays < 3 ? "pass" : "warn",
      detail: lastMail ? `Last job email arrived ${mailDays < 1 ? "today" : `${Math.floor(mailDays)} days ago`}.` : "No job email has arrived yet. Check the Gmail connector on Applications & Inbox." });
    await db.from("test_runs").update({
      status: "done", finished_at: new Date().toISOString(), checks, apify_cost_usd: result.apifyCostUsd,
      llm_tokens: { ...scorer.usage, model: process.env.SCORER_MODEL || "claude-opus-5-5" }, apify_usage: apify,
    }).eq("id", id);
    console.log(`test run ${id}: ${checks.map((c) => `${c.status.toUpperCase()} ${c.label}`).join(" | ")}`);
    console.log(`Apify $${result.apifyCostUsd}, Claude ${scorer.usage.calls} calls`);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    await db.from("test_runs").update({ status: "failed", finished_at: new Date().toISOString(), error: msg }).eq("id", id);
    throw e;
  }
}
