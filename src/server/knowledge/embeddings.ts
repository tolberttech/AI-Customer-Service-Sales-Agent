import { GoogleGenAI } from "@google/genai";
import OpenAI from "openai";
import { env } from "../env";
import { recordAiCall } from "../usage";

export const EMBEDDING_DIMS = 1536;
const MODELS = {
  openai: { model: "text-embedding-3-small", usdPerMTok: 0.02 },
  gemini: { model: "gemini-embedding-001", usdPerMTok: 0.15 },
};

export function embeddingProvider(): keyof typeof MODELS | null {
  const available = { openai: !!env.OPENAI_API_KEY, gemini: !!env.GEMINI_API_KEY };
  const preferred = env.EMBEDDING_PROVIDER as keyof typeof MODELS | undefined;
  if (preferred && available[preferred]) return preferred;
  return available.openai ? "openai" : available.gemini ? "gemini" : null;
}

/** Returns null when no embedding provider is configured; search then uses full text only. */
export async function embed(workspaceId: string, texts: string[], kind: "document" | "query") {
  const provider = embeddingProvider();
  if (!provider || !texts.length) return null;
  const { model, usdPerMTok } = MODELS[provider];
  const started = Date.now();
  const vectors: number[][] = [];
  let tokens = 0;
  for (let i = 0; i < texts.length; i += 64) {
    const batch = texts.slice(i, i + 64);
    if (provider === "openai") {
      const res = await new OpenAI({ apiKey: env.OPENAI_API_KEY, timeout: 30_000 }).embeddings.create({ model, input: batch, dimensions: EMBEDDING_DIMS });
      vectors.push(...res.data.map((d) => d.embedding));
      tokens += res.usage.prompt_tokens;
    } else {
      const res = await new GoogleGenAI({ apiKey: env.GEMINI_API_KEY }).models.embedContent({
        model, contents: batch,
        config: { outputDimensionality: EMBEDDING_DIMS, taskType: kind === "query" ? "RETRIEVAL_QUERY" : "RETRIEVAL_DOCUMENT" },
      });
      vectors.push(...(res.embeddings ?? []).map((e) => e.values ?? []));
      tokens += Math.ceil(batch.join("").length / 4); // the API does not report embedding tokens
    }
  }
  await recordAiCall({
    workspaceId, purpose: "embedding", latencyMs: Date.now() - started, ok: true,
    model: { provider, model, inputPerMTok: usdPerMTok, outputPerMTok: 0, cacheReadPerMTok: 0 },
    usage: { input: tokens, output: 0, cached: 0 },
  });
  return { vectors, model };
}
