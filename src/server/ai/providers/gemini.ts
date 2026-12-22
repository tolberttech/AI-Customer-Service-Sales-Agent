import { GoogleGenAI, type Content } from "@google/genai";
import { env } from "../../env";
import type { LlmProvider, LlmSession, SessionOptions, StepResult, ToolResult } from "../types";

class GeminiSession implements LlmSession {
  private client = new GoogleGenAI({ apiKey: env.GEMINI_API_KEY, httpOptions: { timeout: 60_000 } });
  private contents: Content[];

  constructor(private o: SessionOptions) {
    this.contents = o.turns.map((t) => ({ role: t.role === "user" ? "user" : "model", parts: [{ text: t.content }] }));
  }

  async step(results?: ToolResult[]): Promise<StepResult> {
    if (results) {
      this.contents.push({
        role: "user",
        parts: results.map((r) => ({
          functionResponse: { id: r.id, name: r.name, response: r.isError ? { error: r.output } : { output: r.output } },
        })),
      });
    }
    const response = await this.client.models.generateContent({
      model: this.o.model,
      contents: this.contents,
      config: {
        systemInstruction: [this.o.system, this.o.context].filter(Boolean).join("\n\n"),
        maxOutputTokens: this.o.maxTokens ?? 16_000,
        tools: this.o.tools?.length
          ? [
              {
                functionDeclarations: this.o.tools.map((t) => ({
                  name: t.name,
                  description: t.description,
                  parametersJsonSchema: t.parameters,
                })),
              },
            ]
          : undefined,
        ...(this.o.output ? { responseMimeType: "application/json", responseJsonSchema: this.o.output } : {}),
      },
    });
    const candidate = response.candidates?.[0];
    if (candidate?.content) this.contents.push(candidate.content);
    const parts = candidate?.content?.parts ?? [];
    const calls = parts.flatMap((p, i) =>
      p.functionCall ? [{ id: p.functionCall.id ?? `call_${i}`, name: p.functionCall.name ?? "", input: p.functionCall.args ?? {} }] : [],
    );
    const usage = response.usageMetadata;
    const cached = usage?.cachedContentTokenCount ?? 0;
    const reason = String(candidate?.finishReason ?? "");
    const truncated = reason === "MAX_TOKENS" || reason === "MALFORMED_FUNCTION_CALL";
    const refused = !candidate || ["SAFETY", "PROHIBITED_CONTENT", "BLOCKLIST", "SPII", "RECITATION"].includes(reason);
    return {
      text: parts.flatMap((p) => (p.text && !p.thought ? [p.text] : [])).join("").trim(),
      toolCalls: truncated || refused ? [] : calls,
      usage: {
        input: (usage?.promptTokenCount ?? 0) - cached,
        cached,
        output: (usage?.candidatesTokenCount ?? 0) + (usage?.thoughtsTokenCount ?? 0),
      },
      stop: refused ? "refused" : truncated ? "truncated" : calls.length ? "tools" : "end",
    };
  }
}

export const geminiProvider: LlmProvider = {
  id: "gemini",
  label: "Google Gemini",
  configured: () => !!env.GEMINI_API_KEY,
  open: (o) => new GeminiSession(o),
};
