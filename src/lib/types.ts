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
  salaryMin?: number;
  salaryMax?: number;
  /** ATS behind the posting, used to pick the apply strategy. */
  ats?: "greenhouse" | "lever" | "ashby" | "workday" | "smartrecruiters" | "linkedin" | "other";
  easyApply?: boolean;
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
  /** Fixed answers the apply helper uses for application questions (phone, work authorization, salary...). */
  applicationAnswers: Record<string, string>;
  /** sha256 of the apply helper's key (the key itself is shown once and never stored). */
  helperKeyHash?: string;
  /** Most LinkedIn job results one run may return (about $0.002 each). */
  linkedinJobsMaxResults: number;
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
  score: number; // 0-100
  grade: "A" | "B" | "C" | "D" | "F";
  track: TrackId;
  reasons: string[];
  matchedSkills: string[];
  missingSkills: string[];
  seniorityFit: "under" | "match" | "over";
  workAuthFlag: boolean;
  summary: string;
}
