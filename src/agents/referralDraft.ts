import { z } from "zod";
import { structured, type ClaudeClient } from "@/lib/claude";
import type { Connection } from "./referrals";

/** One short LinkedIn message per contact asking for a referral to one job, naming the job and its link or id. */
export const DraftSchema = z.object({
  drafts: z.array(z.object({ contact: z.string().describe("Contact's full name, exactly as given"), message: z.string() })),
});

export interface ReferralJob { title: string; company: string; url: string; jobId: string; track: string; summary?: string }

/** The job's own id where its link carries one (LinkedIn, Greenhouse, Lever, Ashby, Indeed), for the message. */
export function jobIdFrom(url: string, fallback: string): string {
  const m = url.match(/linkedin\.com\/jobs\/view\/(?:[^/?]*-)?(\d{6,})/) ?? url.match(/[?&](?:jk|gh_jid)=([\w-]+)/) ?? url.match(/\/jobs\/(\d{5,})/)
    ?? url.match(/(?:lever\.co|ashbyhq\.com)\/[^/]+\/([0-9a-f-]{8,})/i);
  return m?.[1] ?? fallback.split(":").pop() ?? fallback;
}

export async function draftReferralMessages(client: ClaudeClient, job: ReferralJob, contacts: Connection[], resume: string, model = process.env.CLAUDE_MODEL) {
  const r = await structured(client, {
    schema: DraftSchema, model, effort: "low", maxTokens: 3000,
    system: `You write LinkedIn direct messages for a job seeker asking a 1st-degree connection for a referral.
Each message: under 90 words, warm and specific, no flattery, no em dashes. Greet by first name, name the exact job title and include the job link and job id,
give one or two concrete reasons the candidate fits (from the resume only, never invented), and make the ask easy ("would you be open to referring me?
happy to send my resume"). Adjust to the contact: a recruiter can be asked directly; a peer or leader can be asked for a referral or a quick word with the hiring manager.`,
    user: `Job: ${job.title} at ${job.company}\nJob link: ${job.url}\nJob id: ${job.jobId}\nResume track: ${job.track === "ai_manager" ? "Senior/Lead AI Manager" : "Forward Deployed Engineer / Applied AI"}\n${job.summary ? `Fit summary: ${job.summary}\n` : ""}
Contacts:\n${contacts.map((c) => `- ${c.firstName} ${c.lastName}, ${c.position} at ${c.company}`).join("\n")}

<resume>\n${resume.slice(0, 12000)}\n</resume>`,
  });
  return r?.drafts ?? [];
}
