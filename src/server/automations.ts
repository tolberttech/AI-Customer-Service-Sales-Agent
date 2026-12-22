import type { Prisma } from "@/generated/prisma/client";
import { systemDb } from "./db";
import { enqueue } from "./jobs/queue";
import { getEntitlements } from "./plans";

export const TRIGGERS = {
  "conversation.started": "A new conversation starts",
  "contact.captured": "Contact details are collected",
  "lead.created": "A lead is created",
  "lead.high_value": "A lead's score reaches 70",
  "lead.stage_changed": "A lead changes stage",
  "order.created": "An order is created",
  "order.status_changed": "An order's status changes",
  "booking.created": "A booking is requested",
  "booking.confirmed": "A booking is confirmed",
  "complaint.detected": "A complaint is detected",
  "conversation.idle": "A customer goes quiet for 24 hours",
  "conversation.resolved": "A conversation is resolved",
} as const;
export type Trigger = keyof typeof TRIGGERS;

export const ACTIONS = {
  send_message: { label: "Send the customer a message", needsText: true, sensitive: true },
  notify_staff: { label: "Notify staff", needsText: true, sensitive: false },
  email_owner: { label: "Email the workspace owners", needsText: true, sensitive: false },
  handover: { label: "Hand over to a human", needsText: false, sensitive: false },
  create_task: { label: "Create a follow-up reminder", needsText: true, sensitive: false },
  add_tag: { label: "Tag the customer", needsText: true, sensitive: false },
  set_stage: { label: "Move the lead to a stage", needsText: true, sensitive: false },
  create_quote: { label: "Generate a quotation from products asked about", needsText: false, sensitive: true },
  create_order: { label: "Create a draft order from the latest quotation", needsText: false, sensitive: true },
} as const;
export type ActionType = keyof typeof ACTIONS;
export interface AutomationAction {
  type: ActionType;
  text?: string;
}
export interface AutomationCondition {
  field: string;
  op: "eq" | "neq" | "gte" | "contains";
  value: string;
}
export const CONDITION_FIELDS = {
  channel: "Channel", stage: "Lead stage", score: "Lead score", status: "Order status", source: "Lead source", topic: "Conversation topic",
} as const;

export interface EventContext {
  conversationId?: string;
  contactId?: string;
  leadId?: string;
  orderId?: string;
  bookingId?: string;
  facts: Record<string, string | number>;
}

export function matches(conditions: AutomationCondition[], facts: EventContext["facts"]): boolean {
  return conditions.every((c) => {
    const actual = facts[c.field];
    if (actual === undefined) return false;
    const a = String(actual).toLowerCase();
    const b = c.value.toLowerCase();
    if (c.op === "eq") return a === b;
    if (c.op === "neq") return a !== b;
    if (c.op === "gte") return Number(actual) >= Number(c.value);
    return a.includes(b);
  });
}

/**
 * Publishes a business event. Matching automations become AutomationRun rows executed by the job
 * worker. `eventKey` identifies the occurrence, so retries never run an automation twice.
 */
export async function emit(workspaceId: string, trigger: Trigger, eventKey: string, ctx: EventContext) {
  const automations = await systemDb.automation.findMany({ where: { workspaceId, trigger, enabled: true } });
  if (!automations.length) return;
  const ent = await getEntitlements(workspaceId);
  if (!ent.has("automations")) return;
  for (const a of automations) {
    if (!matches(a.conditions as unknown as AutomationCondition[], ctx.facts)) continue;
    const advanced = ent.has("advanced_automations");
    if ((a.delayMinutes || a.requiresApproval) && !advanced) continue;
    const dedupeKey = `${a.id}:${eventKey}`;
    const created = await systemDb.automationRun.createMany({
      data: [{ workspaceId, automationId: a.id, dedupeKey, status: a.requiresApproval ? "awaiting_approval" : "scheduled", payload: ctx as unknown as Prisma.InputJsonValue }],
      skipDuplicates: true,
    });
    if (!created.count) continue;
    const run = await systemDb.automationRun.findUniqueOrThrow({ where: { dedupeKey } });
    if (a.requiresApproval) {
      await notify(workspaceId, `Approval needed: ${a.name}`, "An automation is waiting for a manager to approve it.", "automations");
    } else {
      await enqueue("automation.run", { runId: run.id }, { workspaceId, uniqueKey: `run:${run.id}`, runAt: new Date(Date.now() + a.delayMinutes * 60_000) });
    }
  }
}

/** href is relative to the workspace root, e.g. "inbox/abc". */
export async function notify(workspaceId: string, title: string, body = "", href?: string, userId?: string | null) {
  await systemDb.notification.create({ data: { workspaceId, title, body: body.slice(0, 500), href, userId } });
}
