import { z } from "zod";
import { structured, type ClaudeClient } from "@/lib/claude";

/**
 * Grows the companies we watch from your network: employers where your 1st-degree connections work and companies you
 * follow on LinkedIn. Claude (Haiku) sorts each name once: is it an employer that hires senior AI/ML engineers or
 * AI leaders in the US, and what is its website? Relevant ones join the watchlist; the scan then finds their job board
 * or careers page. Each name is judged once and remembered.
 */
export const CompanySchema = z.object({
  companies: z.array(z.object({
    name: z.string().describe("Exactly as given"),
    relevant: z.boolean().describe("Hires senior AI/ML engineers, forward deployed engineers or AI/data science managers in the United States"),
    domain: z.string().describe("Main website domain like databricks.com, or empty if unsure"),
  })),
});

export interface Candidate { name: string; connections: number; follows: boolean }

export function companyPrompt(list: Candidate[]): string {
  return list.map((c) => `${c.name}${c.connections ? ` (${c.connections} connections)` : ""}${c.follows ? " (followed)" : ""}`).join("\n");
}

export async function classifyCompanies(client: ClaudeClient, list: Candidate[], model = process.env.SCORER_MODEL) {
  if (!list.length) return [];
  const r = await structured(client, {
    schema: CompanySchema, model, effort: "low", maxTokens: 12000,
    system: `You sort employer names for a job seeker targeting Forward Deployed Engineer, Applied AI and Senior/Lead AI or Data Science Manager roles in the United States (remote or Dallas-Fort Worth).
For each name, say whether the employer plausibly hires for those roles in the US (tech companies, AI startups, cloud and data platforms, consultancies with AI practices, large enterprises with AI/ML teams such as banks, retailers, insurers and healthcare). Mark not relevant: universities, schools, staffing agencies, tiny local businesses, government bodies, employers with no US presence, self-employment and placeholders like "Confidential" or "Stealth".
Give the main website domain when you know it. Return every name exactly as given.`,
    user: companyPrompt(list),
  });
  const byName = new Map((r?.companies ?? []).map((c) => [c.name.trim().toLowerCase(), c]));
  return list.map((c) => {
    const hit = byName.get(c.name.trim().toLowerCase());
    return { name: c.name, relevant: !!hit?.relevant, domain: (hit?.domain ?? "").toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/\/.*$/, ""), judged: !!hit };
  });
}
