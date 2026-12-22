import { setUserStatus } from "@/actions/admin";
import { ActionButton, Submit } from "@/components/app/forms";
import { DataTable, PageHeader, Pill } from "@/components/app/ui";
import { systemDb } from "@/server/db";
import { requireSuperAdmin } from "@/server/tenant";

export const metadata = { title: "Users" };
export default async function Users({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const me = await requireSuperAdmin();
  const { q } = await searchParams;
  const rows = await systemDb.user.findMany({ where: q ? { OR: [{ name: { contains: q, mode: "insensitive" } }, { email: { contains: q, mode: "insensitive" } }] } : {}, orderBy: { createdAt: "desc" }, take: 200, include: { memberships: { include: { workspace: { select: { name: true } } } } } });
  return (
    <>
      <PageHeader title="Users" />
      <form className="mb-4 flex max-w-md gap-2"><input name="q" defaultValue={q} className="field" aria-label="Search users" placeholder="Name or email" /><Submit variant="outline" className="h-auto">Search</Submit></form>
      <DataTable label="Users" head={["Name", "Email", "Businesses", "Joined", "Status", ""]}>{rows.map((u) => <tr key={u.id}><td className="font-medium">{u.name}{u.isSuperAdmin && <span className="block text-xs text-muted-foreground">Platform admin</span>}</td><td>{u.email}{!u.emailVerified && <span className="block text-xs text-muted-foreground">Not confirmed</span>}</td><td>{u.memberships.map((m) => m.workspace.name).join(", ") || "–"}</td><td>{u.createdAt.toISOString().slice(0, 10)}</td><td><Pill tone={u.suspendedAt ? "bad" : "good"}>{u.suspendedAt ? "Suspended" : "Active"}</Pill></td><td className="text-right">{u.id !== me.id && <ActionButton action={setUserStatus} hidden={{ id: u.id, suspend: String(!u.suspendedAt) }} size="sm" variant="ghost" confirm={u.suspendedAt ? undefined : `Suspend ${u.email} and sign them out?`}>{u.suspendedAt ? "Restore" : "Suspend"}</ActionButton>}</td></tr>)}</DataTable>
    </>
  );
}
