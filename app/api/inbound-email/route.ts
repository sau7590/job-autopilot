import { timingSafeEqual } from "node:crypto";
import type Anthropic from "@anthropic-ai/sdk";
import { makeClaude } from "@/lib/claude";
import { classifyEmail, companyFromSubject, matchApplication, matchJob, quickLabel, STAGE_FOR_LABEL, type IncomingEmail, type InboxResult } from "@/agents/inbox";
import { jobRow, serviceClient } from "@/lib/store";
import { isJobAlert, jobsFromAlert } from "@/agents/alerts";
import { applyRules } from "@/agents/filter";
import { DEFAULT_SETTINGS } from "@/config/defaults";

export const maxDuration = 60;
export const runtime = "nodejs";

const errText = (e: unknown) => (e instanceof Error ? `${e.name}: ${e.message}` : String(e)).slice(0, 400);

/** Receives mail from the Gmail Apps Script, labels it, and moves applications forward. */
export async function POST(req: Request) {
  try {
    const body = (await req.json().catch(() => null)) as { secret?: string; emails?: IncomingEmail[] } | null;
    if (!body?.secret || !Array.isArray(body.emails)) return Response.json({ error: "Bad request: expected secret and emails" }, { status: 400 });
    const db = serviceClient();
    const { data: profiles, error: pErr } = await db.from("profiles").select("user_id, inbound_secret");
    if (pErr) return Response.json({ error: `Database: ${pErr.message}` }, { status: 500 });
    const secret = Buffer.from(body.secret);
    const owner = profiles?.find((p) => { const s = Buffer.from(p.inbound_secret ?? ""); return s.length === secret.length && timingSafeEqual(s, secret); });
    if (!owner) return Response.json({ error: "Secret does not match any profile. Copy SECRET again from Settings." }, { status: 403 });

    const userId = owner.user_id;
    const ids = body.emails.slice(0, 25).map((e) => e.id);
    const [{ data: apps }, { data: existing }, { data: openJobs }] = await Promise.all([
      db.from("applications").select("id, job_id, company, title, stage, confirmed_at").eq("user_id", userId),
      db.from("emails").select("id").eq("user_id", userId).in("id", ids),
      db.from("jobs").select("id, company, title, status").eq("user_id", userId).in("status", ["approved", "new", "snoozed"]).limit(2000),
    ]);
    const seen = new Set((existing ?? []).map((r) => r.id));
    const fresh = body.emails.slice(0, 25).filter((e) => e.id && !seen.has(e.id));

    let claude: Anthropic | null = null;
    try { claude = process.env.ANTHROPIC_API_KEY ? makeClaude() : null; } catch { claude = null; }
    const problems: string[] = [];

    // Label in parallel; if Claude fails, fall back to the rule-based label so mail is never lost.
    // Job-alert emails (LinkedIn, Indeed, Glassdoor) become jobs; no Claude call needed to label them.
    const alerts = fresh.filter((e) => isJobAlert(e));
    let alertJobs = 0;
    if (alerts.length) {
      try { alertJobs = await saveAlertJobs(db, userId, alerts); }
      catch (err) { problems.push(`Job alerts: ${errText(err)}`); }
    }

    const labeled = await Promise.all(fresh.map(async (e): Promise<[IncomingEmail, InboxResult]> => {
      if (alerts.includes(e)) return [e, { label: "job_alert", company: "", role: "", next_step: "", deadline: "" }];
      const fallback: InboxResult = { label: quickLabel(e) ?? "other", company: "", role: "", next_step: "", deadline: "" };
      if (!claude) return [e, fallback];
      try { return [e, await classifyEmail(claude, e)]; }
      catch (err) { problems.push(`Claude: ${errText(err)}`); return [e, fallback]; }
    }));

    let stored = 0;
    let confirmed = 0;
    for (const [e, c] of labeled) {
      if (c.label === "confirmation" && !c.company) c.company = companyFromSubject(e.subject ?? "");
      let app = c.label === "job_alert" || c.label === "other" ? undefined : matchApplication(c.company, apps ?? [], e.from);
      if (c.label === "confirmation") {
        try {
          app = await recordConfirmation(db, userId, e, c, app, openJobs ?? []);
          if (app) { confirmed++; if (!apps?.some((a) => a.id === app!.id)) apps?.push(app); }
        } catch (err) { problems.push(`Confirmation: ${errText(err)}`); }
      }
      const { error } = await db.from("emails").insert({
        id: e.id, user_id: userId, thread_id: e.threadId ?? null, received_at: e.receivedAt ?? null, from_addr: e.from ?? "", subject: e.subject ?? "",
        snippet: (e.body ?? "").slice(0, 300), label: c.label, company_guess: c.company || null, application_id: app?.id ?? null,
        suggested_next_step: c.next_step || null,
      });
      if (error) { problems.push(`Database: ${error.message}`); continue; }
      stored++;
      const stage = STAGE_FOR_LABEL[c.label];
      if (app && stage) {
        await db.from("applications").update({ stage, stage_at: e.receivedAt, next_step: c.next_step || null, follow_up_on: c.deadline || null })
          .eq("id", app.id).eq("user_id", userId);
      }
    }
    if (problems.length) console.error("inbound-email problems", problems);
    return Response.json({ ok: true, received: body.emails.length, stored, confirmed, jobsFromAlerts: alertJobs, skippedAlreadySeen: seen.size, problems: [...new Set(problems)].slice(0, 5) });
  } catch (e) {
    console.error("inbound-email failed", e);
    return Response.json({ error: errText(e) }, { status: 500 });
  }
}

type AppRow = { id: number; job_id: string; company: string; title: string; stage: string; confirmed_at: string | null };
type Db = ReturnType<typeof serviceClient>;

/**
 * A confirmation email is proof that an application went in. It marks the matching application confirmed;
 * if there is none yet, it creates one, from the matching job when we have it, otherwise from the email itself.
 */
async function recordConfirmation(db: Db, userId: string, e: IncomingEmail, c: InboxResult, app: AppRow | undefined,
  jobs: { id: string; company: string; title: string; status: string }[]): Promise<AppRow | undefined> {
  const at = e.receivedAt || new Date().toISOString();
  const proof = { confirmed_at: at, confirmation_subject: (e.subject ?? "").slice(0, 300), confirmation_email_id: e.id };
  if (app) {
    if (!app.confirmed_at) await db.from("applications").update(proof).eq("id", app.id).eq("user_id", userId);
    return { ...app, confirmed_at: at };
  }
  if (!c.company) return undefined;
  const job = matchJob(c.company, c.role, jobs);
  const followUp = new Date(new Date(at).getTime() + 7 * 864e5).toISOString().slice(0, 10);
  const { data, error } = await db.from("applications").insert({
    user_id: userId, job_id: job?.id ?? `email:${e.id}`, company: job?.company ?? c.company, title: job?.title ?? (c.role || "Role from confirmation email"),
    applied_at: at, method: "email_detected", next_step: "Follow up if no reply", follow_up_on: followUp, ...proof,
  }).select("id, job_id, company, title, stage, confirmed_at").single();
  if (error) throw new Error(error.message);
  if (job) await db.from("jobs").update({ status: "applied", status_at: at }).eq("user_id", userId).eq("id", job.id);
  return data as AppRow;
}

/**
 * Saves the jobs in alert emails: ones that pass your filters wait for the next scan to score them,
 * the rest are kept as filtered with the reason. Jobs already in your list are left as they are.
 */
async function saveAlertJobs(db: Db, userId: string, emails: IncomingEmail[]): Promise<number> {
  const { data: prof } = await db.from("profiles").select("settings").eq("user_id", userId).single();
  const settings = { ...DEFAULT_SETTINGS, ...(prof?.settings ?? {}) };
  const jobs = emails.flatMap((e) => jobsFromAlert(e));
  if (!jobs.length) return 0;
  const { kept, dropped } = applyRules(jobs, settings);
  const now = new Date().toISOString();
  const rows = [
    ...kept.map((j) => ({ ...jobRow(userId, j), status: "pending", status_at: now })),
    ...dropped.map(({ job, reason }) => ({ ...jobRow(userId, job), status: "filtered", status_at: now, filter_reason: reason })),
  ];
  const { error } = await db.from("jobs").upsert(rows, { onConflict: "user_id,id", ignoreDuplicates: true });
  if (error) {
    // Before migration 004 there is no pending/filtered status: show the matching jobs unscored in To review instead.
    const fallback = kept.map((j) => ({ ...jobRow(userId, j), status: "new", status_at: now, summary: "From a job alert email. Not scored yet." }));
    const r = await db.from("jobs").upsert(fallback, { onConflict: "user_id,id", ignoreDuplicates: true });
    if (r.error) throw new Error(r.error.message);
  }
  return kept.length;
}
