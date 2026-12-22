import Link from "next/link";
import { notFound } from "next/navigation";
import { addNote, assignConversation, resolve, returnToAi, sendReply, takeConversation } from "@/actions/sales";
import { ActionButton, ActionForm, SelectField, Submit, TextArea } from "@/components/app/forms";
import { LiveRefresh, ScrollToEnd } from "@/components/app/live";
import { ReplyBox } from "@/components/app/reply-box";
import { STATUS } from "@/components/app/status";
import { PageHeader, Panel, Pill } from "@/components/app/ui";
import { conversationCost } from "@/server/ai/agent";
import { auditView } from "@/server/audit";
import { getTenant } from "@/server/tenant";

export const metadata = { title: "Conversation" };
export default async function ConversationPage({ params }: { params: Promise<{ workspace: string; id: string }> }) {
  const { workspace, id } = await params;
  const t = await getTenant(workspace);
  const data = await t.db(async (db) => {
    const c = await db.conversation.findFirst({ where: { id, isTest: false }, include: { contact: true, agent: { select: { name: true } }, notes: { orderBy: { createdAt: "asc" } } } });
    if (!c) return null;
    if (c.unread && c.status !== "WAITING") await db.conversation.update({ where: { id }, data: { unread: false } });
    return {
      c, messages: (await db.message.findMany({ where: { conversationId: id }, orderBy: { createdAt: "desc" }, take: 300 })).reverse(),
      team: await db.membership.findMany({ include: { user: { select: { id: true, name: true } } } }), lead: await db.lead.findFirst({ where: { contactId: c.contactId }, orderBy: { createdAt: "desc" } }),
    };
  });
  if (!data) notFound();
  const { c, messages, team, lead } = data;
  await auditView(t.workspace.id, t.user, id);
  const cost = await conversationCost(t.workspace.id, id);
  const name = (uid: string | null) => team.find((m) => m.userId === uid)?.user?.name ?? "Former team member";
  const [label, tone] = STATUS[c.status];
  const live = t.entitlements.has("handover");
  const time = new Intl.DateTimeFormat("en-GB", { timeZone: t.workspace.timezone, day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  return (
    <>
      <LiveRefresh workspace={workspace} conversation={id} every={4000} />
      <PageHeader title={c.contact.name || c.contact.phone || c.contact.email || "Website visitor"} description={`${c.channelType[0]}${c.channelType.slice(1).toLowerCase()} · ${c.agent.name}`}>
        <Pill tone={tone}>{c.status === "HUMAN" ? name(c.assigneeId) : label}</Pill>
        {live && (c.status === "AI" || c.status === "WAITING") && <ActionButton action={takeConversation} workspace={workspace} hidden={{ id }}>Take over</ActionButton>}
        {(c.status === "HUMAN" || c.status === "WAITING") && <ActionButton action={returnToAi} workspace={workspace} hidden={{ id }} variant="outline">Return to AI</ActionButton>}
        {c.status !== "RESOLVED" && <ActionButton action={resolve} workspace={workspace} hidden={{ id }} variant="outline">Mark resolved</ActionButton>}
      </PageHeader>
      {c.handoverReason && c.status !== "RESOLVED" && <p className="mb-4 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-100"><strong>Handed over:</strong> {c.handoverReason}</p>}
      <div className="grid items-start gap-5 lg:grid-cols-[1.7fr_1fr]">
        <section className="flex h-[min(70dvh,720px)] flex-col rounded-xl border bg-card" aria-label="Messages">
          <div className="relative flex-1 space-y-4 overflow-y-auto p-5" tabIndex={0} role="log">
            {messages.map((m) => m.role === "SYSTEM" ? <p key={m.id} className="text-center text-xs text-muted-foreground">{m.content}</p> : (
              <div key={m.id} className={m.role === "CUSTOMER" ? "max-w-[85%]" : "ml-auto max-w-[85%] text-right"}>
                <p className="mb-1 text-xs text-muted-foreground">{m.role === "CUSTOMER" ? "Customer" : m.role === "AI" ? c.agent.name : name(m.staffId)}, {time.format(m.createdAt)}</p>
                <p className={`inline-block rounded-2xl px-4 py-2.5 text-left text-sm break-words whitespace-pre-wrap ${m.role === "CUSTOMER" ? "rounded-bl-sm bg-muted" : m.role === "AI" ? "rounded-br-sm border bg-background" : "rounded-br-sm bg-primary text-primary-foreground"}`}>{m.content}</p>
                {m.delivery === "failed" && <p className="mt-1 text-xs text-destructive">Not delivered: {m.deliveryError}</p>}
                {m.role === "AI" && m.model && (
                  <details className="mt-1 text-xs text-muted-foreground"><summary className="cursor-pointer">How this was answered{m.grounded !== null && m.grounded < 60 ? " (low support, please check)" : ""}</summary>
                    <p>Model: {m.model}. {m.latencyMs ? `${(m.latencyMs / 1000).toFixed(1)} s. ` : ""}{(m.sources as { title: string }[]).length ? `Consulted: ${(m.sources as { title: string }[]).map((s) => s.title).join(", ")}. ` : "No documents matched. "}{(m.tools as { name: string }[]).length ? `Tools: ${(m.tools as { name: string }[]).map((x) => x.name).join(", ")}. ` : ""}{m.grounded !== null ? `Supported by documents: ${m.grounded}%.` : ""}</p></details>
                )}
              </div>
            ))}
            <ScrollToEnd dep={messages.at(-1)?.id ?? ""} />
          </div>
          <div className="border-t p-3">{live ? <ReplyBox action={sendReply} workspace={workspace} id={id} hint={c.status === "HUMAN" ? undefined : "Sending a reply takes over from the AI."} /> : <p className="p-2 text-sm text-muted-foreground">Replying from the inbox is part of the Growth plan. <Link className="text-primary underline" href={`/app/${workspace}/billing`}>See plans</Link></p>}</div>
        </section>
        <div className="space-y-5">
          <Panel title="Customer" action={<Link className="text-sm text-primary hover:underline" href={`/app/${workspace}/customers/${c.contactId}`}>Open</Link>}>
            <dl className="space-y-2 text-sm">{[["Phone", c.contact.phone], ["Email", c.contact.email], ["Interested in", c.contact.interests.join(", ")], ["Preferences", c.contact.preferences]].filter(([, v]) => v).map(([k, v]) => <div key={k} className="flex justify-between gap-4"><dt className="text-muted-foreground">{k}</dt><dd className="text-right break-words">{v}</dd></div>)}</dl>{!c.contact.phone && !c.contact.email && <p className="text-sm text-muted-foreground">No contact details shared yet.</p>}
            {lead && <Link href={`/app/${workspace}/leads/${lead.id}`} className="mt-4 flex justify-between rounded-lg border p-3 text-sm hover:bg-muted"><span>{lead.title}</span><span className="tabular font-medium">Score {lead.score}</span></Link>}
          </Panel>
          {c.summary && <Panel title="Summary"><p className="text-sm">{c.summary}</p><p className="mt-2 flex flex-wrap gap-1.5">{c.topic && <Pill>{c.topic}</Pill>}{c.sentiment && <Pill tone={c.sentiment === "negative" ? "bad" : c.sentiment === "positive" ? "good" : "neutral"}>{c.sentiment}</Pill>}{c.intent && <Pill>{c.intent} intent</Pill>}</p></Panel>}
          {live && <Panel title="Assign"><ActionForm action={assignConversation} workspace={workspace} hidden={{ id }} className="flex items-end gap-2"><SelectField label="Team member" hideLabel name="assignee" className="flex-1" defaultValue={c.assigneeId ?? t.user.id} options={team.map((m) => ({ value: m.userId, label: m.user?.name ?? "" }))} /><Submit variant="outline" className="h-[38px]">Assign</Submit></ActionForm></Panel>}
          <Panel title="Internal notes" description="Customers never see these.">
            <ul className="mb-3 space-y-3 text-sm">{c.notes.map((n) => <li key={n.id}><p className="text-xs text-muted-foreground">{name(n.authorId)}, {time.format(n.createdAt)}</p><p className="whitespace-pre-wrap">{n.body}</p></li>)}</ul>
            <ActionForm action={addNote} workspace={workspace} hidden={{ id }} reset className="space-y-2"><TextArea label="New note" name="body" rows={2} required /><Submit variant="outline" size="sm">Add note</Submit></ActionForm>
          </Panel>
          <p className="px-1 text-xs text-muted-foreground">AI cost for this conversation: ${cost.usd.toFixed(4)} over {cost.calls} calls.{c.rating ? ` Customer rating: ${c.rating} of 5.` : ""}</p>
        </div>
      </div>
    </>
  );
}
