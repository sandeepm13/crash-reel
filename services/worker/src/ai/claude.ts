import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { AiAnswerSchema, type Complete } from "./explainer.js";

export interface ClaudeOptions {
  model: string;
  effort: "low" | "medium" | "high" | "xhigh" | "max";
  timeoutMs: number;
  /** For tests; production builds the client from ANTHROPIC_API_KEY or `ant auth login`. */
  client?: Pick<Anthropic, "beta">;
}

/**
 * The real model call, as a Complete function. Notes on choices:
 * - fallbacks "default": if the safety system declines the request on this model, the API
 *   retries it on another model server-side instead of failing the incident's report.
 * - effort is set explicitly because Claude Opus 5.5 defaults to medium and we want it stated.
 * - output_config.format makes the API return JSON matching our schema.
 */
export function createClaudeComplete(options: ClaudeOptions): Complete {
  const client = options.client ?? new Anthropic({ timeout: options.timeoutMs, maxRetries: 1 });
  const format = betaZodOutputFormat(AiAnswerSchema);

  return async ({ system, user, correction }) => {
    const content = correction
      ? `${user}\n\nYour previous answer could not be used: ${correction}. Answer again with only the corrected JSON object.`
      : user;
    const message = await client.beta.messages.create(
      {
        model: options.model,
        max_tokens: 4_096,
        system,
        messages: [{ role: "user", content }],
        output_config: { effort: options.effort, format },
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
      },
      { timeout: options.timeoutMs },
    );
    const text = message.content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("");
    return {
      text,
      refused: message.stop_reason === "refusal",
      usage: { inputTokens: message.usage.input_tokens, outputTokens: message.usage.output_tokens },
      model: message.model,
    };
  };
}
