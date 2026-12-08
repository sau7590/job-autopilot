import type { Job, SearchSettings } from "@/lib/types";

export function normalizeKey(job: Pick<Job, "company" | "title" | "location">): string {
  const clean = (s: string) =>
    s.toLowerCase().replace(/\(.*?\)/g, "").replace(/[^a-z0-9 ]/g, " ").replace(/\b(inc|llc|corp|corporation|co)\b/g, "").replace(/\s+/g, " ").trim();
  // "Remote - United States", "United States", "USA (Remote)" are the same place: the whole country.
  const loc = clean(job.location).replace(/\b(remote|hybrid|on site|onsite|united states|of america|usa|us|anywhere)\b/g, " ").replace(/\s+/g, " ").trim().split(" ").slice(0, 2).join(" ") || "us";
  return `${clean(job.company)}|${clean(job.title)}|${loc}`;
}

/** Merge the same job seen on several sites. Prefers the employer's own ATS posting. */
export function dedupe(jobs: Job[]): Job[] {
  const rank: Record<string, number> = { greenhouse: 0, lever: 0, ashby: 0, workday: 0, smartrecruiters: 0, career_pages: 1, linkedin_jobs: 2, indeed: 3, linkedin_posts: 4 };
  const best = new Map<string, Job>();
  // The same posting can arrive twice with different details (a waiting job and a fresh copy), so ids are unique first.
  const byId = new Map<string, Job>();
  for (const job of jobs) if (!byId.has(job.id)) byId.set(job.id, job);
  for (const job of byId.values()) {
    const key = normalizeKey(job);
    const prev = best.get(key);
    if (!prev) { best.set(key, job); continue; }
    const keep = (rank[job.source] ?? 9) < (rank[prev.source] ?? 9) ? job : prev;
    const other = keep === job ? prev : job;
    // A repost elsewhere (often LinkedIn) means the opening is still live: keep the newest posted date of the copies.
    const newer = other.postedAt && (!keep.postedAt || other.postedAt > keep.postedAt) ? { postedAt: other.postedAt } : {};
    best.set(key, { ...keep, ...newer });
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

/** Added by hand: you chose it, so the age check doesn't apply. */
const NO_AGE_CHECK = new Set(["manual"]);

/** "Remote (Canada)", "must be located in the UK", "based in EMEA": the job says it is for people outside the US. */
const PLACE_REQUIREMENT = /\b(?:must|need to|needs to|required to|should|you(?:'|’)ll|you will|candidates?|applicants?)\s+(?:be\s+)?(?:located|based|reside|residing|living|live)\s+(?:with)?in\s+(?:the\s+|one of the following[^:]*:\s*)?([^.;\n]{3,60})/gi;
const REMOTE_IN = /\bremote\s*(?:[-–(,:]\s*|\s+(?:with)?in\s+(?:the\s+)?)([A-Za-z][A-Za-z .&]{1,40})/gi;
const REGION_IN_TITLE = /\b(emea|apac|latam|anz|dach|nordics|benelux|uk&?i)\b/i;

/**
 * A job not open to people in the United States: its location names only foreign places, its title names a foreign
 * region or city ("FDE, EMEA", "AI Lead - London"), or its description limits it to people outside the US
 * ("Remote - Canada", "must be based in the UK"). A location in the US always wins.
 */
export function notInUs(job: Pick<Job, "title" | "location" | "description">): boolean {
  const loc = job.location ?? "";
  const usLoc = !!loc && US_HINT.test(loc.replace(/\b(uk|ae|in|ca)\b/gi, ""));
  if (foreignOnly(loc)) return true;
  if (usLoc) return false;
  const title = job.title.replace(/\(.*?hiring post by.*?\)/i, "");
  if (REGION_IN_TITLE.test(title) || (FOREIGN.test(title) && !US_HINT.test(title.replace(/\b(uk|ae|in|ca|us)\b/gi, "")))) return true;
  const text = (job.description ?? "").slice(0, 8000);
  const places = [...text.matchAll(PLACE_REQUIREMENT), ...text.matchAll(REMOTE_IN)].map((m) => m[1]);
  const foreign = places.filter((p) => FOREIGN.test(p) && !US_HINT.test(p.replace(/\b(uk|ae|in|ca)\b/gi, "")));
  const us = places.filter((p) => /\b(united states|u\.s\.?|usa?|north america|americas)\b/i.test(p));
  return foreign.length > 0 && us.length === 0;
}

/** Contract, part-time, temporary and internship roles, from the posting's job type or its title. */
const NOT_FULL_TIME = /\b(contract(or)?|contract[- ]to[- ]hire|part[- ]time|temporary|temp|intern(ship)?|freelance|fixed[- ]term|seasonal|c2c|corp[- ]to[- ]corp|1099|per diem)\b/i;
export function notFullTime(job: Pick<Job, "title" | "employmentType" | "description">): boolean {
  if (job.employmentType && !/full|permanent|regular/i.test(job.employmentType) && NOT_FULL_TIME.test(job.employmentType)) return true;
  if (NOT_FULL_TIME.test(job.title)) return true;
  // Only the plainest wording in a description counts; "work with contractors" or "our contract manufacturing" doesn't.
  return /\b(this is an?|is an?|position type:?|job type:?|employment type:?)\s*(\d+[- ]month\s+)?(contract|part[- ]time|temporary|fixed[- ]term)\b(?!\s*(manufactur|research|organization))/i
    .test((job.description ?? "").slice(0, 6000));
}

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
      if (/united states|^us$|usa/i.test(s.remoteCountry) && notInUs(job)) return "outside the US";
      if (notFullTime(job)) return "not full-time";
      const locOk =
        (s.allowRemote && (job.remote || nationwide(job.location))) || locs.some((l) => job.location.toLowerCase().includes(l)) || job.location === "";
      if (!locOk) return "location";
      if (job.postedAt && !NO_AGE_CHECK.has(job.source)) {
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
