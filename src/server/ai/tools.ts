import { z } from "zod";
import type { Agent, Contact, Conversation, Workspace } from "@/generated/prisma/client";
import { formatMoney } from "@/lib/money";
import { formatDateTime, isOpen, zonedToUtc, type Hours } from "@/lib/time";
import { withTenant } from "../db";
import { env } from "../env";
import { AppError } from "../errors";
import { searchKnowledge, toTsQuery, type Passage } from "../knowledge/search";
import { captureLead, normalizePhone, scheduleFollowUp } from "../leads";
import type { Entitlements, Feature } from "../plans";
import { rateLimit } from "../rate-limit";
import { createBooking, createDraftOrder, createQuotation } from "../sales";
import { rescoreLead } from "../crm";
import type { LlmTool } from "./types";

/** Everything identifying the tenant and customer comes from here, never from model output. */
export interface ToolContext {
  workspace: Workspace;
  agent: Agent;
  conversation: Conversation;
  contact: Contact;
  entitlements: Entitlements;
  /** Filled in by tools; applied together with the reply. */
  effects: { handover?: string; unanswered: string[]; sources: Map<string, Passage>; mutated: boolean };
}

interface ToolDef<S extends z.ZodType = z.ZodType> {
  name: string;
  description: string;
  input: S;
  /** Plan feature the workspace needs before the model is even told about this tool. */
  feature?: Feature;
  sales?: boolean;
  mutates?: boolean;
  run(ctx: ToolContext, input: z.output<S>): Promise<unknown>;
}
const tool = <S extends z.ZodType>(def: ToolDef<S>) => def as unknown as ToolDef;

const items = z.array(z.object({ productId: z.string().max(40).describe("id returned by search_products"), quantity: z.int().min(1).max(10_000) })).min(1).max(30);

async function ensureLead(ctx: ToolContext, interest: string, intent: "medium" | "high") {
  if (!ctx.entitlements.has("leads")) return;
  const lead = await captureLead(leadScope(ctx), { interest, intent });
  if (lead) await rescoreLead(lead.id, intent);
}
const leadScope = (ctx: ToolContext) => ({
  workspaceId: ctx.workspace.id, contactId: ctx.contact.id, conversationId: ctx.conversation.id, agentId: ctx.agent.id,
  source: ctx.conversation.channelType.toLowerCase(), createLead: ctx.entitlements.has("leads"),
});
const origin = (ctx: ToolContext) => ({ workspaceId: ctx.workspace.id, contactId: ctx.contact.id, conversationId: ctx.conversation.id, aiAssisted: true });

export const TOOLS: ToolDef[] = [
  tool({
    name: "search_knowledge",
    description: "Search the business's approved documents (policies, FAQs, delivery, payment, procedures). Use when the supplied documents do not answer the question.",
    input: z.object({ query: z.string().min(2).max(300) }),
    async run(ctx, { query }) {
      const passages = await searchKnowledge(ctx.workspace.id, query, 5);
      passages.forEach((p) => ctx.effects.sources.set(p.id, p));
      return passages.length ? { documents: passages.map((p) => ({ title: p.title, content: p.content })) } : { documents: [], message: "No matching information was found." };
    },
  }),
  tool({
    name: "search_products",
    description: "Search the product and service catalog. Returns ids, prices, stock and details. Also use it to check a price or availability, and to compare items.",
    input: z.object({ query: z.string().max(200).describe("Words describing the need; empty lists popular items"), category: z.string().max(80).optional(), maxPrice: z.number().positive().optional().describe("In whole currency units") }),
    async run(ctx, { query, category, maxPrice }) {
      const terms = toTsQuery(query).split(" | ").filter(Boolean).map((t) => t.replace(":*", ""));
      const all = await withTenant(ctx.workspace.id, (db) =>
        db.product.findMany({
          where: {
            active: true,
            ...(category ? { category: { contains: category, mode: "insensitive" as const } } : {}),
            ...(terms.length ? { OR: terms.flatMap((t) => (["name", "category", "description", "benefits"] as const).map((f) => ({ [f]: { contains: t, mode: "insensitive" as const } }))) } : {}),
          },
          take: 200,
        }),
      );
      const rank = (p: (typeof all)[number]) => terms.reduce((s, t) => s + (p.name.toLowerCase().includes(t) ? 3 : 0) + (`${p.category} ${p.description} ${p.benefits}`.toLowerCase().includes(t) ? 1 : 0), 0);
      const products = all
        .filter((p) => maxPrice === undefined || (p.priceMinor !== null && Number(p.priceMinor) <= Number(maxPrice) * 10 ** (new Intl.NumberFormat("en", { style: "currency", currency: p.currency }).resolvedOptions().maximumFractionDigits ?? 2)))
        .sort((a, b) => rank(b) - rank(a))
        .slice(0, 8)
        .map((p) => ({
          id: p.id, name: p.name, kind: p.kind, category: p.category, description: p.description.slice(0, 500), benefits: p.benefits.slice(0, 300),
          price: p.priceMinor === null ? "Price on request" : formatMoney(p.priceMinor, p.currency),
          availability: p.kind === "service" || p.stock === null ? "Available" : p.stock > 0 ? `${p.stock} in stock` : "Out of stock", url: p.url ?? undefined,
        }));
      return products.length ? { products } : { products: [], message: "I couldn't find a matching item in the catalog." };
    },
  }),
  tool({
    name: "capture_lead",
    description: "Save contact details, interests or purchase preferences the customer has shared in this conversation. Only pass what the customer actually said.",
    input: z.object({
      name: z.string().max(120).optional(), email: z.email().max(200).optional(), phone: z.string().max(30).optional(), company: z.string().max(120).optional(),
      interest: z.string().max(200).optional().describe("What they want, in a few words"), preferences: z.string().max(500).optional().describe("Budget, size, timing, etc."),
      intent: z.enum(["low", "medium", "high"]).optional().describe("How ready they are to buy"),
    }),
    mutates: true,
    async run(ctx, input) {
      await captureLead(leadScope(ctx), input);
      return { saved: true, message: "Thank you, I've saved your details and our team can reach you." };
    },
  }),
  tool({
    name: "create_quotation",
    description: "Create a formal quotation from catalog items. Prices come from the catalog. Returns a link to share with the customer.",
    input: z.object({ items }),
    feature: "sales", sales: true, mutates: true,
    async run(ctx, input) {
      const q = await createQuotation(origin(ctx), input.items);
      await ensureLead(ctx, `Quotation ${q.number}`, "medium");
      return { number: q.number, total: formatMoney(q.totalMinor, q.currency), validUntil: q.validUntil.toISOString().slice(0, 10), link: `${env.APP_URL}/q/${q.publicToken}` };
    },
  }),
  tool({
    name: "create_draft_order",
    description: "Create a draft order after the customer has agreed to the items and total. Staff confirm it afterwards. Calling again in the same conversation replaces the open draft.",
    input: z.object({ items, deliveryAddress: z.string().max(300).optional(), notes: z.string().max(500).optional(), customerAgreed: z.literal(true).describe("Only true if the customer explicitly agreed to this order") }),
    feature: "sales", sales: true, mutates: true,
    async run(ctx, input) {
      const order = await createDraftOrder(origin(ctx), input.items, input);
      await ensureLead(ctx, `Order ${order.number}`, "high");
      return {
        number: order.number, status: "draft, awaiting staff confirmation", total: formatMoney(order.totalMinor, order.currency),
        howToPay: ctx.workspace.checkoutUrl ?? (ctx.workspace.paymentInfo || "Staff will share payment details."),
      };
    },
  }),
  tool({
    name: "get_order_status",
    description: "Look up an order. If it was not placed in this conversation, the customer must supply the phone number or email used on it.",
    input: z.object({ orderNumber: z.string().max(20), phoneOrEmail: z.string().max(200).optional() }),
    async run(ctx, { orderNumber, phoneOrEmail }) {
      await rateLimit(`order-lookup:${ctx.conversation.id}`, 8, 3600);
      const order = await withTenant(ctx.workspace.id, (db) =>
        db.order.findFirst({ where: { number: orderNumber.trim().toUpperCase() }, include: { contact: { select: { id: true, phone: true, email: true } } } }),
      );
      const given = phoneOrEmail?.trim().toLowerCase();
      const phone = given ? normalizePhone(given) : undefined;
      const tail = (v?: string | null) => v?.replace(/\D/g, "").slice(-9);
      const verified =
        !!order &&
        (order.contact.id === ctx.contact.id || (!!given && order.contact.email?.toLowerCase() === given) || (!!phone && tail(phone)!.length >= 8 && tail(order.contact.phone) === tail(phone)));
      // Same answer for "no such order" and "wrong details", so numbers cannot be probed.
      if (!verified) return { found: false, message: "I couldn't match that order number with those details. Please share the order number and the phone number or email used for the order." };
      return { found: true, number: order.number, status: order.status, total: formatMoney(order.totalMinor, order.currency), updated: order.updatedAt.toISOString().slice(0, 10), message: `Order ${order.number} is ${order.status.toLowerCase()}.` };
    },
  }),
  tool({
    name: "get_bookings",
    description: "List this customer's own upcoming bookings.",
    input: z.object({}),
    async run(ctx) {
      const rows = await withTenant(ctx.workspace.id, (db) => db.booking.findMany({ where: { contactId: ctx.contact.id, startsAt: { gte: new Date() } }, orderBy: { startsAt: "asc" }, take: 10 }));
      return { bookings: rows.map((b) => ({ number: b.number, service: b.service, when: formatDateTime(b.startsAt, ctx.workspace.timezone), status: b.status })) };
    },
  }),
  tool({
    name: "request_booking",
    description: "Submit a booking or appointment request for staff to confirm.",
    input: z.object({ service: z.string().min(2).max(120), startsAt: z.string().describe("Business-local date and time, YYYY-MM-DDTHH:mm"), partySize: z.int().min(1).max(500).optional(), notes: z.string().max(500).optional() }),
    mutates: true,
    async run(ctx, input) {
      const startsAt = zonedToUtc(input.startsAt, ctx.workspace.timezone);
      if (!startsAt) throw new AppError("startsAt must look like 2026-05-01T14:30.");
      if (isOpen(ctx.workspace.hours as Hours, ctx.workspace.timezone, startsAt) === false) throw new AppError("The business is closed at that time. Offer a time within opening hours.");
      const b = await createBooking(origin(ctx), { ...input, startsAt });
      await ensureLead(ctx, input.service, "high");
      return { number: b.number, when: formatDateTime(b.startsAt, ctx.workspace.timezone), status: "requested, awaiting staff confirmation" };
    },
  }),
  tool({
    name: "schedule_follow_up",
    description: "Schedule one follow-up message to this customer. Only when they have clearly agreed to be contacted later.",
    input: z.object({ inHours: z.number().min(1).max(720), message: z.string().min(5).max(600), customerAgreed: z.literal(true) }),
    feature: "crm", mutates: true,
    async run(ctx, input) {
      const pending = await withTenant(ctx.workspace.id, async (db) => {
        await db.contact.update({ where: { id: ctx.contact.id }, data: { marketingConsent: true, consentAt: new Date() } });
        return db.followUp.count({ where: { contactId: ctx.contact.id, doneAt: null, message: { not: null } } });
      });
      if (pending >= 2) throw new AppError("This customer already has follow-ups scheduled.");
      const f = await scheduleFollowUp({ workspaceId: ctx.workspace.id, contactId: ctx.contact.id, conversationId: ctx.conversation.id, title: "AI follow-up", message: input.message, dueAt: new Date(Date.now() + input.inHours * 36e5) });
      return { scheduledFor: formatDateTime(f.dueAt, ctx.workspace.timezone) };
    },
  }),
  tool({
    name: "report_unanswered",
    description: "Record a question the business's information does not answer, so the business can add it.",
    input: z.object({ question: z.string().min(3).max(300) }),
    async run(ctx, { question }) {
      ctx.effects.unanswered.push(question);
      return { recorded: true };
    },
  }),
  tool({
    name: "request_human",
    description: "Hand this conversation to the business's staff.",
    input: z.object({ reason: z.string().min(3).max(300).describe("Short summary for staff") }),
    async run(ctx, { reason }) {
      ctx.effects.handover = reason;
      const open = isOpen(ctx.workspace.hours as Hours, ctx.workspace.timezone);
      const reachable = ctx.contact.email || ctx.contact.phone || ctx.conversation.channelType !== "WEB";
      return { message: `I've asked a member of our team to help you${open === false ? ". We're currently closed, so they will reply during opening hours" : " and they will reply here"}.${reachable ? "" : " If you leave a phone number or email, they can also reach you there."}` };
    },
  }),
];

export function availableTools(ent: Entitlements, agent: Agent): ToolDef[] {
  return TOOLS.filter((t) => (!t.feature || ent.has(t.feature)) && (!t.sales || agent.salesEnabled));
}

export function toLlmTools(defs: ToolDef[]): LlmTool[] {
  return defs.map((t) => {
    const { $schema: _schema, ...parameters } = z.toJSONSchema(t.input, { io: "input" }) as Record<string, unknown>;
    return { name: t.name, description: t.description, parameters };
  });
}

/** Validates the tool is allowed here and its input is well formed, then runs it. */
export async function executeTool(ctx: ToolContext, allowed: ToolDef[], name: string, input: unknown): Promise<{ output: string; isError: boolean }> {
  const def = allowed.find((t) => t.name === name);
  if (!def) return { output: `Tool ${name} is not available.`, isError: true };
  const parsed = def.input.safeParse(input);
  if (!parsed.success) return { output: `Invalid input: ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`, isError: true };
  if (def.mutates) ctx.effects.mutated = true;
  try {
    return { output: JSON.stringify(await def.run(ctx, parsed.data)), isError: false };
  } catch (error) {
    if (error instanceof AppError) return { output: error.message, isError: true };
    throw error;
  }
}
