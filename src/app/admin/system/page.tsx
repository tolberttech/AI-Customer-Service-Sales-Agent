import { resolveError, retryJob } from "@/actions/admin";
import { ActionButton } from "@/components/app/forms";
import { Empty, PageHeader, Panel, Stat, timeAgo } from "@/components/app/ui";
import { daysFromNow } from "@/lib/time";
import { systemDb } from "@/server/db";
import { requireSuperAdmin } from "@/server/tenant";

export const metadata = { title: "System health" };
export default async function System() {
  await requireSuperAdmin();
  const [errors, jobs, dead, late] = await Promise.all([systemDb.systemError.findMany({ where: { resolvedAt: null }, orderBy: { createdAt: "desc" }, take: 100 }), systemDb.job.groupBy({ by: ["status"], _count: true }), systemDb.job.findMany({ where: { status: "dead" }, orderBy: { createdAt: "desc" }, take: 50 }), systemDb.job.count({ where: { status: "queued", runAt: { lt: daysFromNow(-10 / 1440) } } })]);
  const n = (s: string) => jobs.find((j) => j.status === s)?._count ?? 0;
  return (
    <>
      <PageHeader title="System health" />
      {late > 0 && <p role="alert" className="mb-4 rounded-lg border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive">{late} jobs are more than 10 minutes late. Check that the worker or the cron call to /api/cron/tick is running.</p>}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4"><Stat label="Jobs waiting" value={n("queued")} /><Stat label="Jobs running" value={n("running")} /><Stat label="Jobs that gave up" value={n("dead")} /><Stat label="Open errors" value={errors.length} /></div>
      {dead.length > 0 && <Panel title="Jobs that gave up" className="mt-5"><ul className="divide-y text-sm">{dead.map((j) => <li key={j.id} className="flex items-start justify-between gap-4 py-3"><div><p className="font-medium">{j.type}</p><p className="break-words text-muted-foreground">{j.lastError}</p></div><ActionButton action={retryJob} hidden={{ id: j.id }} size="sm" variant="outline">Retry</ActionButton></li>)}</ul></Panel>}
      <Panel title="Errors" className="mt-5">{errors.length ? <ul className="divide-y text-sm">{errors.map((e) => <li key={e.id} className="flex items-start justify-between gap-4 py-3"><details className="min-w-0"><summary className="cursor-pointer break-words"><span className="font-medium">{e.source}</span>: {e.message.slice(0, 300)} <span className="text-muted-foreground">{timeAgo(e.createdAt)}</span></summary><pre className="mt-2 overflow-x-auto rounded bg-muted p-3 text-xs">{e.stack}</pre></details><ActionButton action={resolveError} hidden={{ id: e.id }} size="sm" variant="ghost">Resolve</ActionButton></li>)}</ul> : <Empty title="No open errors" />}</Panel>
    </>
  );
}
