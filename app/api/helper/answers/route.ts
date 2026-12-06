import { serviceClient } from "@/lib/store";
import { cors, preflight, requireHelper } from "@/lib/helper";
import { answerForm, type FormQuestion } from "@/agents/answers";
import { makeClaude } from "@/lib/claude";

export const runtime = "nodejs";
export const maxDuration = 60;
export const OPTIONS = preflight;

/** Answers one page of an application form: saved answers first, then the resume (the tailored one for this job's track). */
export async function POST(req: Request) {
  try {
    const userId = await requireHelper(req);
    const { linkedinId, questions, jobText } = (await req.json()) as { linkedinId?: string; questions: FormQuestion[]; jobText?: string };
    const qs = (questions ?? []).slice(0, 40).map((q) => ({ ...q, label: String(q.label ?? "").slice(0, 400), options: q.options?.slice(0, 60).map((o) => String(o).slice(0, 200)) }));
    const db = serviceClient();
    const [{ data: prof }, { data: job }] = await Promise.all([
      db.from("profiles").select("settings, resumes").eq("user_id", userId).single(),
      linkedinId ? db.from("jobs").select("title, company, description, track").eq("user_id", userId).eq("id", `linkedin_jobs:${String(linkedinId).replace(/\D/g, "")}`).maybeSingle() : Promise.resolve({ data: null }),
    ]);
    const tracks = (prof?.settings?.tracks ?? []) as { id: string; resumeKey: string }[];
    const resumes = (prof?.resumes ?? {}) as Record<string, string>;
    const key = tracks.find((t) => t.id === job?.track)?.resumeKey ?? job?.track ?? "";
    const resume = resumes[key] ?? Object.values(resumes)[0] ?? "";
    const jobInfo = job ? `${job.title} at ${job.company}\n${String(job.description ?? "").slice(0, 2500)}` : String(jobText ?? "").slice(0, 3000);
    const answers = await answerForm(makeClaude(), qs, resume, (prof?.settings?.applicationAnswers ?? {}) as Record<string, string>, jobInfo, process.env.SCORER_MODEL);
    return cors(Response.json({ answers }));
  } catch (e) {
    return cors(e instanceof Response ? e : new Response((e as Error).message, { status: 500 }));
  }
}
