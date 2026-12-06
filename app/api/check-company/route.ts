import { requireUser } from "@/lib/auth";
import { serviceClient } from "@/lib/store";
import { fetchGreenhouse } from "@/agents/sources/greenhouse";
import { fetchLever } from "@/agents/sources/lever";
import { fetchAshby } from "@/agents/sources/ashby";
import { fetchWorkday } from "@/agents/sources/workday";
import { fetchSmartRecruiters } from "@/agents/sources/smartrecruiters";
import { titleReason } from "@/agents/filter";
import { DEFAULT_SETTINGS } from "@/config/defaults";
import type { Job, SearchSettings, WatchCompany } from "@/lib/types";
import { boardsFromHtml, careersPages, slugCandidates, type Board } from "@/lib/boards";

export const runtime = "nodejs";
export const maxDuration = 60;

const FEEDS = {
  greenhouse: (c: WatchCompany, f: typeof fetch) => fetchGreenhouse(c, f),
  lever: (c: WatchCompany, f: typeof fetch) => fetchLever(c, f),
  ashby: (c: WatchCompany, f: typeof fetch) => fetchAshby(c, f),
  workday: (c: WatchCompany, f: typeof fetch, s?: SearchSettings) => fetchWorkday(c, f, s, 5),
  smartrecruiters: (c: WatchCompany, f: typeof fetch, s?: SearchSettings) => fetchSmartRecruiters(c, f, s, 5),
} as const;
type Feed = keyof typeof FEEDS;

interface CheckResult {
  ok: boolean;
  ats: string;
  slug: string;
  openings?: number;
  relevant?: number;
  examples?: string[];
  error?: string;
  /** For a website-only company: a direct job board we found and switched to. */
  switchedFrom?: { ats: string; slug: string };
  note?: string;
}

async function tryFeed(ats: Feed, slug: string, name: string, s: SearchSettings): Promise<CheckResult> {
  try {
    const f = ((url: RequestInfo | URL, init?: RequestInit) => fetch(url, { ...init, signal: AbortSignal.timeout(20000) })) as typeof fetch;
    const jobs: Job[] = await FEEDS[ats]({ name, ats, slug, tracks: [] }, f, s);
    const fit = jobs.filter((j) => !titleReason(j, s));
    return { ok: jobs.length > 0, ats, slug, openings: jobs.length, relevant: fit.length, examples: fit.slice(0, 5).map((j) => `${j.title} (${j.location || "no location"})`),
      ...(jobs.length ? {} : { error: "The board exists but lists no openings" }) };
  } catch (e) {
    return { ok: false, ats, slug, error: (e as Error).message.replace(/^GET \S+ failed: /, "HTTP ").slice(0, 200) };
  }
}

/** Opens the company's usual careers pages and collects the job boards they link to or redirect to. */
async function boardsFromCareersPage(domain: string): Promise<Board[]> {
  const pages = careersPages(domain);
  const results = await Promise.all(pages.map(async (url) => {
    try {
      const res = await fetch(url, { redirect: "follow", signal: AbortSignal.timeout(10000), headers: { "user-agent": "Mozilla/5.0 (compatible; JobAutopilot/1.0)" } });
      if (!res.ok) return [];
      return boardsFromHtml((await res.text()).slice(0, 2_000_000), res.url);
    } catch { return []; }
  }));
  const seen = new Set<string>();
  return results.flat().filter((b) => { const k = `${b.ats}:${b.slug.toLowerCase()}`; if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, 6);
}

/**
 * Checks one watchlist company: does its job board answer, how many openings, and how many fit your roles.
 * For a company read from its website, it also looks for a free direct board (Greenhouse, Lever, Ashby, Workday or SmartRecruiters), first from links on its careers page, then by guessing names, and switches to it when found.
 */
export async function POST(req: Request) {
  try {
    const userId = await requireUser(req);
    const { id } = (await req.json()) as { id: number };
    const db = serviceClient();
    const [{ data: row }, { data: prof }] = await Promise.all([
      db.from("watchlist").select("id, name, ats, slug").eq("user_id", userId).eq("id", id).single(),
      db.from("profiles").select("settings").eq("user_id", userId).single(),
    ]);
    if (!row) return new Response("Company not found", { status: 404 });
    const s = { ...DEFAULT_SETTINGS, ...(prof?.settings ?? {}) } as SearchSettings;
    const c = row as WatchCompany & { id: number };

    let result: CheckResult;
    if (c.ats !== "other") {
      result = await tryFeed(c.ats as Feed, c.slug, c.name, s);
    } else {
      result = { ok: true, ats: "other", slug: c.slug, note: "Read from the company website in each scan (needs Apify credit). No direct job board found yet." };
      const found = await boardsFromCareersPage(c.slug);
      const tries: Board[] = [...found, ...slugCandidates(c.name, c.slug).flatMap((cand) => (["greenhouse", "lever", "ashby"] as const).map((ats) => ({ ats, slug: cand })))];
      for (const b of tries) {
        const r = await tryFeed(b.ats, b.slug, c.name, s);
        if (r.ok) {
          const { error } = await db.from("watchlist").update({ ats: b.ats, slug: b.slug, last_error: null }).eq("id", c.id).eq("user_id", userId);
          if (!error) result = { ...r, switchedFrom: { ats: "other", slug: c.slug }, note: `Found its ${b.ats} job board${found.includes(b) ? " linked from its careers page" : ""}. It is free and checked directly, so we switched to it.` };
          else result = { ...r, note: `Found its ${b.ats} job board but could not save it: ${error.message}` };
          break;
        }
      }
    }
    if (c.ats !== "other") await db.from("watchlist").update({ last_error: result.ok ? null : result.error ?? "failed" }).eq("id", c.id).eq("user_id", userId);
    return Response.json(result);
  } catch (e) {
    if (e instanceof Response) return e;
    throw e;
  }
}
