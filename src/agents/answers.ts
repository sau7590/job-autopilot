import { z } from "zod";
import { structured, type ClaudeClient } from "@/lib/claude";
import { ANSWER_FIELDS } from "@/lib/answerFields";
export { ANSWER_FIELDS };

/** One field of an application form, as the apply helper read it from the page. */
export interface FormQuestion {
  id: string;
  label: string;
  type: "text" | "number" | "textarea" | "select" | "radio" | "checkbox" | "file";
  options?: string[];
  required?: boolean;
}
export interface FormAnswer { id: string; value: string | null; source: "saved" | "resume" | "none"; note?: string }


/** "How many years of experience do you have with Python?" asks about one skill, not total experience. */
export const isSkillYears = (label: string) => /years/i.test(label) && /(experience|worked|working)\s+(do you have\s+)?(with|in|using|on)\s+(?!total|overall)\S/i.test(label);

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9+]+/g, " ").trim();

/** Picks the option that matches a saved answer: exact, then yes/no, then containment either way. */
export function pickOption(answer: string, options: string[]): string | null {
  const a = norm(answer);
  if (!a) return null;
  const opts = options.filter((o) => norm(o) && !/^select an option$/i.test(o.trim()));
  const exact = opts.find((o) => norm(o) === a);
  if (exact) return exact;
  const yn = /^(yes|y|true)$/.test(a) ? "yes" : /^(no|n|false)$/.test(a) ? "no" : null;
  if (yn) return opts.find((o) => norm(o) === yn || norm(o).startsWith(yn + " ")) ?? null;
  return opts.find((o) => norm(o).includes(a)) ?? opts.find((o) => a.includes(norm(o)) && norm(o).length > 2) ?? null;
}

/** Fills what the saved answers cover. Returns the answer, or null when no saved answer fits. */
export function savedAnswer(q: FormQuestion, saved: Record<string, string>): string | null {
  if (q.type === "file") return null;
  // "Years of experience with Python" is about one skill, not total experience: leave it to the resume step.
  if (isSkillYears(q.label)) return null;
  for (const f of ANSWER_FIELDS) {
    if (!f.patterns.test(q.label)) continue;
    const v = (saved[f.key] ?? "").trim();
    if (!v) return null;
    if (q.options?.length) return pickOption(v, q.options);
    if (q.type === "number") { const n = v.replace(/[^\d.]/g, ""); return n || null; }
    return v;
  }
  return null;
}

const ResumeAnswers = z.object({
  answers: z.array(z.object({
    id: z.string(),
    value: z.string().nullable().describe("The answer, an exact option when options are given, a whole number for number fields; null if the resume does not support an answer"),
    note: z.string().describe("A few words: which resume fact supports it, or why it was left blank"),
  })),
});

const SYSTEM = `You fill in a job application for a candidate, one question at a time, using only their resume and saved answers.
- Answer only what the resume or saved answers support. If they don't, return null: the candidate answers those themselves.
- "How many years of experience do you have with X": count from the resume's dated roles where X is used; give a whole number; if X never appears, null.
- Yes/no skill questions: "Yes" only if the resume shows the skill.
- For select or radio questions, the value must be one of the given options, copied exactly.
- Short free-text questions: one to three sentences in the first person, from resume facts only.
- Never answer demographic, disability, veteran, salary, visa or legal questions; return null for those.`;

/** Answers the questions the saved answers don't cover, from the resume (one Claude call per form page). */
export async function resumeAnswers(client: ClaudeClient, questions: FormQuestion[], resume: string, saved: Record<string, string>, job: string, model?: string): Promise<FormAnswer[]> {
  if (!questions.length) return [];
  const out = await structured(client, {
    schema: ResumeAnswers,
    system: SYSTEM,
    model,
    effort: "low",
    maxTokens: 4000,
    user: `<resume>\n${resume.slice(0, 20000)}\n</resume>\n<saved_answers>\n${JSON.stringify(saved)}\n</saved_answers>\n<job>${job.slice(0, 3000)}</job>\n<questions>\n${JSON.stringify(questions.map(({ id, label, type, options }) => ({ id, label, type, options })))}\n</questions>`,
  });
  const byId = new Map((out?.answers ?? []).map((a) => [a.id, a]));
  return questions.map((q) => {
    const a = byId.get(q.id);
    let value = a?.value?.trim() || null;
    if (value && q.options?.length) value = q.options.includes(value) ? value : pickOption(value, q.options);
    if (value && q.type === "number") value = value.replace(/[^\d.]/g, "") || null;
    return { id: q.id, value, source: value ? "resume" : "none", note: a?.note };
  });
}

/** Saved answers first, then the resume for the rest. */
export async function answerForm(client: ClaudeClient, questions: FormQuestion[], resume: string, saved: Record<string, string>, job: string, model?: string): Promise<FormAnswer[]> {
  const out = new Map<string, FormAnswer>();
  const rest: FormQuestion[] = [];
  for (const q of questions) {
    if (q.type === "file") { out.set(q.id, { id: q.id, value: null, source: "none", note: "resume file" }); continue; }
    const v = savedAnswer(q, saved);
    const isSavedTopic = ANSWER_FIELDS.some((f) => f.patterns.test(q.label));
    if (v) out.set(q.id, { id: q.id, value: v, source: "saved" });
    else if (isSavedTopic && !isSkillYears(q.label)) out.set(q.id, { id: q.id, value: null, source: "none", note: "add this to your saved answers in Settings" });
    else rest.push(q);
  }
  for (const a of await resumeAnswers(client, rest, resume, saved, job, model).catch(() => rest.map((q) => ({ id: q.id, value: null, source: "none" as const, note: "could not reach Claude" })))) out.set(a.id, a);
  return questions.map((q) => out.get(q.id)!);
}
