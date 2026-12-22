import type { Agent } from "@/generated/prisma/client";
import { randomToken, sha256 } from "./crypto";
import { startConversation } from "./conversations";
import { systemDb, withTenant } from "./db";
import { AppError } from "./errors";
import { usageAllowance } from "./plans";

export interface WidgetTheme {
  color?: string;
  position?: "left" | "right";
  title?: string;
  subtitle?: string;
  collectContact?: boolean;
}

export async function widgetAgent(key: string) {
  const agent = await systemDb.agent.findUnique({ where: { publicKey: key }, include: { workspace: true } });
  if (!agent || agent.workspace.status !== "ACTIVE") return null;
  return agent;
}
export type WidgetAgent = NonNullable<Awaited<ReturnType<typeof widgetAgent>>>;

/** The visitor's only credential: a random token, stored hashed, that opens exactly one conversation. */
export async function openVisitorSession(agent: WidgetAgent, test = false) {
  const allowance = await usageAllowance(agent.workspaceId);
  if (!test && !allowance.canStart) {
    const ws = agent.workspace;
    throw new AppError(`Chat is unavailable right now.${ws.phone || ws.email ? ` Please contact us: ${[ws.phone, ws.email].filter(Boolean).join(" or ")}.` : ""}`, 503);
  }
  const token = randomToken(32);
  const contact = await withTenant(agent.workspaceId, (db) => db.contact.create({ data: { workspaceId: agent.workspaceId, source: test ? "test" : "website" } }));
  const conversation = await startConversation({
    workspaceId: agent.workspaceId, agentId: agent.id, contactId: contact.id, channelType: "WEB", visitorTokenHash: sha256(token), isTest: test, welcome: agent.welcomeMessage,
  });
  return { token, conversation };
}

export async function visitorConversation(agent: Agent, token: string | null) {
  if (!token || token.length > 100) return null;
  return systemDb.conversation.findFirst({ where: { workspaceId: agent.workspaceId, agentId: agent.id, visitorTokenHash: sha256(token) } });
}

export async function visitorMessages(workspaceId: string, conversationId: string, after?: Date) {
  const rows = await systemDb.message.findMany({
    where: { workspaceId, conversationId, role: { not: "SYSTEM" }, ...(after ? { createdAt: { gt: after } } : {}) },
    orderBy: { createdAt: "asc" }, take: 200, select: { id: true, role: true, content: true, createdAt: true },
  });
  return rows.map((m) => ({ id: m.id, from: m.role === "CUSTOMER" ? "you" : m.role === "STAFF" ? "staff" : "ai", text: m.content, at: m.createdAt.toISOString() }));
}
