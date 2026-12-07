import { serviceClient } from "@/lib/store";
import { cors, preflight, requireUserOrHelper } from "@/lib/helper";

export const runtime = "nodejs";
export const OPTIONS = preflight;

/** The next approved LinkedIn job to apply to (Easy Apply first, then not yet checked; never company-site jobs), best score first, and how many are left. */
export async function GET(req: Request) {
  try {
    const userId = await requireUserOrHelper(req);
    const skip = (new URL(req.url).searchParams.get("skip") ?? "").split(",").filter(Boolean);
    const { data } = await serviceClient().from("jobs").select("id, title, company, url, easy_apply, score")
      .eq("user_id", userId).eq("status", "approved").like("id", "linkedin_jobs:%").or("easy_apply.is.null,easy_apply.eq.true")
      .order("easy_apply", { ascending: false, nullsFirst: false }).order("score", { ascending: false, nullsFirst: false }).limit(200);
    const left = (data ?? []).filter((j) => !skip.includes(j.id));
    const next = left[0];
    return cors(Response.json({ remaining: left.length, next: next ? { ...next, url: `https://www.linkedin.com/jobs/view/${next.id.split(":")[1]}/` } : null }));
  } catch (e) {
    return cors(e instanceof Response ? e : new Response((e as Error).message, { status: 500 }));
  }
}
