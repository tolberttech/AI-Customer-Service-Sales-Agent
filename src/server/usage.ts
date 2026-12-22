import type { AiModel } from "@/generated/prisma/client";
import { costMicros } from "./ai/router";
import type { Usage } from "./ai/types";
import { systemDb } from "./db";

export const currentPeriod = (d = new Date()) => d.toISOString().slice(0, 7);

export async function recordAiCall(c: {
  workspaceId: string;
  agentId?: string;
  conversationId?: string;
  purpose: string;
  model: Pick<AiModel, "provider" | "model" | "inputPerMTok" | "outputPerMTok" | "cacheReadPerMTok">;
  usage: Usage;
  latencyMs: number;
  ok: boolean;
  error?: string;
}) {
  const cost = costMicros(c.model, c.usage);
  await systemDb.aiCall.create({
    data: {
      workspaceId: c.workspaceId, agentId: c.agentId, conversationId: c.conversationId, purpose: c.purpose,
      provider: c.model.provider, model: c.model.model, inputTokens: c.usage.input, outputTokens: c.usage.output,
      cachedTokens: c.usage.cached, costMicros: cost, latencyMs: c.latencyMs, ok: c.ok, error: c.error?.slice(0, 500),
    },
  });
  await bumpUsage(c.workspaceId, { costMicros: cost });
}

export async function bumpUsage(
  workspaceId: string,
  by: { conversations?: number; aiReplies?: number; messages?: number; costMicros?: number },
) {
  const period = currentPeriod();
  const inc = { conversations: by.conversations ?? 0, aiReplies: by.aiReplies ?? 0, messages: by.messages ?? 0, costMicros: by.costMicros ?? 0 };
  return systemDb.usageCounter.upsert({
    where: { workspaceId_period: { workspaceId, period } },
    create: { workspaceId, period, ...inc },
    update: {
      conversations: { increment: inc.conversations },
      aiReplies: { increment: inc.aiReplies },
      messages: { increment: inc.messages },
      costMicros: { increment: inc.costMicros },
    },
  });
}

export async function getUsage(workspaceId: string, period = currentPeriod()) {
  return (
    (await systemDb.usageCounter.findUnique({ where: { workspaceId_period: { workspaceId, period } } })) ?? {
      workspaceId, period, conversations: 0, aiReplies: 0, messages: 0, costMicros: BigInt(0),
    }
  );
}
