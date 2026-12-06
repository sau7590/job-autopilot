import { z } from "zod";
import { structured, type ClaudeClient } from "@/lib/claude";

export const EmailLabel = z.enum(["confirmation", "recruiter_reply", "assessment", "interview", "rejection", "offer", "job_alert", "other"]);

export const InboxSchema = z.object({
  label: EmailLabel,
  company: z.string().describe("Hiring company, or empty if unknown"),
  role: z.string().describe("Role title mentioned, or empty"),
  next_step: z.string().describe("One short action for the candidate, or empty"),
  deadline: z.string().describe("ISO date of any deadline mentioned, or empty"),
});
export type InboxResult = z.infer<typeof InboxSchema>;

export interface IncomingEmail {
  id: string;
  threadId?: string;
  from: string;
  subject: string;
  body: string;
  receivedAt: string;
}

/** Cheap rules first; Claude only for mail the rules can't place. */
export function quickLabel(e: IncomingEmail): InboxResult["label"] | null {
  const s = `${e.subject} ${e.body.slice(0, 600)}`.toLowerCase();
  if (/thank you for (applying|your application)|thanks for applying|application (was )?received|we('ve| have) received your application|your application was sent to|application (has been )?submitted|application confirmation/.test(s)) return "confirmation";
  if (/unfortunately|not (to )?move forward|decided to pursue other|position has been filled|no longer under consideration/.test(s)) return "rejection";
  if (/job alert|jobs you may be interested in|new jobs for you/.test(s)) return "job_alert";
  return null;
}

const SYSTEM = `You sort a job seeker's inbox. Label each email:
confirmation (application received), recruiter_reply (a person reaching out or replying), assessment (coding test, take-home, questionnaire),
interview (scheduling or invitation), rejection, offer, job_alert (automated job listings), other.
Extract the hiring company and role if stated. next_step is one short instruction, such as "Pick an interview slot by Friday".`;

export async function classifyEmail(client: ClaudeClient, e: IncomingEmail): Promise<InboxResult> {
  const quick = quickLabel(e);
  if (quick === "job_alert") return { label: quick, company: "", role: "", next_step: "", deadline: "" };
  const out = await structured(client, {
    schema: InboxSchema,
    system: SYSTEM,
    user: `From: ${e.from}\nSubject: ${e.subject}\nReceived: ${e.receivedAt}\n\n${e.body.slice(0, 8000)}`,
    effort: "low",
    maxTokens: 2000,
  });
  return out ?? { label: quick ?? "other", company: "", role: "", next_step: "", deadline: "" };
}

/** Links an email to the most likely application by company name. */
export function matchApplication<T extends { id: number; company: string; title: string }>(company: string, apps: T[], fromAddr = ""): T | undefined {
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
  const c = norm(company);
  const domain = norm(fromAddr.split("@")[1]?.split(".")[0] ?? "");
  return apps.find((a) => (c && norm(a.company).includes(c)) || (c && c.includes(norm(a.company)))) ??
    apps.find((a) => domain.length > 2 && norm(a.company).includes(domain));
}

export const STAGE_FOR_LABEL: Partial<Record<InboxResult["label"], string>> = {
  recruiter_reply: "recruiter_reply",
  assessment: "assessment",
  interview: "interview",
  rejection: "rejected",
  offer: "offer",
};

/** "Your application was sent to Atlassian" (LinkedIn Easy Apply) and similar subjects name the company directly. */
export function companyFromSubject(subject: string): string {
  const m = subject.match(/application (?:was sent to|to|for .+? at)\s+(.+?)\s*$/i) ?? subject.match(/thank(?:s| you) for applying (?:to|at)\s+(.+?)[!.]?\s*$/i);
  return m ? m[1].replace(/[!.]+$/, "").trim() : "";
}

/**
 * Finds the job a confirmation email is about: same company, then the closest title.
 * Approved jobs win over ones still waiting in the queue.
 */
export function matchJob<T extends { id: string; company: string; title: string; status: string }>(company: string, role: string, jobs: T[]): T | undefined {
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
  const c = norm(company);
  if (c.length < 2) return undefined;
  const words = new Set(role.toLowerCase().split(/\W+/).filter((w) => w.length > 2));
  const candidates = jobs.filter((j) => { const jc = norm(j.company); return jc && (jc.includes(c) || c.includes(jc)); });
  const score = (j: T) => j.title.toLowerCase().split(/\W+/).filter((w) => words.has(w)).length * 10 + (j.status === "approved" ? 5 : 0);
  return candidates.sort((a, b) => score(b) - score(a))[0];
}
