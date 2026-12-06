import { requireUser } from "@/lib/auth";
import { serviceClient } from "@/lib/store";
import { DEFAULT_SETTINGS } from "@/config/defaults";
import type { SearchSettings, WatchCompany } from "@/lib/types";
import { discoverBoard, noBoardNote, tryFeed, type FeedCheck, type Feed } from "@/agents/discover";

export const runtime = "nodejs";
export const maxDuration = 60;

type CheckResult = FeedCheck & {
  /** For a website-only company: a direct job board we found and switched to. */
  switchedFrom?: { ats: string; slug: string };
  note?: string;
};

/**
 * Checks one watchlist company: does its job board answer, how many openings, and how many fit your roles.
 * For a company read from its website, it looks for a free direct board (Greenhouse, Lever, Ashby, Workday or SmartRecruiters),
 * first from links on its careers page, then by guessing names, and switches to it when found.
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
      await db.from("watchlist").update({ last_error: result.ok ? null : result.error ?? "failed" }).eq("id", c.id).eq("user_id", userId);
    } else {
      const found = await discoverBoard(c.name, c.slug, s);
      if (!found) {
        result = { ok: true, ats: "other", slug: c.slug, note: "No free job board found. Its website is read only when Apify budget is available." };
        await db.from("watchlist").update({ last_error: noBoardNote() }).eq("id", c.id).eq("user_id", userId);
      } else {
        const { error } = await db.from("watchlist").update({ ats: found.ats, slug: found.slug, last_error: null }).eq("id", c.id).eq("user_id", userId);
        result = error
          ? { ...found, note: `Found its ${found.ats} job board but could not save it: ${error.message}` }
          : { ...found, switchedFrom: { ats: "other", slug: c.slug }, note: `Found its ${found.ats} job board${found.fromCareersPage ? " linked from its careers page" : ""}. It is free and checked directly, so we switched to it.` };
      }
    }
    return Response.json(result);
  } catch (e) {
    if (e instanceof Response) return e;
    throw e;
  }
}
