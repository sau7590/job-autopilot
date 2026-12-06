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
});
export type Tailored = z.infer<typeof TailorSchema>;

const SYSTEM = `You tailor a candidate's real resume to one job. Rules:
- Use only facts in the resume. Every bullet must quote the resume phrase it is based on, word for word.
- Reorder and reword for the job's language and keywords; do not add skills, employers, titles, numbers or dates that are not in the resume.
- Answer common questions (why this company, relevant AI experience, leadership example) from the resume and the candidate's profile notes. Never answer salary, visa or demographic questions; those come from the candidate's saved answers.`;

export async function tailor(client: ClaudeClient, job: Job, resume: string, profileNotes: string): Promise<Tailored | null> {
  const out = await structured(client, {
    schema: TailorSchema,
    system: SYSTEM,
    user: `<resume>\n${resume}\n</resume>\n<profile_notes>\n${profileNotes}\n</profile_notes>\n<job>\n${job.title} at ${job.company}\n${job.description.slice(0, 12000)}\n</job>`,
    effort: "medium",
    maxTokens: 12000,
  });
  return out ? { ...out, bullets: groundedBullets(out.bullets, resume) } : null;
}

/** Drops any bullet whose quoted source is not actually in the resume (guards against invented experience). */
export function groundedBullets(bullets: Tailored["bullets"], resume: string): Tailored["bullets"] {
  const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").replace(/[^\w ]/g, "").trim();
  const r = norm(resume);
  return bullets.filter((b) => b.source_quote.trim().length >= 12 && r.includes(norm(b.source_quote)));
}
