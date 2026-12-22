import type { z } from "zod";

export type JsonSchema = Record<string, unknown>;
export interface LlmTool {
  name: string;
  description: string;
  parameters: JsonSchema;
}
export interface LlmTurn {
  role: "user" | "assistant";
  content: string;
}
export interface ToolCall {
  id: string;
  name: string;
  input: unknown;
}
export interface ToolResult {
  id: string;
  name: string;
  output: string;
  isError?: boolean;
}
export interface Usage {
  /** Uncached input tokens. */
  input: number;
  output: number;
  cached: number;
}
export interface StepResult {
  text: string;
  toolCalls: ToolCall[];
  usage: Usage;
  /** refused: the provider's safety system declined. truncated: output hit the token cap. */
  stop: "end" | "tools" | "refused" | "truncated";
}
export interface SessionOptions {
  model: string;
  tier: "fast" | "smart";
  /** Stable instructions; cached by providers that support it. */
  system: string;
  /** Per-request facts (time, customer) kept out of the cached prefix. */
  context?: string;
  turns: LlmTurn[];
  tools?: LlmTool[];
  /** When set, the final text is JSON matching this schema. */
  output?: JsonSchema;
  maxTokens?: number;
}

/**
 * One model conversation. Each provider keeps its own native transcript and only ever appends to it,
 * because reasoning blocks and tool-call signatures must be replayed exactly as received.
 */
export interface LlmSession {
  step(results?: ToolResult[]): Promise<StepResult>;
}
export interface LlmProvider {
  id: string;
  label: string;
  configured(): boolean;
  open(options: SessionOptions): LlmSession;
}

export type ZodObject = z.ZodObject<z.ZodRawShape>;
