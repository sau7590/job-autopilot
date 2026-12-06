import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import type { z } from "zod";

export type ClaudeClient = Pick<Anthropic, "beta">;

/**
 * The one place Claude clients are made. Keys created at the organization level must name a workspace:
 * set ANTHROPIC_WORKSPACE_ID (Console > Workspaces) or use a key created inside a workspace.
 */
export function makeClaude(env: Record<string, string | undefined> = process.env): Anthropic {
  const workspace = env.ANTHROPIC_WORKSPACE_ID?.trim();
  return new Anthropic({ ...(workspace ? { defaultHeaders: { "anthropic-workspace-id": workspace } } : {}) });
}

/** Server-side refusal fallbacks exist for Opus 5.5, Sonnet 5.5 and Fable models; Haiku has none, so send nothing there. */
export function fallbackParams(model: string) {
  return /haiku/.test(model) ? {} : { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const };
}

/** One structured-output call. Returns null on refusal or unparseable output. */
export async function structured<S extends z.ZodType>(
  client: ClaudeClient,
  opts: { schema: S; system: string; user: string; effort?: "low" | "medium" | "high"; model?: string; maxTokens?: number },
): Promise<z.infer<S> | null> {
  const model = opts.model || process.env.CLAUDE_MODEL || "claude-opus-5-5";
  const response = await client.beta.messages.parse({
    model,
    max_tokens: opts.maxTokens ?? 8000,
    ...fallbackParams(model),
    output_config: { effort: opts.effort ?? "medium", format: betaZodOutputFormat(opts.schema) },
    system: [{ type: "text", text: opts.system, cache_control: { type: "ephemeral" } }],
    messages: [{ role: "user", content: opts.user }],
  });
  if (response.stop_reason === "refusal") return null;
  return (response.parsed_output as z.infer<S> | null) ?? null;
}
