import { requireUser } from "@/lib/auth";
import { jobRow, serviceClient } from "@/lib/store";
import { jobFromPage } from "@/lib/page";
import { Scorer, gradeFor } from "@/agents/scorer";
import { DEFAULT_SETTINGS } from "@/config/defaults";

export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * Add a job yourself: paste a job link or a LinkedIn hiring post (and optionally its text).
 * It is read, scored like any other job, and put at the top of your Jobs list.
 */
export async function POST(req: Request) {
  try {
    const userId = await requireUser(req);
    const { url, text } = (await req.json()) as { url?: string; text?: string };
    let parsed: URL;
    try { parsed = new URL(String(url ?? "").trim()); } catch { return new Response("Paste a full link starting with https://", { status: 400 }); }
    if (!/^https?:$/.test(parsed.protocol)) return new Response("Only web links are supported", { status: 400 });

    let html = "";
    try {
      const res = await fetch(parsed, { headers: { "user-agent": "Mozilla/5.0 (compatible; JobAutopilot/1.0)", accept: "text/html" }, signal: AbortSignal.timeout(15000), redirect: "follow" });
      if (res.ok) html = (await res.text()).slice(0, 2_000_000);
    } catch { /* fall back to pasted text */ }
    const job = jobFromPage(parsed.toString(), html, String(text ?? "").slice(0, 20000));
    if (job.description.length < 80) return new Response("Couldn't read that page. Paste the job description into the text box and try again.", { status: 422 });

    const db = serviceClient();
    const { data: prof } = await db.from("profiles").select("settings, resumes, preferences").eq("user_id", userId).single();
    const settings = { ...DEFAULT_SETTINGS, ...(prof?.settings ?? {}) };
    if (!Object.keys(prof?.resumes ?? {}).length) return new Response("Upload a resume in Settings first", { status: 409 });
    const r = await new Scorer({ resumes: prof!.resumes, tracks: settings.tracks, preferences: prof?.preferences ?? "", feedbackExamples: [] }).score(job);

    const row = {
      ...jobRow(userId, job), status: "new", status_at: new Date().toISOString(),
      ...(r ? { score: r.score, grade: gradeFor(r.score), track: r.track, reasons: r.reasons, matched_skills: r.matchedSkills, missing_skills: r.missingSkills,
        seniority_fit: r.seniorityFit, work_auth_flag: r.workAuthFlag, summary: r.summary } : { summary: "Added by you. Scoring failed, so it has no grade yet." }),
    };
    const { error } = await db.from("jobs").upsert(row, { onConflict: "user_id,id" });
    if (error) return new Response(error.message, { status: 500 });
    return Response.json({ id: job.id, title: job.title, company: job.company, score: r?.score ?? null, grade: r ? gradeFor(r.score) : null });
  } catch (e) {
    if (e instanceof Response) return e;
    throw e;
  }
}
