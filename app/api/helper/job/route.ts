import { serviceClient } from "@/lib/store";
import { cors, preflight, requireHelper } from "@/lib/helper";

export const runtime = "nodejs";
export const OPTIONS = preflight;

/** What the app knows about the LinkedIn job open in the browser, plus today's application count. */
export async function GET(req: Request) {
  try {
    const userId = await requireHelper(req);
    const linkedinId = (new URL(req.url).searchParams.get("linkedinId") ?? "").replace(/\D/g, "");
    const db = serviceClient();
    const since = new Date(); since.setHours(0, 0, 0, 0);
    const [{ data: job }, { count }, { data: prof }] = await Promise.all([
      db.from("jobs").select("id, title, company, score, grade, status, track, tailored").eq("user_id", userId).eq("id", `linkedin_jobs:${linkedinId}`).maybeSingle(),
      db.from("applications").select("id", { count: "exact", head: true }).eq("user_id", userId).gte("applied_at", since.toISOString()),
      db.from("profiles").select("settings").eq("user_id", userId).single(),
    ]);
    const saved = (prof?.settings?.applicationAnswers ?? {}) as Record<string, string>;
    return cors(Response.json({
      job: job ? { id: job.id, title: job.title, company: job.company, score: job.score, grade: job.grade, status: job.status, tailored: !!job.tailored?.resume_edits?.length } : null,
      appliedToday: count ?? 0,
      dailyCap: prof?.settings?.dailyApplyCap ?? 25,
      savedAnswers: Object.values(saved).filter((v) => String(v).trim()).length,
    }));
  } catch (e) {
    return cors(e instanceof Response ? e : new Response((e as Error).message, { status: 500 }));
  }
}
