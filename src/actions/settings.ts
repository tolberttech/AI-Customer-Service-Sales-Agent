"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import type { ChannelType, Prisma } from "@/generated/prisma/client";
import { checkbox, tenantAction } from "@/server/action";
import { ACTIONS, CONDITION_FIELDS, TRIGGERS, type ActionType } from "@/server/automations";
import { beginCheckout, createInvoice } from "@/server/billing/service";
import { CHANNELS, registerTelegramWebhook } from "@/server/channels";
import { encryptJson, randomToken } from "@/server/crypto";
import { systemDb } from "@/server/db";
import { env } from "@/server/env";
import { AppError } from "@/server/errors";
import { kick } from "@/server/jobs/kick";
import { enqueue } from "@/server/jobs/queue";
import { requireFeature } from "@/server/plans";

const refresh = () => revalidatePath("/app", "layout");
const id = z.object({ id: z.string() });

// ── Automations ───────────────────────────────────────────
export const saveAutomation = tenantAction(
  "automation.save", "MANAGER",
  z.object({
    id: z.string().optional(), name: z.string().trim().min(2).max(100), trigger: z.enum(Object.keys(TRIGGERS) as [keyof typeof TRIGGERS]),
    field: z.enum(["any", ...Object.keys(CONDITION_FIELDS)]).default("any"), op: z.enum(["eq", "neq", "gte", "contains"]).default("eq"), value: z.string().trim().max(100).default(""),
    action: z.array(z.enum(["", ...Object.keys(ACTIONS)])), text: z.array(z.string().max(1000)), delayMinutes: z.coerce.number().int().min(0).max(43_200).default(0), autoRun: checkbox,
  }),
  async (t, i) => {
    await requireFeature(t.workspace.id, "automations");
    if (i.delayMinutes && !t.entitlements.has("advanced_automations")) throw new AppError("Delays need the Business plan.", 402);
    if (i.field !== "any" && !i.value) throw new AppError("Enter a value for the condition.");
    const actions = i.action.map((type, n) => ({ type: type as ActionType, text: i.text[n]?.trim() ?? "" })).filter((a) => a.type as string);
    if (!actions.length) throw new AppError("Add at least one action.");
    const missing = actions.find((a) => ACTIONS[a.type].needsText && !a.text);
    if (missing) throw new AppError(`“${ACTIONS[missing.type].label}” needs text.`);
    // Sensitive actions wait for a person unless an administrator has said otherwise.
    const requiresApproval = actions.some((a) => ACTIONS[a.type].sensitive) && !(i.autoRun && t.can("ADMIN"));
    const data = { name: i.name, trigger: i.trigger, conditions: i.field === "any" ? [] : [{ field: i.field, op: i.op, value: i.value }], actions: actions as unknown as Prisma.InputJsonValue, delayMinutes: i.delayMinutes, requiresApproval };
    if (i.id) {
      if (!(await t.db((db) => db.automation.updateMany({ where: { id: i.id }, data }))).count) throw new AppError("Automation not found.", 404);
    } else await t.db((db) => db.automation.create({ data: { ...data, workspaceId: t.workspace.id } }));
    refresh();
    redirect(`/app/${t.workspace.slug}/automations`);
  },
);

export const toggleAutomation = tenantAction("automation.toggle", "MANAGER", z.object({ id: z.string(), enabled: z.enum(["true", "false"]) }), async (t, i) => {
  await t.db((db) => db.automation.updateMany({ where: { id: i.id }, data: { enabled: i.enabled === "true" } }));
  refresh();
  return i.enabled === "true" ? "Automation is on." : "Automation is off.";
});

export const deleteAutomation = tenantAction("automation.delete", "MANAGER", id, async (t, i) => {
  await t.db((db) => db.automation.deleteMany({ where: { id: i.id } }));
  refresh();
  return "Automation deleted.";
});

export const decideRun = tenantAction("automation.decide", "MANAGER", z.object({ id: z.string(), decision: z.enum(["approve", "reject"]) }), async (t, i) => {
  const run = await t.db((db) => db.automationRun.findUnique({ where: { id: i.id }, include: { automation: true } }));
  if (!run) throw new AppError("Not found.", 404);
  const approve = i.decision === "approve";
  const { count } = await t.db((db) => db.automationRun.updateMany({ where: { id: run.id, status: "awaiting_approval" }, data: approve ? { status: "scheduled", decidedBy: t.user.name } : { status: "rejected", decidedBy: t.user.name, finishedAt: new Date() } }));
  if (!count) throw new AppError("Someone already decided this one.");
  if (approve) {
    await enqueue("automation.run", { runId: run.id }, { workspaceId: t.workspace.id, uniqueKey: `run:${run.id}`, runAt: new Date(Date.now() + run.automation.delayMinutes * 60_000) });
    kick();
  }
  refresh();
  return approve ? "Approved." : "Rejected. Nothing was sent.";
});

// ── Channels ──────────────────────────────────────────────
export const connectChannel = tenantAction("channel.connect", "ADMIN", z.object({ type: z.enum(Object.keys(CHANNELS) as [keyof typeof CHANNELS]), agentId: z.string(), externalId: z.string().trim().min(1).max(200) }).catchall(z.string().max(2000)), async (t, i) => {
  const spec = CHANNELS[i.type];
  await requireFeature(t.workspace.id, spec.feature);
  if (!(await t.db((db) => db.agent.findUnique({ where: { id: i.agentId } })))) throw new AppError("Choose an agent.");
  const secrets: Record<string, string> = { webhookSecret: randomToken(32) };
  for (const f of spec.fields) {
    const v = (i as Record<string, string>)[f.key]?.trim();
    if (v) secrets[f.key] = v;
    else if (f.secret) throw new AppError(`Enter the ${f.label.toLowerCase()}.`);
  }
  if (i.type === "EMAIL" && !z.email().safeParse(i.externalId).success) throw new AppError("Enter a valid email address.");
  const taken = await systemDb.channel.findUnique({ where: { type_externalId: { type: i.type as ChannelType, externalId: i.externalId } } });
  if (taken) throw new AppError("This account is already connected. Disconnect it first.");
  const channel = await t.db((db) => db.channel.create({ data: { workspaceId: t.workspace.id, agentId: i.agentId, type: i.type, name: spec.label, externalId: i.externalId, secretsEnc: encryptJson(secrets) } }));
  if (i.type === "TELEGRAM") {
    try {
      await registerTelegramWebhook(channel.id, secrets.botToken, secrets.webhookSecret);
    } catch (error) {
      await t.db((db) => db.channel.delete({ where: { id: channel.id } }));
      throw new AppError(`Telegram rejected the connection: ${(error as Error).message}`);
    }
  }
  refresh();
  if (i.type === "EMAIL") return { message: "Email connected. Copy the signing secret now; it is shown once.", data: { url: `${env.APP_URL}/api/webhooks/email/${channel.id}`, secret: secrets.webhookSecret } };
  return `${spec.label} connected.`;
});

export const toggleChannel = tenantAction("channel.toggle", "ADMIN", z.object({ id: z.string(), enabled: z.enum(["true", "false"]) }), async (t, i) => {
  await t.db((db) => db.channel.updateMany({ where: { id: i.id }, data: { enabled: i.enabled === "true" } }));
  refresh();
  return i.enabled === "true" ? "Channel resumed." : "Channel paused.";
});

export const disconnectChannel = tenantAction("channel.disconnect", "ADMIN", id, async (t, i) => {
  await t.db((db) => db.channel.deleteMany({ where: { id: i.id } }));
  refresh();
  return "Channel disconnected and its credentials deleted.";
});

// ── Billing ───────────────────────────────────────────────
export const choosePlan = tenantAction("billing.choose_plan", "OWNER", z.object({ plan: z.string() }), async (t, i) => {
  const sub = t.entitlements.subscription!;
  const plans = await systemDb.plan.findMany();
  const target = plans.find((p) => p.code === i.plan);
  const current = plans.find((p) => p.code === sub.planCode)!;
  if (!target?.isPublic) throw new AppError("That plan is not available.");
  const paid = sub.planCode !== "free" && sub.status === "ACTIVE" && sub.periodEnd && sub.periodEnd > new Date();
  if (paid && target.sort < current.sort) {
    await systemDb.subscription.update({ where: { workspaceId: t.workspace.id }, data: target.code === "free" ? { cancelAtPeriodEnd: true, nextPlanCode: null } : { nextPlanCode: target.code, cancelAtPeriodEnd: false } });
    refresh();
    return `Your plan changes to ${target.name} on ${sub.periodEnd!.toISOString().slice(0, 10)}. You keep everything until then.`;
  }
  if (target.code === "free") throw new AppError("You will move to Free automatically when your trial ends.");
  const sameRenewal = sub.planCode === target.code && sub.status !== "TRIALING";
  await createInvoice(t.workspace.id, target.code, sameRenewal ? "subscription" : "upgrade");
  refresh();
  return "Invoice ready. Choose how to pay below.";
});

export const keepPlan = tenantAction("billing.keep_plan", "OWNER", z.object({}), async (t) => {
  await systemDb.subscription.update({ where: { workspaceId: t.workspace.id }, data: { cancelAtPeriodEnd: false, nextPlanCode: null } });
  refresh();
  return "Scheduled change removed.";
});

export const payInvoice = tenantAction("billing.pay", "OWNER", z.object({ id: z.string(), provider: z.string(), save: checkbox }), async (t, i) => {
  redirect(await beginCheckout(i.id, t.workspace.id, i.provider, i.save));
});

export const setOverage = tenantAction("billing.overage", "OWNER", z.object({ allowOverage: checkbox }), async (t, i) => {
  if (i.allowOverage) await requireFeature(t.workspace.id, "overage");
  await t.db((db) => db.workspace.update({ where: { id: t.workspace.id }, data: i }));
  refresh();
  return i.allowOverage ? "Overage is on. Extra conversations are added to your next invoice." : "Overage is off. The AI pauses at your plan limit.";
});

export const stopAutoRenew = tenantAction("billing.stop_auto_renew", "OWNER", z.object({}), async (t) => {
  await systemDb.subscription.update({ where: { workspaceId: t.workspace.id }, data: { autoRenew: false, authorizationEnc: null } });
  refresh();
  return "Automatic renewal is off and your saved payment method was removed. We will email you invoices.";
});
