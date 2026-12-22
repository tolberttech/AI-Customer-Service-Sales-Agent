import Link from "next/link";
import { notFound } from "next/navigation";
import { completeTask, createTask, updateLead } from "@/actions/sales";
import { ActionButton, ActionForm, Field, SelectField, Submit, TextArea } from "@/components/app/forms";
import { PageHeader, Panel, Pill, Upgrade, timeAgo } from "@/components/app/ui";
import { toMajor } from "@/lib/money";
import { STAGES, STAGE_LABELS } from "@/server/crm";
import { getTenant } from "@/server/tenant";

export const metadata = { title: "Lead" };
export default async function LeadPage({ params }: { params: Promise<{ workspace: string; id: string }> }) {
  const { workspace, id } = await params;
  const t = await getTenant(workspace);
  const { lead, team } = await t.db(async (db) => ({ lead: await db.lead.findUnique({ where: { id }, include: { contact: true, events: { orderBy: { createdAt: "desc" }, take: 50 }, tasks: { orderBy: { dueAt: "asc" } } } }), team: await db.membership.findMany({ include: { user: { select: { id: true, name: true } } } }) }));
  if (!lead) notFound();
  const members = team.map((m) => ({ value: m.userId, label: m.user?.name ?? "" }));
  const c = lead.contact;
  const fmt = new Intl.DateTimeFormat("en-GB", { timeZone: t.workspace.timezone, dateStyle: "medium", timeStyle: "short" });
  return (
    <>
      <PageHeader title={c.name || c.phone || c.email || "Unnamed lead"} description={lead.title}><Pill tone={lead.score >= 70 ? "good" : "neutral"}>Score {lead.score}</Pill>{lead.conversationId && <Link className="text-sm text-primary hover:underline" href={`/app/${workspace}/inbox/${lead.conversationId}`}>Open conversation</Link>}</PageHeader>
      <div className="grid items-start gap-5 lg:grid-cols-[1.5fr_1fr]">
        <div className="space-y-5">
          {t.entitlements.has("crm") ? (
            <>
              <Panel title="Progress"><ActionForm action={updateLead} workspace={workspace} hidden={{ id }} className="space-y-5"><div className="grid gap-5 sm:grid-cols-3"><SelectField key={lead.stage} label="Stage" name="stage" defaultValue={lead.stage} options={STAGES.map((s) => ({ value: s, label: STAGE_LABELS[s] }))} /><SelectField key={lead.assigneeId} label="Assigned to" name="assignee" defaultValue={lead.assigneeId ?? "none"} options={[{ value: "none", label: "Nobody" }, ...members]} /><Field label={`Value (${lead.currency})`} name="value" type="number" min={0} step="any" defaultValue={toMajor(lead.valueMinor, lead.currency)} /></div><Field label="Reason, if lost" name="lostReason" defaultValue={lead.lostReason ?? ""} /><TextArea label="Add a note" name="note" rows={2} /><Submit>Save</Submit></ActionForm></Panel>
              <Panel title="Follow-ups">
                <ul className="mb-4 divide-y text-sm">{lead.tasks.map((f) => <li key={f.id} className="flex items-center justify-between gap-3 py-2.5"><div><p className={f.doneAt ? "text-muted-foreground line-through" : ""}>{f.title}</p><p className="text-xs text-muted-foreground">{fmt.format(f.dueAt)}{f.message ? ", sends a message" : ""}</p>{f.error && <p className="text-xs text-destructive">{f.error}</p>}</div>{!f.doneAt && <ActionButton action={completeTask} workspace={workspace} hidden={{ id: f.id }} size="sm" variant="outline">{f.message ? "Cancel" : "Done"}</ActionButton>}</li>)}</ul>
                <ActionForm action={createTask} workspace={workspace} hidden={{ contactId: c.id, leadId: id }} reset className="space-y-4"><div className="grid gap-4 sm:grid-cols-3"><Field label="What to do" name="title" required /><Field label="When" name="dueAt" type="datetime-local" required /><SelectField label="Who" name="assignee" defaultValue={t.user.id} options={members} /></div>{c.marketingConsent && <TextArea label="Message to send the customer (optional)" name="message" rows={2} maxLength={600} hint="Leave empty for a reminder to staff." />}<Submit variant="outline">Schedule</Submit></ActionForm>
              </Panel>
            </>
          ) : <Upgrade slug={workspace} feature="The CRM pipeline">Move leads through stages, assign them and schedule follow-ups.</Upgrade>}
        </div>
        <div className="space-y-5">
          <Panel title="Contact" action={<Link className="text-sm text-primary hover:underline" href={`/app/${workspace}/customers/${c.id}`}>Open profile</Link>}><p className="text-sm whitespace-pre-line">{[c.phone, c.email, c.company].filter(Boolean).join("\n") || "No contact details yet."}</p>{c.preferences && <p className="mt-2 text-sm text-muted-foreground">{c.preferences}</p>}</Panel>
          <Panel title="Why this score">{lead.scoreReasons.length ? <ul className="space-y-1 text-sm">{lead.scoreReasons.map((r) => <li key={r}>{r}</li>)}</ul> : <p className="text-sm text-muted-foreground">No signals yet.</p>}</Panel>
          <Panel title="History"><ul className="space-y-3 text-sm">{lead.events.map((e) => <li key={e.id}><p className="whitespace-pre-wrap">{e.body}</p><p className="text-xs text-muted-foreground">{e.actorId ? (members.find((m) => m.value === e.actorId)?.label ?? "Former team member") : "Automatic"}, {timeAgo(e.createdAt)}</p></li>)}</ul></Panel>
        </div>
      </div>
    </>
  );
}
