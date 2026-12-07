import { markAppliedJobs, recordEasyApply, serviceClient } from "@/lib/store";
import { cors, preflight, requireHelper } from "@/lib/helper";

export const runtime = "nodejs";
export const OPTIONS = preflight;

/**
 * The apply helper reports which apply button a LinkedIn job page shows: Easy Apply, or Apply on the company's site.
 * This is the strongest Easy Apply evidence, so it replaces anything a search or alert said. Only jobs already in the app change.
 */
export async function POST(req: Request) {
  try {
    const userId = await requireHelper(req);
    const b = (await req.json()) as { linkedinId?: string; easyApply?: boolean; applied?: boolean; description?: string };
    const id = String(b.linkedinId ?? "").replace(/\D/g, "");
    if (!id || (typeof b.easyApply !== "boolean" && !b.applied)) return cors(new Response("linkedinId and easyApply or applied are required", { status: 400 }));
    const db = serviceClient();
    const jobId = `linkedin_jobs:${id}`;
    const changed = typeof b.easyApply === "boolean" ? await recordEasyApply(db, userId, [{ id: jobId, evidence: b.easyApply ? "helper_button" : "helper_external" }]) : 0;
    // LinkedIn's job page says "Applied ... ago": you applied earlier (maybe outside the helper).
    const applied = b.applied ? await markAppliedJobs(db, userId, [jobId], "LinkedIn shows you applied (seen on the job page).") : 0;
    // Jobs saved from a search card have no description; the one on the page you opened replaces the placeholder.
    const description = String(b.description ?? "").trim().slice(0, 20000);
    let described = false;
    if (description.length > 300) {
      const { data } = await db.from("jobs").select("description").eq("user_id", userId).eq("id", jobId).maybeSingle();
      if (data && String(data.description ?? "").length < 300) {
        await db.from("jobs").update({ description }).eq("user_id", userId).eq("id", jobId);
        described = true;
      }
    }
    return cors(Response.json({ changed, described, applied }));
  } catch (e) {
    return cors(e instanceof Response ? e : new Response((e as Error).message, { status: 500 }));
  }
}
