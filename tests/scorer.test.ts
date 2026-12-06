import { describe, it, expect } from "vitest";
import { adjustedScore, buildJobPrompt, buildSystemPrompt, gradeFor, Scorer } from "@/agents/scorer";
import { DEFAULT_TRACKS } from "@/config/defaults";
import type { Job } from "@/lib/types";

const job: Job = { id: "j1", source: "lever", sourceId: "1", title: "Staff AI Engineer", company: "Beta", location: "Remote", remote: true, url: "u", description: "x".repeat(20000) };

describe("match scorer", () => {
  it("grades on fixed cut-offs", () => {
    expect([90, 75, 60, 45, 10].map(gradeFor)).toEqual(["A", "B", "C", "D", "F"]);
  });
  it("puts resumes, tracks and feedback in a cacheable system prompt", () => {
    const p = buildSystemPrompt({ resumes: { fde: "FDE RESUME" }, tracks: DEFAULT_TRACKS, preferences: "Remote or Dallas", feedbackExamples: [{ title: "AI Lead", company: "X", verdict: "bad", note: "too junior" }] });
    expect(p).toContain("FDE RESUME");
    expect(p).toContain("Forward Deployed Engineer");
    expect(p).toContain("BAD: AI Lead at X (too junior)");
    expect(p).not.toMatch(/\d{4}-\d{2}-\d{2}T/); // no timestamps, keeps the cache stable
  });
  it("truncates very long descriptions visibly", () => {
    expect(buildJobPrompt(job)).toContain("[description truncated]");
  });
  it("boosts referrals and fresh postings, capped at 100", () => {
    const now = new Date("2026-12-05T00:00:00Z");
    expect(adjustedScore(80, { hasReferral: true, postedAt: "2026-12-04T12:00:00Z", now })).toBe(88);
    expect(adjustedScore(99, { hasReferral: true, now })).toBe(100);
  });
  it("maps Claude's parsed output and returns null on refusal", async () => {
    const parsed = { score: 82, track: "fde", reasons: ["agents"], matched_skills: ["RAG"], missing_skills: [], seniority_fit: "match", work_auth_flag: false, summary: "Good" };
    const fake = (stop: string, out: unknown) => ({ beta: { messages: { parse: async () => ({ stop_reason: stop, parsed_output: out }) } } }) as never;
    const ctx = { resumes: {}, tracks: DEFAULT_TRACKS, preferences: "" };
    expect(await new Scorer(ctx, fake("end_turn", parsed)).score(job)).toMatchObject({ jobId: "j1", grade: "B", track: "fde" });
    expect(await new Scorer(ctx, fake("refusal", null)).score(job)).toBeNull();
  });
});

import { fallbackParams } from "@/lib/claude";
describe("model options", () => {
  it("sends refusal fallbacks except on Haiku", () => {
    expect(fallbackParams("claude-haiku-5-5")).toEqual({});
    expect(fallbackParams("claude-sonnet-5-5")).toMatchObject({ fallbacks: "default" });
  });
});

import { makeClaude } from "@/lib/claude";
describe("Claude client", () => {
  it("adds the workspace header only when a workspace id is set", () => {
    process.env.ANTHROPIC_API_KEY ??= "test";
    const withWs = makeClaude({ ANTHROPIC_WORKSPACE_ID: "wrkspc_123" }) as unknown as { _options: { defaultHeaders?: Record<string, string> } };
    expect(withWs._options.defaultHeaders).toEqual({ "anthropic-workspace-id": "wrkspc_123" });
    const without = makeClaude({}) as unknown as { _options: { defaultHeaders?: Record<string, string> } };
    expect(without._options.defaultHeaders).toBeUndefined();
  });
});
