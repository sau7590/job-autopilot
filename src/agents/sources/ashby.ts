import type { Job, WatchCompany } from "@/lib/types";
import { getJson, looksRemote, remoteInText, type Fetcher } from "@/lib/http";

interface AshbyJob {
  id: string;
  title: string;
  location?: string;
  secondaryLocations?: { location?: string }[];
  isRemote?: boolean;
  workplaceType?: string;
  jobUrl: string;
  applyUrl?: string;
  publishedAt?: string;
  descriptionPlain?: string;
  isListed?: boolean;
  employmentType?: string;
  compensation?: {
    summaryComponents?: { compensationType?: string; interval?: string; minValue?: number; maxValue?: number }[];
  };
}

/** Public Ashby job board API. */
export async function fetchAshby(company: WatchCompany, fetcher?: Fetcher): Promise<Job[]> {
  const url = `https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(company.slug)}?includeCompensation=true`;
  const data = await getJson<{ jobs: AshbyJob[] }>(url, fetcher);
  return data.jobs
    .filter((j) => j.isListed !== false)
    .map((j) => {
      const locs = [j.location, ...(j.secondaryLocations ?? []).map((s) => s.location)].filter(Boolean) as string[];
      const salary = j.compensation?.summaryComponents?.find(
        (c) => c.compensationType === "Salary" && (c.interval ?? "").includes("YEAR"),
      );
      return {
        id: `ashby:${company.slug}:${j.id}`,
        source: "ashby",
        sourceId: j.id,
        title: j.title,
        company: company.name,
        location: locs.join("; "),
        remote: j.isRemote === true || j.workplaceType === "Remote" || looksRemote(...locs) || remoteInText(j.descriptionPlain),
        url: j.jobUrl,
        applyUrl: j.applyUrl ?? j.jobUrl,
        description: j.descriptionPlain ?? "",
        postedAt: j.publishedAt,
        employmentType: j.employmentType,
        salaryMin: salary?.minValue,
        salaryMax: salary?.maxValue,
        ats: "ashby",
      } satisfies Job;
    });
}
