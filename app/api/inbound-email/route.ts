import { timingSafeEqual } from "node:crypto";
import type Anthropic from "@anthropic-ai/sdk";
import { makeClaude } from "@/lib/claude";
import { classifyEmail, matchApplication, quickLabel, STAGE_FOR_LABEL, type IncomingEmail, type InboxResult } from "@/agents/inbox";
import { serviceClient } from "@/lib/store";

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
    const [{ data: apps }, { data: existing }] = await Promise.all([
      db.from("applications").select("id, company, title, stage").eq("user_id", userId),
      db.from("emails").select("id").eq("user_id", userId).in("id", ids),
    ]);
    const seen = new Set((existing ?? []).map((r) => r.id));
    const fresh = body.emails.slice(0, 25).filter((e) => e.id && !seen.has(e.id));

    let claude: Anthropic | null = null;
    try { claude = process.env.ANTHROPIC_API_KEY ? makeClaude() : null; } catch { claude = null; }
    const problems: string[] = [];

    // Label in parallel; if Claude fails, fall back to the rule-based label so mail is never lost.
    const labeled = await Promise.all(fresh.map(async (e): Promise<[IncomingEmail, InboxResult]> => {
      const fallback: InboxResult = { label: quickLabel(e) ?? "other", company: "", role: "", next_step: "", deadline: "" };
      if (!claude) return [e, fallback];
      try { return [e, await classifyEmail(claude, e)]; }
      catch (err) { problems.push(`Claude: ${errText(err)}`); return [e, fallback]; }
    }));

    let stored = 0;
    for (const [e, c] of labeled) {
      const app = c.label === "job_alert" || c.label === "other" ? undefined : matchApplication(c.company, apps ?? [], e.from);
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
    return Response.json({ ok: true, received: body.emails.length, stored, skippedAlreadySeen: seen.size, problems: [...new Set(problems)].slice(0, 5) });
  } catch (e) {
    console.error("inbound-email failed", e);
    return Response.json({ error: errText(e) }, { status: 500 });
  }
}
