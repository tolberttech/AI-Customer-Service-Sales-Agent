import { removePrice, savePrice, updatePlan } from "@/actions/admin";
import { ActionButton, ActionForm, CheckField, Field, SelectField, Submit, TextArea } from "@/components/app/forms";
import { DataTable, PageHeader, Panel } from "@/components/app/ui";
import { formatMoney } from "@/lib/money";
import { systemDb } from "@/server/db";
import { FEATURES, LIMIT_LABELS, type Limits } from "@/server/plans";
import { requireSuperAdmin } from "@/server/tenant";

export const metadata = { title: "Plans & pricing" };
export default async function Plans() {
  await requireSuperAdmin();
  const plans = await systemDb.plan.findMany({ orderBy: { sort: "asc" }, include: { prices: { orderBy: [{ country: "asc" }, { currency: "asc" }] } } });
  return (
    <>
      <PageHeader title="Plans & pricing" description="A business pays the price for its country if there is one, then the price in its currency, then US dollars." />
      <Panel title="Prices" className="mb-5">
        <DataTable label="Prices" head={["Plan", "Country", "Monthly price", "Extra conversation", ""]}>{plans.flatMap((p) => p.prices.map((x) => <tr key={x.id}><td>{p.name}</td><td>{x.country === "*" ? "Any" : x.country}</td><td className="tabular">{formatMoney(x.amountMinor, x.currency)} {x.currency}</td><td className="tabular">{x.overageMinor ? formatMoney(x.overageMinor, x.currency) : "–"}</td><td className="text-right"><ActionButton action={removePrice} hidden={{ id: x.id }} size="sm" variant="ghost" confirm="Remove this price?">Remove</ActionButton></td></tr>))}</DataTable>
        <ActionForm action={savePrice} reset className="mt-5"><div className="grid items-end gap-4 sm:grid-cols-3 lg:grid-cols-6"><SelectField label="Plan" name="planCode" options={plans.filter((p) => !p.customPriced).map((p) => ({ value: p.code, label: p.name }))} /><Field label="Country code or *" name="country" defaultValue="*" maxLength={2} /><Field label="Currency" name="currency" placeholder="NGN" maxLength={3} required /><Field label="Monthly price" name="amount" type="number" step="any" min={0} required /><Field label="Extra conversation" name="overage" type="number" step="any" min={0} /><Submit className="h-10">Save price</Submit></div></ActionForm>
      </Panel>
      <div className="space-y-3">{plans.map((p) => { const l = p.limits as unknown as Limits; return (
        <details key={p.code} className="rounded-xl border bg-card p-5"><summary className="cursor-pointer font-heading font-semibold">{p.name}</summary>
          <ActionForm action={updatePlan} hidden={{ code: p.code }} className="mt-5 space-y-5"><div className="grid gap-4 sm:grid-cols-3"><Field label="Name" name="name" defaultValue={p.name} required /><Field label="Description" name="description" defaultValue={p.description} className="sm:col-span-2" /></div>
            <div className="grid gap-4 sm:grid-cols-3 lg:grid-cols-6">{(Object.keys(LIMIT_LABELS) as (keyof Limits)[]).map((k) => <Field key={k} label={LIMIT_LABELS[k]} name={k} type="number" min={0} defaultValue={l[k]} required />)}<Field label="Trial days" name="trialDays" type="number" min={0} max={90} defaultValue={p.trialDays} required /></div>
            <fieldset><legend className="mb-2 text-sm font-medium">Features</legend><div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">{Object.entries(FEATURES).map(([k, label]) => <CheckField key={k} label={label} name="features[]" value={k} defaultChecked={(p.features as string[]).includes(k)} />)}</div></fieldset>
            <TextArea label="Points on the pricing page, one per line" name="highlights" defaultValue={(p.highlights as string[]).join("\n")} /><CheckField label="Show publicly" name="isPublic" defaultChecked={p.isPublic} /><Submit>Save {p.name}</Submit></ActionForm></details>
      ); })}</div>
    </>
  );
}
