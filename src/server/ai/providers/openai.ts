import OpenAI from "openai";
import { env } from "../../env";
import type { LlmProvider, LlmSession, SessionOptions, StepResult, ToolResult } from "../types";

class OpenAiSession implements LlmSession {
  private client = new OpenAI({ apiKey: env.OPENAI_API_KEY, timeout: 60_000, maxRetries: 2 });
  private input: OpenAI.Responses.ResponseInputItem[];

  constructor(private o: SessionOptions) {
    this.input = o.turns.map((t) => ({ role: t.role, content: t.content }));
    if (o.context) this.input.unshift({ role: "developer", content: o.context });
  }

  async step(results?: ToolResult[]): Promise<StepResult> {
    for (const r of results ?? []) {
      this.input.push({ type: "function_call_output", call_id: r.id, output: r.isError ? `ERROR: ${r.output}` : r.output });
    }
    const response = await this.client.responses.create({
      model: this.o.model,
      instructions: this.o.system,
      input: this.input,
      max_output_tokens: this.o.maxTokens ?? 16_000,
      // Do not retain customer conversations at the provider; carry reasoning state ourselves.
      store: false,
      include: ["reasoning.encrypted_content"],
      reasoning: { effort: this.o.tier === "smart" ? "medium" : "low" },
      tools: this.o.tools?.map((t) => ({
        type: "function" as const,
        name: t.name,
        description: t.description,
        parameters: t.parameters,
        strict: false,
      })),
      ...(this.o.output
        ? { text: { format: { type: "json_schema" as const, name: "result", schema: this.o.output, strict: false } } }
        : {}),
    });
    this.input.push(...(response.output as OpenAI.Responses.ResponseInputItem[]));

    const calls = response.output.flatMap((item) => (item.type === "function_call" ? [item] : []));
    const refused = response.output.some((i) => i.type === "message" && i.content.some((c) => c.type === "refusal"));
    const complete = response.status === "completed";
    const cached = response.usage?.input_tokens_details?.cached_tokens ?? 0;
    return {
      text: response.output_text.trim(),
      toolCalls: complete ? calls.map((c) => ({ id: c.call_id, name: c.name, input: parse(c.arguments) })) : [],
      usage: { input: (response.usage?.input_tokens ?? 0) - cached, cached, output: response.usage?.output_tokens ?? 0 },
      stop: refused ? "refused" : !complete ? "truncated" : calls.length ? "tools" : "end",
    };
  }
}

function parse(json: string): unknown {
  try {
    return JSON.parse(json);
  } catch {
    return null; // rejected by the tool's schema validation, which tells the model to retry
  }
}

export const openaiProvider: LlmProvider = {
  id: "openai",
  label: "OpenAI",
  configured: () => !!env.OPENAI_API_KEY,
  open: (o) => new OpenAiSession(o),
};
