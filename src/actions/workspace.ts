"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { COUNTRIES } from "@/lib/money";
import { DAYS } from "@/lib/time";
import { checkbox, tenantAction, text, userAction } from "@/server/action";
import { TEMPLATES } from "@/server/ai/templates";
import { audit } from "@/server/audit";
import { startTrial } from "@/server/billing/service";
import { randomToken, sha256 } from "@/server/crypto";
import { systemDb } from "@/server/db";
import { env } from "@/server/env";
import { AppError } from "@/server/errors";
import { sendMail } from "@/server/mail";
import { assertWithinLimit } from "@/server/plans";
import { rateLimit } from "@/server/rate-limit";
import { storage } from "@/server/storage";
import { atLeast } from "@/server/tenant";
import { revalidatePath } from "next/cache";

const country = z.string().refine((c) => c in COUNTRIES, "Choose a country");
const currency = z.string().regex(/^[A-Z]{3}$/, "Use a three-letter currency code");
const timezone = z.string().refine((tz) => {
  try {
    new Intl.DateTimeFormat("en", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}, "Unknown time zone");
const website = z.string().trim().max(300).transform((v) => (/^https?:\/\//i.test(v) ? v : `https://${v}`)).pipe(z.url()).optional();

export const createWorkspace = userAction(
  "workspace.create",
  z.object({ name: z.string().trim().min(2).max(80), country, industry: z.string().refine((i) => TEMPLATES.some((t) => t.key === i), "Choose your type of business"), about: text(2000), phone: z.string().trim().max(40).optional(), website }),
  async (user, input) => {
    await rateLimit(`workspace-create:${user.id}`, 5, 86_400);
    const c = COUNTRIES[input.country];
    const template = TEMPLATES.find((t) => t.key === input.industry)!;
    const base = input.name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "business";
    const taken = await systemDb.workspace.findUnique({ where: { slug: base } });
    const slug = taken ? `${base}-${randomToken(3).toLowerCase().replace(/[^a-z0-9]/g, "x")}` : base;
    const ws = await systemDb.workspace.create({
      data: {
        slug, name: input.name, industry: input.industry, about: input.about, phone: input.phone, website: input.website, email: user.email, country: input.country, currency: c.currency, timezone: c.timezone,
        memberships: { create: { userId: user.id, role: "OWNER" } },
        subscription: { create: { planCode: "free" } },
        agents: {
          create: {
            publicKey: randomToken(12), name: `${input.name} Assistant`.slice(0, 80), template: template.key, personality: template.personality, tone: template.tone, welcomeMessage: template.welcome,
            serviceInstructions: template.service, salesInstructions: template.sales, salesEnabled: template.salesEnabled, escalation: { keywords: [], maxUnanswered: 2, onComplaint: true }, widget: { color: "#0b6b4f", position: "right" },
          },
        },
      },
    });
    // One trial per owner, not one per workspace.
    const trialled = await systemDb.membership.count({ where: { userId: user.id, role: "OWNER", workspace: { subscription: { trialUsed: true } } } });
    const trial = trialled ? null : await systemDb.plan.findFirst({ where: { trialDays: { gt: 0 } }, orderBy: { sort: "asc" } });
    if (trial) await startTrial(ws.id, trial.code);
    await audit({ workspaceId: ws.id, actorId: user.id, actorLabel: user.name, action: "workspace.create" });
    redirect(`/app/${slug}/setup`);
  },
);

export const finishSetup = tenantAction("workspace.finish_setup", "ADMIN", z.object({}), async (t) => {
  await t.db((db) => db.workspace.update({ where: { id: t.workspace.id }, data: { onboardedAt: new Date() } }));
  redirect(`/app/${t.workspace.slug}`);
});

export const updateProfile = tenantAction(
  "workspace.update", "ADMIN",
  z.object({
    name: z.string().trim().min(2).max(80), about: text(2000), country, currency, timezone, phone: z.string().trim().max(40).optional(), email: z.email().optional(), website,
    address: z.string().trim().max(300).optional(), paymentInfo: text(1000), checkoutUrl: z.url().optional(),
  }),
  async (t, i) => {
    await t.db((db) => db.workspace.update({ where: { id: t.workspace.id }, data: { ...i, phone: i.phone ?? null, email: i.email ?? null, website: i.website ?? null, address: i.address ?? null, checkoutUrl: i.checkoutUrl ?? null } }));
    revalidatePath("/app", "layout");
    return "Business profile saved.";
  },
);

export const updateHours = tenantAction("workspace.hours", "ADMIN", z.object({}).catchall(z.string()), async (t, i) => {
  const time = /^([01]\d|2[0-3]):[0-5]\d$/;
  const v = i as Record<string, string>;
  const hours = Object.fromEntries(DAYS.map((d) => {
    if (v[`${d}_open`] !== "on") return [d, null];
    const [from, to] = [v[`${d}_from`], v[`${d}_to`]];
    if (!time.test(from ?? "") || !time.test(to ?? "") || from === to) throw new AppError("Enter an opening and a closing time for each open day.");
    return [d, [from, to]];
  }));
  await t.db((db) => db.workspace.update({ where: { id: t.workspace.id }, data: { hours } }));
  revalidatePath("/app", "layout");
  return "Opening hours saved.";
});

export const updatePolicies = tenantAction(
  "workspace.policies", "OWNER",
  z.object({ retentionDays: z.coerce.number().int().min(0).max(3650), humanIdleReturn: z.coerce.number().int().min(0).max(10080) }),
  async (t, i) => {
    await t.db((db) => db.workspace.update({ where: { id: t.workspace.id }, data: i }));
    revalidatePath("/app", "layout");
    return "Saved.";
  },
);

export const deleteWorkspace = tenantAction("workspace.delete", "OWNER", z.object({ confirm: z.string() }), async (t, i) => {
  if (i.confirm !== t.workspace.name) throw new AppError("Type the business name exactly to confirm.");
  const id = t.workspace.id;
  const files = await t.db((db) => db.knowledgeSource.findMany({ where: { storageKey: { not: null } }, select: { storageKey: true } }));
  // Tables without a foreign key to Workspace are cleared explicitly; invoices are kept as financial records.
  await systemDb.$transaction([
    systemDb.contact.deleteMany({ where: { workspaceId: id } }), systemDb.knowledgeSource.deleteMany({ where: { workspaceId: id } }), systemDb.product.deleteMany({ where: { workspaceId: id } }),
    systemDb.automation.deleteMany({ where: { workspaceId: id } }), systemDb.followUp.deleteMany({ where: { workspaceId: id } }), systemDb.notification.deleteMany({ where: { workspaceId: id } }),
    systemDb.insight.deleteMany({ where: { workspaceId: id } }), systemDb.invitation.deleteMany({ where: { workspaceId: id } }), systemDb.supportTicket.deleteMany({ where: { workspaceId: id } }),
    systemDb.job.deleteMany({ where: { workspaceId: id } }), systemDb.workspace.delete({ where: { id } }),
  ]);
  await Promise.allSettled(files.map((f) => storage.remove(f.storageKey!)));
  await audit({ workspaceId: id, actorId: t.user.id, actorLabel: t.user.name, action: "workspace.deleted" });
  redirect("/app");
}, { audit: false });

// ── Team ──────────────────────────────────────────────────
const role = z.enum(["OWNER", "ADMIN", "MANAGER", "STAFF"]);

export const inviteMember = tenantAction("team.invite", "ADMIN", z.object({ email: z.email().transform((e) => e.toLowerCase()), role }), async (t, i) => {
  if (!atLeast(t.role, i.role)) throw new AppError("You cannot invite someone to a higher role than your own.");
  const { members, pending, existing } = await t.db(async (db) => ({
    members: await db.membership.count(), pending: await db.invitation.count({ where: { acceptedAt: null, expiresAt: { gt: new Date() }, email: { not: i.email } } }),
    existing: await db.membership.findFirst({ where: { user: { email: i.email } }, select: { id: true } }),
  }));
  if (existing) throw new AppError("This person is already on the team.");
  await assertWithinLimit(t.workspace.id, "seats", members + pending);
  const token = randomToken(32);
  const data = { role: i.role, tokenHash: sha256(token), expiresAt: new Date(Date.now() + 7 * 864e5), acceptedAt: null };
  await t.db((db) => db.invitation.upsert({ where: { workspaceId_email: { workspaceId: t.workspace.id, email: i.email } }, create: { workspaceId: t.workspace.id, email: i.email, ...data }, update: data }));
  const url = `${env.APP_URL}/invite/${token}`;
  revalidatePath("/app", "layout");
  try {
    await sendMail({ to: i.email, subject: `Join ${t.workspace.name} on AI Sales Agent Africa`, text: `${t.user.name} invited you to join ${t.workspace.name}. The invitation expires in 7 days.`, action: { label: "Accept invitation", url } });
    return { message: "Invitation created. You can also share this link.", data: { link: url } };
  } catch {
    return { message: "The email could not be sent. Share this link instead.", data: { link: url } };
  }
});

export const revokeInvite = tenantAction("team.revoke_invite", "ADMIN", z.object({ id: z.string() }), async (t, i) => {
  await t.db((db) => db.invitation.deleteMany({ where: { id: i.id } }));
  revalidatePath("/app", "layout");
  return "Invitation cancelled.";
});

async function guardLastOwner(workspaceId: string, membershipId: string) {
  const others = await systemDb.membership.count({ where: { workspaceId, role: "OWNER", id: { not: membershipId } } });
  if (!others) throw new AppError("A workspace needs at least one owner. Make someone else an owner first.");
}

export const changeRole = tenantAction("team.change_role", "ADMIN", z.object({ id: z.string(), role }), async (t, i) => {
  const m = await t.db((db) => db.membership.findUnique({ where: { id: i.id } }));
  if (!m) throw new AppError("Member not found.", 404);
  if (!atLeast(t.role, m.role) || !atLeast(t.role, i.role)) throw new AppError("You cannot change someone with a higher role, or grant one above your own.");
  if (m.role === "OWNER" && i.role !== "OWNER") await guardLastOwner(t.workspace.id, m.id);
  await t.db((db) => db.membership.update({ where: { id: m.id }, data: { role: i.role } }));
  revalidatePath("/app", "layout");
  return "Role updated.";
});

export const removeMember = tenantAction("team.remove", "ADMIN", z.object({ id: z.string() }), async (t, i) => {
  const m = await t.db((db) => db.membership.findUnique({ where: { id: i.id } }));
  if (!m) throw new AppError("Member not found.", 404);
  if (!atLeast(t.role, m.role)) throw new AppError("You cannot remove someone with a higher role.");
  if (m.role === "OWNER") await guardLastOwner(t.workspace.id, m.id);
  await t.db(async (db) => {
    await db.membership.delete({ where: { id: m.id } });
    await db.conversation.updateMany({ where: { assigneeId: m.userId }, data: { assigneeId: null } });
    await db.lead.updateMany({ where: { assigneeId: m.userId }, data: { assigneeId: null } });
  });
  revalidatePath("/app", "layout");
  return "Member removed.";
});

export const acceptInvite = userAction("team.accept", z.object({ token: z.string().max(100) }), async (user, i) => {
  const invite = await systemDb.invitation.findUnique({ where: { tokenHash: sha256(i.token) } });
  if (!invite || invite.acceptedAt || invite.expiresAt < new Date()) throw new AppError("This invitation is no longer valid. Ask for a new one.");
  if (invite.email !== user.email.toLowerCase()) throw new AppError(`This invitation is for ${invite.email}. Sign in with that address.`);
  const ws = await systemDb.workspace.findUniqueOrThrow({ where: { id: invite.workspaceId } });
  await assertWithinLimit(ws.id, "seats", await systemDb.membership.count({ where: { workspaceId: ws.id } }));
  await systemDb.$transaction([
    systemDb.membership.upsert({ where: { workspaceId_userId: { workspaceId: ws.id, userId: user.id } }, create: { workspaceId: ws.id, userId: user.id, role: invite.role }, update: {} }),
    systemDb.invitation.update({ where: { id: invite.id }, data: { acceptedAt: new Date() } }),
  ]);
  await audit({ workspaceId: ws.id, actorId: user.id, actorLabel: user.name, action: "team.join" });
  redirect(`/app/${ws.slug}`);
});

// ── Notifications & support ───────────────────────────────
export const markNotificationsRead = tenantAction("notifications.read", "STAFF", z.object({}), async (t) => {
  await t.db((db) => db.notification.updateMany({ where: { readAt: null, OR: [{ userId: null }, { userId: t.user.id }] }, data: { readAt: new Date() } }));
  revalidatePath("/app", "layout");
}, { audit: false });

export const openTicket = tenantAction("support.open", "STAFF", z.object({ subject: z.string().trim().min(3).max(150), body: z.string().trim().min(10).max(5000) }), async (t, i) => {
  await rateLimit(`ticket:${t.workspace.id}`, 10, 86_400);
  await t.db((db) => db.supportTicket.create({ data: { workspaceId: t.workspace.id, userId: t.user.id, subject: i.subject, thread: [{ by: "customer", name: t.user.name, body: i.body, at: new Date().toISOString() }] } }));
  revalidatePath("/app", "layout");
  return "Your request was sent to our support team.";
});

export const replyTicket = tenantAction("support.reply", "STAFF", z.object({ id: z.string(), body: z.string().trim().min(1).max(5000), close: checkbox }), async (t, i) => {
  await t.db(async (db) => {
    const ticket = await db.supportTicket.findUnique({ where: { id: i.id } });
    if (!ticket) throw new AppError("Request not found.", 404);
    const thread = [...(ticket.thread as object[]), { by: "customer", name: t.user.name, body: i.body, at: new Date().toISOString() }];
    await db.supportTicket.update({ where: { id: ticket.id }, data: { thread, status: "open" } });
  });
  revalidatePath("/app", "layout");
  return "Reply sent.";
});
