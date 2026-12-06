import type { Job, SearchSettings, WatchCompany } from "@/lib/types";
import { looksRemote, remoteInText, stripHtml, type Fetcher } from "@/lib/http";
import { titleReason } from "@/agents/filter";

/**
 * Workday career sites, read through the same public JSON the site's own search page uses. Free, no key.
 * The watchlist slug is the site address without https, e.g. "adobe.wd5.myworkdayjobs.com/external_experienced".
 */
export function parseWorkdaySlug(slug: string): { host: string; tenant: string; site: string } | null {
  const m = slug.replace(/^https?:\/\//, "").match(/^(([\w-]+)\.wd\d+\.myworkdayjobs\.com)\/(?:[a-z]{2}-[A-Z]{2}\/)?([\w-]+)/);
  return m ? { host: m[1], tenant: m[2], site: m[3] } : null;
}

/** "Posted Today", "Posted Yesterday", "Posted 3 Days Ago", "Posted 30+ Days Ago" -> ISO date. */
export function workdayPostedOn(text: string | undefined, now = new Date()): string | undefined {
  if (!text) return undefined;
  const t = text.toLowerCase();
  const days = t.includes("today") ? 0 : t.includes("yesterday") ? 1 : Number(t.match(/(\d+)\+?\s*days?/)?.[1] ?? NaN);
  return Number.isFinite(days) ? new Date(now.getTime() - days * 864e5).toISOString() : undefined;
}

const SEARCHES = ["forward deployed", "artificial intelligence", "machine learning", "generative AI", "AI", "data science", "LLM"];

interface WdPosting { title: string; externalPath: string; locationsText?: string; postedOn?: string; remoteType?: string }

export async function fetchWorkday(company: WatchCompany, fetcher: Fetcher = fetch, settings?: SearchSettings, maxDetails = 40): Promise<Job[]> {
  const site = parseWorkdaySlug(company.slug);
  if (!site) throw new Error(`Workday address should look like tenant.wd5.myworkdayjobs.com/site, got "${company.slug}"`);
  const base = `https://${site.host}/wday/cxs/${site.tenant}/${site.site}`;
  const found = new Map<string, WdPosting>();
  // Workday search pages hold 20 jobs each; a few AI searches cover the relevant roles without reading thousands of jobs.
  for (const searchText of SEARCHES) {
    for (let offset = 0; offset < 60; offset += 20) {
      const res = await fetcher(`${base}/jobs`, {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify({ appliedFacets: {}, limit: 20, offset, searchText }),
      });
      if (!res.ok) throw new Error(`Workday ${site.host}/${site.site} failed: ${res.status}`);
      const data = (await res.json()) as { total?: number; jobPostings?: WdPosting[] };
      for (const p of data.jobPostings ?? []) if (p.externalPath && p.title) found.set(p.externalPath, p);
      if ((data.jobPostings?.length ?? 0) < 20 || offset + 20 >= (data.total ?? 0)) break;
    }
  }
  const jobs: Job[] = [...found.values()].map((p) => ({
    id: `workday:${site.tenant}:${p.externalPath.split("/").pop()}`,
    source: "workday" as const,
    sourceId: p.externalPath,
    title: p.title,
    company: company.name,
    location: p.locationsText ?? "",
    remote: /remote/i.test(p.remoteType ?? "") || looksRemote(p.locationsText, p.title),
    url: `https://${site.host}/en-US/${site.site}${p.externalPath}`,
    applyUrl: `https://${site.host}/en-US/${site.site}${p.externalPath}/apply`,
    description: "",
    postedAt: workdayPostedOn(p.postedOn),
    ats: "workday",
  }));
  // Full descriptions only for titles that fit your roles (one request each).
  const wanted = jobs.filter((j) => !settings || !titleReason(j, settings)).slice(0, maxDetails);
  for (const j of wanted) {
    try {
      const res = await fetcher(`${base}${j.sourceId}`, { headers: { accept: "application/json" } });
      if (!res.ok) continue;
      const info = ((await res.json()) as { jobPostingInfo?: { jobDescription?: string; location?: string; remoteType?: string; startDate?: string } }).jobPostingInfo;
      j.description = stripHtml(info?.jobDescription ?? "");
      j.remote ||= /remote/i.test(info?.remoteType ?? "") || remoteInText(j.description);
      if (info?.startDate) j.postedAt = info.startDate;
    } catch { /* keep the listing without a description */ }
  }
  return jobs;
}
