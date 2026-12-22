"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { currencyDecimals, toMinor } from "@/lib/money";
import { adminAction, checkbox } from "@/server/action";
import { notify } from "@/server/automations";
import { systemDb } from "@/server/db";
import { AppError } from "@/server/errors";
import { FEATURES } from "@/server/plans";

const refresh = () => revalidatePath("/admin", "layout");

export const setWorkspaceStatus = adminAction("admin.workspace_status", z.object({ id: z.string(), status: z.enum(["ACTIVE", "SUSPENDED"]), reason: z.string().trim().max(300).optional() }), async (_a, i) => {
  if (i.status === "SUSPENDED" && !i.reason) throw new AppError("Give a reason. The business will see it.");
  await systemDb.workspace.update({ where: { id: i.id }, data: { status: i.status, suspendedReason: i.status === "SUSPENDED" ? i.reason : null } });
  refresh();
  return i.status === "SUSPENDED" ? "Business suspended. Its agents have stopped replying." : "Business restored.";
});

export const setUserStatus = adminAction("admin.user_status", z.object({ id: z.string(), suspend: z.enum(["true", "false"]) }), async (admin, i) => {
  if (i.id === admin.id) throw new AppError("You cannot suspend yourself.");
  const suspend = i.suspend === "true";
  await systemDb.user.update({ where: { id: i.id }, data: { suspendedAt: suspend ? new Date() : null } });
  if (suspend) await systemDb.session.deleteMany({ where: { userId: i.id } });
  refresh();
  return suspend ? "User suspended and signed out." : "User restored.";
});

export const setSubscription = adminAction("admin.subscription", z.object({ id: z.string(), plan: z.string(), until: z.iso.date("Choose an end date").optional(), conversations: z.coerce.number().int().min(0).optional(), aiReplies: z.coerce.number().int().min(0).optional() }), async (_a, i) => {
  if (!(await systemDb.plan.findUnique({ where: { code: i.plan } }))) throw new AppError("Unknown plan.");
  if (i.plan !== "free" && !i.until) throw new AppError("Choose an end date for a paid plan.");
  const limitOverrides = { ...(i.conversations ? { conversations: i.conversations } : {}), ...(i.aiReplies ? { aiReplies: i.aiReplies } : {}) };
  await systemDb.subscription.update({ where: { workspaceId: i.id }, data: { planCode: i.plan, status: "ACTIVE", periodStart: new Date(), periodEnd: i.plan === "free" ? null : new Date(`${i.until}T23:59:59Z`), nextPlanCode: null, cancelAtPeriodEnd: false, limitOverrides } });
  await notify(i.id, "Your subscription was updated by our team", "", "billing");
  refresh();
  return "Subscription updated.";
});

export const updatePlan = adminAction(
  "admin.plan",
  z.object({ code: z.string(), name: z.string().trim().min(2).max(40), description: z.string().max(200).default(""), trialDays: z.coerce.number().int().min(0).max(90), agents: z.coerce.number().int().min(0), conversations: z.coerce.number().int().min(0), aiReplies: z.coerce.number().int().min(0), sources: z.coerce.number().int().min(0), seats: z.coerce.number().int().min(1), highlights: z.string().max(2000).default(""), features: z.array(z.enum(Object.keys(FEATURES) as [string])).default([]), isPublic: checkbox }),
  async (_a, { code, agents, conversations, aiReplies, sources, seats, highlights, ...i }) => {
    await systemDb.plan.update({ where: { code }, data: { ...i, limits: { agents, conversations, aiReplies, sources, seats }, highlights: highlights.split("\n").map((s) => s.trim()).filter(Boolean) } });
    revalidatePath("/", "layout");
    return "Plan saved. New limits apply immediately.";
  },
);

export const savePrice = adminAction("admin.price", z.object({ planCode: z.string(), country: z.string().regex(/^([A-Z]{2}|\*)$/, "Use a two-letter country code or *").default("*"), currency: z.string().regex(/^[A-Z]{3}$/, "Use a three-letter currency code"), amount: z.coerce.number().min(0), overage: z.coerce.number().min(0).default(0) }), async (_a, i) => {
  const amountMinor = toMinor(i.amount, i.currency);
  const overageMinor = toMinor(i.overage, i.currency);
  if (i.overage && !overageMinor) throw new AppError(`Overage is below the smallest ${i.currency} amount (${currencyDecimals(i.currency)} decimals).`);
  const key = { planCode: i.planCode, country: i.country, currency: i.currency };
  await systemDb.planPrice.upsert({ where: { planCode_country_currency: key }, create: { ...key, amountMinor, overageMinor }, update: { amountMinor, overageMinor, active: true } });
  revalidatePath("/", "layout");
  return "Price saved. It applies to new invoices.";
});

export const removePrice = adminAction("admin.price_remove", z.object({ id: z.string() }), async (_a, i) => {
  await systemDb.planPrice.delete({ where: { id: i.id } });
  revalidatePath("/", "layout");
  return "Price removed.";
});

export const saveModel = adminAction("admin.model", z.object({ provider: z.enum(["anthropic", "openai", "gemini"]), model: z.string().trim().min(2).max(100), label: z.string().trim().min(2).max(60), tier: z.enum(["fast", "smart"]), inputPerMTok: z.coerce.number().min(0), outputPerMTok: z.coerce.number().min(0), cacheReadPerMTok: z.coerce.number().min(0).default(0), priority: z.coerce.number().int().min(1).max(999), enabled: checkbox }), async (_a, i) => {
  const id = `${i.provider}:${i.model}`;
  await systemDb.aiModel.upsert({ where: { id }, create: { id, ...i }, update: i });
  refresh();
  return "Model saved.";
});

export const saveUsageCap = adminAction("admin.usage_cap", z.object({ monthlyCostCapUsd: z.coerce.number().min(0) }), async (_a, i) => {
  await systemDb.platformSetting.upsert({ where: { key: "usage" }, create: { key: "usage", value: i }, update: { value: i } });
  refresh();
  return "Limit saved.";
});

export const answerTicket = adminAction("admin.ticket", z.object({ id: z.string(), body: z.string().trim().max(5000).optional(), status: z.enum(["answered", "closed"]) }), async (admin, i) => {
  const ticket = await systemDb.supportTicket.findUniqueOrThrow({ where: { id: i.id } });
  if (!i.body && i.status === "answered") throw new AppError("Write a reply.");
  const thread = [...(ticket.thread as object[]), ...(i.body ? [{ by: "support", name: admin.name, body: i.body, at: new Date().toISOString() }] : [])];
  await systemDb.supportTicket.update({ where: { id: ticket.id }, data: { thread, status: i.status } });
  await notify(ticket.workspaceId, `Support replied: ${ticket.subject}`, "", "support");
  refresh();
  return "Ticket updated.";
});

export const resolveError = adminAction("admin.error_resolve", z.object({ id: z.string() }), async (_a, i) => {
  await systemDb.systemError.update({ where: { id: i.id }, data: { resolvedAt: new Date() } });
  refresh();
  return "Marked as resolved.";
});

export const retryJob = adminAction("admin.job_retry", z.object({ id: z.string() }), async (_a, i) => {
  await systemDb.job.updateMany({ where: { id: i.id, status: "dead" }, data: { status: "queued", attempts: 0, runAt: new Date() } });
  refresh();
  return "Job queued again.";
});
