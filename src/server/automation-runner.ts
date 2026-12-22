import type { LeadStage } from "@/generated/prisma/client";
import { formatMoney } from "@/lib/money";
import { formatDateTime } from "@/lib/time";
import { ACTIONS, notify, type AutomationAction, type EventContext } from "./automations";
import { handOver, sendAutomatedMessage } from "./conversations";
import { STAGES } from "./crm";
import { systemDb } from "./db";
import { env } from "./env";
import { AppError } from "./errors";
import { scheduleFollowUp } from "./leads";
import { mailOwners } from "./mail";
import { createDraftOrder, createQuotation, type LineItem } from "./sales";

export async function executeRun(runId: string) {
  // Claim first so a retried job cannot repeat actions.
  const claimed = await systemDb.automationRun.updateMany({ where: { id: runId, status: "scheduled" }, data: { status: "running" } });
  if (!claimed.count) return;
  const run = await systemDb.automationRun.findUniqueOrThrow({ where: { id: runId }, include: { automation: true } });
  const ctx = run.payload as unknown as EventContext;
  const log: string[] = [];
  let failed = false;
  if (!run.automation.enabled) {
    await systemDb.automationRun.update({ where: { id: runId }, data: { status: "skipped", log: ["Automation was switched off"], finishedAt: new Date() } });
    return;
  }
  for (const action of run.automation.actions as unknown as AutomationAction[]) {
    const label = ACTIONS[action.type]?.label ?? action.type;
    try {
      log.push(`${label}: ${await act(run.workspaceId, action, ctx)}`);
    } catch (error) {
      failed = true;
      log.push(`${label}: failed. ${(error as Error).message}`);
      break;
    }
  }
  await systemDb.automationRun.update({ where: { id: runId }, data: { status: failed ? "failed" : "done", log, finishedAt: new Date() } });
}

async function act(workspaceId: string, action: AutomationAction, ctx: EventContext): Promise<string> {
  const text = await fill(workspaceId, action.text ?? "", ctx);
  const link = ctx.conversationId ? `inbox/${ctx.conversationId}` : ctx.leadId ? `leads/${ctx.leadId}` : undefined;
  switch (action.type) {
    case "send_message": {
      if (!ctx.conversationId) return "skipped, there is no conversation";
      const problem = await sendAutomatedMessage(workspaceId, ctx.conversationId, text);
      return problem ? `not sent. ${problem}` : "sent";
    }
    case "notify_staff":
      await notify(workspaceId, text, "", link);
      return "done";
    case "email_owner": {
      const ws = await systemDb.workspace.findUniqueOrThrow({ where: { id: workspaceId } });
      await mailOwners(workspaceId, `${ws.name}: ${text.slice(0, 80)}`, text, link ? { label: "Open", url: `${env.APP_URL}/app/${ws.slug}/${link}` } : undefined);
      return "sent";
    }
    case "handover":
      if (!ctx.conversationId) return "skipped, there is no conversation";
      await handOver(workspaceId, ctx.conversationId, "Routed by an automation");
      return "done";
    case "create_task":
      if (!ctx.contactId) return "skipped, there is no customer";
      await scheduleFollowUp({ workspaceId, contactId: ctx.contactId, conversationId: ctx.conversationId, leadId: ctx.leadId, title: text || "Follow up", dueAt: new Date(Date.now() + 864e5) });
      return "created, due in 24 hours";
    case "add_tag": {
      if (!ctx.contactId) return "skipped, there is no customer";
      const contact = await systemDb.contact.findFirstOrThrow({ where: { id: ctx.contactId, workspaceId } });
      await systemDb.contact.update({ where: { id: contact.id }, data: { tags: [...new Set([...contact.tags, text.trim()])] } });
      return `tagged "${text.trim()}"`;
    }
    case "set_stage": {
      const stage = text.trim().toUpperCase() as LeadStage;
      if (!STAGES.includes(stage)) throw new AppError(`"${text}" is not a lead stage`);
      if (!ctx.leadId) return "skipped, there is no lead";
      await systemDb.lead.updateMany({ where: { id: ctx.leadId, workspaceId }, data: { stage, convertedAt: stage === "CONVERTED" ? new Date() : null } });
      await systemDb.leadEvent.create({ data: { workspaceId, leadId: ctx.leadId, body: `Moved to ${stage} by an automation` } });
      return stage;
    }
    case "create_quote": {
      if (!ctx.contactId) return "skipped, there is no customer";
      const productIds = await mentionedProducts(workspaceId, ctx.conversationId);
      if (!productIds.length) return "skipped, no catalog item was mentioned";
      const q = await createQuotation({ workspaceId, contactId: ctx.contactId, conversationId: ctx.conversationId, aiAssisted: true }, productIds.map((productId) => ({ productId, quantity: 1 })));
      if (ctx.conversationId) await sendAutomatedMessage(workspaceId, ctx.conversationId, `Here is your quotation ${q.number} for ${formatMoney(q.totalMinor, q.currency)}: ${env.APP_URL}/q/${q.publicToken}`);
      return `created ${q.number}`;
    }
    case "create_order": {
      if (!ctx.contactId) return "skipped, there is no customer";
      const q = await systemDb.quotation.findFirst({ where: { workspaceId, contactId: ctx.contactId, validUntil: { gt: new Date() } }, orderBy: { createdAt: "desc" } });
      if (!q) return "skipped, there is no valid quotation";
      const order = await createDraftOrder(
        { workspaceId, contactId: ctx.contactId, conversationId: ctx.conversationId, aiAssisted: true },
        (q.items as unknown as LineItem[]).map((i) => ({ productId: i.productId, quantity: i.quantity })), { notes: `From quotation ${q.number}` },
      );
      return `drafted ${order.number}`;
    }
  }
}

/** Catalog items the customer named in the conversation (priced items only). */
async function mentionedProducts(workspaceId: string, conversationId?: string) {
  if (!conversationId) return [];
  const [messages, products] = await Promise.all([
    systemDb.message.findMany({ where: { workspaceId, conversationId, role: "CUSTOMER" }, select: { content: true } }),
    systemDb.product.findMany({ where: { workspaceId, active: true, priceMinor: { not: null } }, select: { id: true, name: true } }),
  ]);
  const said = messages.map((m) => m.content.toLowerCase()).join("\n");
  return products.filter((p) => said.includes(p.name.toLowerCase())).slice(0, 10).map((p) => p.id);
}

export const PLACEHOLDERS = ["{name}", "{business}", "{order}", "{order_status}", "{booking_time}", "{lead_score}"];

async function fill(workspaceId: string, template: string, ctx: EventContext) {
  if (!template.includes("{")) return template;
  const [ws, contact, order, booking, lead] = await Promise.all([
    systemDb.workspace.findUniqueOrThrow({ where: { id: workspaceId } }),
    ctx.contactId ? systemDb.contact.findFirst({ where: { id: ctx.contactId, workspaceId } }) : null,
    ctx.orderId ? systemDb.order.findFirst({ where: { id: ctx.orderId, workspaceId } }) : null,
    ctx.bookingId ? systemDb.booking.findFirst({ where: { id: ctx.bookingId, workspaceId } }) : null,
    ctx.leadId ? systemDb.lead.findFirst({ where: { id: ctx.leadId, workspaceId } }) : null,
  ]);
  const values: Record<string, string> = {
    "{name}": contact?.name || "there", "{business}": ws.name, "{order}": order?.number ?? "your order", "{order_status}": order?.status.toLowerCase() ?? "",
    "{booking_time}": booking ? formatDateTime(booking.startsAt, ws.timezone) : "", "{lead_score}": String(lead?.score ?? ""),
  };
  return template.replace(/\{\w+\}/g, (m) => values[m] ?? m);
}
