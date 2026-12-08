import type { SearchSettings, SourceName } from "@/lib/types";

/** A manual scan or test can be limited to some sources: linkedin, indeed, ats (company job boards and career sites), posts. */
export const SOURCE_GROUPS: Record<string, SourceName[]> = {
  linkedin: ["linkedin_jobs"], indeed: ["indeed"], posts: ["linkedin_posts"],
  ats: ["greenhouse", "lever", "ashby", "workday", "smartrecruiters", "career_pages"],
};

export function limitSources(s: SearchSettings, groups: string[]): SearchSettings {
  if (!groups.length) return s;
  const allowed = new Set(groups.flatMap((g) => SOURCE_GROUPS[g] ?? []));
  return { ...s, sources: Object.fromEntries(Object.entries(s.sources).map(([k, v]) => [k, v && allowed.has(k as SourceName)])) as SearchSettings["sources"] };
}
