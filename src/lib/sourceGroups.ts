import type { SearchSettings, SourceName } from "@/lib/types";

/** A manual scan or test can be limited to some sources: linkedin, indeed, ats (company job boards and career sites), posts. */
export const SOURCE_GROUPS: Record<string, SourceName[]> = {
  linkedin: ["linkedin_jobs"], indeed: ["indeed"], posts: ["linkedin_posts"],
  ats: ["greenhouse", "lever", "ashby", "workday", "smartrecruiters", "career_pages"],
  boards: ["greenhouse", "lever", "ashby", "workday", "smartrecruiters"], sites: ["career_pages"],
};

/** The ways of finding jobs a person can run one at a time from Command Center, in run order. */
export const SCAN_CHOICES = [
  { group: "boards", label: "Company job boards", detail: "Greenhouse, Lever, Ashby, Workday and SmartRecruiters feeds of your watchlist", cost: "free" },
  { group: "sites", label: "Company career sites", detail: "Careers pages of watchlist companies with no job board feed", cost: "free (Claude reads a few changed pages)" },
  { group: "linkedin", label: "LinkedIn job searches", detail: "Your discovery rules on LinkedIn", cost: "Apify, about $0.002 a job" },
  { group: "indeed", label: "Indeed searches", detail: "Your discovery rules on Indeed", cost: "Apify, about $0.10 per 1,000 jobs" },
  { group: "posts", label: "LinkedIn hiring posts", detail: "Posts by your connections and public posts", cost: "Apify, about $0.20 a scan" },
] as const;

export function limitSources(s: SearchSettings, groups: string[]): SearchSettings {
  if (!groups.length) return s;
  const allowed = new Set(groups.flatMap((g) => SOURCE_GROUPS[g] ?? []));
  return { ...s, sources: Object.fromEntries(Object.entries(s.sources).map(([k, v]) => [k, v && allowed.has(k as SourceName)])) as SearchSettings["sources"] };
}
