import type { Job, SearchSettings } from "@/lib/types";

export function normalizeKey(job: Pick<Job, "company" | "title" | "location">): string {
  const clean = (s: string) =>
    s.toLowerCase().replace(/\(.*?\)/g, "").replace(/[^a-z0-9 ]/g, " ").replace(/\b(inc|llc|corp|corporation|co)\b/g, "").replace(/\s+/g, " ").trim();
  const loc = clean(job.location).split(" ").slice(0, 2).join(" ");
  return `${clean(job.company)}|${clean(job.title)}|${loc}`;
}

/** Merge the same job seen on several sites. Prefers the employer's own ATS posting. */
export function dedupe(jobs: Job[]): Job[] {
  const rank: Record<string, number> = { greenhouse: 0, lever: 0, ashby: 0, workday: 0, smartrecruiters: 0, career_pages: 1, linkedin_jobs: 2, indeed: 3, linkedin_posts: 4 };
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

/** Listings open to the whole country ("United States", "USCA", "Remote - US", "Central - United States"). */
const NATIONWIDE = /^(remote\s*[-,:]?\s*)?(united states( of america)?|usa?|u\.s\.a?\.?|usca|us\s*&\s*canada|north america|americas|central\s*-\s*united states|anywhere in (the )?(us|united states))(\s*[-,(]\s*remote\)?)?$/i;
const US_HINT = /\b(united states|usa?|u\.s\.?|americas?|north america|usca|alabama|alaska|arizona|arkansas|california|colorado|connecticut|delaware|florida|georgia|hawaii|idaho|illinois|indiana|iowa|kansas|kentucky|louisiana|maine|maryland|massachusetts|michigan|minnesota|mississippi|missouri|montana|nebraska|nevada|new hampshire|new jersey|new mexico|new york|nyc|north carolina|north dakota|ohio|oklahoma|oregon|pennsylvania|rhode island|south carolina|south dakota|tennessee|texas|utah|vermont|virginia|washington|west virginia|wisconsin|wyoming|san francisco|seattle|austin|dallas|boston|chicago|denver|atlanta|los angeles|sf|bay area|foster city|palo alto|mountain view|sunnyvale|san jose)\b|,\s*[A-Z]{2}\b/i;
const FOREIGN = /\b(europe|emea|apac|latam|uk|united kingdom|england|london|ireland|dublin|germany|munich|berlin|france|paris|netherlands|amsterdam|spain|madrid|barcelona|italy|poland|warsaw|prague|czech|switzerland|zurich|sweden|stockholm|denmark|norway|finland|portugal|lisbon|israel|tel aviv|india|bangalore|bengaluru|hyderabad|pune|mumbai|delhi|gurgaon|noida|chennai|singapore|japan|tokyo|korea|seoul|china|beijing|shanghai|hong kong|taiwan|australia|sydney|melbourne|new zealand|canada|toronto|vancouver|montreal|mexico|brazil|sao paulo|argentina|colombia|uae|united arab emirates|dubai|abu dhabi|saudi|riyadh|middle east|qatar|south africa|nigeria|kenya|philippines|manila|vietnam|indonesia|malaysia|thailand|romania|ukraine|turkey|egypt)\b/i;

/** A location that names only places outside the United States, e.g. "Europe; London; Paris" or "Remote - Canada". */
export function foreignOnly(location: string): boolean {
  return !!location && FOREIGN.test(location) && !US_HINT.test(location.replace(/\b(uk|ae|in|ca)\b/gi, ""));
}

export function nationwide(location: string): boolean {
  return location.split(/[;|]/).some((part) => NATIONWIDE.test(part.trim()));
}

/** Sources that list only jobs that are open right now; their "posted" date is often months old even when the job was just reposted. */
const LIVE_LISTINGS = new Set(["greenhouse", "lever", "ashby", "workday", "smartrecruiters", "career_pages", "manual"]);

const titleWordsOf = (s: SearchSettings) => new Set(s.tracks.flatMap((t) => t.titles).map((t) => t.toLowerCase())
  .flatMap((t) => t.split(/\s+/)).filter((w) => w.length > 2 && !["and", "the", "of"].includes(w)));

/** Why a job's title doesn't fit (too junior, not relevant, not senior), or null if it fits. Hiring posts skip this check. */
export function titleReason(job: Job, s: SearchSettings, titleWords = titleWordsOf(s)): string | null {
  if (job.source === "linkedin_posts") return null;
  const title = job.title.toLowerCase();
  if (TOO_JUNIOR.test(job.title)) return "too junior";
  const aiMatch = /\b(ai|ml|machine learning|genai|generative|llm|data science|applied|forward deployed|agent)/i.test(job.title);
  const wordHits = title.split(/\W+/).filter((w) => titleWords.has(w)).length;
  const kwHit = s.includeKeywords.some((k) => title.includes(k.toLowerCase()));
  if (!aiMatch && !kwHit && wordHits < 2) return "title not relevant";
  if (!SENIOR.test(job.title) && !/forward deployed/i.test(job.title)) return "not senior";
  return null;
}

/** Cheap rule-based filter that runs before any LLM call. */
export function applyRules(jobs: Job[], s: SearchSettings, now = new Date()): FilterOutcome {
  const kept: Job[] = [];
  const dropped: FilterOutcome["dropped"] = [];
  const titleWords = titleWordsOf(s);
  const blocked = s.blockedCompanies.map((c) => c.toLowerCase());
  const locs = s.locations.map((l) => l.toLowerCase());

  for (const job of jobs) {
    const title = job.title.toLowerCase();
    const reason = (() => {
      if (blocked.some((b) => job.company.toLowerCase().includes(b))) return "blocked company";
      if (s.excludeTitleKeywords.some((k) => title.includes(k.toLowerCase()))) return "excluded title keyword";
      // Saved by you from a LinkedIn search you ran: your search already chose these, so the app's title and place rules don't apply.
      if (job.easyApplySource === "search_card") return null;
      const t = titleReason(job, s, titleWords);
      if (t) return t;
      // "Remote" in a job outside the US (Europe, India, Canada...) is not remote for a US-based search.
      if (/united states|^us$|usa/i.test(s.remoteCountry) && foreignOnly(job.location)) return "location";
      const locOk =
        (s.allowRemote && (job.remote || nationwide(job.location))) || locs.some((l) => job.location.toLowerCase().includes(l)) || job.location === "";
      if (!locOk) return "location";
      if (job.postedAt && !LIVE_LISTINGS.has(job.source)) {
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

/**
 * Cheap ranking used to decide which jobs Claude scores first when there are more than the per-scan limit:
 * exact target-title matches, Dallas-area or remote roles, and fresh postings go first.
 */
export function priority(job: Job, s: SearchSettings, now = new Date()): number {
  const title = job.title.toLowerCase();
  let p = 0;
  if (s.tracks.some((t) => t.titles.some((x) => title.includes(x.toLowerCase())))) p += 4;
  if (/forward deployed|\bfde\b/i.test(job.title)) p += 2;
  if (/\b(ai|ml|machine learning|genai|generative|llm|agent)/i.test(job.title) && SENIOR.test(job.title)) p += 2;
  const loc = job.location.toLowerCase();
  if (s.locations.some((l) => loc.includes(l.toLowerCase()))) p += 2;
  else if (job.remote || nationwide(job.location)) p += 1;
  if (job.postedAt) {
    const days = (now.getTime() - new Date(job.postedAt).getTime()) / 864e5;
    if (days <= 3) p += 2; else if (days <= 14) p += 1;
  }
  return p;
}
