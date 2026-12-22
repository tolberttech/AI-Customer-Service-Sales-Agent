import { emit } from "./automations";
import { rescoreLead } from "./crm";
import { systemDb, withTenant } from "./db";
import { enqueue } from "./jobs/queue";

export const normalizePhone = (v: string) => {
  const cleaned = v.replace(/[^\d+]/g, "").replace(/(?!^)\+/g, "");
  return cleaned.replace(/\D/g, "").length >= 8 ? cleaned.slice(0, 16) : undefined;
};

export interface LeadCapture {
  name?: string;
  email?: string;
  phone?: string;
  company?: string;
  interest?: string;
  preferences?: string;
  intent?: "low" | "medium" | "high";
}

/**
 * Saves details the customer shared on this conversation's contact and opens (or updates) one lead.
 * A matching email never merges into another customer's profile: anyone can type an address, and
 * merging would hand them that person's history.
 */
export async function captureLead(
  c: { workspaceId: string; contactId: string; conversationId?: string; agentId?: string; source: string; createLead: boolean },
  d: LeadCapture,
) {
  const phone = d.phone ? normalizePhone(d.phone) : undefined;
  const email = d.email?.trim().toLowerCase();
  const result = await withTenant(c.workspaceId, async (db) => {
    const contact = await db.contact.findUniqueOrThrow({ where: { id: c.contactId } });
    const interests = d.interest ? [...new Set([...contact.interests, d.interest.slice(0, 80)])].slice(-10) : contact.interests;
    await db.contact.update({
      where: { id: contact.id },
      data: {
        name: d.name?.slice(0, 120) || undefined, email, phone, company: d.company?.slice(0, 120) || undefined, interests,
        preferences: d.preferences ? d.preferences.slice(0, 1000) : undefined,
      },
    });
    const firstDetails = !contact.email && !contact.phone && !!(email || phone);
    if (!c.createLead) return { lead: null, created: false, firstDetails };
    const open = await db.lead.findFirst({ where: { contactId: contact.id, stage: { notIn: ["CONVERTED", "LOST"] } }, orderBy: { createdAt: "desc" } });
    if (open) return { lead: open, created: false, firstDetails };
    const ws = await db.workspace.findUniqueOrThrow({ where: { id: c.workspaceId }, select: { currency: true } });
    const lead = await db.lead.create({
      data: {
        workspaceId: c.workspaceId, contactId: contact.id, conversationId: c.conversationId, agentId: c.agentId, source: c.source,
        title: (d.interest || d.name || email || phone || "Website enquiry").slice(0, 120), currency: ws.currency, aiGenerated: !!c.agentId,
        events: { create: { workspaceId: c.workspaceId, body: c.agentId ? "Lead captured by AI agent" : "Lead created" } },
      },
    });
    return { lead, created: true, firstDetails };
  });
  const ctx = { contactId: c.contactId, conversationId: c.conversationId, leadId: result.lead?.id };
  if (result.firstDetails) await emit(c.workspaceId, "contact.captured", `contact:${c.contactId}`, { ...ctx, facts: { source: c.source } });
  if (result.lead) {
    await rescoreLead(result.lead.id, d.intent);
    if (result.created) {
      const fresh = await systemDb.lead.findUniqueOrThrow({ where: { id: result.lead.id } });
      await emit(c.workspaceId, "lead.created", `lead:${fresh.id}`, { ...ctx, facts: { score: fresh.score, stage: fresh.stage, source: c.source } });
    }
  }
  return result.lead;
}

export async function scheduleFollowUp(f: {
  workspaceId: string; contactId: string; conversationId?: string; leadId?: string; title: string; message?: string; dueAt: Date; assigneeId?: string | null;
}) {
  const row = await withTenant(f.workspaceId, (db) => db.followUp.create({ data: f }));
  await enqueue("followup.send", { followUpId: row.id }, { workspaceId: f.workspaceId, runAt: f.dueAt, uniqueKey: `followup:${row.id}` });
  return row;
}
