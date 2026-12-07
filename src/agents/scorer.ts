import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import type { Job, ScoreResult, Track } from "@/lib/types";
import { fallbackParams, makeClaude } from "@/lib/claude";

export const ScoreSchema = z.object({
  fde_score: z.number().describe("0 to 100: fit against the Forward Deployed Engineer / Applied AI resume"),
  ai_manager_score: z.number().describe("0 to 100: fit against the Senior/Lead AI Manager resume"),
  matches: z.array(z.string()).describe("Up to 6 short, concrete things in the job that the candidate has"),
  gaps: z.array(z.string()).describe("Up to 6 short, concrete things the job asks for that the candidate lacks; empty if none"),
  seniority_fit: z.enum(["under", "match", "over"]),
  work_auth_flag: z.boolean(),
  summary: z.string().describe("One sentence"),
});

/** The two resume tracks every job is scored against, with equal weight. */
export const SCORE_TRACKS = ["fde", "ai_manager"] as const;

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
Score the job twice, 0 to 100, with equal care: once against the Forward Deployed Engineer / Applied AI Architect resume
(fde_score) and once against the Senior/Lead AI Manager resume (ai_manager_score). Each score answers: how strong an
applicant is the candidate for this job with that resume?
- 85+: title, seniority, domain and must-have skills all match; a top-10% applicant.
- 70-84: strong fit with one real gap.
- 55-69: plausible stretch.
- below 55: weak fit, wrong level, or wrong domain.
matches: the specific skills, domains and experience in the posting that the candidate has (e.g. "multi-agent orchestration",
"Python/FastAPI", "customer-facing AI deployment"). gaps: what the posting requires that the candidate lacks (e.g. "active
TS/SCI clearance", "heavy Java/Scala"). Keep each item under 8 words. Set work_auth_flag when the posting restricts work
authorization, needs a clearance, or says no sponsorship. Never invent facts about the candidate.`;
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
    return toScore(job.id, response.parsed_output);
  }
}

const clamp = (n: number) => Math.max(0, Math.min(100, Math.round(n)));

/** Claude's two track scores into one result: the job's score is the better track's score, and that track wins. */
export function toScore(jobId: string, o: z.infer<typeof ScoreSchema>): ScoreResult {
  // Constraints are enforced here, not in the schema, so a slightly long list never fails the parse.
  const fdeScore = clamp(o.fde_score), managerScore = clamp(o.ai_manager_score);
  const track = managerScore > fdeScore ? "ai_manager" : "fde";
  return {
    jobId,
    score: Math.max(fdeScore, managerScore),
    fdeScore,
    managerScore,
    track,
    matchedSkills: o.matches.slice(0, 6),
    missingSkills: o.gaps.slice(0, 6),
    seniorityFit: o.seniority_fit,
    workAuthFlag: o.work_auth_flag,
    summary: o.summary,
  };
}
