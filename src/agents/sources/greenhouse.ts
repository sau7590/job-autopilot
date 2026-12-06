import type { Job, WatchCompany } from "@/lib/types";
import { getJson, stripHtml, looksRemote, remoteInText, type Fetcher } from "@/lib/http";

interface GhJob {
  id: number;
  title: string;
  absolute_url: string;
  updated_at?: string;
  first_published?: string;
  location?: { name?: string };
  content?: string;
}

/** Public Greenhouse job board API: no key, no scraping. */
export async function fetchGreenhouse(company: WatchCompany, fetcher?: Fetcher): Promise<Job[]> {
  const url = `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(company.slug)}/jobs?content=true`;
  const data = await getJson<{ jobs: GhJob[] }>(url, fetcher);
  return data.jobs.map((j) => {
    const location = j.location?.name ?? "";
    return {
      id: `greenhouse:${company.slug}:${j.id}`,
      source: "greenhouse",
      sourceId: String(j.id),
      title: j.title,
      company: company.name,
      location,
      remote: looksRemote(location, j.title) || remoteInText(stripHtml(j.content ?? "")),
      url: j.absolute_url,
      applyUrl: j.absolute_url,
      description: stripHtml(j.content ?? ""),
      postedAt: j.first_published ?? j.updated_at,
      ats: "greenhouse",
    } satisfies Job;
  });
}
