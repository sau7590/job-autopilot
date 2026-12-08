/**
 * Claude API prices in US dollars per million tokens (Anthropic first-party rates, checked 2026-12-08).
 * Cache reads cost a tenth of input; cache writes (5-minute) cost 1.25 times input.
 */
export const CLAUDE_PRICES: Record<string, { input: number; output: number }> = {
  "claude-haiku-5-5": { input: 0.1, output: 0.5 },
  "claude-sonnet-5-5": { input: 2, output: 10 },
  "claude-opus-5-5": { input: 4, output: 20 },
};

export interface TokenUsage { input: number; output: number; cacheRead: number; cacheWrite: number; calls: number; model?: string }

/** Dollar cost of logged token usage. Unknown models are priced as Opus (the safe, high estimate). */
export function claudeCost(u: TokenUsage | null | undefined, fallbackModel = "claude-haiku-5-5"): number {
  if (!u) return 0;
  const p = CLAUDE_PRICES[u.model ?? fallbackModel] ?? CLAUDE_PRICES["claude-opus-5-5"];
  return (u.input * p.input + u.cacheRead * p.input * 0.1 + u.cacheWrite * p.input * 1.25 + u.output * p.output) / 1e6;
}
