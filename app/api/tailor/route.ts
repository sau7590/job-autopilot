import Anthropic from "@anthropic-ai/sdk";
import { tailor } from "@/agents/tailor";
import { requireUser } from "@/lib/auth";
import { serviceClient } from "@/lib/store";
import type { Job } from "@/lib/types";

export const maxDuration = 120;

/** Approve a job: the Tailoring agent writes the summary, bullets, answers and cover note. */
export async function POST(req: Request) {
  try {
    const userId = await requireUser(req);
    const { jobId } = (await req.json()) as { jobId: string };
    const db = serviceClient();
    const [{ data: job }, { data: profile }] = await Promise.all([
      db.from("jobs").select("*").eq("user_id", userId).eq("id", jobId).single(),
      db.from("profiles").select("resumes, preferences, settings").eq("user_id", userId).single(),
    ]);
    if (!job || !profile) return new Response("Not found", { status: 404 });
    const track = (profile.settings?.tracks ?? []).find((t: { id: string }) => t.id === job.track);
    const resume = profile.resumes?.[track?.resumeKey ?? job.track] ?? Object.values(profile.resumes ?? {})[0] ?? "";
    const j: Job = { id: job.id, source: job.source, sourceId: job.id, title: job.title, company: job.company, location: job.location, remote: job.remote, url: job.url, description: job.description ?? "" };
    const tailored = await tailor(new Anthropic(), j, String(resume), profile.preferences ?? "");
    await db.from("jobs").update({ status: "approved", status_at: new Date().toISOString(), tailored }).eq("user_id", userId).eq("id", jobId);
    return Response.json({ tailored });
  } catch (e) {
    if (e instanceof Response) return e;
    throw e;
  }
}
