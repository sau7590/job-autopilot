import type { EasyApplyEvidence } from "./easyApply";
/** One job posting, normalized from any source. */
export interface Job {
  /** Stable id: `${source}:${sourceId}` */
  id: string;
  source: SourceName | "manual";
  sourceId: string;
  title: string;
  company: string;
  location: string;
  remote: boolean;
  url: string;
  applyUrl?: string;
  description: string;
  postedAt?: string; // ISO date
  /** Full-time, Contract, Part-time... as the source states it, when it does. */
  employmentType?: string;
  /** Which discovery rule found it, e.g. "linkedin:Forward Deployed Engineer @ Remote" (shown in the portal). */
  ruleId?: string;
  salaryMin?: number;
  salaryMax?: number;
  /** ATS behind the posting, used to pick the apply strategy. */
  ats?: "greenhouse" | "lever" | "ashby" | "workday" | "smartrecruiters" | "linkedin" | "other";
  easyApply?: boolean;
  /** A LinkedIn search card said you already applied. */
  appliedOnLinkedin?: boolean;
  /** Why easyApply is set: the evidence behind it (see src/lib/easyApply.ts). Unset means unknown. */
  easyApplySource?: EasyApplyEvidence;
}

export type SourceName =
  | "greenhouse"
  | "lever"
  | "ashby"
  | "linkedin_jobs"
  | "linkedin_posts"
  | "indeed"
  | "career_pages"
  | "workday"
  | "smartrecruiters";

export interface WatchCompany {
  name: string;
  ats: "greenhouse" | "lever" | "ashby" | "workday" | "smartrecruiters" | "other";
  /** Board token / company slug on the ATS, or the careers URL for "other". */
  slug: string;
  tracks: TrackId[];
}

export type TrackId = "fde" | "ai_manager" | "genai_architect";

export interface Track {
  id: TrackId;
  name: string;
  resumeKey: string;
  titles: string[];
}

/** Everything a user can change in the admin portal. */
export interface SearchSettings {
  tracks: Track[];
  includeKeywords: string[];
  excludeTitleKeywords: string[];
  locations: string[]; // e.g. "Dallas", "Plano", "Irving"
  allowRemote: boolean;
  remoteCountry: string; // "United States"
  maxPostingAgeDays: number;
  salaryFloor?: number;
  blockedCompanies: string[];
  scoreThreshold: number; // 0-100; below is hidden
  autoApproveThreshold: number | null; // null = never auto-approve
  cadenceHours: number;
  /** Scans only run between these local hours (inclusive start, inclusive end hour), in scanTimeZone. */
  scanStartHour: number;
  scanEndHour: number;
  scanTimeZone: string;
  /** Searches run against public LinkedIn posts, e.g. hiring "forward deployed". */
  linkedinPostQueries: string[];
  /** Most jobs Claude scores per scan; the rest wait for the next scan. */
  maxScoresPerScan: number;
  /** LinkedIn job search costs per result, so it runs at most this often (hours) and looks back this far plus a little. */
  linkedinJobsEveryHours: number;
  /** LinkedIn job search returns only Easy Apply jobs. */
  linkedinEasyApplyOnly: boolean;
  /** LinkedIn job search looks back this many hours (0 = the gap between runs plus 4 hours). */
  linkedinPostedWithinHours: number;
  /** Job titles the LinkedIn search uses; empty means every title in your resume tracks. */
  linkedinTitles?: string[];
  /** Places the LinkedIn search uses; empty means your Locations. */
  linkedinLocations?: string[];
  /** Saved LinkedIn Easy Apply searches the apply helper runs one after another. */
  easyApplySearches?: EasyApplySearch[];
  /** Hourly applying pace for the apply helper (you still click Submit). */
  applyPace?: ApplyPace;
  /** Automatic Easy Apply in your own Chrome, by the apply helper. Off unless you turn it on. */
  autoApply?: AutoApply;
  /** Fixed answers the apply helper uses for application questions (phone, work authorization, salary...). */
  applicationAnswers: Record<string, string>;
  /** sha256 of the apply helper's key (the key itself is shown once and never stored). */
  helperKeyHash?: string;
  /** Numbered searches run on LinkedIn and Indeed (see DiscoveryRule). */
  discoveryRules?: DiscoveryRule[];
  /** Scheduled scans on (true) or manual "Run scan now" only (false). */
  autoScan?: boolean;
  /** Most LinkedIn job results one run may return (about $0.002 each). */
  linkedinJobsMaxResults: number;
  /** Most LinkedIn hiring posts one scan reads (about $0.002 each), split between your connections and public posts. */
  linkedinPostsPerScan?: number;
  /** Apify spend cap per calendar month (USD). Apify runs stop for the month once reached; 0 turns Apify off. */
  apifyMonthlyBudgetUsd: number;
  sources: Record<SourceName, boolean>;
  dailyApplyCap: number;
  monthlyBudgetUsd: number;
  /** Original uploaded resume files, kept in private storage. Set by the upload route. */
  resumeFiles?: Record<string, { path: string; name: string; uploadedAt: string }>;
}

export interface ScoreResult {
  jobId: string;
  /** 0-100: the better of the two track scores. */
  score: number;
  /** 0-100 against the FDE / Applied AI resume, and against the AI Manager resume. */
  fdeScore: number;
  managerScore: number;
  /** The track whose score is higher. */
  track: TrackId;
  /** What matches. */
  matchedSkills: string[];
  /** What's missing (gaps). */
  missingSkills: string[];
  seniorityFit: "under" | "match" | "over";
  workAuthFlag: boolean;
  summary: string;
}

/**
 * A numbered discovery rule: one search the scan runs on LinkedIn and/or Indeed. Every job it finds is tagged with
 * the rule (Job.ruleId = "rule:<id>"), so the portal can show what each rule brings in.
 */
export interface DiscoveryRule {
  id: string;
  /** Shown as "Rule #n". */
  n: number;
  keywords: string;
  /** "remote_us", "dfw" (Dallas-Fort Worth, 50 miles), or any place as LinkedIn and Indeed spell it. */
  place: string;
  /** Oldest posting the rule asks for, in days (1 to 14). Later runs only ask for what is new since the last run. */
  postedWithinDays: number;
  /** LinkedIn: only Easy Apply jobs (so every job it finds is known to be Easy Apply). */
  easyApplyOnly: boolean;
  sources: { linkedin: boolean; indeed: boolean };
  /** Most LinkedIn results per run (about $0.002 each). Indeed is far cheaper (about $0.0001 each), so it takes 4 times this, up to 100. */
  maxResults: number;
  enabled: boolean;
}

/** One saved LinkedIn job search (a filter combination). */
export interface EasyApplySearch {
  id: string;
  keywords: string;
  /** City, state or country as LinkedIn spells it; "" for anywhere. */
  location: string;
  /** Miles around the location (LinkedIn offers 5, 10, 25, 50, 100). */
  distance: number;
  /** "" any, "1" on-site, "2" remote, "3" hybrid (LinkedIn's f_WT). */
  workplace: "" | "1" | "2" | "3";
  /** LinkedIn's f_JT codes: F full-time, C contract, P part-time, T temporary. Empty = any. */
  jobTypes: string[];
  /** LinkedIn's f_E codes: 4 mid-senior, 5 director, 6 executive. Empty = any. */
  experience: string[];
  postedWithinHours: number;
  /** Off to keep the search without running it. */
  enabled: boolean;
}

export interface ApplyPace {
  enabled: boolean;
  minPerHour: number;
  maxPerHour: number;
  /** Local hours, in scanTimeZone: apply from startHour up to (not including) endHour. */
  startHour: number;
  endHour: number;
}

export interface AutoApply {
  enabled: boolean;
  /** Each day gets its own target between these. */
  dailyMin: number;
  dailyMax: number;
  /** Local hours (scanTimeZone): applies from startHour up to endHour. */
  startHour: number;
  endHour: number;
  /** Jobs you approved always qualify; with this above 0, unapproved jobs scoring at least this qualify too. */
  minScore: number;
  /** Set when the helper paused itself (LinkedIn warning, captcha, limit) or you pressed stop. Cleared when you resume. */
  pausedReason?: string;
  pausedAt?: string;
  /** "Apply now": this many more applications right away, outside the hours window, until runNowUntil. */
  runNowLeft?: number;
  runNowUntil?: string;
  /** Last time the helper checked in (every 2 minutes while Chrome is open with auto-apply on or off). */
  helperSeenAt?: string;
}
