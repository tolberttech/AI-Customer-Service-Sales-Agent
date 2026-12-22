"use server";

import { enqueue } from "@/server/jobs/queue";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { toMinor } from "@/lib/money";
import { zonedToUtc } from "@/lib/time";
import { checkbox, tenantAction, text } from "@/server/action";
import { emit, notify } from "@/server/automations";
import { resolveConversation, sendStaffMessage, takeOver } from "@/server/conversations";
import { rescoreLead } from "@/server/crm";
import { AppError } from "@/server/errors";
import { kick } from "@/server/jobs/kick";
import { captureLead, normalizePhone, scheduleFollowUp } from "@/server/leads";
import { requireFeature } from "@/server/plans";
import { createDraftOrder, createQuotation, setOrderStatus } from "@/server/sales";
import type { Tenant } from "@/server/tenant";
import { generateRecommendations } from "@/server/ai/insights";
import { rateLimit } from "@/server/rate-limit";
import { getAnalytics } from "@/server/analytics";

const refresh = () => revalidatePath("/app", "layout");
const id = z.object({ id: z.string() });

async function assertMember(t: Tenant, userId: string) {
  if (!(await t.db((db) => db.membership.findFirst({ where: { userId } })))) throw new AppError("That person is not on your team.");
}

// ── Inbox ─────────────────────────────────────────────────
async function loadConversation(t: Tenant, conversationId: string) {
  const c = await t.db((db) => db.conversation.findUnique({ where: { id: conversationId } }));
  if (!c) throw new AppError("Conversation not found.", 404);
  return c;
}

export const takeConversation = tenantAction("inbox.take_over", "STAFF", id, async (t, i) => {
  await requireFeature(t.workspace.id, "handover");
  await loadConversation(t, i.id);
  await takeOver(t.workspace.id, i.id, t.user.id);
  refresh();
  return "You are now replying. The AI is paused in this conversation.";
});

export const sendReply = tenantAction("inbox.reply", "STAFF", z.object({ id: z.string(), text: z.string().trim().min(1, "Write a message").max(4000) }), async (t, i) => {
  await requireFeature(t.workspace.id, "handover");
  const m = await sendStaffMessage(t.workspace.id, i.id, t.user.id, i.text);
  const saved = await t.db((db) => db.message.findUniqueOrThrow({ where: { id: m.id } }));
  refresh();
  if (saved.delivery === "failed") throw new AppError(`Not delivered: ${saved.deliveryError}`);
}, { audit: false });

export const returnToAi = tenantAction("inbox.return_to_ai", "STAFF", id, async (t, i) => {
  await loadConversation(t, i.id);
  await t.db((db) => db.conversation.update({ where: { id: i.id }, data: { status: "AI", assigneeId: null, handoverReason: null, unansweredCount: 0 } }));
  // Answers a message that is still waiting; does nothing if the team already replied.
  await enqueue("message.reply", { conversationId: i.id }, { workspaceId: t.workspace.id });
  kick();
  refresh();
  return "The AI is answering this customer again.";
});

export const assignConversation = tenantAction("inbox.assign", "STAFF", z.object({ id: z.string(), assignee: z.string() }), async (t, i) => {
  await requireFeature(t.workspace.id, "handover");
  await loadConversation(t, i.id);
  await assertMember(t, i.assignee);
  await takeOver(t.workspace.id, i.id, i.assignee);
  if (i.assignee !== t.user.id) await notify(t.workspace.id, `${t.user.name} assigned you a conversation`, "", `inbox/${i.id}`, i.assignee);
  refresh();
  return "Conversation assigned.";
});

export const resolve = tenantAction("inbox.resolve", "STAFF", id, async (t, i) => {
  await loadConversation(t, i.id);
  await resolveConversation(t.workspace.id, i.id);
  kick();
  refresh();
  return "Conversation resolved.";
});

export const addNote = tenantAction("inbox.note", "STAFF", z.object({ id: z.string(), body: z.string().trim().min(1).max(3000) }), async (t, i) => {
  await loadConversation(t, i.id);
  await t.db((db) => db.note.create({ data: { workspaceId: t.workspace.id, conversationId: i.id, authorId: t.user.id, body: i.body } }));
  refresh();
  return "Note added. Only your team can see it.";
}, { audit: false });

// ── CRM ───────────────────────────────────────────────────
const stage = z.enum(["NEW", "CONTACTED", "INTERESTED", "QUALIFIED", "NEGOTIATION", "CONVERTED", "LOST"]);
const phone = z.string().trim().max(30).optional().transform((v, ctx) => {
  if (!v) return undefined;
  const n = normalizePhone(v);
  if (!n) ctx.addIssue({ code: "custom", message: "Enter a valid phone number" });
  return n;
});

export const createLead = tenantAction("lead.create", "STAFF", z.object({ name: z.string().trim().min(2).max(120), email: z.email().optional(), phone, title: z.string().trim().min(2).max(120), value: z.coerce.number().min(0).max(1e12).default(0) }), async (t, i) => {
  await requireFeature(t.workspace.id, "leads");
  const contact = await t.db(async (db) => {
    const known = i.email || i.phone ? await db.contact.findFirst({ where: { OR: [...(i.email ? [{ email: i.email }] : []), ...(i.phone ? [{ phone: i.phone }] : [])] } }) : null;
    return known ?? db.contact.create({ data: { workspaceId: t.workspace.id, name: i.name, email: i.email, phone: i.phone, source: "manual" } });
  });
  const lead = await captureLead({ workspaceId: t.workspace.id, contactId: contact.id, source: "manual", createLead: true }, { interest: i.title });
  await t.db((db) => db.lead.update({ where: { id: lead!.id }, data: { valueMinor: toMinor(i.value, t.workspace.currency), assigneeId: t.user.id, title: i.title } }));
  kick();
  refresh();
  return "Lead added.";
});

export const updateLead = tenantAction(
  "lead.update", "STAFF",
  z.object({ id: z.string(), stage: stage.optional(), assignee: z.string().optional(), value: z.coerce.number().min(0).max(1e12).optional(), lostReason: z.string().max(300).optional(), note: z.string().trim().max(2000).optional() }),
  async (t, i) => {
    await requireFeature(t.workspace.id, "crm");
    if (i.assignee && i.assignee !== "none") await assertMember(t, i.assignee);
    const { before, after } = await t.db(async (db) => {
      const lead = await db.lead.findUnique({ where: { id: i.id } });
      if (!lead) throw new AppError("Lead not found.", 404);
      const moved = i.stage && i.stage !== lead.stage;
      const events = [...(moved ? [`Moved from ${lead.stage} to ${i.stage}`] : []), ...(i.note ? [i.note] : [])];
      const updated = await db.lead.update({
        where: { id: lead.id },
        data: {
          stage: i.stage, valueMinor: i.value === undefined ? undefined : toMinor(i.value, lead.currency), assigneeId: i.assignee === undefined ? undefined : i.assignee === "none" ? null : i.assignee,
          lostReason: i.stage === "LOST" ? (i.lostReason ?? lead.lostReason) : undefined, ...(moved ? { convertedAt: i.stage === "CONVERTED" ? new Date() : null } : {}),
          events: { create: events.map((body) => ({ workspaceId: t.workspace.id, actorId: t.user.id, body })) },
        },
      });
      return { before: lead, after: updated };
    });
    if (after.assigneeId && after.assigneeId !== before.assigneeId && after.assigneeId !== t.user.id) await notify(t.workspace.id, `${t.user.name} assigned you a lead: ${after.title}`, "", `leads/${after.id}`, after.assigneeId);
    if (after.stage !== before.stage) {
      await emit(t.workspace.id, "lead.stage_changed", `stage:${after.id}:${after.stage}:${after.updatedAt.getTime()}`, { leadId: after.id, contactId: after.contactId, conversationId: after.conversationId ?? undefined, facts: { stage: after.stage, score: after.score, source: after.source } });
      kick();
    }
    await rescoreLead(after.id);
    refresh();
    return "Lead updated.";
  },
);

export const updateContact = tenantAction(
  "contact.update", "STAFF",
  z.object({ id: z.string(), name: text(120), email: z.email().optional(), phone, company: z.string().trim().max(120).optional(), tags: text(500), marketingConsent: checkbox }),
  async (t, { id: contactId, tags, ...i }) => {
    await t.db(async (db) => {
      const c = await db.contact.findUnique({ where: { id: contactId } });
      if (!c) throw new AppError("Customer not found.", 404);
      await db.contact.update({
        where: { id: c.id },
        data: { ...i, email: i.email ?? null, phone: i.phone ?? null, company: i.company ?? null, tags: [...new Set(tags.split(",").map((s) => s.trim()).filter(Boolean))], consentAt: i.marketingConsent ? (c.consentAt ?? new Date()) : null },
      });
    });
    refresh();
    return "Customer saved.";
  },
);

export const deleteContact = tenantAction("contact.delete", "ADMIN", id, async (t, i) => {
  await t.db(async (db) => {
    await db.followUp.deleteMany({ where: { contactId: i.id } });
    await db.contact.delete({ where: { id: i.id } });
  });
  refresh();
  const { redirect } = await import("next/navigation");
  redirect(`/app/${t.workspace.slug}/customers`);
});

export const createTask = tenantAction("task.create", "STAFF", z.object({ contactId: z.string(), leadId: z.string().optional(), title: z.string().trim().min(2).max(200), dueAt: z.string(), assignee: z.string().optional(), message: z.string().trim().max(600).optional() }), async (t, i) => {
  await requireFeature(t.workspace.id, "crm");
  const dueAt = zonedToUtc(i.dueAt, t.workspace.timezone);
  if (!dueAt || dueAt < new Date()) throw new AppError("Choose a time in the future.");
  if (i.assignee) await assertMember(t, i.assignee);
  const contact = await t.db((db) => db.contact.findUnique({ where: { id: i.contactId } }));
  if (!contact) throw new AppError("Customer not found.", 404);
  if (i.message && !contact.marketingConsent) throw new AppError("This customer has not agreed to follow-up messages. Create a staff reminder instead.");
  const conversation = await t.db((db) => db.conversation.findFirst({ where: { contactId: contact.id }, orderBy: { lastMessageAt: "desc" } }));
  await scheduleFollowUp({ workspaceId: t.workspace.id, contactId: contact.id, leadId: i.leadId, conversationId: conversation?.id, title: i.title, message: i.message, dueAt, assigneeId: i.assignee ?? t.user.id });
  refresh();
  return "Follow-up scheduled.";
});

export const completeTask = tenantAction("task.complete", "STAFF", id, async (t, i) => {
  await t.db((db) => db.followUp.updateMany({ where: { id: i.id }, data: { doneAt: new Date() } }));
  refresh();
  return "Done.";
});

// ── Orders, quotes, bookings ──────────────────────────────
export const changeOrder = tenantAction("order.status", "STAFF", z.object({ id: z.string(), status: z.enum(["CONFIRMED", "PAID", "SHIPPED", "DELIVERED", "CANCELLED"]) }), async (t, i) => {
  if (i.status === "CANCELLED" && !t.can("MANAGER")) throw new AppError("Only managers and above can cancel orders.", 403);
  const order = await setOrderStatus(t.workspace.id, i.id, i.status);
  kick();
  refresh();
  return `${order.number} is now ${i.status.toLowerCase()}.`;
});

export const createSale = tenantAction("sale.create", "STAFF", z.object({ kind: z.enum(["quotation", "order"]), contactId: z.string(), product: z.array(z.string()).min(1), quantity: z.array(z.coerce.number().int().min(0).max(10_000)), deliveryAddress: text(300) }), async (t, i) => {
  await requireFeature(t.workspace.id, "sales");
  const items = i.product.map((productId, n) => ({ productId, quantity: i.quantity[n] ?? 0 })).filter((x) => x.productId && x.quantity > 0);
  const origin = { workspaceId: t.workspace.id, contactId: i.contactId, aiAssisted: false };
  const doc = i.kind === "quotation" ? await createQuotation(origin, items) : await createDraftOrder(origin, items, { deliveryAddress: i.deliveryAddress });
  kick();
  refresh();
  return `${doc.number} created.`;
});

export const changeBooking = tenantAction("booking.status", "STAFF", z.object({ id: z.string(), status: z.enum(["confirmed", "cancelled", "completed"]) }), async (t, i) => {
  const b = await t.db(async (db) => {
    if (!(await db.booking.updateMany({ where: { id: i.id }, data: { status: i.status } })).count) throw new AppError("Booking not found.", 404);
    return db.booking.findUniqueOrThrow({ where: { id: i.id } });
  });
  if (i.status === "confirmed") {
    await emit(t.workspace.id, "booking.confirmed", `bookingok:${b.id}`, { bookingId: b.id, contactId: b.contactId, conversationId: b.conversationId ?? undefined, facts: { status: b.status } });
    kick();
  }
  refresh();
  return `${b.number} is now ${i.status}.`;
});

export const refreshInsights = tenantAction("insights.generate", "MANAGER", z.object({}), async (t) => {
  await requireFeature(t.workspace.id, "advanced_analytics");
  await rateLimit(`insights:${t.workspace.id}`, 10, 86_400);
  await generateRecommendations(t.workspace.id, await getAnalytics(t, 30));
  refresh();
  return "New recommendations are ready.";
});
