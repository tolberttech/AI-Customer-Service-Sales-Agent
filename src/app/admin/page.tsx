import { ColumnChart, RankBars } from "@/components/app/charts";
import { PageHeader, Panel, Stat } from "@/components/app/ui";
import { daysFromNow } from "@/lib/time";
import { formatMoney } from "@/lib/money";
import { systemDb } from "@/server/db";
import { requireSuperAdmin } from "@/server/tenant";
import { currentPeriod } from "@/server/usage";

export default async function AdminHome() {
  await requireSuperAdmin();
  const since = daysFromNow(-30);
  const real = { isDemo: false };
  const [businesses, onboarded, fresh, users, subs, usage, invoices, cost, messages, plans] = await Promise.all([
    systemDb.workspace.count({ where: real }), systemDb.workspace.count({ where: { ...real, onboardedAt: { not: null } } }), systemDb.workspace.count({ where: { ...real, createdAt: { gte: since } } }), systemDb.user.count(),
    systemDb.subscription.groupBy({ by: ["planCode", "status"], where: { workspace: real }, _count: true }), systemDb.usageCounter.aggregate({ where: { period: currentPeriod() }, _sum: { conversations: true, aiReplies: true, messages: true, costMicros: true } }),
    systemDb.invoice.groupBy({ by: ["currency"], where: { status: "paid", paidAt: { gte: since } }, _sum: { amountMinor: true }, _count: true }),
    systemDb.$queryRaw<{ day: string; usd: number }[]>`SELECT to_char("createdAt", 'YYYY-MM-DD') AS day, (sum("costMicros") / 1e6)::float AS usd FROM "AiCall" WHERE "createdAt" >= ${since} GROUP BY 1 ORDER BY 1`,
    systemDb.$queryRaw<{ name: string; count: bigint }[]>`SELECT c."channelType"::text AS name, count(*) FROM "Message" m JOIN "Conversation" c ON c."id" = m."conversationId" WHERE m."createdAt" >= ${since} AND NOT c."isTest" GROUP BY 1 ORDER BY 2 DESC`,
    systemDb.plan.findMany({ orderBy: { sort: "asc" } }),
  ]);
  const paying = subs.filter((s) => s.planCode !== "free" && s.status !== "TRIALING").reduce((n, s) => n + s._count, 0);
  return (
    <>
      <PageHeader title="Platform overview" description="Counts and totals only. Customer conversations are not accessible from here." />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4"><Stat label="Businesses" value={businesses} note={`${fresh} joined in 30 days`} /><Stat label="Finished setup" value={onboarded} note={businesses ? `${Math.round((onboarded / businesses) * 100)}% of businesses` : undefined} /><Stat label="On a paid plan" value={paying} /><Stat label="User accounts" value={users} /></div>
      <div className="mt-3 grid grid-cols-2 gap-3 lg:grid-cols-4"><Stat label="Conversations this month" value={(usage._sum.conversations ?? 0).toLocaleString("en")} /><Stat label="Customer messages this month" value={(usage._sum.messages ?? 0).toLocaleString("en")} /><Stat label="AI replies this month" value={(usage._sum.aiReplies ?? 0).toLocaleString("en")} /><Stat label="AI cost this month" value={`$${(Number(usage._sum.costMicros ?? 0) / 1e6).toFixed(2)}`} /></div>
      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Panel title="Payments received, 30 days" description="By currency, not converted">{invoices.length ? <dl className="space-y-2 text-sm">{invoices.map((i) => <div key={i.currency} className="flex justify-between"><dt>{i.currency} ({i._count} invoices)</dt><dd className="tabular font-medium">{formatMoney(i._sum.amountMinor ?? 0, i.currency)}</dd></div>)}</dl> : <p className="text-sm text-muted-foreground">No payments in this period.</p>}</Panel>
        <Panel title="Subscriptions"><RankBars empty="No subscriptions." data={plans.map((p) => ({ name: p.name, count: subs.filter((s) => s.planCode === p.code).reduce((n, s) => n + s._count, 0) })).filter((x) => x.count)} /></Panel>
        <Panel title="AI cost per day (USD)">{cost.length ? <ColumnChart unit="$" data={cost.map((c) => ({ name: c.day.slice(5), value: Math.round(c.usd * 100) / 100 }))} /> : <p className="text-sm text-muted-foreground">No AI calls yet.</p>}</Panel>
        <Panel title="Messages by channel, 30 days"><RankBars empty="No messages yet." data={messages.map((m) => ({ name: m.name.toLowerCase(), count: Number(m.count) }))} /></Panel>
      </div>
    </>
  );
}
