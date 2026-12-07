import { recordEasyApply, serviceClient } from "@/lib/store";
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
    const b = (await req.json()) as { linkedinId?: string; easyApply?: boolean };
    const id = String(b.linkedinId ?? "").replace(/\D/g, "");
    if (!id || typeof b.easyApply !== "boolean") return cors(new Response("linkedinId and easyApply are required", { status: 400 }));
    const changed = await recordEasyApply(serviceClient(), userId, [{ id: `linkedin_jobs:${id}`, evidence: b.easyApply ? "helper_button" : "helper_external" }]);
    return cors(Response.json({ changed }));
  } catch (e) {
    return cors(e instanceof Response ? e : new Response((e as Error).message, { status: 500 }));
  }
}
