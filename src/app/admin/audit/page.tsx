import { DataTable, PageHeader } from "@/components/app/ui";
import { systemDb } from "@/server/db";
import { requireSuperAdmin } from "@/server/tenant";

export const metadata = { title: "Audit log" };
export default async function Audit() {
  await requireSuperAdmin();
  const rows = await systemDb.auditLog.findMany({ orderBy: { createdAt: "desc" }, take: 300 });
  const ws = new Map((await systemDb.workspace.findMany({ where: { id: { in: rows.flatMap((r) => r.workspaceId ?? []) } }, select: { id: true, name: true } })).map((w) => [w.id, w.name]));
  return (
    <>
      <PageHeader title="Audit log" description="The latest 300 changes by businesses and administrators." />
      <DataTable label="Audit log" head={["When", "Who", "Business", "Action", "Target"]}>{rows.map((r) => <tr key={r.id}><td className="whitespace-nowrap">{r.createdAt.toISOString().slice(0, 16).replace("T", " ")}</td><td>{r.actorLabel}</td><td>{r.workspaceId ? (ws.get(r.workspaceId) ?? "Deleted") : "Platform"}</td><td>{r.action}</td><td className="break-all text-muted-foreground">{r.target}</td></tr>)}</DataTable>
    </>
  );
}
