import Link from "next/link";
import { refreshInsights } from "@/actions/sales";
import { ActivityChart, RankBars } from "@/components/app/charts";
import { ActionButton } from "@/components/app/forms";
import { PageHeader, Panel, Stat, Upgrade, timeAgo } from "@/components/app/ui";
import { formatMoney } from "@/lib/money";
import { getAnalytics } from "@/server/analytics";
import { getTenant } from "@/server/tenant";

export const metadata = { title: "Analytics" };
const pct = (v: number | null) => (v === null ? "–" : `${v}%`);
export default async function AnalyticsPage({ params, searchParams }: { params: Promise<{ workspace: string }>; searchParams: Promise<{ days?: string }> }) {
  const { workspace } = await params;
  const days = [7, 30, 90].includes(Number((await searchParams).days)) ? Number((await searchParams).days) : 30;
  const t = await getTenant(workspace);
  const a = await getAnalytics(t, days);
  const advanced = t.entitlements.has("advanced_analytics");
  const insight = advanced ? await t.db((db) => db.insight.findFirst({ orderBy: { createdAt: "desc" } })) : null;
  return (
    <>
      <PageHeader title="Analytics"><nav className="flex rounded-md border bg-card p-0.5 text-sm" aria-label="Period">{[7, 30, 90].map((d) => <Link key={d} href={`?days=${d}`} aria-current={d === days ? "true" : undefined} className="rounded px-3 py-1 aria-[current]:bg-accent aria-[current]:text-accent-foreground">{d} days</Link>)}</nav></PageHeader>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4"><Stat label="Conversations" value={a.conversations} /><Stat label="Active customers" value={a.customers} /><Stat label="New leads" value={a.leads} note={`${a.qualified} qualified or further`} /><Stat label="Leads converted" value={a.converted} note={a.conversionRate === null ? undefined : `${a.conversionRate}% of new leads`} /></div>
      <Panel title="Activity" className="mt-4"><ActivityChart data={a.daily} /></Panel>
      {advanced ? (
        <>
          <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4"><Stat label="Answered by AI" value={pct(a.answerRate)} note="AI replies that had the information" /><Stat label="Handed to a person" value={pct(a.handoverRate)} note="Of conversations" /><Stat label="Average response time" value={a.avgResponseSeconds === null ? "–" : `${a.avgResponseSeconds} s`} note="AI replies" /><Stat label="Customer rating" value={a.satisfaction === null ? "–" : `${a.satisfaction} / 5`} note={`${a.ratings} ratings`} /></div>
          <Panel title="Revenue and cost" className="mt-4"><dl className="grid gap-6 sm:grid-cols-3">
            <div><dt className="text-sm text-muted-foreground">Measured: AI-assisted sales</dt><dd className="font-heading text-2xl font-semibold">{formatMoney(a.measuredAiRevenueMinor, a.currency)}</dd><dd className="mt-1 text-xs text-muted-foreground">Orders the AI helped create that your team marked as paid. All paid orders: {formatMoney(a.measuredTotalRevenueMinor, a.currency)}.</dd></div>
            <div><dt className="text-sm text-muted-foreground">Estimated: other AI leads</dt><dd className="font-heading text-2xl font-semibold">{formatMoney(a.estimatedAiRevenueMinor, a.currency)}</dd><dd className="mt-1 text-xs text-muted-foreground">Value your team entered on converted AI leads with no paid order here. An estimate, not income received.</dd></div>
            <div><dt className="text-sm text-muted-foreground">AI running cost</dt><dd className="font-heading text-2xl font-semibold">${a.aiCostUsd.toFixed(2)}</dd><dd className="mt-1 text-xs text-muted-foreground">{a.aiCalls} AI calls, included in your plan.</dd></div>
          </dl></Panel>
          <Panel title="Recommendations" className="mt-4" description={insight ? `Written by AI from your last 30 days, ${timeAgo(insight.createdAt)}. Check before acting.` : "AI reads your last 30 days and suggests improvements."} action={t.can("MANAGER") ? <ActionButton action={refreshInsights} workspace={workspace} variant="outline" size="sm">{insight ? "Update" : "Get recommendations"}</ActionButton> : undefined}>{insight && <ol className="space-y-4">{(insight.items as { title: string; detail: string }[]).map((x) => <li key={x.title}><p className="font-medium">{x.title}</p><p className="text-sm text-muted-foreground">{x.detail}</p></li>)}</ol>}</Panel>
          <div className="mt-4 grid gap-4 md:grid-cols-2">
            <Panel title="Frequent questions"><RankBars data={a.topics} empty="Topics appear once conversations have been analysed." /></Panel>
            <Panel title="Most requested products" description="Named by customers"><RankBars data={a.products} empty="No catalog items were mentioned in this period." /></Panel>
            <Panel title="Common complaints"><RankBars data={a.complaints} empty="No complaints detected." /></Panel>
            <Panel title="Questions your AI couldn't answer" action={<Link className="text-sm text-primary hover:underline" href={`/app/${workspace}/knowledge`}>Add answers</Link>}><RankBars data={a.gaps} empty="No gaps reported." /></Panel>
            <Panel title="Channels"><RankBars data={a.channels} empty="No conversations yet." /></Panel>
            {a.groundedness !== null && <Panel title="Answer quality"><p className="font-heading text-2xl font-semibold">{a.groundedness}%</p><p className="mt-1 text-sm text-muted-foreground">Average share of AI answers supported by your documents, as judged by a second AI check.</p></Panel>}
          </div>
        </>
      ) : <div className="mt-4"><Upgrade slug={workspace} feature="Advanced analytics">See handover rate, response time, ratings, revenue, frequent questions, complaints and AI recommendations.</Upgrade></div>}
    </>
  );
}
