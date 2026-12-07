import { requireUser } from "@/lib/auth";
import { saveFoundJobs, serviceClient } from "@/lib/store";
import { jobsFromCapture, type CapturePayload } from "@/lib/capture";

export const runtime = "nodejs";

/** Saves the job cards the bookmarklet read from a search page the user had open. They wait to be scored like any found job. */
export async function POST(req: Request) {
  try {
    const userId = await requireUser(req);
    const payload = (await req.json()) as CapturePayload;
    const jobs = jobsFromCapture(payload).slice(0, 200);
    const kept = await saveFoundJobs(serviceClient(), userId, jobs, "Saved from a search page you captured. Not scored yet.", () => "capture");
    return Response.json({ found: jobs.length, kept, filtered: jobs.length - kept, titles: jobs.map((j) => `${j.title} | ${j.company} | ${j.location}`) });
  } catch (e) {
    if (e instanceof Response) return e;
    return new Response((e as Error).message, { status: 500 });
  }
}
