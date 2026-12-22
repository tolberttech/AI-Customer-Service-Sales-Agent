import { afterEach, expect, it, vi } from "vitest";
import { anthropicProvider } from "@/server/ai/providers/anthropic";
import { geminiProvider } from "@/server/ai/providers/gemini";
import { openaiProvider } from "@/server/ai/providers/openai";
import type { LlmProvider } from "@/server/ai/types";

vi.mock("@/server/env", () => ({ env: { ANTHROPIC_API_KEY: "k", OPENAI_API_KEY: "k", GEMINI_API_KEY: "k" } }));
afterEach(() => vi.unstubAllGlobals());

/** Replays canned HTTP responses through the real SDKs and records what they sent. No network. */
function stub(...bodies: unknown[]) {
  const sent: { url: string; body: Record<string, unknown>; headers: Headers }[] = [];
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const req = new Request(input, init);
    sent.push({ url: req.url, body: JSON.parse(await req.text()), headers: req.headers });
    return Response.json(bodies[sent.length - 1]);
  });
  return sent;
}

const tools = [{ name: "search_products", description: "Search", parameters: { type: "object", properties: { query: { type: "string" } } } }];
async function toolRound(p: LlmProvider, model: string) {
  const s = p.open({ model, tier: "fast", system: "SYS", context: "CTX", turns: [{ role: "user", content: "shoes?" }], tools });
  const first = await s.step();
  expect(first.stop).toBe("tools");
  expect(first.toolCalls).toEqual([{ id: "c1", name: "search_products", input: { query: "shoes" } }]);
  const last = await s.step([{ id: "c1", name: "search_products", output: '{"products":[]}', isError: false }]);
  expect(last).toMatchObject({ stop: "end", text: "None today." });
  return last;
}

it("Anthropic: tool round trip, caching and refusal fallback", async () => {
  const usage = { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 90, cache_creation_input_tokens: 1 };
  const sent = stub(
    { type: "message", role: "assistant", content: [{ type: "tool_use", id: "c1", name: "search_products", input: { query: "shoes" } }], stop_reason: "tool_use", usage },
    { type: "message", role: "assistant", content: [{ type: "text", text: "None today." }], stop_reason: "end_turn", usage },
  );
  const last = await toolRound(anthropicProvider, "claude-opus-5-6");
  expect(last.usage).toEqual({ input: 11, cached: 90, output: 5 });
  expect(sent[0].headers.get("anthropic-beta")).toContain("server-side-fallback");
  expect(sent[0].body).toMatchObject({ fallbacks: "default", system: [{ text: "SYS", cache_control: { type: "ephemeral" } }, { text: "CTX" }] });
  // The second request repeats the first transcript unchanged, then appends.
  const messages = sent[1].body.messages as { role: string; content: unknown }[];
  expect(messages.map((m) => m.role)).toEqual(["user", "assistant", "user"]);
  expect(messages[2].content).toMatchObject([{ type: "tool_result", tool_use_id: "c1" }]);
});

it("Anthropic: never runs tools from a refused or cut-off turn", async () => {
  for (const [stop_reason, stop] of [["refusal", "refused"], ["max_tokens", "truncated"], ["schema_enforcement_failed", "truncated"]]) {
    stub({ type: "message", role: "assistant", content: [{ type: "tool_use", id: "c1", name: "x", input: {} }], stop_reason, usage: { input_tokens: 1, output_tokens: 1 } });
    const r = await anthropicProvider.open({ model: "claude-haiku-5-5", tier: "fast", system: "", turns: [{ role: "user", content: "x" }] }).step();
    expect(r.stop).toBe(stop);
    expect(r.toolCalls).toEqual([]);
  }
});

it("OpenAI: tool round trip without provider-side storage", async () => {
  const base = { object: "response", status: "completed", usage: { input_tokens: 100, output_tokens: 5, input_tokens_details: { cached_tokens: 90 } } };
  const sent = stub(
    { ...base, output: [{ type: "function_call", call_id: "c1", name: "search_products", arguments: '{"query":"shoes"}' }] },
    { ...base, output: [{ type: "message", role: "assistant", content: [{ type: "output_text", text: "None today.", annotations: [] }] }] },
  );
  const last = await toolRound(openaiProvider, "gpt-test");
  expect(last.usage).toEqual({ input: 10, cached: 90, output: 5 });
  expect(sent[0].body).toMatchObject({ store: false, instructions: "SYS" });
  expect((sent[1].body.input as unknown[]).at(-1)).toEqual({ type: "function_call_output", call_id: "c1", output: '{"products":[]}' });
});

it("Gemini: tool round trip", async () => {
  const usageMetadata = { promptTokenCount: 100, cachedContentTokenCount: 90, candidatesTokenCount: 4, thoughtsTokenCount: 1 };
  const sent = stub(
    { candidates: [{ content: { role: "model", parts: [{ functionCall: { id: "c1", name: "search_products", args: { query: "shoes" } }, thoughtSignature: "c2ln" }] }, finishReason: "STOP" }], usageMetadata },
    { candidates: [{ content: { role: "model", parts: [{ text: "None today." }] }, finishReason: "STOP" }], usageMetadata },
  );
  const last = await toolRound(geminiProvider, "gemini-test");
  expect(last.usage).toEqual({ input: 10, cached: 90, output: 5 });
  const contents = sent[1].body.contents as { parts: Record<string, unknown>[] }[];
  expect(contents[1].parts[0].thoughtSignature).toBe("c2ln"); // must be returned untouched
  expect(contents[2].parts[0]).toMatchObject({ functionResponse: { name: "search_products" } });
});
