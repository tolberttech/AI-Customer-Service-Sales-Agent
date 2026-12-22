import { audit } from "@/server/audit";
import { atLeast, getTenant } from "@/server/tenant";

/** Prefix cells a spreadsheet would run as a formula. */
const cell = (v: unknown) => `"${String(v ?? "").replace(/^([=+\-@\t\r])/, "'$1").replace(/"/g, '""')}"`;

export async function GET(_request: Request, { params }: { params: Promise<{ workspace: string }> }) {
  const t = await getTenant((await params).workspace);
  if (!atLeast(t.role, "ADMIN")) return new Response("Forbidden", { status: 403 });
  const contacts = await t.db((db) => db.contact.findMany({ where: { source: { not: "test" }, OR: [{ email: { not: null } }, { phone: { not: null } }, { name: { not: "" } }] }, orderBy: { createdAt: "desc" }, take: 50_000 }));
  await audit({ workspaceId: t.workspace.id, actorId: t.user.id, actorLabel: t.user.name, action: "contacts.export", meta: { rows: contacts.length } });
  const rows = [["Name", "Email", "Phone", "Company", "Source", "Tags", "Interests", "Agreed to follow-ups", "Created"], ...contacts.map((c) => [c.name, c.email, c.phone, c.company, c.source, c.tags.join("; "), c.interests.join("; "), c.marketingConsent ? "yes" : "no", c.createdAt.toISOString()])];
  return new Response("\ufeff" + rows.map((r) => r.map(cell).join(",")).join("\r\n"), {
    headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="customers-${t.workspace.slug}.csv"` },
  });
}
