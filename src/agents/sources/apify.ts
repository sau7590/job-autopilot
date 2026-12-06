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
): Promise<Item[]> {
  const auth = { authorization: `Bearer ${token}` };
  const start = await fetcher(`https://api.apify.com/v2/acts/${actor}/runs?timeout=${timeoutSecs}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...auth },
    body: JSON.stringify(input),
  });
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
  return (await items.json()) as Item[];
}

interface ApifyRun { id: string; status: string; defaultDatasetId: string }

/** Builds LinkedIn job search inputs: one search per title x location (remote counts as a location). */
export function linkedinJobsInput(settings: SearchSettings, perSearch = 50) {
  const titles = [...new Set(settings.tracks.flatMap((t) => t.titles))];
  const locations = [...settings.locations, ...(settings.allowRemote ? [settings.remoteCountry] : [])];
  const urls: string[] = [];
  for (const title of titles) {
    for (const loc of locations) {
      const remote = loc === settings.remoteCountry ? "&f_WT=2" : "";
      urls.push(
        `https://www.linkedin.com/jobs/search/?keywords=${encodeURIComponent(title)}&location=${encodeURIComponent(loc)}&f_TPR=r86400${remote}`,
      );
    }
  }
  return { urls, scrapeCompany: false, count: perSearch };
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
export function linkedinPostsInput(settings: SearchSettings, authorUrls: string[] = []) {
  const roles = [...new Set(settings.tracks.flatMap((t) => t.titles))].slice(0, 8);
  return {
    searchQueries: roles.map((r) => `hiring "${r}"`),
    postedLimit: "24h",
    sortBy: "date",
    maxPosts: 100,
    ...(authorUrls.length ? { authorUrls } : {}),
  };
}

export function mapLinkedinPost(item: Item): Job | null {
  const id = pick(item, "id", "urn", "postId");
  const text = pick(item, "content", "text", "commentary");
  const url = pick(item, "linkedinUrl", "url", "postUrl");
  if (!id || !text || !url) return null;
  if (!/\bhiring\b|\bjoin (our|my) team\b|\bopen role/i.test(text)) return null;
  const author = pick(item, "author.name", "authorName") ?? "LinkedIn post";
  const company = pick(item, "author.info", "author.position", "authorHeadline") ?? author;
  return {
    id: `linkedin_posts:${id}`,
    source: "linkedin_posts",
    sourceId: id,
    title: `Hiring post by ${author}`,
    company,
    location: "",
    remote: looksRemote(text),
    url,
    description: text,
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
