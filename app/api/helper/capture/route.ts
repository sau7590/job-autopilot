import { saveFoundJobs, serviceClient } from "@/lib/store";
import { jobsFromCapture, type CapturePayload } from "@/lib/capture";
import { cors, preflight, requireHelper } from "@/lib/helper";

export const runtime = "nodejs";
export const OPTIONS = preflight;

/**
 * The apply helper saves the job cards of a LinkedIn search results page you have open. Cards with the Easy Apply label
 * are confirmed Easy Apply, and since you chose them with your own search they skip the app's title and place rules.
 */
export async function POST(req: Request) {
  try {
    const userId = await requireHelper(req);
    const payload = (await req.json()) as CapturePayload;
    const jobs = jobsFromCapture(payload).slice(0, 100);
    const kept = await saveFoundJobs(serviceClient(), userId, jobs, "Saved from a LinkedIn search page. Not scored yet.", () => "capture");
    return cors(Response.json({ saved: jobs.map((j) => j.sourceId), kept, easyApply: jobs.filter((j) => j.easyApplySource === "search_card").length }));
  } catch (e) {
    return cors(e instanceof Response ? e : new Response((e as Error).message, { status: 500 }));
  }
}
