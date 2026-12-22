import type { Prisma } from "@/generated/prisma/client";
import { systemDb } from "./db";

export async function audit(entry: {
  workspaceId?: string | null;
  actorId?: string | null;
  actorLabel?: string;
  action: string;
  target?: string;
  meta?: Prisma.InputJsonValue;
}) {
  await systemDb.auditLog.create({ data: { ...entry, meta: entry.meta ?? {} } });
}

/** Records who read a customer conversation, at most once an hour per person and conversation. */
export async function auditView(workspaceId: string, user: { id: string; name: string }, conversationId: string) {
  const seen = await systemDb.auditLog.findFirst({
    where: { workspaceId, actorId: user.id, action: "conversation.view", target: conversationId, createdAt: { gt: new Date(Date.now() - 36e5) } }, select: { id: true },
  });
  if (!seen) await audit({ workspaceId, actorId: user.id, actorLabel: user.name, action: "conversation.view", target: conversationId });
}
