import Link from "next/link";
import { markNotificationsRead } from "@/actions/workspace";
import { ActivityChart } from "@/components/app/charts";
import { ActionButton } from "@/components/app/forms";
import { LinkButton, PageHeader, Panel, Stat, timeAgo } from "@/components/app/ui";
import { LiveRefresh } from "@/components/app/live";
import { daysFromNow } from "@/lib/time";
import { formatMoney } from "@/lib/money";
import { getAnalytics } from "@/server/analytics";
import { LIMIT_LABELS } from "@/server/plans";
import { getTenant } from "@/server/tenant";
import { getUsage } from "@/server/usage";

export const metadata = { title: "Overview" };
export default async function Overview({ params }: { params: Promise<{ workspace: string }> }) {
  const { workspace } = await params;
  const t = await getTenant(workspace);
  const base = `/app/${workspace}`;
  const [a, usage, lists] = await Promise.all([
    getAnalytics(t, 14), getUsage(t.workspace.id),
    t.db(async (db) => ({
      notes: await db.notification.findMany({ where: { OR: [{ userId: null }, { userId: t.user.id }] }, orderBy: { createdAt: "desc" }, take: 8 }),
      tasks: await db.followUp.findMany({ where: { doneAt: null, message: null, OR: [{ assigneeId: null }, { assigneeId: t.user.id }], dueAt: { lt: daysFromNow(7) } }, orderBy: { dueAt: "asc" }, take: 6 }),
    })),
  ]);
  const limits = t.entitlements.limits;
  return (
    <>
      <LiveRefresh workspace={workspace} every={15000} />
      <PageHeader title="Overview" description="The last 14 days.">{!t.workspace.onboardedAt && <LinkButton href={`${base}/setup`}>Finish setup</LinkButton>}</PageHeader>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Conversations" value={a.conversations} note={`${a.customers} customers`} />
        <Stat label="New leads" value={a.leads} note={`${a.qualified} qualified`} />
        <Stat label="Questions answered by AI" value={a.answerRate === null ? "–" : `${a.answerRate}%`} note={`${a.aiReplies} replies`} />
        <Stat label="AI-assisted sales" value={formatMoney(a.measuredAiRevenueMinor, a.currency)} note="Paid orders the AI helped create" />
      </div>
      <div className="mt-4 grid gap-4 lg:grid-cols-[1.7fr_1fr]">
        <Panel title="Activity"><ActivityChart data={a.daily} /></Panel>
        <div className="space-y-4">
          <Panel title="Plan usage this month" action={<Link className="text-sm text-primary hover:underline" href={`${base}/billing`}>Billing</Link>}>
            {(["conversations", "aiReplies"] as const).map((k) => {
              const pct = Math.min(100, Math.round((usage[k] / limits[k]) * 100)) || 0;
              return <div key={k} className="mb-3 last:mb-0"><div className="flex justify-between text-sm"><span>{LIMIT_LABELS[k]}</span><span className="tabular text-muted-foreground">{usage[k].toLocaleString("en")} of {limits[k] >= 1_000_000 ? "unlimited" : limits[k].toLocaleString("en")}</span></div><div className="mt-1.5 h-2 rounded-full bg-muted" role="meter" aria-label={LIMIT_LABELS[k]} aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}><div className={`h-2 rounded-full ${pct >= 90 ? "bg-destructive" : "bg-primary"}`} style={{ width: `${pct}%` }} /></div></div>;
            })}
          </Panel>
          {lists.tasks.length > 0 && <Panel title="Your reminders"><ul className="space-y-2 text-sm">{lists.tasks.map((f) => <li key={f.id} className="flex justify-between gap-3"><Link className="hover:underline" href={f.leadId ? `${base}/leads/${f.leadId}` : `${base}/customers/${f.contactId}`}>{f.title}</Link><span className={f.dueAt < new Date() ? "text-destructive" : "text-muted-foreground"}>{f.dueAt.toISOString().slice(0, 10)}</span></li>)}</ul></Panel>}
        </div>
      </div>
      <Panel id="notifications" className="mt-4" title="Notifications" action={lists.notes.some((n) => !n.readAt) ? <ActionButton action={markNotificationsRead} workspace={workspace} variant="ghost" size="sm">Mark all as read</ActionButton> : undefined}>
        {lists.notes.length ? <ul className="divide-y">{lists.notes.map((n) => <li key={n.id} className="flex items-start justify-between gap-4 py-3 text-sm"><div>{n.href ? <Link href={`${base}/${n.href}`} className={`hover:underline ${n.readAt ? "" : "font-semibold"}`}>{n.title}</Link> : <span className={n.readAt ? "" : "font-semibold"}>{n.title}</span>}{n.body && <p className="text-muted-foreground">{n.body}</p>}</div><time className="shrink-0 text-muted-foreground">{timeAgo(n.createdAt)}</time></li>)}</ul> : <p className="text-sm text-muted-foreground">Nothing yet. You will see handovers, new leads and billing notices here.</p>}
      </Panel>
    </>
  );
}
