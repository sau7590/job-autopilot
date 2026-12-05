import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import type { z } from "zod";

export type ClaudeClient = Pick<Anthropic, "beta">;

/** One structured-output call. Returns null on refusal or unparseable output. */
export async function structured<S extends z.ZodType>(
  client: ClaudeClient,
  opts: { schema: S; system: string; user: string; effort?: "low" | "medium" | "high"; model?: string; maxTokens?: number },
): Promise<z.infer<S> | null> {
  const response = await client.beta.messages.parse({
    model: opts.model ?? process.env.CLAUDE_MODEL ?? "claude-opus-5-5",
    max_tokens: opts.maxTokens ?? 8000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    output_config: { effort: opts.effort ?? "medium", format: betaZodOutputFormat(opts.schema) },
    system: [{ type: "text", text: opts.system, cache_control: { type: "ephemeral" } }],
    messages: [{ role: "user", content: opts.user }],
  });
  if (response.stop_reason === "refusal") return null;
  return (response.parsed_output as z.infer<S> | null) ?? null;
}
