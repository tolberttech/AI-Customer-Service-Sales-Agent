import { systemDb, withTenant } from "../db";
import { reportError } from "../errors";
import { searchKnowledge } from "../knowledge/search";
import { getEntitlements } from "../plans";
import { recordAiCall } from "../usage";
import { contextBlock, customerTurn, systemPrompt } from "./prompt";
import { classifyComplexity, modelChain, PROVIDERS } from "./router";
import { availableTools, executeTool, toLlmTools, type ToolContext } from "./tools";
import type { LlmTurn } from "./types";

const MAX_STEPS = 7;
const HISTORY = 30;

export interface AgentReply {
  text: string;
  model: string;
  latencyMs: number;
  handover?: string;
  unanswered: string[];
  sources: { id: string; title: string }[];
  tools: { name: string; ok: boolean }[];
}

/** Produces a reply to the latest customer message(s). Does not write the reply; see conversations.ts. */
export async function runAgent(workspaceId: string, conversationId: string): Promise<AgentReply> {
  const started = Date.now();
  const [data, entitlements] = await Promise.all([
    withTenant(workspaceId, async (db) => {
      const conversation = await db.conversation.findUniqueOrThrow({ where: { id: conversationId }, include: { agent: true, contact: true } });
      const messages = await db.message.findMany({ where: { conversationId, role: { not: "SYSTEM" } }, orderBy: { createdAt: "desc" }, take: HISTORY });
      return { conversation, messages: messages.reverse(), workspace: await db.workspace.findUniqueOrThrow({ where: { id: workspaceId } }) };
    }),
    getEntitlements(workspaceId),
  ]);
  const { conversation, messages, workspace } = data;
  const { agent, contact } = conversation;

  // Customer messages not yet answered form the current turn.
  let split = messages.length;
  while (split > 0 && messages[split - 1].role === "CUSTOMER") split--;
  const question = messages.slice(split).map((m) => m.content).join("\n");
  const passages = await searchKnowledge(workspaceId, question, 4);

  const turns: LlmTurn[] = [];
  for (const m of messages.slice(0, split)) {
    const role = m.role === "CUSTOMER" ? "user" : "assistant";
    if (!turns.length && role === "assistant") continue; // providers require the customer to speak first
    const content = role === "user" ? customerTurn(m.content, []) : m.content;
    const prev = turns.at(-1);
    if (prev?.role === role) prev.content += `\n${content}`;
    else turns.push({ role, content });
  }
  turns.push({ role: "user", content: customerTurn(question, passages) });

  const allowed = availableTools(entitlements, agent);
  const tools = toLlmTools(allowed);
  const system = systemPrompt(agent, workspace, { sales: agent.salesEnabled, tools: allowed.map((t) => t.name) });
  const context = contextBlock(workspace, contact, conversation.channelType);
  const tier = classifyComplexity(question, messages.length);
  const chain = await modelChain(entitlements.has("custom_agent") ? agent.model : "auto", tier);

  let lastError: unknown;
  for (const model of chain) {
    const ctx: ToolContext = {
      workspace, agent, conversation, contact, entitlements,
      effects: { unanswered: [], sources: new Map(passages.map((p) => [p.id, p])), mutated: false },
    };
    const used: AgentReply["tools"] = [];
    const seen = [system, context, ...turns.map((t) => t.content)];
    try {
      const session = PROVIDERS[model.provider].open({ model: model.model, tier, system, context, turns, tools });
      let results: Parameters<typeof session.step>[0];
      for (let step = 0; step < MAX_STEPS; step++) {
        const t0 = Date.now();
        const meta = { workspaceId, agentId: agent.id, conversationId, purpose: "reply", model };
        const res = await session.step(results).catch(async (e: Error) => {
          await recordAiCall({ ...meta, usage: { input: 0, output: 0, cached: 0 }, latencyMs: Date.now() - t0, ok: false, error: e.message });
          throw e;
        });
        await recordAiCall({ ...meta, usage: res.usage, latencyMs: Date.now() - t0, ok: res.stop === "end" || res.stop === "tools", error: res.stop });
        if (res.stop === "tools" && res.toolCalls.length) {
          results = [];
          for (const call of res.toolCalls) {
            const out = await executeTool(ctx, allowed, call.name, call.input);
            used.push({ name: call.name, ok: !out.isError });
            seen.push(out.output);
            results.push({ id: call.id, name: call.name, ...out });
          }
          continue;
        }
        if (res.stop === "refused" || res.stop === "truncated" || !res.text) throw new Error(`Model ended without a usable reply (${res.stop})`);
        return {
          text: removeUnknownLinks(res.text, seen.join("\n")).slice(0, 4000),
          model: model.id,
          latencyMs: Date.now() - started,
          handover: ctx.effects.handover,
          unanswered: ctx.effects.unanswered,
          sources: [...new Map([...ctx.effects.sources.values()].map((p) => [p.sourceId, { id: p.sourceId, title: p.title }])).values()],
          tools: used,
        };
      }
      throw new Error("Agent exceeded its step limit");
    } catch (error) {
      lastError = error;
      await reportError(`agent.${model.provider}`, error, workspaceId);
      // Records were already created; starting over on another model could repeat them.
      if (ctx.effects.mutated) break;
    }
  }
  throw lastError;
}

/** A link the model did not receive from the business, a tool or the customer is invented or injected. */
export function removeUnknownLinks(text: string, known: string): string {
  return text.replace(/https?:\/\/[^\s<>"')\]]+/gi, (match) => {
    const url = match.replace(/[.,;:!?]+$/, "");
    return known.includes(url) ? match : "[link removed]";
  });
}

/** Cost and call count for one conversation; used in the inbox. */
export async function conversationCost(workspaceId: string, conversationId: string) {
  const r = await systemDb.aiCall.aggregate({ where: { workspaceId, conversationId }, _sum: { costMicros: true }, _count: true });
  return { calls: r._count, usd: Number(r._sum.costMicros ?? 0) / 1e6 };
}
