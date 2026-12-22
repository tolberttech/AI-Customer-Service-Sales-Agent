import type { Invoice, PlanPrice, Subscription } from "@/generated/prisma/client";
import { formatMoney } from "@/lib/money";
import { audit } from "../audit";
import { notify } from "../automations";
import { decryptJson, encryptJson, randomToken } from "../crypto";
import { systemDb } from "../db";
import { env } from "../env";
import { AppError, reportError } from "../errors";
import { mailOwners } from "../mail";
import type { Limits } from "../plans";
import { currentPeriod, getUsage } from "../usage";
import { PAYMENT_PROVIDERS, type Charge, type PaymentEvent } from "./providers";

const DAY = 864e5;
export const GRACE_DAYS = 3;
const RENEWAL_NOTICE_DAYS = 5;

export function addMonth(d: Date): Date {
  const r = new Date(d);
  const day = r.getUTCDate();
  r.setUTCMonth(r.getUTCMonth() + 1);
  if (r.getUTCDate() !== day) r.setUTCDate(0); // 31 Jan → 28/29 Feb
  return r;
}

/** Prefers a price for the exact country, then the currency anywhere, then US dollars. */
export function pickPrice(prices: PlanPrice[], country: string, currency: string): PlanPrice | undefined {
  const active = prices.filter((p) => p.active);
  return (
    active.find((p) => p.country === country && p.currency === currency) ??
    active.find((p) => p.country === country) ??
    active.find((p) => p.country === "*" && p.currency === currency) ??
    active.find((p) => p.country === "*" && p.currency === "USD")
  );
}

export async function startTrial(workspaceId: string, planCode: string) {
  const plan = await systemDb.plan.findUniqueOrThrow({ where: { code: planCode } });
  if (!plan.trialDays) throw new AppError(`${plan.name} has no trial.`);
  const now = new Date();
  const data = { planCode, status: "TRIALING" as const, periodStart: now, periodEnd: new Date(now.getTime() + plan.trialDays * DAY), trialUsed: true };
  const r = await systemDb.subscription.updateMany({ where: { workspaceId, trialUsed: false, planCode: "free" }, data });
  if (!r.count) throw new AppError("This workspace has already used its trial or is on a paid plan.");
}

async function overageLine(workspaceId: string, sub: Subscription, price: PlanPrice) {
  const ws = await systemDb.workspace.findUniqueOrThrow({ where: { id: workspaceId } });
  if (!ws.allowOverage || !price.overageMinor || sub.status === "TRIALING") return null;
  // Usage is metered by calendar month; each completed month is billed once, on the next renewal.
  const d = new Date();
  d.setUTCDate(0);
  const period = currentPeriod(d);
  const label = `Extra conversations, ${period}`;
  if (d < sub.periodStart && currentPeriod(sub.periodStart) !== period) return null;
  const billed = await systemDb.invoice.findMany({ where: { workspaceId, status: { not: "void" } }, select: { lines: true } });
  if (billed.some((i) => (i.lines as { label: string }[]).some((l) => l.label.startsWith(label)))) return null;
  const plan = await systemDb.plan.findUniqueOrThrow({ where: { code: sub.planCode } });
  const limit = (plan.limits as unknown as Limits).conversations;
  const extra = Math.max(0, (await getUsage(workspaceId, period)).conversations - limit);
  return extra ? { label: `${label} (${extra})`, amountMinor: extra * price.overageMinor } : null;
}

export async function createInvoice(workspaceId: string, planCode: string, kind: "subscription" | "upgrade"): Promise<Invoice> {
  const [plan, ws, sub] = await Promise.all([
    systemDb.plan.findUnique({ where: { code: planCode }, include: { prices: true } }),
    systemDb.workspace.findUniqueOrThrow({ where: { id: workspaceId } }),
    systemDb.subscription.findUniqueOrThrow({ where: { workspaceId } }),
  ]);
  if (!plan || plan.customPriced || plan.code === "free") throw new AppError("This plan cannot be bought online. Please contact us.");
  const price = pickPrice(plan.prices, ws.country, ws.currency);
  if (!price) throw new AppError("This plan has no price for your country yet. Please contact support.");
  const now = new Date();
  const lines = [{ label: `${plan.name} plan, 1 month`, amountMinor: price.amountMinor }];

  let periodStart = now;
  // Renewals continue from the old period end, also when paid during the grace period.
  if (kind === "subscription" && (sub.status === "ACTIVE" || sub.status === "PAST_DUE") && sub.periodEnd) periodStart = sub.periodEnd;
  if (kind === "upgrade" && sub.status === "ACTIVE" && sub.periodEnd && sub.periodEnd > now) {
    // Credit the unused part of the current paid period.
    const paid = await systemDb.invoice.findFirst({ where: { workspaceId, status: "paid", planCode: sub.planCode, currency: price.currency }, orderBy: { paidAt: "desc" } });
    const planLine = paid && (paid.lines as { amountMinor: number }[])[0]?.amountMinor;
    if (planLine) {
      const share = (sub.periodEnd.getTime() - now.getTime()) / (sub.periodEnd.getTime() - sub.periodStart.getTime());
      const credit = Math.min(price.amountMinor, Math.floor(planLine * share));
      if (credit > 0) lines.push({ label: "Credit for unused time on your current plan", amountMinor: -credit });
    }
  }
  if (kind === "subscription") {
    const extra = await overageLine(workspaceId, sub, price);
    if (extra) lines.push(extra);
  }
  // One open invoice at a time, so an old link cannot buy a stale plan.
  await systemDb.invoice.updateMany({ where: { workspaceId, status: "open" }, data: { status: "void" } });
  return systemDb.invoice.create({
    data: {
      workspaceId, kind, planCode, currency: price.currency, lines, amountMinor: lines.reduce((s, l) => s + l.amountMinor, 0),
      number: `INV-${currentPeriod().replace("-", "")}-${randomToken(5).replace(/[^a-z0-9]/gi, "X").toUpperCase()}`,
      periodStart, periodEnd: addMonth(periodStart), dueAt: periodStart,
    },
  });
}

async function chargeFor(invoice: Invoice, saveMethod: boolean): Promise<Charge> {
  const [ws, owner] = await Promise.all([
    systemDb.workspace.findUniqueOrThrow({ where: { id: invoice.workspaceId } }),
    systemDb.membership.findFirstOrThrow({ where: { workspaceId: invoice.workspaceId, role: "OWNER" }, include: { user: true } }),
  ]);
  return {
    invoiceId: invoice.id, reference: `asa-${invoice.id}-${randomToken(4).replace(/[^a-z0-9]/gi, "x")}`, email: owner.user.email, amountMinor: invoice.amountMinor, currency: invoice.currency,
    description: `AI Sales Agent Africa, ${invoice.number}`, returnUrl: `${env.APP_URL}/app/${ws.slug}/billing?paid=${invoice.number}`, saveMethod,
  };
}

export async function beginCheckout(invoiceId: string, workspaceId: string, providerId: string, saveMethod: boolean): Promise<string> {
  const invoice = await systemDb.invoice.findFirst({ where: { id: invoiceId, workspaceId, status: "open" } });
  if (!invoice) throw new AppError("This invoice is no longer open.");
  if (invoice.amountMinor <= 0) {
    await settle(invoice.id);
    return (await chargeFor(invoice, false)).returnUrl;
  }
  const provider = PAYMENT_PROVIDERS[providerId];
  if (!provider?.configured() || !provider.currencies.includes(invoice.currency)) throw new AppError("That payment method is not available for this currency.");
  const save = saveMethod && provider.autoRenew;
  const url = await provider.checkout(await chargeFor(invoice, save));
  await systemDb.invoice.update({ where: { id: invoice.id }, data: { provider: provider.id, autoRenew: save } });
  return url;
}

/** Applies a verified provider event exactly once. */
export async function applyPayment(providerId: string, event: PaymentEvent) {
  if (!event.paid) return;
  const invoiceId = event.reference.match(/^asa-([^-]+)-/)?.[1];
  const invoice = invoiceId ? await systemDb.invoice.findUnique({ where: { id: invoiceId } }) : null;
  if (!invoice) return;
  if (event.currency !== invoice.currency || event.amountMinor < invoice.amountMinor) {
    await reportError("billing.mismatch", new Error(`Invoice ${invoice.number}: expected ${invoice.amountMinor} ${invoice.currency}, received ${event.amountMinor} ${event.currency}`), invoice.workspaceId);
    return;
  }
  if (invoice.status === "void") {
    await reportError("billing.void_paid", new Error(`Void invoice ${invoice.number} was paid (${providerId} ${event.id}). Refund or credit manually.`), invoice.workspaceId);
    return;
  }
  await settle(invoice.id, providerId, event);
}

async function settle(invoiceId: string, provider?: string, event?: PaymentEvent) {
  const invoice = await systemDb.$transaction(async (tx) => {
    const claimed = await tx.invoice.updateMany({
      where: { id: invoiceId, status: "open" }, data: { status: "paid", paidAt: new Date(), provider, providerRef: event ? `${provider}:${event.id}` : undefined },
    });
    if (!claimed.count) return null;
    const inv = await tx.invoice.findUniqueOrThrow({ where: { id: invoiceId } });
    const save = inv.autoRenew && event?.authorization;
    const current = await tx.subscription.findUniqueOrThrow({ where: { workspaceId: inv.workspaceId } });
    // An early renewal keeps the current start; the extra month is added to the end.
    const early = inv.periodStart > new Date();
    await tx.subscription.update({
      where: { workspaceId: inv.workspaceId },
      data: {
        planCode: inv.planCode, status: "ACTIVE", periodStart: early ? current.periodStart : inv.periodStart, periodEnd: inv.periodEnd, nextPlanCode: null, cancelAtPeriodEnd: false, provider,
        ...(save ? { autoRenew: true, authorizationEnc: encryptJson({ provider, ...event.authorization }) } : {}),
      },
    });
    return inv;
  });
  if (!invoice) return;
  await audit({ workspaceId: invoice.workspaceId, actorLabel: provider ?? "billing", action: "invoice.paid", target: invoice.number, meta: { amountMinor: invoice.amountMinor, currency: invoice.currency } });
  await safeMail(invoice.workspaceId, `Payment received: ${invoice.number}`, `Thank you. We received ${formatMoney(invoice.amountMinor, invoice.currency)}. Your subscription is active until ${invoice.periodEnd.toISOString().slice(0, 10)}.`);
}

async function safeMail(workspaceId: string, subject: string, text: string) {
  const ws = await systemDb.workspace.findUniqueOrThrow({ where: { id: workspaceId } });
  await mailOwners(workspaceId, subject, text, { label: "Open billing", url: `${env.APP_URL}/app/${ws.slug}/billing` }).catch((e) => reportError("billing.mail", e, workspaceId));
}

/** Hourly: invoice upcoming renewals, charge saved methods, then expire what stays unpaid. */
export async function runBillingCycle(now = new Date()) {
  const due = await systemDb.subscription.findMany({
    where: { planCode: { not: "free" }, status: { in: ["TRIALING", "ACTIVE", "PAST_DUE"] }, periodEnd: { not: null, lt: new Date(now.getTime() + RENEWAL_NOTICE_DAYS * DAY) } },
  });
  for (const sub of due) {
    try {
      await advance(sub, now);
    } catch (error) {
      await reportError("billing.cycle", error, sub.workspaceId);
    }
  }
}

async function advance(sub: Subscription, now: Date) {
  const { workspaceId } = sub;
  const end = sub.periodEnd!;
  const target = sub.nextPlanCode ?? sub.planCode;
  const plan = await systemDb.plan.findUniqueOrThrow({ where: { code: target } });

  if (sub.status === "TRIALING") {
    if (end < now) {
      await toFree(workspaceId, "Your trial has ended", "Your workspace is now on the Free plan. Your data is safe; choose a plan any time to restore every feature.");
    } else if (end.getTime() - now.getTime() < 3 * DAY) {
      await once(workspaceId, `Your trial ends on ${end.toISOString().slice(0, 10)}`, "Choose a plan to keep your AI agents, CRM and automations running.");
    }
    return;
  }
  if (sub.cancelAtPeriodEnd || target === "free") {
    if (end < now) await toFree(workspaceId, "Your subscription has ended", "Your workspace is now on the Free plan. Your data is safe.");
    return;
  }
  if (plan.customPriced) {
    if (end < now) await once(workspaceId, `Enterprise renewal due ${end.toISOString().slice(0, 10)}`, "Please contact your account manager to renew.");
    return; // renewed manually by an administrator
  }

  let invoice = await systemDb.invoice.findFirst({ where: { workspaceId, status: "open", kind: "subscription", periodStart: end } });
  if (!invoice) {
    invoice = await createInvoice(workspaceId, target, "subscription");
    if (!sub.autoRenew) await safeMail(workspaceId, `Renewal invoice ${invoice.number}`, `Your subscription renews on ${end.toISOString().slice(0, 10)}. Please pay ${formatMoney(invoice.amountMinor, invoice.currency)} to keep it active.`);
  }
  // Charge saved methods in the last day of the period, then once a day during the grace period.
  if (sub.autoRenew && sub.authorizationEnc && end.getTime() - now.getTime() < DAY) {
    const claimed = await systemDb.webhookEvent.createMany({ data: [{ id: `autocharge:${invoice.id}:${now.toISOString().slice(0, 10)}`, provider: "internal" }], skipDuplicates: true });
    if (claimed.count) {
      const auth = decryptJson<Record<string, string>>(sub.authorizationEnc);
      try {
        const event = await PAYMENT_PROVIDERS[auth.provider].chargeSaved!(await chargeFor(invoice, false), auth);
        if (event.paid) return applyPayment(auth.provider, event);
        await safeMail(workspaceId, "Your renewal payment needs attention", "We could not complete the automatic payment. Please pay the open invoice to avoid interruption.");
      } catch (error) {
        await reportError("billing.autocharge", error, workspaceId);
        await safeMail(workspaceId, "Your renewal payment failed", "Your saved payment method was declined. Please pay the open invoice to avoid interruption.");
      }
    }
  }
  if (end < now && sub.status === "ACTIVE") {
    await systemDb.subscription.updateMany({ where: { workspaceId, status: "ACTIVE", periodEnd: end }, data: { status: "PAST_DUE" } });
    await safeMail(workspaceId, "Your subscription payment is overdue", `Please pay within ${GRACE_DAYS} days to keep your plan.`);
    await notify(workspaceId, "Payment overdue", `Pay within ${GRACE_DAYS} days to keep your plan.`, "billing");
  }
  if (sub.status === "PAST_DUE" && end.getTime() + GRACE_DAYS * DAY < now.getTime()) {
    await toFree(workspaceId, "Your subscription has expired", "Your workspace is now on the Free plan. Your data is safe; pay any time to restore your plan.");
  }
}

async function toFree(workspaceId: string, subject: string, text: string) {
  await systemDb.invoice.updateMany({ where: { workspaceId, status: "open" }, data: { status: "void" } });
  await systemDb.subscription.update({
    where: { workspaceId },
    data: { planCode: "free", status: "ACTIVE", periodStart: new Date(), periodEnd: null, nextPlanCode: null, cancelAtPeriodEnd: false, autoRenew: false, authorizationEnc: null, limitOverrides: {} },
  });
  await notify(workspaceId, subject, text, "billing");
  await safeMail(workspaceId, subject, text);
}

async function once(workspaceId: string, title: string, text: string) {
  if (await systemDb.notification.findFirst({ where: { workspaceId, title } })) return;
  await notify(workspaceId, title, text, "billing");
  await safeMail(workspaceId, title, text);
}
