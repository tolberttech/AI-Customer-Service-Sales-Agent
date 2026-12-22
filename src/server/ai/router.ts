import type { AiModel } from "@/generated/prisma/client";
import { systemDb } from "../db";
import { AppError } from "../errors";
import { recordAiCall } from "../usage";
import { anthropicProvider } from "./providers/anthropic";
import { geminiProvider } from "./providers/gemini";
import { offlineProvider } from "./providers/offline";
import { openaiProvider } from "./providers/openai";
import type { LlmProvider, SessionOptions, Usage } from "./types";

export const PROVIDERS: Record<string, LlmProvider> = {
  anthropic: anthropicProvider,
  openai: openaiProvider,
  gemini: geminiProvider,
  offline: offlineProvider,
};

const OFFLINE: AiModel = {
  id: "offline:rules", provider: "offline", model: "offline-rules", label: "Offline rules", tier: "fast",
  inputPerMTok: 0, outputPerMTok: 0, cacheReadPerMTok: 0, enabled: true, priority: 9999,
};

/** Cheap heuristic: routine questions go to a fast model, reasoning-heavy ones to a stronger model. */
export function classifyComplexity(message: string, turnCount: number): "fast" | "smart" {
  const questions = (message.match(/\?/g) ?? []).length;
  const hard = /\b(compare|difference|versus|vs|which (one|is better)|complain|refund|not working|broken|cancel|negotiat|discount|bulk|wholesale|custom|quote|quotation|why)\b/i;
  return message.length > 400 || questions > 2 || turnCount > 16 || hard.test(message) ? "smart" : "fast";
}

/** Models to try, best match first. Later entries are used only if earlier ones fail. */
export async function modelChain(preference: string, tier: "fast" | "smart"): Promise<AiModel[]> {
  const rows = (await systemDb.aiModel.findMany({ where: { enabled: true }, orderBy: { priority: "asc" } })).filter((m) =>
    PROVIDERS[m.provider]?.configured(),
  );
  const chosen = rows.filter((m) => m.id === preference);
  const chain = [...new Set([...chosen, ...rows.filter((m) => m.tier === tier), ...rows])];
  if (chain.length) return chain.slice(0, 3);
  if (offlineProvider.configured()) return [OFFLINE];
  throw new AppError("No AI provider is configured. Set ANTHROPIC_API_KEY, OPENAI_API_KEY or GEMINI_API_KEY.", 503);
}

export function costMicros(model: Pick<AiModel, "inputPerMTok" | "outputPerMTok" | "cacheReadPerMTok">, usage: Usage) {
  // USD per million tokens is numerically the same as micro-dollars per token.
  return Math.round(usage.input * model.inputPerMTok + usage.cached * model.cacheReadPerMTok + usage.output * model.outputPerMTok);
}

/** One-shot structured generation with provider fallback, validated by the caller's zod schema. */
export async function generateJson<T>(args: {
  workspaceId: string;
  conversationId?: string;
  purpose: string;
  tier: "fast" | "smart";
  system: string;
  prompt: string;
  schema: Record<string, unknown>;
  validate: (value: unknown) => T;
}): Promise<{ data: T; model: string }> {
  let lastError: unknown;
  for (const model of await modelChain("auto", args.tier)) {
    const started = Date.now();
    const options: SessionOptions = {
      model: model.model, tier: args.tier, system: args.system, turns: [{ role: "user", content: args.prompt }], output: args.schema,
    };
    const meta = { workspaceId: args.workspaceId, conversationId: args.conversationId, purpose: args.purpose, model };
    try {
      const res = await PROVIDERS[model.provider].open(options).step();
      await recordAiCall({ ...meta, usage: res.usage, latencyMs: Date.now() - started, ok: res.stop === "end" });
      if (res.stop !== "end") throw new Error(`Model stopped early: ${res.stop}`);
      return { data: args.validate(JSON.parse(res.text)), model: model.id };
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError;
}
