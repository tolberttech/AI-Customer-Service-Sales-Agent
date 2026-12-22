import { randomInt } from "node:crypto";
import type { OrderStatus } from "@/generated/prisma/client";
import { emit } from "./automations";
import { randomToken } from "./crypto";
import { systemDb, withTenant } from "./db";
import { AppError } from "./errors";

export interface LineItem {
  productId: string;
  name: string;
  quantity: number;
  unitMinor: number;
  totalMinor: number;
}
export interface ItemRequest {
  productId: string;
  quantity: number;
}

const number = (prefix: string) => `${prefix}-${randomInt(100_000, 1_000_000)}`;

/** Prices always come from the catalog. Neither the AI nor a customer can supply one. */
export async function priceItems(workspaceId: string, requests: ItemRequest[], checkStock: boolean) {
  if (!requests.length) throw new AppError("Add at least one item.");
  const products = await withTenant(workspaceId, (db) => db.product.findMany({ where: { id: { in: requests.map((r) => r.productId) }, active: true } }));
  let currency = "";
  const items = requests.map(({ productId, quantity }): LineItem => {
    const p = products.find((x) => x.id === productId);
    if (!p) throw new AppError(`Product ${productId} was not found in the catalog.`);
    if (p.priceMinor === null) throw new AppError(`${p.name} is priced on request; staff must prepare this quote.`);
    if (checkStock && p.stock !== null && p.stock < quantity) throw new AppError(`Only ${p.stock} of ${p.name} in stock.`);
    if (currency && currency !== p.currency) throw new AppError("Items in different currencies cannot be combined.");
    currency = p.currency;
    const unitMinor = Number(p.priceMinor);
    return { productId, name: p.name, quantity, unitMinor, totalMinor: unitMinor * quantity };
  });
  return { items, currency, totalMinor: items.reduce((s, i) => s + i.totalMinor, 0) };
}

interface Origin {
  workspaceId: string;
  contactId: string;
  conversationId?: string;
  aiAssisted: boolean;
}

export async function createQuotation(o: Origin, requests: ItemRequest[], validDays = 7) {
  const priced = await priceItems(o.workspaceId, requests, false);
  return withTenant(o.workspaceId, async (db) => {
    await db.contact.findUniqueOrThrow({ where: { id: o.contactId } });
    return db.quotation.create({
      data: { ...o, ...priced, items: priced.items as unknown as object[], number: number("QUO"), publicToken: randomToken(), validUntil: new Date(Date.now() + validDays * 864e5) },
    });
  });
}

/** One open draft per conversation: asking the AI again updates it instead of creating duplicates. */
export async function createDraftOrder(o: Origin, requests: ItemRequest[], details: { deliveryAddress?: string; notes?: string }) {
  const priced = await priceItems(o.workspaceId, requests, true);
  const { order, created } = await withTenant(o.workspaceId, async (db) => {
    await db.contact.findUniqueOrThrow({ where: { id: o.contactId } });
    const data = { ...priced, items: priced.items as unknown as object[], deliveryAddress: details.deliveryAddress ?? "", notes: details.notes ?? "" };
    const open = o.conversationId ? await db.order.findFirst({ where: { conversationId: o.conversationId, status: "DRAFT" } }) : null;
    if (open) return { order: await db.order.update({ where: { id: open.id }, data }), created: false };
    return { order: await db.order.create({ data: { ...o, ...data, number: number("ORD") } }), created: true };
  });
  if (created) {
    await emit(o.workspaceId, "order.created", `order:${order.id}`, {
      orderId: order.id, contactId: o.contactId, conversationId: o.conversationId, facts: { status: "DRAFT" },
    });
  }
  return order;
}

export const ORDER_FLOW: Record<OrderStatus, OrderStatus[]> = {
  DRAFT: ["CONFIRMED", "CANCELLED"],
  CONFIRMED: ["PAID", "SHIPPED", "CANCELLED"],
  PAID: ["SHIPPED", "DELIVERED", "CANCELLED"],
  SHIPPED: ["DELIVERED"],
  DELIVERED: [],
  CANCELLED: [],
};

/** Staff-only transitions. Confirming reserves stock; cancelling returns it. */
export async function setOrderStatus(workspaceId: string, orderId: string, to: OrderStatus) {
  const order = await withTenant(workspaceId, async (db) => {
    const current = await db.order.findUnique({ where: { id: orderId } });
    if (!current) throw new AppError("Order not found.", 404);
    if (!ORDER_FLOW[current.status].includes(to)) throw new AppError(`An order cannot go from ${current.status} to ${to}.`);
    const claimed = await db.order.updateMany({
      where: { id: orderId, status: current.status },
      data: { status: to, ...(to === "PAID" ? { paidAt: new Date() } : {}) },
    });
    if (!claimed.count) throw new AppError("This order was just changed by someone else. Refresh and try again.", 409);
    const items = current.items as unknown as LineItem[];
    if (to === "CONFIRMED") {
      for (const i of items) {
        const product = await db.product.findUnique({ where: { id: i.productId } });
        if (!product || product.stock === null) continue;
        const taken = await db.product.updateMany({ where: { id: i.productId, stock: { gte: i.quantity } }, data: { stock: { decrement: i.quantity } } });
        if (!taken.count) throw new AppError(`Not enough ${i.name} in stock.`);
      }
    }
    if (to === "CANCELLED" && current.status !== "DRAFT") {
      for (const i of items) await db.product.updateMany({ where: { id: i.productId, stock: { not: null } }, data: { stock: { increment: i.quantity } } });
    }
    return db.order.findUniqueOrThrow({ where: { id: orderId } });
  });
  await emit(workspaceId, "order.status_changed", `order:${order.id}:${to}`, {
    orderId: order.id, contactId: order.contactId, conversationId: order.conversationId ?? undefined, facts: { status: to },
  });
  if (to === "PAID") {
    const lead = await systemDb.lead.findFirst({ where: { workspaceId, contactId: order.contactId, stage: { notIn: ["CONVERTED", "LOST"] } }, orderBy: { createdAt: "desc" } });
    if (lead) {
      await systemDb.lead.update({
        where: { id: lead.id },
        data: { stage: "CONVERTED", convertedAt: new Date(), events: { create: { workspaceId, body: `Converted: order ${order.number} was paid` } } },
      });
    }
  }
  return order;
}

export async function createBooking(o: Origin, b: { service: string; startsAt: Date; partySize?: number; notes?: string }) {
  if (b.startsAt < new Date()) throw new AppError("The booking time is in the past.");
  if (b.startsAt > new Date(Date.now() + 366 * 864e5)) throw new AppError("Bookings can be at most a year ahead.");
  const booking = await withTenant(o.workspaceId, async (db) => {
    await db.contact.findUniqueOrThrow({ where: { id: o.contactId } });
    const same = await db.booking.findFirst({ where: { contactId: o.contactId, startsAt: b.startsAt, service: b.service, status: { not: "cancelled" } } });
    return same ?? db.booking.create({ data: { ...o, service: b.service, startsAt: b.startsAt, partySize: b.partySize ?? 1, notes: b.notes ?? "", number: number("BKG") } });
  });
  await emit(o.workspaceId, "booking.created", `booking:${booking.id}`, {
    bookingId: booking.id, contactId: o.contactId, conversationId: o.conversationId, facts: { status: booking.status },
  });
  return booking;
}
