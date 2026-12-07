import { serviceClient } from "@/lib/store";
import { cors, preflight, requireUserOrHelper } from "@/lib/helper";
import { DEFAULT_PACE, hourStart, paceStatus } from "@/lib/pace";
import type { ApplyPace } from "@/lib/types";

export const runtime = "nodejs";
export const OPTIONS = preflight;

/**
 * The next approved LinkedIn job to apply to (Easy Apply first, then not yet checked; never company-site jobs), best
 * score first, and how many are left. With the hourly pace on, it holds back once this hour's batch is done, outside
 * your applying hours, or at the daily cap, and says when the next batch opens.
 */
export async function GET(req: Request) {
  try {
    const userId = await requireUserOrHelper(req);
    const skip = (new URL(req.url).searchParams.get("skip") ?? "").split(",").filter(Boolean);
    const db = serviceClient();
    const now = new Date();
    const dayStart = new Date(now); dayStart.setUTCHours(now.getUTCHours() - 24);
    const [{ data }, { data: prof }, { count: hourCount }, { count: dayCount }] = await Promise.all([
      db.from("jobs").select("id, title, company, url, easy_apply, score")
        .eq("user_id", userId).eq("status", "approved").like("id", "linkedin_jobs:%").or("easy_apply.is.null,easy_apply.eq.true")
        .order("easy_apply", { ascending: false, nullsFirst: false }).order("score", { ascending: false, nullsFirst: false }).limit(200),
      db.from("profiles").select("settings").eq("user_id", userId).single(),
      db.from("applications").select("id", { count: "exact", head: true }).eq("user_id", userId).gte("applied_at", hourStart(now).toISOString()),
      db.from("applications").select("id", { count: "exact", head: true }).eq("user_id", userId).gte("applied_at", dayStart.toISOString()),
    ]);
    const left = (data ?? []).filter((j) => !skip.includes(j.id));
    const settings = prof?.settings ?? {};
    const pace: ApplyPace = { ...DEFAULT_PACE, ...(settings.applyPace ?? {}) };
    const cap = Number(settings.dailyApplyCap ?? 25);
    const status = pace.enabled ? paceStatus(pace, hourCount ?? 0, now, settings.scanTimeZone || "America/Chicago") : null;
    const capReached = (dayCount ?? 0) >= cap;
    const hold = capReached ? `You've reached your daily cap of ${cap} (Settings).` : status && !status.left ? status.message : "";
    const next = !hold ? left[0] : undefined;
    return cors(Response.json({
      remaining: left.length, hold, pace: status, appliedLast24h: dayCount ?? 0, dailyCap: cap,
      next: next ? { ...next, url: `https://www.linkedin.com/jobs/view/${next.id.split(":")[1]}/` } : null,
    }));
  } catch (e) {
    return cors(e instanceof Response ? e : new Response((e as Error).message, { status: 500 }));
  }
}
