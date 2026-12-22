import type { ChannelType, Conversation, Prisma } from "@/generated/prisma/client";
import { runAgent } from "./ai/agent";
import { emit, notify } from "./automations";
import { deliver, markChannel, WindowClosedError, type InboundMessage } from "./channels";
import { systemDb, withTenant } from "./db";
import { AppError, reportError } from "./errors";
import { enqueue } from "./jobs/queue";
import { getEntitlements, usageAllowance } from "./plans";
import { bumpUsage } from "./usage";

export interface Escalation {
  keywords?: string[];
  maxUnanswered?: number;
  onComplaint?: boolean;
}

export async function startConversation(o: {
  workspaceId: string; agentId: string; contactId: string; channelType: ChannelType; channelId?: string; visitorTokenHash?: string; isTest?: boolean; welcome?: string;
}): Promise<Conversation> {
  const conversation = await withTenant(o.workspaceId, (db) => {
    const { welcome, ...data } = o;
    return db.conversation.create({ data: { ...data, ...(welcome ? { messages: { create: { workspaceId: o.workspaceId, role: "AI" as const, content: welcome } } } : {}) } });
  });
  if (!o.isTest) {
    await bumpUsage(o.workspaceId, { conversations: 1 });
    await emit(o.workspaceId, "conversation.started", `conversation:${conversation.id}`, {
      conversationId: conversation.id, contactId: o.contactId, facts: { channel: o.channelType.toLowerCase() },
    });
  }
  return conversation;
}

/** Stores a customer message. Returns false for a duplicate delivery of the same external message. */
export async function receiveMessage(workspaceId: string, conversationId: string, content: string, externalId?: string): Promise<boolean> {
  const stored = await withTenant(workspaceId, async (db) => {
    const r = await db.message.createMany({ data: [{ workspaceId, conversationId, role: "CUSTOMER", content: content.slice(0, 4000), externalId }], skipDuplicates: true });
    if (!r.count) return false;
    const now = new Date();
    const c = await db.conversation.update({ where: { id: conversationId }, data: { lastCustomerAt: now, lastMessageAt: now, unread: true } });
    // A customer writing back reopens a resolved conversation with the AI in charge.
    if (c.status === "RESOLVED") {
      await db.conversation.update({ where: { id: conversationId }, data: { status: "AI", resolvedAt: null, assigneeId: null, handoverReason: null, unansweredCount: 0 } });
    }
    return true;
  });
  if (stored) await bumpUsage(workspaceId, { messages: 1 });
  return stored;
}

interface NewMessage {
  role: "AI" | "STAFF" | "SYSTEM";
  content: string;
  staffId?: string;
  extra?: Partial<Prisma.MessageUncheckedCreateInput>;
}

async function push(workspaceId: string, conversationId: string, m: NewMessage, deliverIt = true) {
  const message = await withTenant(workspaceId, (db) => db.message.create({ data: { workspaceId, conversationId, role: m.role, content: m.content, staffId: m.staffId, ...m.extra } }));
  if (deliverIt) await deliverMessage(workspaceId, conversationId, message.id, m.content);
  return message;
}

async function deliverMessage(workspaceId: string, conversationId: string, messageId: string, text: string) {
  const c = await systemDb.conversation.findUniqueOrThrow({ where: { id: conversationId } });
  if (c.channelType === "WEB" || !c.channelId) return;
  const [channel, identity, lastIn] = await Promise.all([
    systemDb.channel.findFirst({ where: { id: c.channelId, workspaceId } }),
    systemDb.contactIdentity.findFirst({ where: { workspaceId, contactId: c.contactId, type: c.channelType } }),
    systemDb.message.findFirst({ where: { conversationId, role: "CUSTOMER" }, orderBy: { createdAt: "desc" } }),
  ]);
  try {
    if (!channel?.enabled || !identity) throw new Error("This channel is disconnected or paused.");
    const externalId = await deliver(channel, identity.externalId, text, { lastCustomerAt: c.lastCustomerAt, replyTo: lastIn?.externalId ?? undefined });
    await systemDb.message.update({ where: { id: messageId }, data: { externalId } });
    if (channel.lastError) await markChannel(channel.id, { lastError: null });
  } catch (error) {
    const reason = (error as Error).message.slice(0, 300);
    await systemDb.message.update({ where: { id: messageId }, data: { delivery: "failed", deliveryError: reason } });
    if (channel && !(error instanceof WindowClosedError)) await markChannel(channel.id, { lastError: reason });
    await notify(workspaceId, "A message could not be delivered", reason, `inbox/${conversationId}`);
  }
}

/** Generates and sends the AI's answer to whatever the customer has said since the last reply. */
export async function replyToCustomer(workspaceId: string, conversationId: string): Promise<void> {
  const conversation = await systemDb.conversation.findFirst({ where: { id: conversationId, workspaceId }, include: { agent: true } });
  if (!conversation || conversation.status !== "AI") return;
  const latest = await systemDb.message.findFirst({ where: { conversationId, role: { not: "SYSTEM" } }, orderBy: [{ createdAt: "desc" }, { id: "desc" }] });
  if (latest?.role !== "CUSTOMER") return;

  const rules = conversation.agent.escalation as Escalation;
  const lower = latest.content.toLowerCase();
  const keyword = rules.keywords?.find((k) => k.trim() && lower.includes(k.trim().toLowerCase()));
  if (keyword) return handOver(workspaceId, conversationId, `Customer used the phrase "${keyword}"`, latest.id);
  if (!conversation.agent.enabled) return handOver(workspaceId, conversationId, "The AI agent is switched off", latest.id);

  const allowance = await usageAllowance(workspaceId);
  if (!conversation.isTest && (!allowance.canReply || (await agentLimitReached(conversation.agent.id, conversation.agent.monthlyReplyLimit)))) {
    await notifyOnce(workspaceId, "Monthly AI limit reached", "New customer messages are waiting for your team. Upgrade or enable overage in Billing.", "billing");
    return handOver(workspaceId, conversationId, "Monthly AI limit reached", latest.id);
  }

  let reply: Awaited<ReturnType<typeof runAgent>>;
  try {
    reply = await runAgent(workspaceId, conversationId);
  } catch (error) {
    await reportError("agent", error, workspaceId);
    return handOver(workspaceId, conversationId, "The AI could not answer because of a technical problem", latest.id);
  }

  const unanswered = reply.unanswered.length > 0;
  const count = unanswered ? conversation.unansweredCount + 1 : 0;
  const tooMany = !!rules.maxUnanswered && count >= rules.maxUnanswered;
  const handover = reply.handover ?? (tooMany ? `The AI could not answer ${count} questions in a row` : undefined);
  const live = !!handover && (await getEntitlements(workspaceId)).has("handover");

  const saved = await withTenant(workspaceId, async (db) => {
    // Lock the conversation so a takeover and this reply cannot cross.
    const [row] = await db.$queryRaw<{ status: string }[]>`SELECT "status"::text FROM "Conversation" WHERE "id" = ${conversationId} FOR UPDATE`;
    if (row?.status !== "AI") return null;
    const newest = await db.message.findFirst({ where: { conversationId, role: { not: "SYSTEM" } }, orderBy: [{ createdAt: "desc" }, { id: "desc" }] });
    if (newest?.id !== latest.id) return null; // superseded: the run for the newer message answers both
    const message = await db.message.create({
      data: {
        workspaceId, conversationId, role: "AI", content: reply.text, model: reply.model, latencyMs: reply.latencyMs, answered: !unanswered,
        sources: reply.sources, tools: reply.tools,
      },
    });
    for (const q of reply.unanswered) await db.message.create({ data: { workspaceId, conversationId, role: "SYSTEM", content: `Unanswered: ${q}` } });
    await db.conversation.update({
      where: { id: conversationId },
      data: { lastMessageAt: new Date(), unansweredCount: count, ...(handover ? { handoverReason: handover, handoverAt: new Date(), ...(live ? { status: "WAITING" as const } : {}) } : {}) },
    });
    return message;
  });
  if (!saved) return;
  await deliverMessage(workspaceId, conversationId, saved.id, reply.text);
  if (conversation.isTest) return;
  await bumpUsage(workspaceId, { aiReplies: 1 });
  if (handover) await notify(workspaceId, live ? "A customer needs your team" : "A customer asked for your team", handover, `inbox/${conversationId}`);
  // Debounced: at most one analysis per conversation per 2-minute bucket.
  await enqueue("conversation.analyse", { conversationId }, { workspaceId, runAt: new Date(Date.now() + 60_000), uniqueKey: `analyse:${conversationId}:${Math.floor(Date.now() / 120_000)}` });
}

async function agentLimitReached(agentId: string, limit: number) {
  if (!limit) return false;
  const start = new Date();
  start.setUTCDate(1);
  start.setUTCHours(0, 0, 0, 0);
  return (await systemDb.message.count({ where: { role: "AI", model: { not: null }, createdAt: { gte: start }, conversation: { agentId, isTest: false } } })) >= limit;
}

async function notifyOnce(workspaceId: string, title: string, body: string, href: string) {
  const recent = await systemDb.notification.findFirst({ where: { workspaceId, title, createdAt: { gte: new Date(Date.now() - 864e5) } } });
  if (!recent) await notify(workspaceId, title, body, href);
}

/** Rule- or failure-driven handover: tells the customer and puts the conversation in the staff queue. */
export async function handOver(workspaceId: string, conversationId: string, reason: string, answeringId?: string) {
  const live = (await getEntitlements(workspaceId)).has("handover");
  const moved = await withTenant(workspaceId, async (db) => {
    const r = await db.conversation.updateMany({
      where: { id: conversationId, status: "AI" },
      data: { handoverReason: reason, handoverAt: new Date(), unread: true, lastMessageAt: new Date(), ...(live ? { status: "WAITING" } : {}) },
    });
    return r.count > 0;
  });
  if (!moved) return;
  if (answeringId) {
    await push(workspaceId, conversationId, {
      role: "AI",
      content: "Thanks for your message. I'm passing this to a member of our team, who will get back to you. If you'd like a call or an email, please leave your number or address here.",
    });
  }
  await notify(workspaceId, "A customer needs your team", reason, `inbox/${conversationId}`);
}

/** Staff takes control. From this point replyToCustomer refuses to answer for the AI. */
export async function takeOver(workspaceId: string, conversationId: string, staffId: string) {
  await withTenant(workspaceId, (db) =>
    db.conversation.update({ where: { id: conversationId }, data: { status: "HUMAN", assigneeId: staffId, lastStaffAt: new Date(), unread: false, resolvedAt: null } }),
  );
}

export async function sendStaffMessage(workspaceId: string, conversationId: string, staffId: string, content: string) {
  const c = await withTenant(workspaceId, (db) => db.conversation.findUnique({ where: { id: conversationId } }));
  if (!c) throw new AppError("Conversation not found.", 404);
  if (c.status !== "HUMAN") await takeOver(workspaceId, conversationId, staffId);
  await withTenant(workspaceId, (db) => db.conversation.update({ where: { id: conversationId }, data: { lastStaffAt: new Date(), lastMessageAt: new Date(), unread: false } }));
  return push(workspaceId, conversationId, { role: "STAFF", content, staffId });
}

/** Messages sent by automations and follow-ups. They never interrupt a conversation a person is handling. */
export async function sendAutomatedMessage(workspaceId: string, conversationId: string, content: string): Promise<string | null> {
  const message = await withTenant(workspaceId, async (db) => {
    // Same lock as replyToCustomer, so this cannot cross with a staff takeover.
    const [row] = await db.$queryRaw<{ status: string }[]>`SELECT "status"::text FROM "Conversation" WHERE "id" = ${conversationId} FOR UPDATE`;
    if (!row) throw new AppError("Conversation not found.", 404);
    if (row.status === "HUMAN" || row.status === "WAITING") return null;
    return db.message.create({ data: { workspaceId, conversationId, role: "AI", content } });
  });
  if (!message) return "A person is handling this conversation";
  await deliverMessage(workspaceId, conversationId, message.id, content);
  const saved = await systemDb.message.findUniqueOrThrow({ where: { id: message.id } });
  return saved.delivery === "failed" ? saved.deliveryError : null;
}

export async function resolveConversation(workspaceId: string, conversationId: string) {
  const c = await withTenant(workspaceId, (db) => db.conversation.update({ where: { id: conversationId }, data: { status: "RESOLVED", resolvedAt: new Date(), unread: false } }));
  await emit(workspaceId, "conversation.resolved", `resolved:${c.id}:${c.resolvedAt!.getTime()}`, {
    conversationId, contactId: c.contactId, facts: { channel: c.channelType.toLowerCase(), topic: c.topic ?? "" },
  });
}

/** Finds or creates the customer and conversation for a message from an external channel. */
export async function handleInbound(channelId: string, m: InboundMessage) {
  const channel = await systemDb.channel.findUnique({ where: { id: channelId }, include: { agent: true } });
  if (!channel?.enabled) return;
  const { workspaceId, type } = channel;
  const ws = await systemDb.workspace.findUniqueOrThrow({ where: { id: workspaceId } });
  if (ws.status !== "ACTIVE") return;
  await markChannel(channel.id, { lastEventAt: new Date() });

  const contactId = await withTenant(workspaceId, async (db) => {
    await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`${workspaceId}:${type}:${m.from}`}))`;
    const known = await db.contactIdentity.findUnique({ where: { workspaceId_type_externalId: { workspaceId, type, externalId: m.from } } });
    if (known) return known.contactId;
    const contact = await db.contact.create({
      data: {
        workspaceId, name: m.name ?? "", source: type.toLowerCase(),
        phone: type === "WHATSAPP" ? `+${m.from}` : undefined, email: type === "EMAIL" ? m.from : undefined,
        identities: { create: { workspaceId, type, externalId: m.from } },
      },
    });
    return contact.id;
  });
  const existing = await systemDb.conversation.findFirst({ where: { workspaceId, contactId, channelId, isTest: false }, orderBy: { lastMessageAt: "desc" } });
  const fresh = existing && Date.now() - existing.lastMessageAt.getTime() < 7 * 864e5;
  let conversation = fresh ? existing : null;
  if (!conversation) {
    const allowance = await usageAllowance(workspaceId);
    conversation = await startConversation({ workspaceId, agentId: channel.agentId, contactId, channelType: type, channelId });
    if (!allowance.canStart) {
      await receiveMessage(workspaceId, conversation.id, m.text, m.externalId);
      await notifyOnce(workspaceId, "Monthly conversation limit reached", "New conversations are waiting for your team. Upgrade or enable overage in Billing.", "billing");
      return handOver(workspaceId, conversation.id, "Monthly conversation limit reached", m.externalId);
    }
  }
  await receiveMessage(workspaceId, conversation.id, m.text, m.externalId);
  // Also after a duplicate: a retried job must still answer. Replying is a no-op once answered.
  await replyToCustomer(workspaceId, conversation.id);
}
