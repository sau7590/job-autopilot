/** Board names to try for a company: from its website ("databricks.com" -> "databricks") and from its name. */
export function slugCandidates(name: string, domain: string): string[] {
  const base = domain.replace(/^https?:\/\//, "").replace(/^www\./, "").split(/[./]/)[0];
  const n = name.toLowerCase().replace(/\(.*?\)/g, "").replace(/&/g, "and").trim();
  return [...new Set([base, n.replace(/[^a-z0-9]/g, ""), n.replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")])]
    .filter((c) => c.length >= 2);
}

export type Board = { ats: "greenhouse" | "lever" | "ashby" | "workday" | "smartrecruiters"; slug: string };

const PATTERNS: [Board["ats"], RegExp, (m: RegExpMatchArray) => string][] = [
  ["workday", /([\w-]+)\.(wd\d+)\.myworkdayjobs\.com\/(?:[a-z]{2}-[A-Z]{2}\/)?([\w-]+)/i, (m) => `${m[1]}.${m[2]}.myworkdayjobs.com/${m[3]}`],
  ["greenhouse", /(?:boards|job-boards)(?:\.eu)?\.greenhouse\.io\/(?:embed\/job_board\?for=)?([\w-]+)/i, (m) => m[1]],
  ["greenhouse", /greenhouse\.io\/embed\/job_board(?:\/js)?\?for=([\w-]+)/i, (m) => m[1]],
  ["greenhouse", /boards-api\.greenhouse\.io\/v1\/boards\/([\w-]+)/i, (m) => m[1]],
  ["lever", /jobs\.(?:eu\.)?lever\.co\/([\w.-]+)/i, (m) => m[1]],
  ["ashby", /jobs\.ashbyhq\.com\/([\w.%-]+)/i, (m) => decodeURIComponent(m[1])],
  ["smartrecruiters", /(?:careers|jobs)\.smartrecruiters\.com\/([\w-]+)/i, (m) => m[1]],
];
const SKIP = new Set(["embed", "js", "api", "v1", "jobs", "job", "en-us", "search", "careers"]);

/** Job boards linked from a company's careers page (or the page's own address after redirects). */
export function boardsFromHtml(html: string, finalUrl = ""): Board[] {
  const out = new Map<string, Board>();
  for (const text of [finalUrl, html]) {
    for (const [ats, re, slug] of PATTERNS) {
      for (const m of text.matchAll(new RegExp(re.source, "gi"))) {
        const s = slug(m);
        if (!s || SKIP.has(s.toLowerCase())) continue;
        out.set(`${ats}:${s.toLowerCase()}`, { ats, slug: s });
      }
    }
  }
  return [...out.values()];
}

/** Pages where companies usually link their job board. */
export function careersPages(domain: string): string[] {
  const d = domain.replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/\/.*$/, "");
  return [`https://${d}/careers`, `https://careers.${d}`, `https://${d}/jobs`, `https://jobs.${d}`, `https://www.${d}/careers`, `https://${d}/company/careers`, `https://${d}/about/careers`];
}
