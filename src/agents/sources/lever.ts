import type { Job, WatchCompany } from "@/lib/types";
import { getJson, looksRemote, remoteInText, type Fetcher } from "@/lib/http";

interface LeverPosting {
  id: string;
  text: string;
  hostedUrl: string;
  applyUrl?: string;
  createdAt?: number;
  workplaceType?: string;
  descriptionPlain?: string;
  additionalPlain?: string;
  categories?: { location?: string; commitment?: string; team?: string; allLocations?: string[] };
  salaryRange?: { min?: number; max?: number; interval?: string };
}

/** Public Lever postings API. */
export async function fetchLever(company: WatchCompany, fetcher?: Fetcher): Promise<Job[]> {
  const url = `https://api.lever.co/v0/postings/${encodeURIComponent(company.slug)}?mode=json`;
  const data = await getJson<LeverPosting[]>(url, fetcher);
  return data.map((p) => {
    const location = p.categories?.location ?? p.categories?.allLocations?.join("; ") ?? "";
    const yearly = p.salaryRange?.interval?.includes("year") ?? true;
    return {
      id: `lever:${company.slug}:${p.id}`,
      source: "lever",
      sourceId: p.id,
      title: p.text,
      company: company.name,
      location,
      remote: p.workplaceType === "remote" || looksRemote(location) || remoteInText(p.descriptionPlain),
      url: p.hostedUrl,
      applyUrl: p.applyUrl ?? p.hostedUrl,
      description: [p.descriptionPlain, p.additionalPlain].filter(Boolean).join("\n"),
      postedAt: p.createdAt ? new Date(p.createdAt).toISOString() : undefined,
      employmentType: p.categories?.commitment,
      salaryMin: yearly ? p.salaryRange?.min : undefined,
      salaryMax: yearly ? p.salaryRange?.max : undefined,
      ats: "lever",
    } satisfies Job;
  });
}
