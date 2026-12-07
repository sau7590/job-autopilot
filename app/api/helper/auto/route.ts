import { serviceClient } from "@/lib/store";
import { cors, preflight, requireUserOrHelper } from "@/lib/helper";
import { DEFAULT_AUTO, dailyTarget, hoursLeft, inHours, localDayStart, nextGapMinutes } from "@/lib/autoApply";
import type { AutoApply } from "@/lib/types";

export const runtime = "nodejs";
export const OPTIONS = preflight;
type Db = ReturnType<typeof serviceClient>;

async function load(db: Db, userId: string) {
  const { data: prof } = await db.from("profiles").select("settings").eq("user_id", userId).single();
  const settings = prof?.settings ?? {};
  return { settings, auto: { ...DEFAULT_AUTO, ...(settings.autoApply ?? {}) } as AutoApply, tz: settings.scanTimeZone || "America/Chicago" };
}

/**
 * Auto-apply status for the helper: whether it may apply now, today's target and count, the suggested wait before the
 * next one, and the next job. Only approved jobs (or jobs scoring at least minScore, when set), only LinkedIn jobs not
 * known to apply on the company's site, and never a job the helper already tried.
 */
export async function GET(req: Request) {
  try {
    const userId = await requireUserOrHelper(req);
    const db = serviceClient();
    const { auto, tz } = await load(db, userId);
    const now = new Date();
    const target = dailyTarget(auto, now, tz);
    const [{ count: doneToday }, { data: tried }] = await Promise.all([
      db.from("auto_apply_log").select("id", { count: "exact", head: true }).eq("user_id", userId).eq("outcome", "submitted").gte("at", localDayStart(now, tz).toISOString()),
      db.from("auto_apply_log").select("job_id").eq("user_id", userId).order("at", { ascending: false }).limit(5000),
    ]);
    const triedIds = new Set((tried ?? []).map((r) => r.job_id));
    const statuses = auto.minScore > 0 ? "status.eq.approved,and(status.eq.new,score.gte." + Math.round(auto.minScore) + ")" : "status.eq.approved";
    const { data: jobs } = await db.from("jobs").select("id, title, company, score, status, easy_apply")
      .eq("user_id", userId).like("id", "linkedin_jobs:%").or(statuses).or("easy_apply.is.null,easy_apply.eq.true")
      .order("status", { ascending: true }).order("score", { ascending: false, nullsFirst: false }).limit(300);
    const queue = (jobs ?? []).filter((j) => !triedIds.has(j.id));
    const left = Math.max(0, target - (doneToday ?? 0));
    const within = inHours(auto, now, tz);
    const reason = !auto.enabled ? "Auto-apply is off." : auto.pausedReason ? `Paused: ${auto.pausedReason}` : !within ? "Outside your auto-apply hours."
      : !left ? `Today's ${target} are done.` : !queue.length ? "No approved Easy Apply jobs waiting." : "";
    const next = !reason ? queue[0] : null;
    return cors(Response.json({
      enabled: auto.enabled, paused: auto.pausedReason ?? null, inHours: within, target, doneToday: doneToday ?? 0, queued: queue.length, reason,
      gapMinutes: within && left ? nextGapMinutes(left, hoursLeft(auto, now, tz)) : null,
      next: next ? { id: next.id, title: next.title, company: next.company, score: next.score, url: `https://www.linkedin.com/jobs/view/${next.id.split(":")[1]}/` } : null,
    }));
  } catch (e) {
    return cors(e instanceof Response ? e : new Response((e as Error).message, { status: 500 }));
  }
}

/**
 * What happened on one attempt, or pause / resume.
 *   { action: "result", linkedinId, outcome, detail?, answers?, title?, company? }
 *   { action: "pause", reason } and { action: "resume" }
 */
export async function POST(req: Request) {
  try {
    const userId = await requireUserOrHelper(req);
    const db = serviceClient();
    const b = (await req.json()) as { action: string; linkedinId?: string; outcome?: string; detail?: string; reason?: string; title?: string; company?: string; answers?: { question: string; answer: string }[] };
    if (b.action === "pause" || b.action === "resume") {
      const { settings, auto } = await load(db, userId);
      const next = b.action === "pause" ? { ...auto, pausedReason: String(b.reason || "Stopped by you").slice(0, 300), pausedAt: new Date().toISOString() } : { ...auto, pausedReason: undefined, pausedAt: undefined };
      await db.from("profiles").update({ settings: { ...settings, autoApply: next } }).eq("user_id", userId);
      return cors(Response.json({ ok: true }));
    }
    const id = String(b.linkedinId ?? "").replace(/\D/g, "");
    const outcomes = ["submitted", "needs_you", "external", "applied_before", "paused", "error"];
    if (!id || !outcomes.includes(String(b.outcome))) return cors(new Response("linkedinId and a known outcome are required", { status: 400 }));
    const jobId = `linkedin_jobs:${id}`;
    const { data: job } = await db.from("jobs").select("id, title, company, track, tailored, status").eq("user_id", userId).eq("id", jobId).maybeSingle();
    const answers = (b.answers ?? []).slice(0, 80).map((a) => ({ question: String(a.question).slice(0, 300), answer: String(a.answer).slice(0, 1000) }));
    await db.from("auto_apply_log").insert({ user_id: userId, job_id: jobId, title: job?.title ?? b.title ?? null, company: job?.company ?? b.company ?? null,
      outcome: b.outcome, detail: String(b.detail ?? "").slice(0, 1000) || null, answers: answers.length ? answers : null });
    const now = new Date().toISOString();
    if (b.outcome === "submitted" && job) {
      const { data: existing } = await db.from("applications").select("id").eq("user_id", userId).eq("job_id", jobId).limit(1);
      if (!existing?.length) await db.from("applications").insert({ user_id: userId, job_id: jobId, company: job.company, title: job.title, method: "auto_submit",
        resume_version: job.track, tailored: { ...(job.tailored ?? {}), submitted_answers: answers }, next_step: "Follow up if no reply",
        follow_up_on: new Date(Date.now() + 7 * 864e5).toISOString().slice(0, 10) });
      await db.from("jobs").update({ status: "applied", status_at: now }).eq("user_id", userId).eq("id", jobId);
    }
    if (b.outcome === "external" && job) await db.from("jobs").update({ easy_apply: false, easy_apply_source: "helper_external" }).eq("user_id", userId).eq("id", jobId);
    if (b.outcome === "applied_before" && job && job.status !== "applied") await db.from("jobs").update({ status: "applied", status_at: now }).eq("user_id", userId).eq("id", jobId);
    if (b.outcome === "paused") {
      const { settings, auto } = await load(db, userId);
      await db.from("profiles").update({ settings: { ...settings, autoApply: { ...auto, pausedReason: String(b.detail || "LinkedIn showed a warning").slice(0, 300), pausedAt: now } } }).eq("user_id", userId);
    }
    return cors(Response.json({ ok: true }));
  } catch (e) {
    return cors(e instanceof Response ? e : new Response((e as Error).message, { status: 500 }));
  }
}
