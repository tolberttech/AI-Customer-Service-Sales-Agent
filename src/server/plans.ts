import type { Plan, Subscription } from "@/generated/prisma/client";
import { systemDb } from "./db";
import { AppError } from "./errors";
import { getUsage } from "./usage";

export const FEATURES = {
  leads: "Lead capture",
  crm: "CRM pipeline & follow-ups",
  sales: "Quotations & order drafting",
  whatsapp: "WhatsApp Business",
  channels: "Messenger, Instagram, Telegram & email",
  handover: "Live human takeover",
  automations: "Sales automations",
  advanced_automations: "Delayed & approval-gated automations",
  advanced_analytics: "Advanced analytics & AI recommendations",
  custom_agent: "Custom AI model selection",
  overage: "Pay-as-you-go overage",
} as const;
export type Feature = keyof typeof FEATURES;
export interface Limits {
  agents: number;
  conversations: number;
  aiReplies: number;
  sources: number;
  seats: number;
}
export const LIMIT_LABELS: Record<keyof Limits, string> = {
  agents: "AI agents", conversations: "Conversations / month", aiReplies: "AI replies / month", sources: "Knowledge sources", seats: "Team members",
};

export interface Entitlements {
  plan: Plan;
  subscription: Subscription | null;
  limits: Limits;
  has: (f: Feature) => boolean;
}

/** An unpaid or lapsed subscription falls back to the Free plan's entitlements. */
export async function getEntitlements(workspaceId: string): Promise<Entitlements> {
  const [subscription, plans] = await Promise.all([
    systemDb.subscription.findUnique({ where: { workspaceId } }),
    systemDb.plan.findMany(),
  ]);
  const live = subscription && subscription.status !== "EXPIRED";
  const plan = plans.find((p) => p.code === (live ? subscription.planCode : "free")) ?? plans.find((p) => p.code === "free");
  if (!plan) throw new Error("Plans are not seeded. Run: npm run db:seed");
  const features = plan.features as string[];
  const limits = { ...(plan.limits as unknown as Limits), ...(live ? (subscription.limitOverrides as Partial<Limits>) : {}) };
  return { plan, subscription, limits, has: (f) => features.includes(f) };
}

export async function requireFeature(workspaceId: string, feature: Feature) {
  const ent = await getEntitlements(workspaceId);
  if (!ent.has(feature)) throw new AppError(`${FEATURES[feature]} is not included in your ${ent.plan.name} plan. Upgrade in Billing to use it.`, 402);
  return ent;
}

export async function assertWithinLimit(workspaceId: string, limit: "agents" | "sources" | "seats", current: number) {
  const { limits, plan } = await getEntitlements(workspaceId);
  if (current >= limits[limit]) {
    throw new AppError(`Your ${plan.name} plan allows ${limits[limit]} ${LIMIT_LABELS[limit].toLowerCase()}. Upgrade in Billing to add more.`, 402);
  }
}

/** Whether the AI may start a new conversation / send another reply this month. */
export async function usageAllowance(workspaceId: string) {
  const [ent, usage, ws, cap] = await Promise.all([
    getEntitlements(workspaceId),
    getUsage(workspaceId),
    systemDb.workspace.findUniqueOrThrow({ where: { id: workspaceId }, select: { allowOverage: true } }),
    systemDb.platformSetting.findUnique({ where: { key: "usage" } }),
  ]);
  const overage = ws.allowOverage && ent.has("overage");
  const costCapUsd = Number((cap?.value as { monthlyCostCapUsd?: number } | null)?.monthlyCostCapUsd ?? 0);
  const underCostCap = !costCapUsd || Number(usage.costMicros) < costCapUsd * 1e6;
  return {
    usage,
    limits: ent.limits,
    canStart: underCostCap && (overage || usage.conversations < ent.limits.conversations),
    canReply: underCostCap && (overage || usage.aiReplies < ent.limits.aiReplies),
  };
}
