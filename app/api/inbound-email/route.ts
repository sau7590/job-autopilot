import { timingSafeEqual } from "node:crypto";
import Anthropic from "@anthropic-ai/sdk";
import { classifyEmail, matchApplication, STAGE_FOR_LABEL, type IncomingEmail } from "@/agents/inbox";
import { serviceClient } from "@/lib/store";

export const maxDuration = 60;

/** Receives mail from the Gmail Apps Script, labels it, and moves applications forward. */
export async function POST(req: Request) {
  const body = (await req.json().catch(() => null)) as { secret?: string; emails?: IncomingEmail[] } | null;
  if (!body?.secret || !Array.isArray(body.emails)) return new Response("Bad request", { status: 400 });
  const db = serviceClient();
  const { data: profiles } = await db.from("profiles").select("user_id, inbound_secret");
  const owner = profiles?.find((p) => p.inbound_secret.length === body.secret!.length &&
    timingSafeEqual(Buffer.from(p.inbound_secret), Buffer.from(body.secret!)));
  if (!owner) return new Response("Forbidden", { status: 403 });

  const userId = owner.user_id;
  const { data: apps } = await db.from("applications").select("id, company, title, stage").eq("user_id", userId);
  const claude = new Anthropic();
  let stored = 0;
  for (const e of body.emails.slice(0, 25)) {
    const { data: exists } = await db.from("emails").select("id").eq("user_id", userId).eq("id", e.id).maybeSingle();
    if (exists) continue;
    const c = await classifyEmail(claude, e);
    if (c.label === "job_alert" || c.label === "other") {
      await db.from("emails").insert({ id: e.id, user_id: userId, thread_id: e.threadId, received_at: e.receivedAt, from_addr: e.from, subject: e.subject, snippet: e.body.slice(0, 300), label: c.label });
      continue;
    }
    const app = matchApplication(c.company, apps ?? [], e.from);
    await db.from("emails").insert({
      id: e.id, user_id: userId, thread_id: e.threadId, received_at: e.receivedAt, from_addr: e.from, subject: e.subject,
      snippet: e.body.slice(0, 300), label: c.label, company_guess: c.company, application_id: app?.id ?? null, suggested_next_step: c.next_step,
    });
    const stage = STAGE_FOR_LABEL[c.label];
    if (app && stage) {
      await db.from("applications").update({ stage, stage_at: e.receivedAt, next_step: c.next_step || null, follow_up_on: c.deadline || null })
        .eq("id", app.id).eq("user_id", userId);
    }
    stored++;
  }
  return Response.json({ ok: true, stored });
}
