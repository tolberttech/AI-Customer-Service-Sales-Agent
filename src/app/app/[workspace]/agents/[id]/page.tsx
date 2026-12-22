import { notFound } from "next/navigation";
import { deleteAgent, updateAgent } from "@/actions/agents";
import { ActionForm, CheckField, CopyBox, Field, SelectField, Submit, TextArea } from "@/components/app/forms";
import { TestChat } from "@/components/app/test-chat";
import { PageHeader, Panel, Pill } from "@/components/app/ui";
import type { Escalation } from "@/server/conversations";
import { systemDb } from "@/server/db";
import { env } from "@/server/env";
import { getTenant } from "@/server/tenant";
import type { WidgetTheme } from "@/server/widget";

export const metadata = { title: "Agent" };
export default async function AgentPage({ params }: { params: Promise<{ workspace: string; id: string }> }) {
  const { workspace, id } = await params;
  const t = await getTenant(workspace);
  const a = await t.db((db) => db.agent.findUnique({ where: { id } }));
  if (!a) notFound();
  const models = await systemDb.aiModel.findMany({ where: { enabled: true }, orderBy: { priority: "asc" } });
  const w = a.widget as WidgetTheme;
  const e = a.escalation as Escalation;
  const color = w.color ?? "#0b6b4f";
  const snippet = `<script async src="${env.APP_URL}/widget.js" data-agent="${a.publicKey}" data-color="${color}" data-position="${w.position ?? "right"}"></script>`;
  const canEdit = t.can("ADMIN");
  return (
    <>
      <PageHeader title={a.name}><Pill tone={a.enabled ? "good" : "neutral"}>{a.enabled ? "On" : "Off"}</Pill></PageHeader>
      <div className="grid items-start gap-6 lg:grid-cols-[1.35fr_1fr]">
        <ActionForm action={updateAgent} workspace={workspace} hidden={{ id }} label="Agent settings">
          <fieldset disabled={!canEdit} className="space-y-6">
            <Panel title="Identity"><div className="space-y-5">
              <Field label="Name" name="name" defaultValue={a.name} required minLength={2} maxLength={80} />
              <TextArea label="Welcome message" name="welcomeMessage" defaultValue={a.welcomeMessage} required maxLength={500} rows={2} />
              <div className="grid gap-5 sm:grid-cols-2"><SelectField label="Tone" name="tone" defaultValue={a.tone} options={["friendly", "professional", "playful", "formal"].map((v) => ({ value: v, label: v[0].toUpperCase() + v.slice(1) }))} /><Field label="Languages" name="languages" defaultValue={a.languages.join(", ")} hint="Separate with commas. The first is the default." /></div>
              <TextArea label="Personality" name="personality" defaultValue={a.personality} maxLength={1000} rows={2} />
              <CheckField label="Agent is on" name="enabled" defaultChecked={a.enabled} hint="When off, new messages wait for your team." />
            </div></Panel>
            <Panel title="Instructions" description="Facts belong in Knowledge and Catalog. Use this for how the agent should behave."><div className="space-y-5">
              <TextArea label="Customer service" name="serviceInstructions" defaultValue={a.serviceInstructions} maxLength={5000} rows={5} />
              <CheckField label="Help with sales" name="salesEnabled" defaultChecked={a.salesEnabled} hint="Recommends products and, on Growth and above, prepares quotations and draft orders." />
              <TextArea label="Sales" name="salesInstructions" defaultValue={a.salesInstructions} maxLength={5000} rows={4} />
            </div></Panel>
            <Panel title="Handing over to your team" description="Customers can always ask for a person. These rules add to that."><div className="space-y-5">
              <TextArea label="Phrases that always hand over" name="keywords" defaultValue={(e.keywords ?? []).join("\n")} rows={3} hint="One per line, for example: legal action" />
              <Field label="Hand over after this many unanswered questions in a row" name="maxUnanswered" type="number" min={0} max={10} defaultValue={e.maxUnanswered ?? 2} hint="0 turns this off." className="max-w-xs" />
              <CheckField label="Hand over complaints" name="onComplaint" defaultChecked={e.onComplaint} hint="Checked shortly after each reply." />
            </div></Panel>
            <Panel title="Website chat"><div className="space-y-5">
              <div className="grid gap-5 sm:grid-cols-2"><Field label="Title" name="title" defaultValue={w.title} maxLength={60} placeholder={a.name} /><Field label="Subtitle" name="subtitle" defaultValue={w.subtitle} maxLength={100} placeholder={`AI assistant for ${t.workspace.name}`} /></div>
              <div className="grid gap-5 sm:grid-cols-2"><Field label="Brand colour" name="color" type="color" defaultValue={color} className="[&_input]:h-11 [&_input]:p-1" /><SelectField label="Position" name="position" defaultValue={w.position} options={[{ value: "right", label: "Bottom right" }, { value: "left", label: "Bottom left" }]} /></div>
              <TextArea label="Websites allowed to show this chat" name="allowedDomains" defaultValue={a.allowedDomains.join("\n")} rows={2} hint="One domain per line. Leave empty to allow any website." />
            </div></Panel>
            <Panel title="Model and limits"><div className="grid gap-5 sm:grid-cols-2">
              <SelectField label="AI model" name="model" defaultValue={t.entitlements.has("custom_agent") ? a.model : "auto"} options={[{ value: "auto", label: "Automatic (recommended)" }, ...models.map((m) => ({ value: m.id, label: m.label, disabled: !t.entitlements.has("custom_agent") }))]} hint={t.entitlements.has("custom_agent") ? "Automatic uses a fast model for routine questions and a stronger one for harder ones." : "Choosing a model is part of the Business plan."} />
              <Field label="Monthly reply limit" name="monthlyReplyLimit" type="number" min={0} defaultValue={a.monthlyReplyLimit} hint="0 uses your plan's limit." />
            </div></Panel>
            {canEdit ? <Submit className="h-10">Save agent</Submit> : <p className="text-sm text-muted-foreground">Only administrators can change agents.</p>}
          </fieldset>
        </ActionForm>
        <div className="space-y-6 lg:sticky lg:top-6">
          <Panel id="test" title="Try it" description="Uses your saved settings. Test chats don't count towards your plan or reports."><TestChat workspace={workspace} agentId={id} welcome={a.welcomeMessage} /></Panel>
          <Panel id="install" title="Add to your website" description="Paste this just before </body> on every page."><CopyBox value={snippet} label="install code" /><p className="mt-3 text-sm"><a className="text-primary hover:underline" href={`/embed/${a.publicKey}`} target="_blank" rel="noreferrer">Open the chat on its own page</a> to share as a link.</p></Panel>
          {t.can("OWNER") && <details className="rounded-xl border bg-card p-5"><summary className="cursor-pointer text-sm font-medium text-destructive">Delete this agent</summary><ActionForm action={deleteAgent} workspace={workspace} hidden={{ id }} className="mt-4 space-y-3"><p className="text-sm text-muted-foreground">This also deletes its conversations and channel connections, and cannot be undone.</p><Field label={`Type “${a.name}” to confirm`} name="confirm" required autoComplete="off" /><Submit variant="destructive">Delete agent</Submit></ActionForm></details>}
        </div>
      </div>
    </>
  );
}
