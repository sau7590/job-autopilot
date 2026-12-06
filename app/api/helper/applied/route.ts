import { serviceClient } from "@/lib/store";
import { cors, preflight, requireHelper } from "@/lib/helper";

export const runtime = "nodejs";
export const OPTIONS = preflight;

/** Called by the apply helper after LinkedIn says the application was sent. Adds the job if the app didn't have it. */
export async function POST(req: Request) {
  try {
    const userId = await requireHelper(req);
    const b = (await req.json()) as { linkedinId: string; title?: string; company?: string; location?: string };
    const lid = String(b.linkedinId ?? "").replace(/\D/g, "");
    if (!lid) return cors(new Response("linkedinId needed", { status: 400 }));
    const id = `linkedin_jobs:${lid}`;
    const db = serviceClient();
    const now = new Date().toISOString();
    type Row = { id: string; company: string; title: string; track: string | null; tailored: unknown };
    const found = await db.from("jobs").select("id, company, title, track, tailored").eq("user_id", userId).eq("id", id).maybeSingle();
    let job = found.data as Row | null;
    if (!job) {
      const row = { user_id: userId, id, source: "linkedin_jobs", title: String(b.title ?? "LinkedIn job").slice(0, 300), company: String(b.company ?? "Unknown").slice(0, 200),
        location: String(b.location ?? "").slice(0, 200), url: `https://www.linkedin.com/jobs/view/${lid}/`, ats: "linkedin", easy_apply: true, status: "applied", status_at: now,
        summary: "Applied with the apply helper; this job was not in the app before." };
      const { error } = await db.from("jobs").insert(row);
      if (error) return cors(new Response(error.message, { status: 500 }));
      job = { id, company: row.company, title: row.title, track: null, tailored: null };
    }
    const { data: existing } = await db.from("applications").select("id").eq("user_id", userId).eq("job_id", id).limit(1);
    if (!existing?.length) {
      await db.from("applications").insert({ user_id: userId, job_id: id, company: job.company, title: job.title, method: "helper_fill", resume_version: job.track,
        tailored: job.tailored, next_step: "Follow up if no reply", follow_up_on: new Date(Date.now() + 7 * 864e5).toISOString().slice(0, 10) });
    }
    await db.from("jobs").update({ status: "applied", status_at: now }).eq("user_id", userId).eq("id", id);
    return cors(Response.json({ ok: true }));
  } catch (e) {
    return cors(e instanceof Response ? e : new Response((e as Error).message, { status: 500 }));
  }
}
