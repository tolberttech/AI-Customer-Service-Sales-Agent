import { Check } from "lucide-react";
import { choosePlan, keepPlan, payInvoice, setOverage, stopAutoRenew } from "@/actions/settings";
import { ActionButton, ActionForm, CheckField, Submit } from "@/components/app/forms";
import { DataTable, LinkButton, PageHeader, Panel, Pill, type Tone } from "@/components/app/ui";
import { formatMoney } from "@/lib/money";
import { providersFor } from "@/server/billing/providers";
import { pickPrice } from "@/server/billing/service";
import { systemDb } from "@/server/db";
import { LIMIT_LABELS } from "@/server/plans";
import { getTenant } from "@/server/tenant";
import { getUsage } from "@/server/usage";

export const metadata = { title: "Billing" };
const STATUS: Record<string, [string, Tone]> = { TRIALING: ["Trial", "good"], ACTIVE: ["Active", "good"], PAST_DUE: ["Payment overdue", "bad"], EXPIRED: ["Expired", "bad"] };
export default async function Billing({ params, searchParams }: { params: Promise<{ workspace: string }>; searchParams: Promise<{ paid?: string }> }) {
  const { workspace } = await params;
  const { paid } = await searchParams;
  const t = await getTenant(workspace);
  const [plans, usage, invoices] = await Promise.all([systemDb.plan.findMany({ where: { isPublic: true }, orderBy: { sort: "asc" }, include: { prices: true } }), getUsage(t.workspace.id), t.db((db) => db.invoice.findMany({ orderBy: { createdAt: "desc" }, take: 24 }))]);
  const { plan, subscription: sub, limits } = t.entitlements;
  const owner = t.can("OWNER");
  const open = invoices.find((i) => i.status === "open");
  const justPaid = invoices.find((i) => i.number === paid);
  const day = (d?: Date | null) => d?.toISOString().slice(0, 10);
  const next = sub?.cancelAtPeriodEnd ? "Free" : plans.find((p) => p.code === sub?.nextPlanCode)?.name;
  const providers = open ? providersFor(open.currency) : [];
  return (
    <>
      <PageHeader title="Billing" />
      {justPaid && <p role="status" className="mb-4 rounded-lg border bg-accent px-4 py-3 text-sm text-accent-foreground">{justPaid.status === "paid" ? `Payment received for ${justPaid.number}. Thank you.` : `If you completed the payment for ${justPaid.number}, it will show here once your provider confirms it. This can take a few minutes; refresh to check.`}</p>}
      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title={`${plan.name} plan`} action={sub && <Pill tone={STATUS[sub.status][1]}>{STATUS[sub.status][0]}</Pill>}>
          <p className="text-sm text-muted-foreground">{sub?.status === "TRIALING" ? `Your trial ends on ${day(sub.periodEnd)}. After that you move to Free unless you choose a plan.` : sub?.periodEnd ? `Paid until ${day(sub.periodEnd)}.` : "No charge."}</p>
          {next && <div className="mt-3 flex flex-wrap items-center gap-3 text-sm"><span>Changes to {next} on {day(sub?.periodEnd)}.</span>{owner && <ActionButton action={keepPlan} workspace={workspace} size="sm" variant="outline">Keep {plan.name}</ActionButton>}</div>}
          {sub?.autoRenew && <div className="mt-3 flex flex-wrap items-center gap-3 text-sm"><span>Renews automatically with {sub.provider}.</span>{owner && <ActionButton action={stopAutoRenew} workspace={workspace} size="sm" variant="outline" confirm="Turn off automatic renewal and delete the saved payment method?">Turn off</ActionButton>}</div>}
        </Panel>
        <Panel title="Usage this month"><dl className="space-y-2 text-sm">{(["conversations", "aiReplies"] as const).map((k) => <div key={k} className="flex justify-between"><dt>{LIMIT_LABELS[k]}</dt><dd className="tabular">{usage[k].toLocaleString("en")} of {limits[k] >= 1e6 ? "unlimited" : limits[k].toLocaleString("en")}</dd></div>)}</dl>
          {owner && t.entitlements.has("overage") && sub?.status !== "TRIALING" && <ActionForm action={setOverage} workspace={workspace} className="mt-4 space-y-3 border-t pt-4"><CheckField label="Keep answering past my limit" name="allowOverage" defaultChecked={t.workspace.allowOverage} hint={`Extra conversations cost ${(() => { const p = pickPrice(plans.find((x) => x.code === plan.code)?.prices ?? [], t.workspace.country, t.workspace.currency); return p ? formatMoney(p.overageMinor, p.currency) : "extra"; })()} each, added to your next invoice.`} /><Submit size="sm" variant="outline">Save</Submit></ActionForm>}
        </Panel>
      </div>
      {open && (
        <Panel title={`Invoice ${open.number}`} className="mt-4 border-primary" description={`Due ${day(open.dueAt)}`}>
          <dl className="max-w-md space-y-1.5 text-sm">{(open.lines as { label: string; amountMinor: number }[]).map((l) => <div key={l.label} className="flex justify-between gap-4"><dt>{l.label}</dt><dd className="tabular">{formatMoney(l.amountMinor, open.currency)}</dd></div>)}<div className="flex justify-between border-t pt-2 text-base font-semibold"><dt>Total</dt><dd className="tabular">{formatMoney(open.amountMinor, open.currency)}</dd></div></dl>
          {owner ? (providers.length || open.amountMinor <= 0 ? <ul className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{(open.amountMinor <= 0 ? [{ id: "credit", label: "your credit", methods: "Nothing to pay", autoRenew: false }] : providers).map((p) => <li key={p.id} className="rounded-lg border p-4"><ActionForm action={payInvoice} workspace={workspace} hidden={{ id: open.id, provider: p.id }} className="space-y-3"><p className="text-sm text-muted-foreground">{p.methods}</p>{p.autoRenew && <CheckField label="Renew automatically each month" name="save" />}<Submit>Pay with {p.label}</Submit></ActionForm></li>)}</ul> : <p className="mt-4 text-sm">Online payment in {open.currency} isn&apos;t available yet. Contact us from the Support page to pay another way.</p>) : <p className="mt-4 text-sm text-muted-foreground">Only an owner can pay.</p>}
        </Panel>
      )}
      <h2 className="mt-8 mb-3 text-lg font-semibold">Plans</h2>
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        {plans.filter((p) => !p.customPriced).map((p) => {
          const price = pickPrice(p.prices, t.workspace.country, t.workspace.currency);
          const current = p.code === plan.code;
          return <article key={p.code} className={`flex flex-col rounded-xl border bg-card p-5 ${current ? "border-primary" : ""}`}><h3 className="text-lg font-semibold">{p.name}</h3><p className="mt-1"><span className="font-heading text-2xl font-semibold">{price ? formatMoney(price.amountMinor, price.currency) : "–"}</span><span className="text-sm text-muted-foreground"> / month</span></p><ul className="my-4 space-y-1.5 text-sm">{(p.highlights as string[]).map((h) => <li key={h} className="flex gap-2"><Check className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />{h}</li>)}</ul><div className="mt-auto">{current && sub?.status !== "TRIALING" ? (p.code !== "free" && owner && !open ? <ActionButton action={choosePlan} workspace={workspace} hidden={{ plan: p.code }} variant="outline">Pay another month</ActionButton> : <Pill tone="good">Current plan</Pill>) : owner && !(p.code === "free" && sub?.status === "TRIALING") ? <ActionButton action={choosePlan} workspace={workspace} hidden={{ plan: p.code }} variant={p.sort > plan.sort || current ? "default" : "outline"} confirm={p.sort < plan.sort && sub?.status === "ACTIVE" ? `Move to ${p.name} at the end of your paid period?` : undefined}>{current ? `Subscribe to ${p.name}` : p.sort < plan.sort && sub?.status !== "TRIALING" ? `Move to ${p.name}` : `Choose ${p.name}`}</ActionButton> : null}</div></article>;
        })}
      </div>
      <p className="mt-4 flex flex-wrap items-center gap-3 text-sm">Need larger volumes or custom integrations?<LinkButton href={`/app/${workspace}/support`} variant="outline" size="sm">Ask about Enterprise</LinkButton></p>
      {invoices.length > 0 && <><h2 className="mt-8 mb-3 text-lg font-semibold">Payment history</h2><DataTable label="Invoices" head={["Invoice", "For", "Amount", "Status", "Date"]}>{invoices.map((i) => <tr key={i.id}><td className="font-medium">{i.number}</td><td>{(i.lines as { label: string }[])[0]?.label}</td><td className="tabular">{formatMoney(i.amountMinor, i.currency)}</td><td><Pill tone={i.status === "paid" ? "good" : i.status === "open" ? "warn" : "neutral"}>{i.status}</Pill></td><td>{day(i.paidAt ?? i.createdAt)}</td></tr>)}</DataTable></>}
    </>
  );
}
