import { z } from "zod";
import { structured, type ClaudeClient } from "@/lib/claude";

export const StrategySchema = z.object({
  suggestions: z.array(z.object({
    kind: z.enum(["title", "company", "track", "keyword"]),
    value: z.string(),
    rationale: z.string().describe("One sentence citing the stats or market signal behind it"),
  })).describe("At most 10"),
});

export interface StrategyStats {
  byTitle: { title: string; seen: number; avgScore: number; applied: number; responses: number }[];
  topMissingSkills: string[];
  topCompaniesSeen: { company: string; highScoring: number; onWatchlist: boolean }[];
  currentTitles: string[];
  currentCompanies: string[];
}

const SYSTEM = `You are a career strategist for a senior AI/ML leader and hands-on applied AI engineer.
Each week you review search statistics and recommend at most 10 changes: new job titles to search, companies to add to the watchlist,
a new track, or keywords. Only recommend what the stats support or what is a well-known adjacent role for this profile.
Never repeat something already in the current titles or companies.`;

export async function recommend(client: ClaudeClient, stats: StrategyStats, resumeSummary: string) {
  return structured(client, {
    schema: StrategySchema,
    system: SYSTEM,
    user: `<candidate>\n${resumeSummary}\n</candidate>\n<stats>\n${JSON.stringify(stats, null, 1)}\n</stats>`,
    effort: "high",
  });
}

/** Builds the stats the strategist reads from stored jobs and applications. */
export function buildStats(
  jobs: { title: string; company: string; score: number | null; status: string; missing_skills?: string[] | null }[],
  apps: { title: string; stage: string }[],
  currentTitles: string[],
  watchCompanies: string[],
): StrategyStats {
  const byTitle = new Map<string, { seen: number; total: number; applied: number; responses: number }>();
  const key = (t: string) => t.toLowerCase().replace(/\b(sr\.?|senior|staff|principal)\b/g, "").replace(/[^a-z ]/g, " ").replace(/\s+/g, " ").trim();
  for (const j of jobs) {
    const k = key(j.title);
    const e = byTitle.get(k) ?? { seen: 0, total: 0, applied: 0, responses: 0 };
    e.seen++; e.total += j.score ?? 0;
    byTitle.set(k, e);
  }
  for (const a of apps) {
    const e = byTitle.get(key(a.title));
    if (!e) continue;
    e.applied++;
    if (a.stage !== "applied" && a.stage !== "ghosted") e.responses++;
  }
  const missing = new Map<string, number>();
  for (const j of jobs) for (const m of j.missing_skills ?? []) missing.set(m, (missing.get(m) ?? 0) + 1);
  const companies = new Map<string, number>();
  for (const j of jobs) if ((j.score ?? 0) >= 70) companies.set(j.company, (companies.get(j.company) ?? 0) + 1);
  const watch = new Set(watchCompanies.map((c) => c.toLowerCase()));
  return {
    byTitle: [...byTitle].map(([title, e]) => ({ title, seen: e.seen, avgScore: Math.round(e.total / e.seen), applied: e.applied, responses: e.responses }))
      .sort((a, b) => b.seen - a.seen).slice(0, 30),
    topMissingSkills: [...missing].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([m]) => m),
    topCompaniesSeen: [...companies].sort((a, b) => b[1] - a[1]).slice(0, 20)
      .map(([company, highScoring]) => ({ company, highScoring, onWatchlist: watch.has(company.toLowerCase()) })),
    currentTitles,
    currentCompanies: watchCompanies,
  };
}
