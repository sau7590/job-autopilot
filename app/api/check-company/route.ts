import { requireUser } from "@/lib/auth";
import { serviceClient } from "@/lib/store";
import { fetchGreenhouse } from "@/agents/sources/greenhouse";
import { fetchLever } from "@/agents/sources/lever";
import { fetchAshby } from "@/agents/sources/ashby";
import { titleReason } from "@/agents/filter";
import { DEFAULT_SETTINGS } from "@/config/defaults";
import type { Job, SearchSettings, WatchCompany } from "@/lib/types";
import { slugCandidates } from "@/lib/boards";

export const runtime = "nodejs";
export const maxDuration = 60;

const FEEDS = { greenhouse: fetchGreenhouse, lever: fetchLever, ashby: fetchAshby } as const;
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
    const jobs: Job[] = await FEEDS[ats]({ name, ats, slug, tracks: [] }, (url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(20000) }));
    const fit = jobs.filter((j) => !titleReason(j, s));
    return { ok: jobs.length > 0, ats, slug, openings: jobs.length, relevant: fit.length, examples: fit.slice(0, 5).map((j) => `${j.title} (${j.location || "no location"})`),
      ...(jobs.length ? {} : { error: "The board exists but lists no openings" }) };
  } catch (e) {
    return { ok: false, ats, slug, error: (e as Error).message.replace(/^GET \S+ failed: /, "HTTP ").slice(0, 200) };
  }
}

/**
 * Checks one watchlist company: does its job board answer, how many openings, and how many fit your roles.
 * For a company read from its website, it also looks for a free direct Greenhouse, Lever or Ashby board and switches to it when found.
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
      result = { ok: true, ats: "other", slug: c.slug, note: "Read from the company website through Apify in each scan." };
      search: for (const cand of slugCandidates(c.name, c.slug)) {
        for (const ats of ["greenhouse", "lever", "ashby"] as Feed[]) {
          const r = await tryFeed(ats, cand, c.name, s);
          if (r.ok) {
            const { error } = await db.from("watchlist").update({ ats, slug: cand, last_error: null }).eq("id", c.id).eq("user_id", userId);
            if (!error) result = { ...r, switchedFrom: { ats: "other", slug: c.slug }, note: `Found its ${ats} job board, which is free and checked directly, so we switched to it.` };
            break search;
          }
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
