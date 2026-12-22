import Anthropic from "@anthropic-ai/sdk";
import { env } from "../../env";
import type { LlmProvider, LlmSession, SessionOptions, StepResult, ToolResult } from "../types";

type Beta = Anthropic.Beta.Messages.BetaMessageParam;

class AnthropicSession implements LlmSession {
  private client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY, timeout: 60_000, maxRetries: 2 });
  private messages: Beta[];

  constructor(private o: SessionOptions) {
    this.messages = o.turns.map((t) => ({ role: t.role, content: t.content }));
  }

  async step(results?: ToolResult[]): Promise<StepResult> {
    if (results) {
      this.messages.push({
        role: "user",
        content: results.map((r) => ({
          type: "tool_result" as const,
          tool_use_id: r.id,
          content: r.output,
          is_error: r.isError,
        })),
      });
    }
    // On a safety decline the API retries on a permitted model within the same call. Haiku has no server-side fallback.
    const fallback = !this.o.model.includes("haiku");
    const response = await this.client.beta.messages.create({
      model: this.o.model,
      max_tokens: this.o.maxTokens ?? 16_000,
      system: [
        { type: "text", text: this.o.system, cache_control: { type: "ephemeral" } },
        ...(this.o.context ? [{ type: "text" as const, text: this.o.context }] : []),
      ],
      messages: this.messages,
      tools: this.o.tools?.map((t) => ({
        name: t.name,
        description: t.description,
        input_schema: t.parameters as Anthropic.Beta.Messages.BetaTool.InputSchema,
      })),
      output_config: {
        effort: this.o.tier === "smart" ? "medium" : "low",
        ...(this.o.output ? { format: { type: "json_schema" as const, schema: this.o.output } } : {}),
      },
      ...(fallback ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const } : {}),
    });
    this.messages.push({ role: "assistant", content: response.content as Anthropic.Beta.Messages.BetaContentBlockParam[] });

    const reason = response.stop_reason as string;
    return {
      text: response.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("\n").trim(),
      // Tool inputs are only trustworthy when the model finished the turn asking for tools.
      toolCalls:
        reason === "tool_use"
          ? response.content.flatMap((b) => (b.type === "tool_use" ? [{ id: b.id, name: b.name, input: b.input }] : []))
          : [],
      usage: {
        input: response.usage.input_tokens + (response.usage.cache_creation_input_tokens ?? 0),
        cached: response.usage.cache_read_input_tokens ?? 0,
        output: response.usage.output_tokens,
      },
      stop:
        reason === "tool_use"
          ? "tools"
          : reason === "refusal"
            ? "refused"
            : reason === "max_tokens" || reason === "schema_enforcement_failed"
              ? "truncated"
              : "end",
    };
  }
}

export const anthropicProvider: LlmProvider = {
  id: "anthropic",
  label: "Anthropic",
  configured: () => !!env.ANTHROPIC_API_KEY,
  open: (o) => new AnthropicSession(o),
};
