import type { DiscoveryRule, Job, SearchSettings } from "@/lib/types";
import { looksRemote, stripHtml, type Fetcher } from "@/lib/http";
import { linkedinSearches } from "@/lib/linkedinSearch";

/**
 * Apify actors used by the app. Store actors change their output fields over time,
 * so mappers read several candidate keys. Each actor is swappable from settings.
 */
export const APIFY_ACTORS = {
  linkedinJobs: "curious_coder~linkedin-jobs-scraper",
  linkedinPosts: "harvestapi~linkedin-post-search",
  careerPages: "conserving_celerytop~live-career-page-jobs-api",
  /** About $0.10 per 1,000 jobs plus $0.001 a run. */
  indeedJobs: "valig~indeed-jobs-scraper",
} as const;

type Item = Record<string, unknown>;

export function pick(item: Item, ...keys: string[]): string | undefined {
  for (const k of keys) {
    const parts = k.split(".");
    let v: unknown = item;
    for (const p of parts) v = v && typeof v === "object" ? (v as Item)[p] : undefined;
    if (typeof v === "string" && v.trim()) return v.trim();
    if (typeof v === "number") return String(v);
  }
  return undefined;
}

/** Apify refused to start a run because the account is out of credit or over its plan limit. */
export class ApifyCreditError extends Error {
  constructor(status: number) {
    super(`Apify is out of credit or over its plan limit (HTTP ${status}). Apify sources are skipped until credit is added; the free sources still run.`);
  }
}

/**
 * Starts an Actor run, waits for it to finish, and returns its dataset items.
 * Uses the async run API (not run-sync), because run-sync gives up with a 408 after 300 seconds.
 */
export async function runActor(
  actor: string,
  input: unknown,
  token: string,
  fetcher: Fetcher = fetch,
  timeoutSecs = 240,
  pollMs = 10_000,
  onCost?: (usd: number, items: number) => void,
): Promise<Item[]> {
  const auth = { authorization: `Bearer ${token}` };
  const start = await fetcher(`https://api.apify.com/v2/acts/${actor}/runs?timeout=${timeoutSecs}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...auth },
    body: JSON.stringify(input),
  });
  if (start.status === 402 || start.status === 403) throw new ApifyCreditError(start.status);
  if (!start.ok) {
    const why = await start.text().then((t) => { try { return (JSON.parse(t) as { error?: { message?: string } }).error?.message ?? t; } catch { return t; } }).catch(() => "");
    throw new Error(`Apify ${actor} failed to start: ${start.status}${why ? ` (${why.slice(0, 200)})` : ""}`);
  }
  let run = ((await start.json()) as { data: ApifyRun }).data;
  const deadline = Date.now() + (timeoutSecs + 60) * 1000;
  while (!["SUCCEEDED", "FAILED", "ABORTED", "TIMED-OUT"].includes(run.status)) {
    if (Date.now() > deadline) throw new Error(`Apify ${actor} still ${run.status} after ${timeoutSecs}s`);
    await new Promise((r) => setTimeout(r, pollMs));
    const res = await fetcher(`https://api.apify.com/v2/actor-runs/${run.id}`, { headers: auth });
    if (!res.ok) throw new Error(`Apify ${actor} status check failed: ${res.status}`);
    run = ((await res.json()) as { data: ApifyRun }).data;
  }
  // A run that timed out still keeps what it collected, so use it; only a hard failure is an error.
  if (run.status === "FAILED" || run.status === "ABORTED") throw new Error(`Apify ${actor} run ${run.status.toLowerCase()}`);
  const items = await fetcher(`https://api.apify.com/v2/datasets/${run.defaultDatasetId}/items?clean=true&format=json`, { headers: auth });
  if (!items.ok) throw new Error(`Apify ${actor} results failed: ${items.status}`);
  const out = (await items.json()) as Item[];
  // Apify reports what the run cost; if it doesn't, estimate at the LinkedIn jobs price ($0.002 per result).
  onCost?.(typeof run.usageTotalUsd === "number" ? run.usageTotalUsd : out.length * 0.002, out.length);
  return out;
}

interface ApifyRun { id: string; status: string; defaultDatasetId: string; usageTotalUsd?: number }

/**
 * LinkedIn job searches: every target title in the Dallas-Fort Worth area (50-mile radius), in any other place you listed,
 * and as remote across the country. Looks back a few hours more than the gap between runs, so nothing falls between them.
 */
export function linkedinJobsInput(settings: SearchSettings, maxResults = settings.linkedinJobsMaxResults || 150) {
  const urls = linkedinSearches(settings).map((x) => x.url);
  // Split the result cap across the searches, so one run costs at most about maxResults x $0.002.
  const perSearch = Math.max(1, Math.min(25, Math.floor(maxResults / Math.max(1, urls.length))));
  return { urls, scrapeCompany: false, limitPerSource: perSearch };
}

/** The LinkedIn search for one discovery rule, looking back `hours`. Remote rules search the whole US with the remote filter. */
export function linkedinRuleUrl(rule: DiscoveryRule, hours: number): string {
  const p = new URLSearchParams({ keywords: rule.keywords.trim() });
  if (rule.place === "remote_us") { p.set("location", "United States"); p.set("f_WT", "2"); }
  else if (rule.place === "dfw") { p.set("location", "Dallas-Fort Worth Metroplex"); p.set("distance", "50"); }
  else if (rule.place.trim()) p.set("location", rule.place.trim());
  p.set("f_TPR", `r${Math.round(Math.max(1, hours) * 3600)}`);
  p.set("f_JT", "F");
  if (rule.easyApplyOnly) p.set("f_AL", "true");
  return `https://www.linkedin.com/jobs/search/?${p.toString().replace(/\+/g, "%20")}`;
}

/** Plain words for a rule's place. */
export function placeLabel(place: string): string {
  return place === "remote_us" ? "Remote, United States" : place === "dfw" ? "Dallas-Fort Worth (50 mi)" : place || "Anywhere";
}

/** Indeed search for one discovery rule. Indeed only offers 1, 3, 7 or 14 days. */
export function indeedInput(rule: DiscoveryRule, days: number) {
  const window = [1, 3, 7, 14].find((d) => d >= Math.min(14, Math.max(1, Math.ceil(days)))) ?? 14;
  const location = rule.place === "remote_us" ? "remote" : rule.place === "dfw" ? "Dallas, TX" : rule.place.trim();
  return { country: "us", title: rule.keywords.trim(), ...(location ? { location } : {}), limit: Math.min(100, rule.maxResults * 4), datePosted: String(window) };
}

/** A date as ISO text, from ISO text, epoch seconds or milliseconds, or "3 days ago" / "Just posted" / "30+ days ago". */
export function isoDate(v: string | undefined, now = new Date()): string | undefined {
  if (!v) return undefined;
  if (/^\d{10}$/.test(v)) return new Date(Number(v) * 1000).toISOString();
  if (/^\d{13}$/.test(v)) return new Date(Number(v)).toISOString();
  if (/just posted|today|hours? ago|minutes? ago/i.test(v)) return now.toISOString();
  const ago = v.match(/(\d+)\+?\s*days?\s*ago/i);
  if (ago) return new Date(now.getTime() - Number(ago[1]) * 864e5).toISOString();
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? undefined : d.toISOString();
}

/** Text of a field that may be a string, a number, a list of strings, or a list of { label | name | text }. */
function labels(item: Item, ...keys: string[]): string | undefined {
  for (const k of keys) {
    let v: unknown = item;
    for (const p of k.split(".")) v = v && typeof v === "object" ? (v as Item)[p] : undefined;
    if (Array.isArray(v)) {
      const out = v.map((x) => (typeof x === "string" ? x : x && typeof x === "object" ? pick(x as Item, "label", "name", "text", "value") : undefined)).filter(Boolean);
      if (out.length) return out.join(", ");
    } else if (v && typeof v === "object") {
      const keysOf = Object.keys(v as Item);
      if (keysOf.length && keysOf.every((x) => typeof (v as Item)[x] === "string")) return Object.values(v as Item).join(", ");
    } else if (typeof v === "string" && v.trim()) return v.trim();
  }
  return undefined;
}

/**
 * One Indeed result. The scraper's field names are read defensively. The id is Indeed's job key, the same one
 * job-alert emails carry, so a job seen in both is stored once.
 */
export function mapIndeedJob(item: Item, ruleId?: string): Job | null {
  const key = pick(item, "jobKey", "jobkey", "key", "jk", "id");
  const title = pick(item, "title", "jobTitle", "displayTitle");
  const company = pick(item, "employer.name", "companyName", "company.name", "company", "employer");
  if (!key || !title || !company) return null;
  const city = pick(item, "location.city"), state = pick(item, "location.admin1Code", "location.state", "location.admin1");
  const location = pick(item, "location.formatted.long", "location.formattedAddressLong", "location.formattedAddressShort", "formattedLocation", "jobLocation")
    ?? ([city, state].filter(Boolean).join(", ") || (typeof item.location === "string" ? (item.location as string) : ""));
  const description = stripHtml(pick(item, "description.text", "description.html", "descriptionText", "descriptionHtml", "description", "snippet") ?? "");
  const remoteText = labels(item, "remoteWorkModel.type", "remoteWorkModel", "workplaceType", "remote") ?? "";
  const types = labels(item, "jobTypes", "jobType", "attributes.jobTypes", "employmentType");
  const salary = (item.baseSalary ?? item.salary) as Item | undefined;
  const yearly = salary && /year/i.test(String(salary.unitOfWork ?? salary.unit ?? salary.period ?? ""));
  const num = (k: string) => (salary && typeof salary[k] === "number" ? (salary[k] as number) : undefined);
  const url = pick(item, "url", "jobUrl", "link", "viewJobLink") ?? `https://www.indeed.com/viewjob?jk=${key}`;
  return {
    id: `indeed:${key}`,
    source: "indeed",
    sourceId: key,
    title,
    company,
    location,
    remote: /remote/i.test(remoteText) || /^remote$/i.test(location.trim()) || looksRemote(location, title),
    url: /^https?:/.test(url) ? url : `https://www.indeed.com/viewjob?jk=${key}`,
    applyUrl: pick(item, "applyUrl", "thirdPartyApplyUrl", "employer.applyUrl"),
    description,
    postedAt: isoDate(pick(item, "datePublished", "datePosted", "pubDate", "postedAt", "date", "dateOnIndeed")),
    employmentType: types,
    salaryMin: yearly ? num("min") ?? num("minValue") : undefined,
    salaryMax: yearly ? num("max") ?? num("maxValue") : undefined,
    ...(ruleId ? { ruleId } : {}),
  };
}

export function mapLinkedinJob(item: Item, ruleId?: string): Job | null {
  const id = pick(item, "id", "jobId", "job_id");
  const title = pick(item, "title", "jobTitle");
  const company = pick(item, "companyName", "company.name", "company");
  const url = pick(item, "link", "jobUrl", "url");
  if (!id || !title || !company || !url) return null;
  const location = pick(item, "location", "formattedLocation") ?? "";
  const workType = pick(item, "workplaceType", "workType", "workRemoteAllowed") ?? "";
  const description = stripHtml(pick(item, "descriptionText", "descriptionHtml", "description") ?? "");
  const applyUrl = pick(item, "applyUrl", "applyMethod.companyApplyUrl", "externalApplyUrl");
  // This actor leaves applyUrl empty for most jobs, so a missing link proves nothing. Only an Easy Apply-filtered
  // search (f_AL=true in the search URL) says Easy Apply; a company link says it isn't.
  const fromEasySearch = /[?&]f_AL=true\b/.test(pick(item, "inputUrl") ?? "");
  const easyApplySource = applyUrl ? "search_external_link" as const : fromEasySearch ? "search_filter" as const : undefined;
  return {
    id: `linkedin_jobs:${id}`,
    source: "linkedin_jobs",
    sourceId: id,
    title,
    company,
    location,
    remote: /remote|true/i.test(workType) || looksRemote(location, title),
    url,
    applyUrl: applyUrl ?? url,
    description,
    postedAt: pick(item, "postedAt", "listedAt", "publishedAt"),
    employmentType: pick(item, "employmentType", "jobType", "contractType"),
    ...(typeof ruleId === "string" ? { ruleId } : {}),
    ats: applyUrl ? "other" : "linkedin",
    ...(easyApplySource ? { easyApply: !applyUrl, easyApplySource } : {}),
  };
}

/** Public "hiring" posts, read without login, as leads. */
/**
 * Public LinkedIn post search. With authorUrls the actor only returns posts by those people, so the
 * orchestrator runs it twice: once open to everyone (the user's searches) and once limited to their connections.
 */
/** Most posts one scan reads in total (public and connections), about $0.002 each. */
export const POSTS_PER_SCAN = 100;
/** harvestapi~linkedin-post-search rejects more than 10 authorUrls in one run. */
export const POST_AUTHORS_PER_RUN = 10;

/**
 * maxPosts is per search query, so the scan's post budget is split across the queries (at most 4 public queries,
 * one "hiring" query for connections; the actor takes at most 10 authors per run, so the orchestrator splits connections into runs of 10).
 */
export function linkedinPostsInput(settings: SearchSettings, authorUrls: string[] = [], maxTotal = POSTS_PER_SCAN) {
  const custom = (settings.linkedinPostQueries ?? []).map((q) => q.trim()).filter(Boolean);
  const roles = [...new Set(settings.tracks.flatMap((t) => t.titles))].slice(0, 4);
  const queries = authorUrls.length ? ["hiring"] : (custom.length ? custom : roles.map((r) => `hiring "${r}"`)).slice(0, 4);
  return {
    searchQueries: queries,
    postedLimit: "24h",
    sortBy: "date",
    maxPosts: Math.max(5, Math.floor(maxTotal / queries.length)),
    ...(authorUrls.length ? { authorUrls: authorUrls.slice(0, POST_AUTHORS_PER_RUN) } : {}),
  };
}

const HIRING = /\bhiring\b|\bjoin (our|my) team\b|\bopen (role|position)s?\b|\bwe(?:'|’)re looking for\b|\blooking to hire\b/i;

/** Best guess at the role a hiring post is about, e.g. "Senior, Principal, and Senior Principal FDEs". */
export function postRoleHint(text: string): string | null {
  const flat = text.replace(/\s+/g, " ");
  const m = flat.match(/\b(?:hiring|looking for|looking to hire)\s+(?:for\s+)?(?:an?\s+|our\s+(?:next|first)\s+|multiple\s+|several\s+)?([A-Z][\w/&+\-]*(?:[ ,]+(?:and\s+|&\s+)?[A-Z][\w/&+\-]*){0,7})/);
  if (m) return m[1].replace(/[ ,]+$/, "").slice(0, 90);
  const known = flat.match(/\b(forward deployed engineer\w*|FDEs?|AI engineering manager|head of AI|machine learning manager|AI lead|applied AI engineer|staff AI engineer|ML engineer|AI architect)\b/i);
  return known ? known[1] : null;
}

/** The hiring company named in a post ("team at Atlassian", "#Atlassian"), or null. */
export function postCompanyHint(text: string): string | null {
  const at = text.match(/\b(?:team|role|roles|positions?|us)\s+at\s+([A-Z][A-Za-z0-9&.\-]+(?:\s[A-Z][A-Za-z0-9&.\-]+)?)/);
  if (at) return at[1].replace(/[.,]$/, "");
  const join = text.match(/\bjoin\s+([A-Z][A-Za-z0-9&.\-]+(?:\s[A-Z][A-Za-z0-9&.\-]+)?)/);
  if (join && !/^(Our|My|Us|The|A)$/i.test(join[1])) return join[1];
  const tag = text.match(/#([A-Z][A-Za-z0-9]{2,})/);
  return tag && !/^(Hiring|AI|ML|Jobs|Remote|Tech)/i.test(tag[1]) ? tag[1] : null;
}

export function mapLinkedinPost(item: Item): Job | null {
  const id = pick(item, "id", "urn", "postId");
  const text = pick(item, "content", "text", "commentary");
  const url = pick(item, "linkedinUrl", "url", "postUrl");
  if (!id || !text || !url) return null;
  if (!HIRING.test(text)) return null;
  const author = pick(item, "author.name", "authorName") ?? "LinkedIn post";
  const headline = pick(item, "author.info", "author.position", "authorHeadline");
  const role = postRoleHint(text);
  const company = postCompanyHint(text) ?? headline?.split(/ at | @ |\|/i)[1]?.trim() ?? headline ?? author;
  const link = pick(item, "article.link", "article.url", "linkUrl", "link");
  return {
    id: `linkedin_posts:${id}`,
    source: "linkedin_posts",
    sourceId: id,
    title: role ? `${role} (hiring post by ${author})` : `Hiring post by ${author}`,
    company,
    location: "",
    remote: looksRemote(text),
    url,
    applyUrl: link && /^https?:/.test(link) ? link : undefined,
    description: `Posted by ${author}${headline ? ` (${headline})` : ""}.\n\n${text}`,
    postedAt: pick(item, "postedAt.date", "postedAt", "createdAt"),
    ats: "linkedin",
  };
}

/** Company career pages on Workday and other ATSs, resolved from the company domain. */
export function careerPagesInput(domains: string[], settings: SearchSettings) {
  const titles = [...new Set(settings.tracks.flatMap((t) => t.titles))];
  return {
    companies: domains,
    onlyNewJobs: true,
    monitorName: "job-autopilot",
    includeDescription: true,
    titleIncludes: [...new Set(titles.flatMap((t) => t.split(" ")).filter((w) => w.length > 2)), "AI", "ML"],
    maxJobsPerCompany: 200,
  };
}

export function mapCareerPageJob(item: Item): Job | null {
  const url = pick(item, "url", "jobUrl", "applyUrl", "absoluteUrl");
  const title = pick(item, "title", "jobTitle", "name");
  const company = pick(item, "companyName", "company", "company.name");
  if (!url || !title || !company) return null;
  const id = pick(item, "id", "jobId") ?? url;
  const location = pick(item, "location", "locations", "locationName") ?? "";
  return {
    id: `career_pages:${id}`,
    source: "career_pages",
    sourceId: id,
    title,
    company,
    location,
    remote: /true/i.test(pick(item, "isRemote", "remote") ?? "") || looksRemote(location),
    url,
    applyUrl: pick(item, "applyUrl") ?? url,
    description: stripHtml(pick(item, "description", "descriptionText", "descriptionHtml") ?? ""),
    postedAt: pick(item, "postedAt", "publishedAt", "datePosted", "updatedAt"),
    ats: /workday/i.test(url) ? "workday" : "other",
  };
}
