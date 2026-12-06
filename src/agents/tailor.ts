import { z } from "zod";
import { structured, type ClaudeClient } from "@/lib/claude";
import type { Job } from "@/lib/types";

export const TailorSchema = z.object({
  headline: z.string(),
  summary: z.string().describe("3-4 sentence professional summary aimed at this role"),
  bullets: z.array(z.object({ text: z.string(), source_quote: z.string().describe("Exact phrase from the resume this bullet is based on") })).describe("Up to 8"),
  cover_note: z.string().describe("Under 180 words"),
  answers: z.array(z.object({ question: z.string(), answer: z.string() })).describe("Answers to common application questions"),
  keywords_used: z.array(z.string()),
  resume_edits: z.array(z.object({
    original: z.string().describe("One whole line copied exactly from the resume: the summary paragraph, a skills line, or one bullet"),
    revised: z.string().describe("The rewritten line, about the same length, same facts"),
  })).describe("Up to 10 line rewrites that make the resume fit this job. Only lines worth changing."),
});
export type Tailored = z.infer<typeof TailorSchema>;

const SYSTEM = `You tailor a candidate's real resume to one job. Rules:
- Use only facts in the resume. Every bullet must quote the resume phrase it is based on, word for word.
- Reorder and reword for the job's language and keywords; do not add skills, employers, titles, numbers or dates that are not in the resume.
- Answer common questions (why this company, relevant AI experience, leadership example) from the resume and the candidate's profile notes. Never answer salary, visa or demographic questions; those come from the candidate's saved answers.
- resume_edits turn the real resume file into a tailored version. Only edit the summary paragraph, skills lines and experience bullets.
  Never edit the name, contact line, headline, job titles, employers, dates, education or publications.
  Copy each original line exactly. Keep each revised line close to the original length so the layout still fits on the page.
  If a line starts with a label such as "Kroger Shopping Assistant:" or "Agentic AI & GenAI:", keep that label unchanged.
  Every number, tool and claim in a revised line must already appear in the resume.`;

export async function tailor(client: ClaudeClient, job: Job, resume: string, profileNotes: string): Promise<Tailored | null> {
  const out = await structured(client, {
    schema: TailorSchema,
    system: SYSTEM,
    user: `<resume>\n${resume}\n</resume>\n<profile_notes>\n${profileNotes}\n</profile_notes>\n<job>\n${job.title} at ${job.company}\n${job.description.slice(0, 12000)}\n</job>`,
    effort: "medium",
    maxTokens: 12000,
  });
  return out ? { ...out, bullets: groundedBullets(out.bullets, resume), resume_edits: safeEdits(out.resume_edits ?? [], resume) } : null;
}

/**
 * Keeps only edits that point at a real resume line and leave protected details alone:
 * the original must be in the resume, contact details are never touched, and no new numbers may appear.
 */
export function safeEdits(edits: Tailored["resume_edits"], resume: string): Tailored["resume_edits"] {
  const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  const r = norm(resume);
  const numbers = (s: string) => new Set(s.match(/\d+(?:[.,]\d+)?%?/g) ?? []);
  const resumeNumbers = numbers(resume);
  return edits.filter((e) => {
    const o = e.original.trim();
    if (o.length < 25 || !r.includes(norm(o))) return false;
    if (/@|\+?\d{3}[-. ]\d{3}[-. ]\d{4}|visa|linkedin\.com/i.test(o)) return false;
    return [...numbers(e.revised)].every((n) => resumeNumbers.has(n));
  }).slice(0, 10);
}

/** Drops any bullet whose quoted source is not actually in the resume (guards against invented experience). */
export function groundedBullets(bullets: Tailored["bullets"], resume: string): Tailored["bullets"] {
  const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").replace(/[^\w ]/g, "").trim();
  const r = norm(resume);
  return bullets.filter((b) => b.source_quote.trim().length >= 12 && r.includes(norm(b.source_quote)));
}
