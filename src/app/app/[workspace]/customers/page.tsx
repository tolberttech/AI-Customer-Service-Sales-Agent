import Link from "next/link";
import { Submit } from "@/components/app/forms";
import { DataTable, Empty, PageHeader, Pill, timeAgo } from "@/components/app/ui";
import { buttonVariants } from "@/components/ui/button";
import { daysFromNow } from "@/lib/time";
import type { Prisma } from "@/generated/prisma/client";
import { getTenant } from "@/server/tenant";

export const metadata = { title: "Customers" };
const PAGE = 50;
export default async function Customers({ params, searchParams }: { params: Promise<{ workspace: string }>; searchParams: Promise<{ q?: string; tag?: string; segment?: string; page?: string }> }) {
  const { workspace } = await params;
  const { q, tag, segment, page: p } = await searchParams;
  const page = Math.max(1, Number(p) || 1);
  const t = await getTenant(workspace);
  const segments: Record<string, [string, Prisma.ContactWhereInput]> = {
    all: ["All", {}], buyers: ["Buyers", { orders: { some: { paidAt: { not: null } } } }], leads: ["Open leads", { leads: { some: { stage: { notIn: ["CONVERTED", "LOST"] } } } }], quiet: ["Quiet for 30 days", { conversations: { every: { lastMessageAt: { lt: daysFromNow(-30) } }, some: {} } }], consent: ["Agreed to follow-ups", { marketingConsent: true }],
  };
  const known: Prisma.ContactWhereInput = { source: { not: "test" }, OR: [{ name: { not: "" } }, { email: { not: null } }, { phone: { not: null } }] };
  const where: Prisma.ContactWhereInput = { AND: [known, segments[segment ?? "all"]?.[1] ?? {}, ...(tag ? [{ tags: { has: tag } }] : []), ...(q ? [{ OR: [{ name: { contains: q, mode: "insensitive" as const } }, { email: { contains: q, mode: "insensitive" as const } }, { phone: { contains: q } }] }] : [])] };
  const { rows, count } = await t.db(async (db) => ({ rows: await db.contact.findMany({ where, orderBy: { createdAt: "desc" }, skip: (page - 1) * PAGE, take: PAGE, include: { _count: { select: { conversations: true, orders: true } } } }), count: await db.contact.count({ where }) }));
  const link = (o: Record<string, string | undefined>) => `?${new URLSearchParams(Object.entries({ q, tag, segment, ...o }).filter((e): e is [string, string] => !!e[1]))}`;
  return (
    <>
      <PageHeader title="Customers" description={`${count.toLocaleString("en")} people who shared their details.`}>{t.can("ADMIN") && <a className={buttonVariants({ variant: "outline" })} href={`/api/app/${workspace}/export`}>Export CSV</a>}</PageHeader>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <nav aria-label="Segments" className="flex flex-wrap gap-1">{Object.entries(segments).map(([k, [l]]) => <Link key={k} href={link({ segment: k, page: undefined })} aria-current={k === (segment ?? "all") ? "true" : undefined} className="rounded-md px-3 py-1.5 text-sm hover:bg-muted aria-[current]:bg-accent aria-[current]:font-medium">{l}</Link>)}</nav>
        <form className="flex gap-2"><input type="hidden" name="segment" value={segment ?? "all"} /><input name="q" defaultValue={q} className="field" aria-label="Search customers" placeholder="Name, phone or email" /><Submit variant="outline" className="h-auto">Search</Submit></form>
      </div>
      {tag && <p className="mb-3 text-sm">Tagged <Pill>{tag}</Pill> <Link className="text-primary underline" href={link({ tag: undefined })}>Clear</Link></p>}
      {rows.length ? <DataTable label="Customers" head={["Name", "Contact", "Source", "Tags", "Conversations", "Orders", "Added"]}>{rows.map((c) => <tr key={c.id}><td><Link className="font-medium hover:underline" href={`/app/${workspace}/customers/${c.id}`}>{c.name || "Unnamed"}</Link></td><td>{c.phone}{c.phone && c.email && <br />}{c.email}</td><td>{c.source}</td><td><span className="flex flex-wrap gap-1">{c.tags.map((x) => <Link key={x} href={link({ tag: x })}><Pill>{x}</Pill></Link>)}</span></td><td className="tabular">{c._count.conversations}</td><td className="tabular">{c._count.orders}</td><td className="whitespace-nowrap text-muted-foreground">{timeAgo(c.createdAt)}</td></tr>)}</DataTable> : <Empty title="No customers here">People appear once they share a name, phone number or email.</Empty>}
      <div className="mt-4 flex justify-between text-sm">{page > 1 ? <Link className="text-primary hover:underline" href={link({ page: String(page - 1) })}>Previous</Link> : <span />}{page * PAGE < count && <Link className="text-primary hover:underline" href={link({ page: String(page + 1) })}>Next</Link>}</div>
    </>
  );
}
