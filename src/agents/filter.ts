import type { Job, SearchSettings } from "@/lib/types";

export function normalizeKey(job: Pick<Job, "company" | "title" | "location">): string {
  const clean = (s: string) =>
    s.toLowerCase().replace(/\(.*?\)/g, "").replace(/[^a-z0-9 ]/g, " ").replace(/\b(inc|llc|corp|corporation|co)\b/g, "").replace(/\s+/g, " ").trim();
  const loc = clean(job.location).split(" ").slice(0, 2).join(" ");
  return `${clean(job.company)}|${clean(job.title)}|${loc}`;
}

/** Merge the same job seen on several sites. Prefers the employer's own ATS posting. */
export function dedupe(jobs: Job[]): Job[] {
  const rank: Record<string, number> = { greenhouse: 0, lever: 0, ashby: 0, career_pages: 1, linkedin_jobs: 2, indeed: 3, linkedin_posts: 4 };
  const best = new Map<string, Job>();
  for (const job of jobs) {
    const key = normalizeKey(job);
    const prev = best.get(key);
    if (!prev || (rank[job.source] ?? 9) < (rank[prev.source] ?? 9)) best.set(key, job);
  }
  return [...best.values()];
}

export interface FilterOutcome {
  kept: Job[];
  dropped: { job: Job; reason: string }[];
}

const SENIOR = /\b(senior|sr\.?|staff|principal|lead|manager|director|head|architect|forward deployed|vp)\b/i;
const TOO_JUNIOR = /\b(intern|internship|junior|jr\.?|entry level|new grad|graduate|apprentice)\b/i;

/** Cheap rule-based filter that runs before any LLM call. */
export function applyRules(jobs: Job[], s: SearchSettings, now = new Date()): FilterOutcome {
  const kept: Job[] = [];
  const dropped: FilterOutcome["dropped"] = [];
  const titles = s.tracks.flatMap((t) => t.titles).map((t) => t.toLowerCase());
  const titleWords = new Set(titles.flatMap((t) => t.split(/\s+/)).filter((w) => w.length > 2 && !["and", "the", "of"].includes(w)));
  const blocked = s.blockedCompanies.map((c) => c.toLowerCase());
  const locs = s.locations.map((l) => l.toLowerCase());

  for (const job of jobs) {
    const title = job.title.toLowerCase();
    const reason = (() => {
      if (blocked.some((b) => job.company.toLowerCase().includes(b))) return "blocked company";
      if (s.excludeTitleKeywords.some((k) => title.includes(k.toLowerCase()))) return "excluded title keyword";
      if (job.source !== "linkedin_posts") {
        if (TOO_JUNIOR.test(job.title)) return "too junior";
        const aiMatch = /\b(ai|ml|machine learning|genai|generative|llm|data science|applied|forward deployed|agent)/i.test(job.title);
        const wordHits = title.split(/\W+/).filter((w) => titleWords.has(w)).length;
        const kwHit = s.includeKeywords.some((k) => title.includes(k.toLowerCase()));
        if (!aiMatch && !kwHit && wordHits < 2) return "title not relevant";
        if (!SENIOR.test(job.title) && !/forward deployed/i.test(job.title)) return "not senior";
      }
      const locOk =
        (s.allowRemote && job.remote) || locs.some((l) => job.location.toLowerCase().includes(l)) || job.location === "";
      if (!locOk) return "location";
      if (job.postedAt) {
        const age = (now.getTime() - new Date(job.postedAt).getTime()) / 864e5;
        if (age > s.maxPostingAgeDays) return "too old";
      }
      if (s.salaryFloor && job.salaryMax && job.salaryMax < s.salaryFloor) return "below salary floor";
      return null;
    })();
    if (reason) dropped.push({ job, reason });
    else kept.push(job);
  }
  return { kept, dropped };
}
