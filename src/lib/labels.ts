/** Plain-words labels shared by the portal pages. */
const SOURCES: Record<string, string> = {
  greenhouse: "Greenhouse", lever: "Lever", ashby: "Ashby", workday: "Workday", smartrecruiters: "SmartRecruiters", career_pages: "Career site",
  linkedin_jobs: "LinkedIn", linkedin_posts: "LinkedIn post", indeed: "Indeed", manual: "Added by you",
};
export const sourceLabel = (s: string) => SOURCES[s] ?? s;
/** Plain words for the rule or channel that found a job. */
export function ruleLabel(rule: string | null): string {
  if (!rule) return "found before rules were tracked";
  if (rule.startsWith("rule:")) return `Rule #${rule.replace(/^rule:r?/, "")}`;
  return ({ watchlist: "Companies we watch", career_sites: "Career sites", "posts:connections": "Your connections' posts", "posts:public": "Public hiring posts",
    "alert:linkedin": "LinkedIn alert email", "alert:indeed": "Indeed alert email", capture: "Saved from your search", manual: "Added by you" } as Record<string, string>)[rule] ?? rule;
}
