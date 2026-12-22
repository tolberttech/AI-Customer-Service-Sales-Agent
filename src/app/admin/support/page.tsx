import { answerTicket } from "@/actions/admin";
import { ActionForm, SelectField, Submit, TextArea } from "@/components/app/forms";
import { Empty, PageHeader, Panel, Pill } from "@/components/app/ui";
import { systemDb } from "@/server/db";
import { requireSuperAdmin } from "@/server/tenant";

export const metadata = { title: "Support" };
export default async function AdminSupport() {
  await requireSuperAdmin();
  const tickets = await systemDb.supportTicket.findMany({ where: { status: { not: "closed" } }, orderBy: { updatedAt: "asc" }, take: 100 });
  const ws = await systemDb.workspace.findMany({ where: { id: { in: tickets.map((t) => t.workspaceId) } }, include: { subscription: { select: { planCode: true } } } });
  // Priority support is part of the Business and Enterprise plans.
  const priority = (id: string) => ["business", "enterprise"].includes(ws.find((w) => w.id === id)?.subscription?.planCode ?? "");
  const sorted = tickets.sort((a, b) => Number(b.status === "open") - Number(a.status === "open") || Number(priority(b.workspaceId)) - Number(priority(a.workspaceId)));
  return (
    <>
      <PageHeader title="Support requests" />
      {sorted.length ? <div className="max-w-3xl space-y-4">{sorted.map((k) => <Panel key={k.id} title={k.subject} description={ws.find((w) => w.id === k.workspaceId)?.name} action={<span className="flex gap-1.5">{priority(k.workspaceId) && <Pill tone="warn">Priority</Pill>}<Pill>{k.status}</Pill></span>}><ul className="space-y-3 text-sm">{(k.thread as { name: string; body: string; at: string }[]).map((m, i) => <li key={i}><p className="text-xs text-muted-foreground">{m.name}, {m.at.slice(0, 16).replace("T", " ")}</p><p className="whitespace-pre-wrap">{m.body}</p></li>)}</ul><ActionForm action={answerTicket} hidden={{ id: k.id }} reset className="mt-4 space-y-3"><TextArea label="Reply" name="body" rows={3} /><div className="flex items-end gap-3"><SelectField label="Then" name="status" options={[{ value: "answered", label: "Mark answered" }, { value: "closed", label: "Close" }]} /><Submit className="h-[38px]">Send</Submit></div></ActionForm></Panel>)}</div> : <Empty title="No open requests" />}
    </>
  );
}
