import { fetchGreenhouse } from "./sources/greenhouse";
import { fetchLever } from "./sources/lever";
import { fetchAshby } from "./sources/ashby";
import { fetchWorkday } from "./sources/workday";
import { fetchSmartRecruiters } from "./sources/smartrecruiters";
import { titleReason } from "./filter";
import { boardsFromHtml, careersPages, slugCandidates, type Board } from "@/lib/boards";
import type { Job, SearchSettings, WatchCompany } from "@/lib/types";

type Fetch = typeof fetch;
export type Feed = Board["ats"];

const FEEDS: Record<Feed, (c: WatchCompany, f: Fetch, s?: SearchSettings) => Promise<Job[]>> = {
  greenhouse: (c, f) => fetchGreenhouse(c, f),
  lever: (c, f) => fetchLever(c, f),
  ashby: (c, f) => fetchAshby(c, f),
  workday: (c, f, s) => fetchWorkday(c, f, s, 5),
  smartrecruiters: (c, f, s) => fetchSmartRecruiters(c, f, s, 5),
};

export interface FeedCheck {
  ok: boolean;
  ats: string;
  slug: string;
  openings?: number;
  relevant?: number;
  examples?: string[];
  error?: string;
}

const withTimeout = (f: Fetch, ms: number): Fetch =>
  ((url: RequestInfo | URL, init?: RequestInit) => f(url, { ...init, signal: AbortSignal.timeout(ms) })) as Fetch;

/** Reads one free job board feed and says how many openings it has and how many fit the user's titles. */
export async function tryFeed(ats: Feed, slug: string, name: string, s: SearchSettings, f: Fetch = fetch): Promise<FeedCheck> {
  try {
    const jobs = await FEEDS[ats]({ name, ats, slug, tracks: [] }, withTimeout(f, 20000), s);
    const fit = jobs.filter((j) => !titleReason(j, s));
    return { ok: jobs.length > 0, ats, slug, openings: jobs.length, relevant: fit.length, examples: fit.slice(0, 5).map((j) => `${j.title} (${j.location || "no location"})`),
      ...(jobs.length ? {} : { error: "The board exists but lists no openings" }) };
  } catch (e) {
    return { ok: false, ats, slug, error: (e as Error).message.replace(/^GET \S+ failed: /, "HTTP ").slice(0, 200) };
  }
}

/** Opens the company's usual careers pages and collects the job boards they link to or redirect to. */
export async function boardsFromCareersPage(domain: string, f: Fetch = fetch): Promise<Board[]> {
  const results = await Promise.all(careersPages(domain).map(async (url) => {
    try {
      const res = await f(url, { redirect: "follow", signal: AbortSignal.timeout(10000), headers: { "user-agent": "Mozilla/5.0 (compatible; JobAutopilot/1.0)" } });
      if (!res.ok) return [];
      return boardsFromHtml((await res.text()).slice(0, 2_000_000), res.url);
    } catch { return []; }
  }));
  const seen = new Set<string>();
  return results.flat().filter((b) => { const k = `${b.ats}:${b.slug.toLowerCase()}`; if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, 6);
}

/**
 * Finds a free direct job board for a company known only by its website: first boards linked from its careers page,
 * then boards named like the company. Returns the first one that answers with openings.
 */
export async function discoverBoard(name: string, domain: string, s: SearchSettings, f: Fetch = fetch): Promise<(FeedCheck & { fromCareersPage: boolean }) | null> {
  const found = await boardsFromCareersPage(domain, f);
  const guesses: Board[] = slugCandidates(name, domain).flatMap((slug) => (["greenhouse", "lever", "ashby"] as const).map((ats) => ({ ats, slug })));
  for (const b of [...found, ...guesses]) {
    const r = await tryFeed(b.ats, b.slug, name, s, f);
    if (r.ok) return { ...r, fromCareersPage: found.includes(b) };
  }
  return null;
}

/** Marker kept in watchlist.last_error so website companies are re-checked only weekly. */
export const NO_BOARD = "No free job board found";
export function noBoardNote(now = new Date()) { return `${NO_BOARD} (checked ${now.toISOString().slice(0, 10)})`; }
export function checkedRecently(lastError: string | null | undefined, now = new Date(), days = 7): boolean {
  const m = lastError?.match(/^No free job board found \(checked (\d{4}-\d{2}-\d{2})\)/);
  return !!m && now.getTime() - new Date(m[1]).getTime() < days * 864e5;
}
