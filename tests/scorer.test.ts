import { describe, it, expect } from "vitest";
import { buildJobPrompt, buildSystemPrompt, Scorer, toScore } from "@/agents/scorer";
import { DEFAULT_TRACKS } from "@/config/defaults";
import type { Job } from "@/lib/types";

const job: Job = { id: "j1", source: "lever", sourceId: "1", title: "Staff AI Engineer", company: "Beta", location: "Remote", remote: true, url: "u", description: "x".repeat(20000) };

describe("match scorer", () => {
  it("scores both tracks and lets the better one win", () => {
    const o = { fde_score: 62.4, ai_manager_score: 81, matches: ["LLMOps"], gaps: ["Java"], seniority_fit: "match" as const, work_auth_flag: false, summary: "s" };
    expect(toScore("j", o)).toMatchObject({ score: 81, fdeScore: 62, managerScore: 81, track: "ai_manager", matchedSkills: ["LLMOps"], missingSkills: ["Java"] });
    expect(toScore("j", { ...o, fde_score: 140, ai_manager_score: 81 })).toMatchObject({ score: 100, track: "fde" });
    expect(toScore("j", { ...o, fde_score: 70, ai_manager_score: 70 }).track).toBe("fde");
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
  it("maps Claude's parsed output and returns null on refusal", async () => {
    const parsed = { fde_score: 82, ai_manager_score: 60, matches: ["RAG"], gaps: [], seniority_fit: "match", work_auth_flag: false, summary: "Good" };
    const fake = (stop: string, out: unknown) => ({ beta: { messages: { parse: async () => ({ stop_reason: stop, parsed_output: out }) } } }) as never;
    const ctx = { resumes: {}, tracks: DEFAULT_TRACKS, preferences: "" };
    expect(await new Scorer(ctx, fake("end_turn", parsed)).score(job)).toMatchObject({ jobId: "j1", score: 82, track: "fde", matchedSkills: ["RAG"] });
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
