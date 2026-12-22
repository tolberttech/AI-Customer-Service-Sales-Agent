import { deleteProduct, importProducts, saveProduct } from "@/actions/agents";
import { ActionButton, ActionForm, CheckField, Field, SelectField, Submit, TextArea } from "@/components/app/forms";
import { DataTable, Empty, LinkButton, PageHeader, Panel, Pill } from "@/components/app/ui";
import { formatMoney, toMajor } from "@/lib/money";
import { getTenant } from "@/server/tenant";

export const metadata = { title: "Catalog" };
export default async function Catalog({ params, searchParams }: { params: Promise<{ workspace: string }>; searchParams: Promise<{ edit?: string; q?: string }> }) {
  const { workspace } = await params;
  const { edit, q } = await searchParams;
  const t = await getTenant(workspace);
  const { items, current, total } = await t.db(async (db) => ({
    items: await db.product.findMany({ where: q ? { OR: [{ name: { contains: q, mode: "insensitive" } }, { category: { contains: q, mode: "insensitive" } }, { sku: { contains: q, mode: "insensitive" } }] } : {}, orderBy: { name: "asc" }, take: 200 }),
    current: edit && edit !== "new" ? await db.product.findUnique({ where: { id: edit } }) : null, total: await db.product.count(),
  }));
  const can = t.can("MANAGER");
  const cur = t.workspace.currency;
  return (
    <>
      <PageHeader title="Catalog" description="Products and services your agents can recommend. They quote prices only from this list.">{can && <LinkButton href={`/app/${workspace}/catalog?edit=new`}>Add item</LinkButton>}</PageHeader>
      {can && edit && (
        <Panel title={current ? `Edit ${current.name}` : "New item"} className="mb-6" action={<LinkButton href={`/app/${workspace}/catalog`} variant="ghost" size="sm">Close</LinkButton>}>
          <ActionForm key={current?.id ?? "new"} action={saveProduct} workspace={workspace} hidden={{ id: current?.id }} reset={!current} className="space-y-5">
            <div className="grid gap-5 sm:grid-cols-2"><Field label="Name" name="name" required defaultValue={current?.name} /><SelectField label="Type" name="kind" defaultValue={current?.kind} options={[{ value: "product", label: "Product" }, { value: "service", label: "Service" }]} /></div>
            <div className="grid gap-5 sm:grid-cols-4"><Field label={`Price (${cur})`} name="price" type="number" step="any" min={0} defaultValue={current?.priceMinor == null ? "" : toMajor(current.priceMinor, current.currency)} hint="Empty means on request" /><Field label="In stock" name="stock" type="number" min={0} defaultValue={current?.stock ?? ""} hint="Empty means not tracked" /><Field label="Category" name="category" defaultValue={current?.category} /><Field label="SKU" name="sku" defaultValue={current?.sku ?? ""} /></div>
            <TextArea label="Description" name="description" defaultValue={current?.description} rows={3} maxLength={3000} /><TextArea label="Why customers choose it" name="benefits" defaultValue={current?.benefits} rows={2} maxLength={1000} />
            <Field label="Product page" name="url" type="url" defaultValue={current?.url ?? ""} /><CheckField label="Available to customers" name="active" defaultChecked={current?.active ?? true} /><Submit>{current ? "Save item" : "Add item"}</Submit>
          </ActionForm>
        </Panel>
      )}
      <form className="mb-4 flex max-w-md gap-2"><input name="q" defaultValue={q} className="field" aria-label="Search catalog" placeholder="Search by name, category or SKU" /><Submit variant="outline" className="h-auto">Search</Submit></form>
      {items.length ? (
        <DataTable label="Catalog items" head={["Item", "Category", "Price", "Stock", "Status", ""]}>
          {items.map((p) => <tr key={p.id}><td><span className="font-medium">{p.name}</span>{p.sku && <span className="block text-xs text-muted-foreground">{p.sku}</span>}</td><td>{p.category || "–"}</td><td className="tabular whitespace-nowrap">{p.priceMinor === null ? "On request" : formatMoney(p.priceMinor, p.currency)}</td><td className="tabular">{p.kind === "service" ? "–" : (p.stock ?? "Not tracked")}</td><td><Pill tone={!p.active ? "neutral" : p.stock === 0 ? "warn" : "good"}>{!p.active ? "Hidden" : p.stock === 0 ? "Out of stock" : "Available"}</Pill></td><td>{can && <div className="flex justify-end gap-1"><LinkButton href={`/app/${workspace}/catalog?edit=${p.id}`} variant="ghost" size="sm" aria-label={`Edit ${p.name}`}>Edit</LinkButton><ActionButton action={deleteProduct} workspace={workspace} hidden={{ id: p.id }} variant="ghost" size="sm" confirm={`Delete ${p.name}?`}>Delete</ActionButton></div>}</td></tr>)}
        </DataTable>
      ) : <Empty title={q ? "Nothing matched your search" : "Your catalog is empty"}>{q ? "Try a shorter word." : "Add items one by one, or import a spreadsheet saved as CSV."}</Empty>}
      {total > items.length && <p className="mt-3 text-sm text-muted-foreground">Showing {items.length} of {total}. Search to find others.</p>}
      {can && <Panel title="Import from a spreadsheet" className="mt-6" description="Save as CSV with a header row: name, sku, price, stock, category, description, benefits, url, kind. Rows with a known SKU are updated."><ActionForm action={importProducts} workspace={workspace} reset className="flex flex-wrap items-end gap-3"><Field label="CSV file" name="file" type="file" accept=".csv,text/csv" required /><Submit variant="outline" className="h-10">Import</Submit></ActionForm></Panel>}
    </>
  );
}
