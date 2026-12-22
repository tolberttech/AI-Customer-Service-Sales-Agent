import { describe, expect, it, vi } from "vitest";
import { PAYMENT_PROVIDERS, SignatureError, type PaymentEvent } from "@/server/billing/providers";
import { applyPayment, beginCheckout, createInvoice, runBillingCycle, startTrial } from "@/server/billing/service";
import { encryptJson, hmac } from "@/server/crypto";
import { systemDb } from "@/server/db";
import { getEntitlements } from "@/server/plans";
import { getUsage } from "@/server/usage";
import { makeWorkspace } from "./helpers";
import type { Invoice } from "@/generated/prisma/client";

const DAY = 864e5;
const sub = (workspaceId: string) => systemDb.subscription.findUniqueOrThrow({ where: { workspaceId } });
const event = (i: Invoice, over: Partial<PaymentEvent> = {}): PaymentEvent => ({ id: `ev-${i.id}`, reference: `asa-${i.id}-abc`, paid: true, amountMinor: i.amountMinor, currency: i.currency, ...over });

describe("trial", () => {
  it("runs once and falls back to Free", async () => {
    const { ws } = await makeWorkspace("free");
    await startTrial(ws.id, "growth");
    expect((await getEntitlements(ws.id)).has("whatsapp")).toBe(true);
    await expect(startTrial(ws.id, "growth")).rejects.toThrow(/already used/);
    await runBillingCycle(new Date(Date.now() + 15 * DAY));
    expect(await sub(ws.id)).toMatchObject({ planCode: "free", status: "ACTIVE" });
    expect((await getEntitlements(ws.id)).has("whatsapp")).toBe(false);
    await expect(startTrial(ws.id, "growth")).rejects.toThrow();
  });
});

describe("payments", () => {
  it("activates a plan exactly once per payment", async () => {
    const { ws } = await makeWorkspace("free");
    const invoice = await createInvoice(ws.id, "growth", "subscription");
    expect(invoice).toMatchObject({ amountMinor: 4900, currency: "USD", status: "open" });
    await Promise.all([applyPayment("paystack", event(invoice)), applyPayment("paystack", event(invoice)), applyPayment("paystack", event(invoice))]);
    const s = await sub(ws.id);
    expect(s).toMatchObject({ planCode: "growth", status: "ACTIVE" });
    expect(s.periodEnd).toEqual(invoice.periodEnd);
    expect(await systemDb.auditLog.count({ where: { workspaceId: ws.id, action: "invoice.paid" } })).toBe(1);
  });
  it("rejects short payments, wrong currencies and replaced invoices", async () => {
    const { ws } = await makeWorkspace("free");
    const old = await createInvoice(ws.id, "starter", "subscription");
    await applyPayment("stripe", event(old, { amountMinor: 1 }));
    await applyPayment("stripe", event(old, { currency: "UGX" }));
    const current = await createInvoice(ws.id, "business", "subscription");
    await applyPayment("stripe", event(old));
    expect((await sub(ws.id)).planCode).toBe("free");
    expect(await systemDb.systemError.count({ where: { workspaceId: ws.id, source: { startsWith: "billing." } } })).toBe(3);
    await applyPayment("stripe", event(current));
    expect((await sub(ws.id)).planCode).toBe("business");
  });
  it("credits unused time on upgrade", async () => {
    const { ws } = await makeWorkspace("free");
    const first = await createInvoice(ws.id, "growth", "subscription");
    await applyPayment("stripe", event(first));
    const up = await createInvoice(ws.id, "business", "upgrade");
    expect(up.amountMinor).toBeGreaterThanOrEqual(5000);
    expect(up.amountMinor).toBeLessThan(5010);
  });
  it("uses the local price when one exists", async () => {
    const { ws } = await makeWorkspace("free");
    const price = await systemDb.planPrice.create({ data: { planCode: "starter", country: "GH", currency: "GHS", amountMinor: 24000 } });
    expect(await createInvoice(ws.id, "starter", "subscription")).toMatchObject({ amountMinor: 24000, currency: "GHS" });
    await systemDb.planPrice.delete({ where: { id: price.id } });
  });
  it("only accepts correctly signed webhooks", async () => {
    const body = JSON.stringify({ event: "charge.success", data: { id: 1, status: "success", reference: "asa-x-y", amount: 4900, currency: "USD" } });
    const good = new Headers({ "x-paystack-signature": hmac("sha512", "sk_paystack", body) });
    expect(await PAYMENT_PROVIDERS.paystack.parseWebhook(body, good)).toMatchObject({ paid: true, amountMinor: 4900, reference: "asa-x-y" });
    await expect(PAYMENT_PROVIDERS.paystack.parseWebhook(body + " ", good)).rejects.toThrow(SignatureError);
    await expect(PAYMENT_PROVIDERS.stripe.parseWebhook("{}", new Headers())).rejects.toThrow(SignatureError);
  });
  it("starts a hosted checkout and refuses unsupported currencies", async () => {
    const { ws } = await makeWorkspace("free");
    const invoice = await createInvoice(ws.id, "starter", "subscription");
    const spy = vi.spyOn(PAYMENT_PROVIDERS.paystack, "checkout").mockResolvedValue("https://checkout.paystack.com/x");
    expect(await beginCheckout(invoice.id, ws.id, "paystack", true)).toBe("https://checkout.paystack.com/x");
    expect(spy.mock.calls[0][0]).toMatchObject({ amountMinor: 1900, currency: "USD", saveMethod: true });
    await systemDb.invoice.update({ where: { id: invoice.id }, data: { currency: "UGX" } });
    await expect(beginCheckout(invoice.id, ws.id, "paystack", false)).rejects.toThrow(/not available/);
    const other = await makeWorkspace("free");
    await expect(beginCheckout(invoice.id, other.ws.id, "paystack", false)).rejects.toThrow(/no longer open/);
    spy.mockRestore();
  });
});

describe("renewal", () => {
  const at = (d: Date, days: number) => new Date(d.getTime() + days * DAY);
  it("invoices, gives a grace period, then expires to Free", async () => {
    const { ws } = await makeWorkspace("growth");
    const end = (await sub(ws.id)).periodEnd!;
    await runBillingCycle(at(end, -4));
    await runBillingCycle(at(end, -3.9));
    expect(await systemDb.invoice.count({ where: { workspaceId: ws.id, status: "open" } })).toBe(1);
    await runBillingCycle(at(end, 0.1));
    expect((await sub(ws.id)).status).toBe("PAST_DUE");
    expect((await getEntitlements(ws.id)).has("whatsapp")).toBe(true);
    await runBillingCycle(at(end, 3.2));
    expect(await sub(ws.id)).toMatchObject({ planCode: "free", status: "ACTIVE" });
  });
  it("paying during the grace period continues from the old end date", async () => {
    const { ws } = await makeWorkspace("growth");
    const end = (await sub(ws.id)).periodEnd!;
    await runBillingCycle(at(end, 1));
    const invoice = await systemDb.invoice.findFirstOrThrow({ where: { workspaceId: ws.id, status: "open" } });
    expect(invoice.periodStart).toEqual(end);
    await applyPayment("flutterwave", event(invoice));
    expect(await sub(ws.id)).toMatchObject({ status: "ACTIVE", periodEnd: invoice.periodEnd });
  });
  it("applies scheduled downgrades and cancellations at period end", async () => {
    const down = await makeWorkspace("business");
    await systemDb.subscription.update({ where: { workspaceId: down.ws.id }, data: { nextPlanCode: "starter" } });
    await runBillingCycle(at((await sub(down.ws.id)).periodEnd!, -1));
    expect((await systemDb.invoice.findFirstOrThrow({ where: { workspaceId: down.ws.id } })).planCode).toBe("starter");
    const cancel = await makeWorkspace("growth");
    await systemDb.subscription.update({ where: { workspaceId: cancel.ws.id }, data: { cancelAtPeriodEnd: true } });
    await runBillingCycle(at((await sub(cancel.ws.id)).periodEnd!, 0.1));
    expect((await sub(cancel.ws.id)).planCode).toBe("free");
    expect(await systemDb.invoice.count({ where: { workspaceId: cancel.ws.id } })).toBe(0);
  });
  it("charges a saved method at most once a day", async () => {
    const { ws } = await makeWorkspace("growth");
    await systemDb.subscription.update({ where: { workspaceId: ws.id }, data: { autoRenew: true, authorizationEnc: encryptJson({ provider: "paystack", code: "AUTH", email: "a@b.test" }) } });
    const end = (await sub(ws.id)).periodEnd!;
    const spy = vi.spyOn(PAYMENT_PROVIDERS.paystack, "chargeSaved").mockRejectedValueOnce(new Error("declined")).mockImplementation(async (c) => ({ id: `auto-${c.invoiceId}`, reference: c.reference, paid: true, amountMinor: c.amountMinor, currency: c.currency }));
    await runBillingCycle(at(end, -0.5));
    await runBillingCycle(at(end, -0.49));
    const mine = () => spy.mock.calls.filter(([c]) => c.amountMinor === 4900).length;
    expect(mine()).toBe(1);
    await runBillingCycle(at(end, 1));
    expect(mine()).toBe(2);
    expect((await sub(ws.id)).periodEnd!.getTime()).toBeGreaterThan(end.getTime());
    spy.mockRestore();
  });
});

it("bills last month's overage once", async () => {
  const { ws } = await makeWorkspace("growth", { allowOverage: true });
  const prev = new Date();
  prev.setUTCDate(0);
  await systemDb.subscription.update({ where: { workspaceId: ws.id }, data: { periodStart: new Date(prev.getTime() - 40 * DAY) } });
  await systemDb.usageCounter.create({ data: { workspaceId: ws.id, period: prev.toISOString().slice(0, 7), conversations: 2100 } });
  expect((await getUsage(ws.id, prev.toISOString().slice(0, 7))).conversations).toBe(2100);
  const invoice = await createInvoice(ws.id, "growth", "subscription");
  expect(invoice.amountMinor).toBe(4900 + 100 * 4);
  await applyPayment("stripe", event(invoice));
  expect((await createInvoice(ws.id, "growth", "subscription")).amountMinor).toBe(4900);
});
