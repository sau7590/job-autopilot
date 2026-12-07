import { serviceClient } from "@/lib/store";
import { cors, preflight, requireUserOrHelper } from "@/lib/helper";
import { easyApplySearchLabel, easyApplySearchUrl } from "@/lib/linkedinSearch";
import type { EasyApplySearch } from "@/lib/types";

export const runtime = "nodejs";
export const OPTIONS = preflight;

/** Your saved Easy Apply searches, as LinkedIn links, for the helper to run one after another. */
export async function GET(req: Request) {
  try {
    const userId = await requireUserOrHelper(req);
    const { data: prof } = await serviceClient().from("profiles").select("settings").eq("user_id", userId).single();
    const list = ((prof?.settings?.easyApplySearches ?? []) as EasyApplySearch[]).filter((x) => x.enabled && x.keywords?.trim());
    return cors(Response.json({ searches: list.map((x) => ({ id: x.id, label: easyApplySearchLabel(x), url: easyApplySearchUrl(x) })) }));
  } catch (e) {
    return cors(e instanceof Response ? e : new Response((e as Error).message, { status: 500 }));
  }
}
