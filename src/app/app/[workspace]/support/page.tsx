import { openTicket, replyTicket } from "@/actions/workspace";
import { ActionForm, Field, Submit, TextArea } from "@/components/app/forms";
import { PageHeader, Panel, Pill } from "@/components/app/ui";
import { getTenant } from "@/server/tenant";

export const metadata = { title: "Support" };
export default async function Support({ params }: { params: Promise<{ workspace: string }> }) {
  const { workspace } = await params;
  const t = await getTenant(workspace);
  const tickets = await t.db((db) => db.supportTicket.findMany({ orderBy: { updatedAt: "desc" }, take: 50 }));
  return (
    <>
      <PageHeader title="Support" description="Write to the AI Sales Agent Africa team." />
      <div className="max-w-3xl space-y-5">
        <Panel title="New request"><ActionForm action={openTicket} workspace={workspace} reset className="space-y-4"><Field label="Subject" name="subject" required minLength={3} maxLength={150} /><TextArea label="How can we help?" name="body" required minLength={10} maxLength={5000} /><Submit>Send request</Submit></ActionForm></Panel>
        {tickets.map((k) => <Panel key={k.id} title={k.subject} action={<Pill tone={k.status === "answered" ? "good" : k.status === "open" ? "warn" : "neutral"}>{k.status}</Pill>}><ul className="space-y-3 text-sm">{(k.thread as { by: string; name: string; body: string; at: string }[]).map((m, i) => <li key={i} className={m.by === "support" ? "rounded-lg bg-accent p-3" : ""}><p className="text-xs text-muted-foreground">{m.name}{m.by === "support" ? ", support" : ""}, {m.at.slice(0, 16).replace("T", " ")}</p><p className="whitespace-pre-wrap">{m.body}</p></li>)}</ul>{k.status !== "closed" && <ActionForm action={replyTicket} workspace={workspace} hidden={{ id: k.id }} reset className="mt-4 space-y-3"><TextArea label="Reply" name="body" rows={2} required /><Submit variant="outline" size="sm">Send reply</Submit></ActionForm>}</Panel>)}
      </div>
    </>
  );
}
