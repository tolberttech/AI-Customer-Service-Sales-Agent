import { saveModel, saveUsageCap } from "@/actions/admin";
import { ActionForm, CheckField, Field, SelectField, Submit } from "@/components/app/forms";
import { DataTable, PageHeader, Panel, Pill } from "@/components/app/ui";
import { daysFromNow } from "@/lib/time";
import { PROVIDERS } from "@/server/ai/router";
import { PAYMENT_PROVIDERS } from "@/server/billing/providers";
import { systemDb } from "@/server/db";
import { env } from "@/server/env";
import { embeddingProvider } from "@/server/knowledge/embeddings";
import { mailConfigured } from "@/server/mail";
import { requireSuperAdmin } from "@/server/tenant";

export const metadata = { title: "AI & integrations" };
export default async function Ai() {
  await requireSuperAdmin();
  const since = daysFromNow(-30);
  const [models, usage, cap] = await Promise.all([systemDb.aiModel.findMany({ orderBy: [{ tier: "asc" }, { priority: "asc" }] }), systemDb.aiCall.groupBy({ by: ["provider", "model", "ok"], where: { createdAt: { gte: since } }, _count: true, _sum: { inputTokens: true, outputTokens: true, costMicros: true }, _avg: { latencyMs: true } }), systemDb.platformSetting.findUnique({ where: { key: "usage" } })]);
  const status: [string, boolean][] = [...Object.values(PROVIDERS).filter((p) => p.id !== "offline" || p.configured()).map((p): [string, boolean] => [p.label, p.configured()]), [`Embeddings${embeddingProvider() ? ` (${embeddingProvider()})` : ""}`, !!embeddingProvider()], ["Meta (WhatsApp, Messenger, Instagram)", !!env.META_APP_SECRET && !!env.META_VERIFY_TOKEN], ["Email (SMTP)", mailConfigured()], ["Google sign-in", !!env.GOOGLE_CLIENT_ID], ...Object.values(PAYMENT_PROVIDERS).map((p): [string, boolean] => [p.label, p.configured()])];
  return (
    <>
      <PageHeader title="AI & integrations" />
      <div className="grid gap-5 lg:grid-cols-2">
        <Panel title="Connections" description="Keys are set as environment variables on the server, never here."><ul className="space-y-2 text-sm">{status.map(([l, ok]) => <li key={l} className="flex justify-between"><span>{l}</span><Pill tone={ok ? "good" : "neutral"}>{ok ? "Configured" : "Not set"}</Pill></li>)}</ul></Panel>
        <Panel title="Safety limit" description="Stops AI replies for any one business above this monthly AI cost, whatever its plan."><ActionForm action={saveUsageCap} className="space-y-4"><Field label="Maximum AI cost per business (USD)" name="monthlyCostCapUsd" type="number" min={0} step="any" defaultValue={(cap?.value as { monthlyCostCapUsd?: number })?.monthlyCostCapUsd ?? 0} hint="0 means no limit" /><Submit>Save limit</Submit></ActionForm></Panel>
      </div>
      <h2 className="mt-7 mb-3 text-lg font-semibold">Models</h2>
      <p className="mb-3 max-w-2xl text-sm text-muted-foreground">Automatic mode tries enabled models of the right type in priority order, lowest number first, and falls back to the next if one fails. Prices (USD per million tokens) drive cost reports, so keep them current.</p>
      <DataTable label="AI models" head={["Model", "Type", "Input", "Output", "Cached", "Priority", "Status"]}>{models.map((m) => <tr key={m.id}><td><span className="font-medium">{m.label}</span><span className="block text-xs text-muted-foreground">{m.id}</span></td><td>{m.tier}</td><td className="tabular">${m.inputPerMTok}</td><td className="tabular">${m.outputPerMTok}</td><td className="tabular">${m.cacheReadPerMTok}</td><td className="tabular">{m.priority}</td><td><Pill tone={!m.enabled ? "neutral" : PROVIDERS[m.provider]?.configured() ? "good" : "warn"}>{!m.enabled ? "Off" : PROVIDERS[m.provider]?.configured() ? "In use" : "Needs key"}</Pill></td></tr>)}</DataTable>
      <Panel title="Add or update a model" className="mt-4" description="Saving an existing provider and model ID updates it."><ActionForm action={saveModel} className="space-y-4"><div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4"><SelectField label="Provider" name="provider" options={["anthropic", "openai", "gemini"].map((v) => ({ value: v, label: PROVIDERS[v].label }))} /><Field label="Model ID" name="model" required /><Field label="Display name" name="label" required /><SelectField label="Type" name="tier" options={[{ value: "fast", label: "Fast" }, { value: "smart", label: "Smart" }]} /><Field label="Input price" name="inputPerMTok" type="number" step="any" min={0} required /><Field label="Output price" name="outputPerMTok" type="number" step="any" min={0} required /><Field label="Cached input price" name="cacheReadPerMTok" type="number" step="any" min={0} /><Field label="Priority" name="priority" type="number" min={1} max={999} defaultValue={50} required /></div><CheckField label="Enabled" name="enabled" defaultChecked /><Submit>Save model</Submit></ActionForm></Panel>
      <h2 className="mt-7 mb-3 text-lg font-semibold">Usage, 30 days</h2>
      <DataTable label="AI usage" head={["Model", "Result", "Calls", "Input tokens", "Output tokens", "Average time", "Cost"]}>{usage.map((u) => <tr key={`${u.provider}${u.model}${u.ok}`} className="tabular"><td>{u.provider}: {u.model}</td><td>{u.ok ? "OK" : "Failed"}</td><td>{u._count}</td><td>{(u._sum.inputTokens ?? 0).toLocaleString("en")}</td><td>{(u._sum.outputTokens ?? 0).toLocaleString("en")}</td><td>{((u._avg.latencyMs ?? 0) / 1000).toFixed(1)} s</td><td>${(Number(u._sum.costMicros ?? 0) / 1e6).toFixed(4)}</td></tr>)}</DataTable>
    </>
  );
}
