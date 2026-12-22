import Link from "next/link";
import { decideRun, deleteAutomation, toggleAutomation } from "@/actions/settings";
import { ActionButton } from "@/components/app/forms";
import { DataTable, Empty, LinkButton, PageHeader, Panel, Pill, Upgrade, timeAgo, type Tone } from "@/components/app/ui";
import { RECIPES } from "@/server/automation-recipes";
import { ACTIONS, TRIGGERS, type AutomationAction, type Trigger } from "@/server/automations";
import { getTenant } from "@/server/tenant";

export const metadata = { title: "Automations" };
const RUN: Record<string, Tone> = { done: "good", failed: "bad", rejected: "bad", awaiting_approval: "warn" };
export default async function Automations({ params }: { params: Promise<{ workspace: string }> }) {
  const { workspace } = await params;
  const t = await getTenant(workspace);
  if (!t.entitlements.has("automations")) return <><PageHeader title="Automations" /><Upgrade slug={workspace} feature="Automations">Welcome customers, alert staff about strong leads and send order updates automatically.</Upgrade></>;
  const base = `/app/${workspace}/automations`;
  const { list, runs } = await t.db(async (db) => ({ list: await db.automation.findMany({ orderBy: { createdAt: "asc" }, include: { _count: { select: { runs: true } } } }), runs: await db.automationRun.findMany({ orderBy: { createdAt: "desc" }, take: 30, include: { automation: { select: { name: true, actions: true } } } }) }));
  const waiting = runs.filter((r) => r.status === "awaiting_approval");
  const describe = (a: unknown) => (a as AutomationAction[]).map((x) => ACTIONS[x.type]?.label).join(", then ");
  return (
    <>
      <PageHeader title="Automations" description="When something happens, do something about it.">{t.can("MANAGER") && <LinkButton href={`${base}/new`}>New automation</LinkButton>}</PageHeader>
      {waiting.length > 0 && <Panel title="Waiting for approval" className="mb-5"><ul className="divide-y">{waiting.map((r) => <li key={r.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm"><div><p className="font-medium">{r.automation.name}</p><p className="text-muted-foreground">{describe(r.automation.actions)}, {timeAgo(r.createdAt)}</p></div>{t.can("MANAGER") && <div className="flex gap-2"><ActionButton action={decideRun} workspace={workspace} hidden={{ id: r.id, decision: "approve" }} size="sm">Approve</ActionButton><ActionButton action={decideRun} workspace={workspace} hidden={{ id: r.id, decision: "reject" }} size="sm" variant="outline">Reject</ActionButton></div>}</li>)}</ul></Panel>}
      {list.length ? <DataTable label="Automations" head={["Name", "When", "Then", "Runs", "Status", ""]}>{list.map((a) => <tr key={a.id}><td><Link className="font-medium hover:underline" href={`${base}/${a.id}`}>{a.name}</Link>{a.requiresApproval && <span className="block text-xs text-muted-foreground">Needs approval</span>}</td><td>{TRIGGERS[a.trigger as Trigger]}</td><td>{describe(a.actions)}{a.delayMinutes ? `, after ${a.delayMinutes} min` : ""}</td><td className="tabular">{a._count.runs}</td><td><Pill tone={a.enabled ? "good" : "neutral"}>{a.enabled ? "On" : "Off"}</Pill></td><td>{t.can("MANAGER") && <div className="flex justify-end gap-1"><ActionButton action={toggleAutomation} workspace={workspace} hidden={{ id: a.id, enabled: String(!a.enabled) }} size="sm" variant="ghost">{a.enabled ? "Turn off" : "Turn on"}</ActionButton><ActionButton action={deleteAutomation} workspace={workspace} hidden={{ id: a.id }} size="sm" variant="ghost" confirm={`Delete “${a.name}”?`}>Delete</ActionButton></div>}</td></tr>)}</DataTable> : <Empty title="No automations yet">Start from one of the suggestions below.</Empty>}
      {t.can("MANAGER") && <Panel title="Suggestions" className="mt-5"><ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{RECIPES.map((r) => <li key={r.key}><Link href={`${base}/new?recipe=${r.key}`} className="block h-full rounded-lg border p-4 hover:border-primary"><span className="font-medium">{r.name}</span><span className="mt-1 block text-sm text-muted-foreground">{TRIGGERS[r.trigger]}</span></Link></li>)}</ul></Panel>}
      {runs.length > 0 && <Panel title="Recent activity" className="mt-5"><ul className="divide-y text-sm">{runs.map((r) => <li key={r.id} className="py-3"><div className="flex justify-between gap-3"><span className="font-medium">{r.automation.name}</span><span className="flex items-center gap-2"><Pill tone={RUN[r.status] ?? "neutral"}>{r.status.replace("_", " ")}</Pill><time className="text-muted-foreground">{timeAgo(r.createdAt)}</time></span></div>{r.log.map((l, i) => <p key={i} className="text-muted-foreground">{l}</p>)}{r.decidedBy && <p className="text-muted-foreground">Decided by {r.decidedBy}</p>}</li>)}</ul></Panel>}
    </>
  );
}
