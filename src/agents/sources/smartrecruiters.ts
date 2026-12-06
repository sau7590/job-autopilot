import type { Job, SearchSettings, WatchCompany } from "@/lib/types";
import { getJson, remoteInText, stripHtml, type Fetcher } from "@/lib/http";
import { titleReason } from "@/agents/filter";

/** SmartRecruiters public postings API: free, no key. The slug is the company id from careers.smartrecruiters.com/<id>. */
interface SrPosting {
  id: string; name: string; releasedDate?: string; ref?: string;
  location?: { city?: string; region?: string; country?: string; remote?: boolean; fullLocation?: string };
}

export async function fetchSmartRecruiters(company: WatchCompany, fetcher: Fetcher = fetch, settings?: SearchSettings, maxDetails = 40): Promise<Job[]> {
  const postings: SrPosting[] = [];
  for (let offset = 0; offset < 1000; offset += 100) {
    const data = await getJson<{ content?: SrPosting[]; totalFound?: number }>(
      `https://api.smartrecruiters.com/v1/companies/${encodeURIComponent(company.slug)}/postings?limit=100&offset=${offset}`, fetcher);
    postings.push(...(data.content ?? []));
    if ((data.content?.length ?? 0) < 100 || postings.length >= (data.totalFound ?? 0)) break;
  }
  const jobs: Job[] = postings.map((p) => {
    const loc = p.location;
    const location = loc?.fullLocation ?? [loc?.city, loc?.region, loc?.country?.toUpperCase()].filter(Boolean).join(", ");
    return {
      id: `smartrecruiters:${company.slug}:${p.id}`, source: "smartrecruiters" as const, sourceId: p.id, title: p.name, company: company.name,
      location, remote: !!loc?.remote, url: `https://jobs.smartrecruiters.com/${company.slug}/${p.id}`,
      applyUrl: `https://jobs.smartrecruiters.com/${company.slug}/${p.id}`, description: "", postedAt: p.releasedDate, ats: "smartrecruiters",
    };
  });
  const wanted = jobs.filter((j) => !settings || !titleReason(j, settings)).slice(0, maxDetails);
  for (const j of wanted) {
    try {
      const d = await getJson<{ jobAd?: { sections?: Record<string, { text?: string }> } }>(
        `https://api.smartrecruiters.com/v1/companies/${encodeURIComponent(company.slug)}/postings/${j.sourceId}`, fetcher);
      j.description = stripHtml(Object.values(d.jobAd?.sections ?? {}).map((x) => x.text ?? "").join("\n"));
      j.remote ||= remoteInText(j.description);
    } catch { /* keep the listing without a description */ }
  }
  return jobs;
}
