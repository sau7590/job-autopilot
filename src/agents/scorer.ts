import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import type { Job, ScoreResult, Track } from "@/lib/types";
import { fallbackParams, makeClaude } from "@/lib/claude";

export const ScoreSchema = z.object({
  score: z.number().describe("0 to 100"),
  track: z.enum(["fde", "ai_manager", "genai_architect"]),
  reasons: z.array(z.string()).describe("Up to 4"),
  matched_skills: z.array(z.string()).describe("Up to 10"),
  missing_skills: z.array(z.string()).describe("Up to 8"),
  seniority_fit: z.enum(["under", "match", "over"]),
  work_auth_flag: z.boolean(),
  summary: z.string(),
});

export function gradeFor(score: number): ScoreResult["grade"] {
  if (score >= 85) return "A";
  if (score >= 70) return "B";
  if (score >= 55) return "C";
  if (score >= 40) return "D";
  return "F";
}

export interface ScorerContext {
  resumes: Record<string, string>; // resumeKey -> plain text
  tracks: Track[];
  preferences: string; // free text: locations, salary, dislikes
  feedbackExamples?: { title: string; company: string; verdict: "good" | "bad"; note?: string }[];
}

export function buildSystemPrompt(ctx: ScorerContext): string {
  const tracks = ctx.tracks
    .map((t) => `- ${t.id} (${t.name}); resume "${t.resumeKey}"; target titles: ${t.titles.join(", ")}`)
    .join("\n");
  const resumes = Object.entries(ctx.resumes)
    .map(([k, v]) => `<resume key="${k}">\n${v}\n</resume>`)
    .join("\n\n");
  const feedback = (ctx.feedbackExamples ?? [])
    .slice(-20)
    .map((f) => `- ${f.verdict.toUpperCase()}: ${f.title} at ${f.company}${f.note ? ` (${f.note})` : ""}`)
    .join("\n");
  return `You are a senior technical recruiter scoring job postings for one candidate. Be calibrated: most postings are not a strong fit.

Candidate's search tracks:
${tracks}

Candidate preferences:
${ctx.preferences}

${resumes}
${feedback ? `\nThe candidate's past verdicts on scored jobs (learn their taste from these):\n${feedback}\n` : ""}
Scoring rubric (0-100):
- 85+: title, seniority, domain and must-have skills all match; candidate would be a top-10% applicant.
- 70-84: strong fit with one gap.
- 55-69: plausible stretch.
- below 55: weak fit, wrong level, or wrong domain.
Pick the track whose resume fits best. Set work_auth_flag when the posting restricts work authorization, needs a clearance, or says no sponsorship. Reasons and summary are short and concrete. Never invent facts about the candidate.`;
}

export function buildJobPrompt(job: Job): string {
  const desc = job.description.length > 12000 ? job.description.slice(0, 12000) + " [description truncated]" : job.description;
  return `<job>
Title: ${job.title}
Company: ${job.company}
Location: ${job.location || "unspecified"}${job.remote ? " (remote)" : ""}
Salary: ${job.salaryMin ? `${job.salaryMin}-${job.salaryMax ?? "?"}` : "not listed"}
Source: ${job.source}

${desc}
</job>`;
}

export class Scorer {
  constructor(
    private ctx: ScorerContext,
    private client: Anthropic = makeClaude(),
    private model = process.env.SCORER_MODEL || "claude-opus-5-5",
  ) {}

  /** Tokens used so far, for the scan log. */
  usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, calls: 0 };

  async score(job: Job): Promise<ScoreResult | null> {
    const response = await this.client.beta.messages.parse({
      model: this.model,
      max_tokens: 4000,
      ...fallbackParams(this.model),
      output_config: { effort: "low", format: betaZodOutputFormat(ScoreSchema) },
      system: [{ type: "text", text: buildSystemPrompt(this.ctx), cache_control: { type: "ephemeral" } }],
      messages: [{ role: "user", content: buildJobPrompt(job) }],
    });
    const u = response.usage;
    if (u) {
      this.usage.input += u.input_tokens ?? 0; this.usage.output += u.output_tokens ?? 0;
      this.usage.cacheRead += u.cache_read_input_tokens ?? 0; this.usage.cacheWrite += u.cache_creation_input_tokens ?? 0;
    }
    this.usage.calls++;
    if (response.stop_reason === "refusal" || !response.parsed_output) return null;
    const o = response.parsed_output;
    // Constraints are enforced here, not in the schema, so a slightly long list never fails the parse.
    const score = Math.max(0, Math.min(100, Math.round(o.score)));
    return {
      jobId: job.id,
      score,
      grade: gradeFor(score),
      track: o.track,
      reasons: o.reasons.slice(0, 4),
      matchedSkills: o.matched_skills.slice(0, 10),
      missingSkills: o.missing_skills.slice(0, 8),
      seniorityFit: o.seniority_fit,
      workAuthFlag: o.work_auth_flag,
      summary: o.summary,
    };
  }
}

/** Boosts applied after Claude's score: warm referral and freshness. */
export function adjustedScore(base: number, opts: { hasReferral: boolean; postedAt?: string; now?: Date }): number {
  let s = base;
  if (opts.hasReferral) s += 5;
  if (opts.postedAt) {
    const hours = ((opts.now ?? new Date()).getTime() - new Date(opts.postedAt).getTime()) / 36e5;
    if (hours <= 48) s += 3;
  }
  return Math.min(100, s);
}
