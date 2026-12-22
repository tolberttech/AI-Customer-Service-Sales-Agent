import { notFound } from "next/navigation";
import { setSubscription, setWorkspaceStatus } from "@/actions/admin";
import { ActionForm, Field, SelectField, Submit } from "@/components/app/forms";
import { DataTable, PageHeader, Panel, Pill } from "@/components/app/ui";
import { formatMoney } from "@/lib/money";
import type { Limits } from "@/server/plans";
import { systemDb } from "@/server/db";
import { requireSuperAdmin } from "@/server/tenant";

export const metadata = { title: "Business" };
export default async function Business({ params }: { params: Promise<{ id: string }> }) {
  await requireSuperAdmin();
  const { id } = await params;
  const w = await systemDb.workspace.findUnique({ where: { id }, include: { subscription: true, memberships: { include: { user: { select: { name: true, email: true } } } } } });
  if (!w) notFound();
  const [plans, usage, invoices, channels] = await Promise.all([systemDb.plan.findMany({ orderBy: { sort: "asc" } }), systemDb.usageCounter.findMany({ where: { workspaceId: id }, orderBy: { period: "desc" }, take: 12 }), systemDb.invoice.findMany({ where: { workspaceId: id }, orderBy: { createdAt: "desc" }, take: 20 }), systemDb.channel.findMany({ where: { workspaceId: id }, select: { id: true, name: true, enabled: true, lastError: true } })]);
  const o = (w.subscription?.limitOverrides ?? {}) as Partial<Limits>;
  const suspended = w.status === "SUSPENDED";
  return (
    <>
      <PageHeader title={w.name} description={`${w.slug}, ${w.country}, joined ${w.createdAt.toISOString().slice(0, 10)}`}><Pill tone={suspended ? "bad" : "good"}>{w.status.toLowerCase()}</Pill></PageHeader>
      <div className="grid items-start gap-5 lg:grid-cols-2">
        <Panel title="Subscription" description="For enterprise deals, corrections and offline payments. Creates no invoice."><ActionForm action={setSubscription} hidden={{ id }} className="space-y-4"><div className="grid gap-4 sm:grid-cols-2"><SelectField label="Plan" name="plan" defaultValue={w.subscription?.planCode} options={plans.map((p) => ({ value: p.code, label: p.name }))} /><Field label="Active until" name="until" type="date" defaultValue={w.subscription?.periodEnd?.toISOString().slice(0, 10)} /><Field label="Custom conversation limit" name="conversations" type="number" min={0} defaultValue={o.conversations} hint="Empty uses the plan" /><Field label="Custom AI reply limit" name="aiReplies" type="number" min={0} defaultValue={o.aiReplies} /></div><Submit>Update subscription</Submit></ActionForm></Panel>
        <Panel title={suspended ? "Restore" : "Suspend"} description={suspended ? w.suspendedReason : "Stops all AI replies and blocks changes. The team can still read their data."}><ActionForm action={setWorkspaceStatus} hidden={{ id, status: suspended ? "ACTIVE" : "SUSPENDED" }} className="space-y-4">{!suspended && <Field label="Reason shown to the business" name="reason" required />}<Submit variant={suspended ? "default" : "destructive"}>{suspended ? "Restore business" : "Suspend business"}</Submit></ActionForm></Panel>
        <Panel title="Team"><ul className="space-y-2 text-sm">{w.memberships.map((m) => <li key={m.id} className="flex justify-between gap-3"><span>{m.user.name} ({m.user.email})</span><span className="text-muted-foreground">{m.role.toLowerCase()}</span></li>)}</ul></Panel>
        <Panel title="Channels">{channels.length ? <ul className="space-y-2 text-sm">{channels.map((c) => <li key={c.id}>{c.name}: {c.enabled ? (c.lastError ?? "working") : "paused"}</li>)}</ul> : <p className="text-sm text-muted-foreground">Website only.</p>}</Panel>
      </div>
      <h2 className="mt-6 mb-3 text-lg font-semibold">Usage</h2>
      <DataTable label="Usage by month" head={["Month", "Conversations", "Messages", "AI replies", "AI cost"]}>{usage.map((u) => <tr key={u.period} className="tabular"><td>{u.period}</td><td>{u.conversations}</td><td>{u.messages}</td><td>{u.aiReplies}</td><td>${(Number(u.costMicros) / 1e6).toFixed(2)}</td></tr>)}</DataTable>
      <h2 className="mt-6 mb-3 text-lg font-semibold">Invoices</h2>
      <DataTable label="Invoices" head={["Invoice", "Plan", "Amount", "Status", "Provider"]}>{invoices.map((i) => <tr key={i.id}><td>{i.number}</td><td>{i.planCode}</td><td className="tabular">{formatMoney(i.amountMinor, i.currency)}</td><td>{i.status}</td><td>{i.provider ?? "–"}</td></tr>)}</DataTable>
    </>
  );
}
