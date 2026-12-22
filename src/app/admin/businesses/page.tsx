import Link from "next/link";
import { Submit } from "@/components/app/forms";
import { DataTable, PageHeader, Pill } from "@/components/app/ui";
import { systemDb } from "@/server/db";
import { requireSuperAdmin } from "@/server/tenant";
import { currentPeriod } from "@/server/usage";

export const metadata = { title: "Businesses" };
export default async function Businesses({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  await requireSuperAdmin();
  const { q } = await searchParams;
  const rows = await systemDb.workspace.findMany({ where: q ? { OR: [{ name: { contains: q, mode: "insensitive" } }, { slug: { contains: q } }, { memberships: { some: { user: { email: { contains: q, mode: "insensitive" } } } } }] } : {}, orderBy: { createdAt: "desc" }, take: 200, include: { subscription: true, _count: { select: { memberships: true, agents: true } } } });
  const usage = await systemDb.usageCounter.findMany({ where: { period: currentPeriod(), workspaceId: { in: rows.map((r) => r.id) } } });
  return (
    <>
      <PageHeader title="Businesses" />
      <form className="mb-4 flex max-w-md gap-2"><input name="q" defaultValue={q} className="field" aria-label="Search businesses" placeholder="Name or member email" /><Submit variant="outline" className="h-auto">Search</Submit></form>
      <DataTable label="Businesses" head={["Business", "Country", "Plan", "Team", "Conversations", "AI cost", "Setup", "Status"]}>{rows.map((w) => { const u = usage.find((x) => x.workspaceId === w.id); return <tr key={w.id}><td><Link className="font-medium hover:underline" href={`/admin/businesses/${w.id}`}>{w.name}</Link>{w.isDemo && <span className="block text-xs text-muted-foreground">Demo</span>}</td><td>{w.country}</td><td>{w.subscription?.planCode}{w.subscription?.status !== "ACTIVE" ? `, ${w.subscription?.status.toLowerCase().replace("_", " ")}` : ""}</td><td className="tabular">{w._count.memberships}</td><td className="tabular">{u?.conversations ?? 0}</td><td className="tabular">${(Number(u?.costMicros ?? 0) / 1e6).toFixed(2)}</td><td>{w.onboardedAt ? "Done" : "In progress"}</td><td><Pill tone={w.status === "ACTIVE" ? "good" : "bad"}>{w.status.toLowerCase()}</Pill></td></tr>; })}</DataTable>
    </>
  );
}
