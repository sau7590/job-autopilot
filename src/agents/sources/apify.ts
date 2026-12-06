import type { Job, SearchSettings } from "@/lib/types";
import { looksRemote, stripHtml, type Fetcher } from "@/lib/http";

/**
 * Apify actors used by the app. Store actors change their output fields over time,
 * so mappers read several candidate keys. Each actor is swappable from settings.
 */
export const APIFY_ACTORS = {
  linkedinJobs: "curious_coder~linkedin-jobs-scraper",
  linkedinPosts: "harvestapi~linkedin-post-search",
  careerPages: "conserving_celerytop~live-career-page-jobs-api",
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
  if (!start.ok) throw new Error(`Apify ${actor} failed to start: ${start.status}`);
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

/** Dallas-Fort Worth suburbs: one metro search with a radius covers them all. */
const DFW = /^(dallas|plano|irving|frisco|fort worth|richardson|addison|westlake|las colinas|arlington|carrollton|allen|mckinney|grapevine|southlake|coppell|denton)\b/i;

/**
 * LinkedIn job searches: every target title in the Dallas-Fort Worth area (50-mile radius), in any other place you listed,
 * and as remote across the country. Looks back a few hours more than the gap between runs, so nothing falls between them.
 */
export function linkedinJobsInput(settings: SearchSettings, maxResults = settings.linkedinJobsMaxResults || 150) {
  const lookbackSecs = Math.round((settings.linkedinPostedWithinHours || (settings.linkedinJobsEveryHours || 24) + 4) * 3600);
  const easy = settings.linkedinEasyApplyOnly ? "&f_AL=true" : "";
  const titles = [...new Set(settings.tracks.flatMap((t) => t.titles))];
  const places = new Set<string>();
  for (const l of settings.locations) places.add(DFW.test(l.trim()) ? "Dallas-Fort Worth Metroplex" : l.trim());
  const urls: string[] = [];
  const base = (title: string, loc: string) =>
    `https://www.linkedin.com/jobs/search/?keywords=${encodeURIComponent(title)}&location=${encodeURIComponent(loc)}&f_TPR=r${lookbackSecs}${easy}`;
  for (const title of titles) {
    for (const loc of places) urls.push(`${base(title, loc)}${loc === "Dallas-Fort Worth Metroplex" ? "&distance=50" : ""}`);
    if (settings.allowRemote) urls.push(`${base(title, settings.remoteCountry)}&f_WT=2`);
  }
  // Split the result cap across the searches, so one run costs at most about maxResults x $0.002.
  const perSearch = Math.max(1, Math.min(25, Math.floor(maxResults / Math.max(1, urls.length))));
  return { urls, scrapeCompany: false, limitPerSource: perSearch };
}

export function mapLinkedinJob(item: Item): Job | null {
  const id = pick(item, "id", "jobId", "job_id");
  const title = pick(item, "title", "jobTitle");
  const company = pick(item, "companyName", "company.name", "company");
  const url = pick(item, "link", "jobUrl", "url");
  if (!id || !title || !company || !url) return null;
  const location = pick(item, "location", "formattedLocation") ?? "";
  const workType = pick(item, "workplaceType", "workType", "workRemoteAllowed") ?? "";
  const description = stripHtml(pick(item, "descriptionText", "descriptionHtml", "description") ?? "");
  const applyUrl = pick(item, "applyUrl", "applyMethod.companyApplyUrl", "externalApplyUrl");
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
    ats: applyUrl ? "other" : "linkedin",
    easyApply: !applyUrl,
  };
}

/** Public "hiring" posts, read without login, as leads. */
/**
 * Public LinkedIn post search. With authorUrls the actor only returns posts by those people, so the
 * orchestrator runs it twice: once open to everyone (the user's searches) and once limited to their connections.
 */
export function linkedinPostsInput(settings: SearchSettings, authorUrls: string[] = []) {
  const custom = (settings.linkedinPostQueries ?? []).map((q) => q.trim()).filter(Boolean);
  const roles = [...new Set(settings.tracks.flatMap((t) => t.titles))].slice(0, 8);
  return {
    searchQueries: authorUrls.length ? ["hiring"] : custom.length ? custom : roles.map((r) => `hiring "${r}"`),
    postedLimit: "24h",
    sortBy: "date",
    maxPosts: authorUrls.length ? 100 : 200,
    ...(authorUrls.length ? { authorUrls } : {}),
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
