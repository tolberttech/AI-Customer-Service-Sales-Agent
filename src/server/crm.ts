import type { LeadStage } from "@/generated/prisma/client";
import { emit } from "./automations";
import { systemDb } from "./db";

export const STAGES: LeadStage[] = ["NEW", "CONTACTED", "INTERESTED", "QUALIFIED", "NEGOTIATION", "CONVERTED", "LOST"];
export const STAGE_LABELS: Record<LeadStage, string> = {
  NEW: "New Lead", CONTACTED: "Contacted", INTERESTED: "Interested", QUALIFIED: "Qualified", NEGOTIATION: "Negotiation", CONVERTED: "Converted", LOST: "Lost",
};

export interface ScoreInput {
  hasEmail: boolean;
  hasPhone: boolean;
  intent: "low" | "medium" | "high" | null;
  hasQuote: boolean;
  hasOrder: boolean;
  hasBooking: boolean;
  customerMessages: number;
  negative: boolean;
}

/** Transparent, rule-based score so staff can see why a lead ranks where it does. */
export function scoreLead(i: ScoreInput): { score: number; reasons: string[] } {
  const rules: [boolean, number, string][] = [
    [i.hasPhone, 15, "Shared a phone number"],
    [i.hasEmail, 10, "Shared an email address"],
    [i.intent === "high", 30, "High purchase intent"],
    [i.intent === "medium", 15, "Some purchase intent"],
    [i.hasQuote, 15, "Requested a quotation"],
    [i.hasBooking, 20, "Requested a booking"],
    [i.hasOrder, 25, "Started an order"],
    [i.customerMessages >= 4, 5, "Engaged conversation"],
    [i.negative, -15, "Negative sentiment"],
  ];
  const hit = rules.filter(([ok]) => ok);
  return { score: Math.max(0, Math.min(100, hit.reduce((s, [, p]) => s + p, 0))), reasons: hit.map(([, p, r]) => `${r} (${p > 0 ? "+" : ""}${p})`) };
}

export async function rescoreLead(leadId: string, intent?: "low" | "medium" | "high") {
  const lead = await systemDb.lead.findUnique({ where: { id: leadId }, include: { contact: true } });
  if (!lead) return;
  const where = { workspaceId: lead.workspaceId, contactId: lead.contactId };
  const [quotes, orders, bookings, conversation, messages] = await Promise.all([
    systemDb.quotation.count({ where }),
    systemDb.order.count({ where: { ...where, status: { not: "CANCELLED" } } }),
    systemDb.booking.count({ where: { ...where, status: { not: "cancelled" } } }),
    lead.conversationId ? systemDb.conversation.findUnique({ where: { id: lead.conversationId } }) : null,
    lead.conversationId ? systemDb.message.count({ where: { conversationId: lead.conversationId, role: "CUSTOMER" } }) : 0,
  ]);
  const level = intent ?? (conversation?.intent as "low" | "medium" | "high" | undefined) ?? null;
  const { score, reasons } = scoreLead({
    hasEmail: !!lead.contact.email, hasPhone: !!lead.contact.phone, intent: level, hasQuote: quotes > 0, hasOrder: orders > 0,
    hasBooking: bookings > 0, customerMessages: messages, negative: conversation?.sentiment === "negative",
  });
  await systemDb.lead.update({ where: { id: leadId }, data: { score, scoreReasons: reasons } });
  if (score >= 70 && lead.score < 70) {
    await emit(lead.workspaceId, "lead.high_value", `lead70:${leadId}`, {
      leadId, contactId: lead.contactId, conversationId: lead.conversationId ?? undefined, facts: { score, stage: lead.stage, source: lead.source },
    });
  }
}
