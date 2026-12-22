import Link from "next/link";
import { createLead } from "@/actions/sales";
import { ActionForm, Field, Submit } from "@/components/app/forms";
import { DataTable, Empty, PageHeader, Panel, Pill, Upgrade, timeAgo } from "@/components/app/ui";
import { formatMoney } from "@/lib/money";
import { STAGES, STAGE_LABELS } from "@/server/crm";
import { getTenant } from "@/server/tenant";

export const metadata = { title: "Leads" };
export default async function Leads({ params, searchParams }: { params: Promise<{ workspace: string }>; searchParams: Promise<{ view?: string }> }) {
  const { workspace } = await params;
  const t = await getTenant(workspace);
  if (!t.entitlements.has("leads")) return <><PageHeader title="Leads" /><Upgrade slug={workspace} feature="Lead capture">Your agent can turn interested visitors into leads with contact details and a score.</Upgrade></>;
  const crm = t.entitlements.has("crm");
  const board = crm && (await searchParams).view !== "list";
  const leads = await t.db((db) => db.lead.findMany({ orderBy: [{ score: "desc" }, { createdAt: "desc" }], take: 500, include: { contact: { select: { name: true, phone: true, email: true } } } }));
  const who = (l: (typeof leads)[number]) => l.contact.name || l.contact.phone || l.contact.email || "Unnamed";
  return (
    <>
      <PageHeader title="Leads" description="Highest score first.">
        {crm && <nav className="flex rounded-md border bg-card p-0.5 text-sm" aria-label="View">{[["board", "Pipeline"], ["list", "List"]].map(([k, l]) => <Link key={k} href={`?view=${k}`} aria-current={(k === "board") === board ? "true" : undefined} className="rounded px-3 py-1 aria-[current]:bg-accent aria-[current]:text-accent-foreground">{l}</Link>)}</nav>}
      </PageHeader>
      {!leads.length ? <Empty title="No leads yet">When a customer shares contact details or asks to buy, your agent adds them here.</Empty> : board ? (
        <div className="relative flex gap-3 overflow-x-auto pb-3" tabIndex={0} role="region" aria-label="Sales pipeline">
          {STAGES.map((s) => {
            const rows = leads.filter((l) => l.stage === s);
            const value = rows.filter((l) => l.currency === t.workspace.currency).reduce((n, l) => n + Number(l.valueMinor), 0);
            return (
              <section key={s} className="w-64 shrink-0 rounded-xl bg-muted p-3" aria-label={STAGE_LABELS[s]}>
                <h2 className="flex justify-between px-1 text-sm font-semibold"><span>{STAGE_LABELS[s]}</span><span className="tabular text-muted-foreground">{rows.length}</span></h2>
                <p className="tabular mb-3 px-1 text-xs text-muted-foreground">{value ? formatMoney(value, t.workspace.currency) : "\u00a0"}</p>
                <ul className="space-y-2">{rows.slice(0, 50).map((l) => <li key={l.id}><Link href={`/app/${workspace}/leads/${l.id}`} className="block rounded-lg border bg-card p-3 text-sm hover:border-primary"><span className="flex justify-between gap-2"><span className="font-medium break-words">{who(l)}</span><Pill tone={l.score >= 70 ? "good" : "neutral"}><span className="sr-only">Score </span>{l.score}</Pill></span><span className="mt-1 block break-words text-muted-foreground">{l.title}</span></Link></li>)}</ul>
              </section>
            );
          })}
        </div>
      ) : (
        <DataTable label="Leads" head={["Customer", "Interest", "Stage", "Score", "Source", "Created"]}>{leads.map((l) => <tr key={l.id}><td><Link className="font-medium hover:underline" href={`/app/${workspace}/leads/${l.id}`}>{who(l)}</Link></td><td>{l.title}</td><td>{STAGE_LABELS[l.stage]}</td><td className="tabular">{l.score}</td><td>{l.source}{l.aiGenerated ? " (AI)" : ""}</td><td className="whitespace-nowrap text-muted-foreground">{timeAgo(l.createdAt)}</td></tr>)}</DataTable>
      )}
      <Panel title="Add a lead yourself" className="mt-6"><ActionForm action={createLead} workspace={workspace} reset className="grid items-end gap-4 sm:grid-cols-2 lg:grid-cols-6"><Field label="Name" name="name" required /><Field label="Phone" name="phone" type="tel" /><Field label="Email" name="email" type="email" /><Field label="Interested in" name="title" required /><Field label={`Value (${t.workspace.currency})`} name="value" type="number" min={0} step="any" /><Submit className="h-10">Add lead</Submit></ActionForm></Panel>
    </>
  );
}
