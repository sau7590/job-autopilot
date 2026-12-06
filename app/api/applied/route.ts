import { requireUser } from "@/lib/auth";
import { serviceClient } from "@/lib/store";

/** Records an application once the user has submitted it. */
export async function POST(req: Request) {
  try {
    const userId = await requireUser(req);
    const { jobId, method } = (await req.json()) as { jobId: string; method?: string };
    const db = serviceClient();
    const { data: job } = await db.from("jobs").select("id, company, title, track, tailored").eq("user_id", userId).eq("id", jobId).single();
    if (!job) return new Response("Not found", { status: 404 });
    const followUp = new Date(Date.now() + 7 * 864e5).toISOString().slice(0, 10);
    const { data: existing } = await db.from("applications").select("id").eq("user_id", userId).eq("job_id", jobId).limit(1);
    if (!existing?.length) await db.from("applications").insert({ user_id: userId, job_id: job.id, company: job.company, title: job.title, method: method ?? "assisted",
      resume_version: job.track, tailored: job.tailored, next_step: "Follow up if no reply", follow_up_on: followUp });
    await db.from("jobs").update({ status: "applied", status_at: new Date().toISOString() }).eq("user_id", userId).eq("id", jobId);
    return Response.json({ ok: true });
  } catch (e) {
    if (e instanceof Response) return e;
    throw e;
  }
}
