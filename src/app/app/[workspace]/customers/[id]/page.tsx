import Link from "next/link";
import { notFound } from "next/navigation";
import { createSale, deleteContact, updateContact } from "@/actions/sales";
import { ActionButton, ActionForm, CheckField, Field, SelectField, Submit } from "@/components/app/forms";
import { STATUS } from "@/components/app/status";
import { PageHeader, Panel, Pill, timeAgo } from "@/components/app/ui";
import { formatMoney } from "@/lib/money";
import { STAGE_LABELS } from "@/server/crm";
import { getTenant } from "@/server/tenant";

export const metadata = { title: "Customer" };
export default async function Customer({ params }: { params: Promise<{ workspace: string; id: string }> }) {
  const { workspace, id } = await params;
  const t = await getTenant(workspace);
  const { c, products } = await t.db(async (db) => ({
    c: await db.contact.findUnique({ where: { id }, include: { conversations: { where: { isTest: false }, orderBy: { lastMessageAt: "desc" }, take: 20 }, leads: { orderBy: { createdAt: "desc" } }, orders: { orderBy: { createdAt: "desc" } }, quotations: { orderBy: { createdAt: "desc" } }, bookings: { orderBy: { startsAt: "desc" } } } }),
    products: await db.product.findMany({ where: { active: true, priceMinor: { not: null } }, orderBy: { name: "asc" }, take: 300 }),
  }));
  if (!c) notFound();
  const base = `/app/${workspace}`;
  const none = (s: string) => <p className="text-sm text-muted-foreground">{s}</p>;
  const options = [{ value: "", label: "Choose an item" }, ...products.map((p) => ({ value: p.id, label: `${p.name} (${formatMoney(p.priceMinor!, p.currency)})` }))];
  return (
    <>
      <PageHeader title={c.name || "Unnamed customer"} description={`First seen ${timeAgo(c.createdAt)} via ${c.source}`}>{t.can("ADMIN") && <ActionButton action={deleteContact} workspace={workspace} hidden={{ id }} variant="outline" confirm="Delete this customer with all their conversations, leads and orders? This cannot be undone.">Delete customer data</ActionButton>}</PageHeader>
      <div className="grid items-start gap-5 lg:grid-cols-2">
        <Panel title="Details"><ActionForm action={updateContact} workspace={workspace} hidden={{ id }} className="space-y-4"><div className="grid gap-4 sm:grid-cols-2"><Field label="Name" name="name" defaultValue={c.name} /><Field label="Company" name="company" defaultValue={c.company ?? ""} /><Field label="Phone" name="phone" type="tel" defaultValue={c.phone ?? ""} /><Field label="Email" name="email" type="email" defaultValue={c.email ?? ""} /></div><Field label="Tags" name="tags" defaultValue={c.tags.join(", ")} hint="Separate with commas" /><CheckField label="Agreed to follow-up messages" name="marketingConsent" defaultChecked={c.marketingConsent} hint={c.consentAt ? `Recorded ${c.consentAt.toISOString().slice(0, 10)}` : "Tick only if the customer has said yes."} />{c.interests.length > 0 && <p className="text-sm text-muted-foreground">Interested in: {c.interests.join(", ")}</p>}<Submit>Save</Submit></ActionForm></Panel>
        <div className="space-y-5">
          <Panel title="Conversations">{c.conversations.length ? <ul className="divide-y text-sm">{c.conversations.map((x) => <li key={x.id}><Link className="flex justify-between gap-3 py-2.5 hover:underline" href={`${base}/inbox/${x.id}`}><span>{x.summary ?? x.topic ?? `${x.channelType.toLowerCase()} conversation`}</span><Pill tone={STATUS[x.status][1]}>{STATUS[x.status][0]}</Pill></Link></li>)}</ul> : none("No conversations.")}</Panel>
          <Panel title="Leads">{c.leads.length ? <ul className="divide-y text-sm">{c.leads.map((l) => <li key={l.id}><Link className="flex justify-between gap-3 py-2.5 hover:underline" href={`${base}/leads/${l.id}`}><span>{l.title}</span><span className="text-muted-foreground">{STAGE_LABELS[l.stage]}</span></Link></li>)}</ul> : none("No leads.")}</Panel>
          <Panel title="Orders, quotations and bookings"><ul className="divide-y text-sm">{c.orders.map((o) => <li key={o.id} className="flex justify-between gap-3 py-2.5"><span>{o.number}</span><span>{formatMoney(o.totalMinor, o.currency)}, {o.status.toLowerCase()}</span></li>)}{c.quotations.map((q) => <li key={q.id} className="flex justify-between gap-3 py-2.5"><a className="text-primary hover:underline" href={`/q/${q.publicToken}`} target="_blank" rel="noreferrer">{q.number}</a><span>{formatMoney(q.totalMinor, q.currency)}</span></li>)}{c.bookings.map((b) => <li key={b.id} className="flex justify-between gap-3 py-2.5"><span>{b.number}, {b.service}</span><span>{b.status}</span></li>)}</ul>{!c.orders.length && !c.quotations.length && !c.bookings.length && none("Nothing yet.")}</Panel>
        </div>
        {t.entitlements.has("sales") && products.length > 0 && <Panel title="Prepare a quotation or order" className="lg:col-span-2"><ActionForm action={createSale} workspace={workspace} hidden={{ contactId: id }} reset className="space-y-4"><SelectField label="Create" name="kind" className="max-w-xs" options={[{ value: "quotation", label: "Quotation" }, { value: "order", label: "Draft order" }]} />{[0, 1, 2, 3].map((n) => <div key={n} className="grid grid-cols-[1fr_90px] gap-3"><SelectField label={`Item ${n + 1}`} hideLabel={n > 0} name="product[]" options={options} required={n === 0} /><Field label={n ? `Quantity ${n + 1}` : "Quantity"} name="quantity[]" type="number" min={0} defaultValue={n ? 0 : 1} className={n ? "[&_label]:sr-only" : ""} /></div>)}<Field label="Delivery address (orders)" name="deliveryAddress" /><Submit variant="outline">Create</Submit></ActionForm></Panel>}
      </div>
    </>
  );
}
