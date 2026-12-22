import { connectChannel, disconnectChannel, toggleChannel } from "@/actions/settings";
import { ActionButton, ActionForm, CopyBox, Field, ResultValues, SelectField, Submit } from "@/components/app/forms";
import { LinkButton, PageHeader, Panel, Pill, timeAgo } from "@/components/app/ui";
import { CHANNELS } from "@/server/channels";
import { env } from "@/server/env";
import { getTenant } from "@/server/tenant";

export const metadata = { title: "Channels" };
export default async function Integrations({ params }: { params: Promise<{ workspace: string }> }) {
  const { workspace } = await params;
  const t = await getTenant(workspace);
  if (!t.can("ADMIN")) return <p>Only administrators can manage channels.</p>;
  const { agents, channels } = await t.db(async (db) => ({ agents: await db.agent.findMany({ select: { id: true, name: true } }), channels: await db.channel.findMany({ orderBy: { createdAt: "asc" }, include: { agent: { select: { name: true } } } }) }));
  const metaReady = !!env.META_APP_SECRET && !!env.META_VERIFY_TOKEN;
  return (
    <>
      <PageHeader title="Channels" description="We connect only through each platform's official API. Access tokens are encrypted and never shown again." />
      <div className="space-y-4">
        <Panel title="Website chat" description="Included in every plan." action={<Pill tone="good">Ready</Pill>}>{agents[0] && <LinkButton href={`/app/${workspace}/agents/${agents[0].id}#install`} variant="outline">Get the install code</LinkButton>}</Panel>
        {Object.entries(CHANNELS).map(([type, spec]) => {
          const mine = channels.filter((c) => c.type === type);
          const allowed = t.entitlements.has(spec.feature);
          const meta = ["WHATSAPP", "MESSENGER", "INSTAGRAM"].includes(type);
          return (
            <Panel key={type} title={spec.label} description={allowed ? undefined : `Part of the ${spec.feature === "whatsapp" ? "Growth" : "Business"} plan.`}>
              {mine.length > 0 && <ul className="mb-4 divide-y rounded-lg border">{mine.map((c) => <li key={c.id} className="flex flex-wrap items-center justify-between gap-3 p-3 text-sm"><div><p className="font-medium">{c.externalId}</p><p className="text-muted-foreground">Answered by {c.agent.name}. {c.lastEventAt ? `Last message ${timeAgo(c.lastEventAt)}.` : "No messages received yet."}</p>{c.lastError && <p className="text-destructive">{c.lastError}</p>}</div><div className="flex items-center gap-1"><Pill tone={!c.enabled ? "neutral" : c.lastError ? "bad" : "good"}>{!c.enabled ? "Paused" : c.lastError ? "Problem" : "Connected"}</Pill><ActionButton action={toggleChannel} workspace={workspace} hidden={{ id: c.id, enabled: String(!c.enabled) }} size="sm" variant="ghost">{c.enabled ? "Pause" : "Resume"}</ActionButton><ActionButton action={disconnectChannel} workspace={workspace} hidden={{ id: c.id }} size="sm" variant="ghost" confirm="Disconnect this channel? Customers will stop getting replies there.">Disconnect</ActionButton></div></li>)}</ul>}
              {!allowed ? <LinkButton href={`/app/${workspace}/billing`} variant="outline">See plans</LinkButton> : meta && !metaReady ? <p className="text-sm text-muted-foreground">Not available yet: the platform operator still has to set up the Meta app.</p> : (
                <details><summary className="cursor-pointer text-sm font-medium text-primary">Connect {mine.length ? "another account" : spec.label}</summary>
                  <ActionForm action={connectChannel} workspace={workspace} hidden={{ type }} className="mt-4 max-w-xl space-y-4">
                    {meta && <div className="space-y-1 text-sm"><p>In your Meta app, set the webhook callback URL to:</p><CopyBox value={`${env.APP_URL}/api/webhooks/meta`} label="webhook URL" /><p className="text-muted-foreground">Subscribe to <code>messages</code>. Ask support for the verify token.</p></div>}
                    <SelectField label="Which agent replies?" name="agentId" options={agents.map((a) => ({ value: a.id, label: a.name }))} /><Field label={spec.idField.label} name="externalId" required hint={spec.idField.help} autoComplete="off" />
                    {spec.fields.map((f) => <Field key={f.key} label={f.label} name={f.key} type={f.secret ? "password" : "text"} required={f.secret} hint={f.help} autoComplete="off" />)}<Submit>Connect</Submit>
                    <ResultValues labels={{ url: "Send incoming email to this address", secret: "Signing secret" }} />
                  </ActionForm></details>
              )}
            </Panel>
          );
        })}
      </div>
    </>
  );
}
