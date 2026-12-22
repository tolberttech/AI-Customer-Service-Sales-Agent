import Link from "next/link";
import { changeBooking, changeOrder } from "@/actions/sales";
import { ActionButton } from "@/components/app/forms";
import { BOOKING_TONE, ORDER_TONE } from "@/components/app/status";
import { DataTable, Empty, PageHeader, Pill } from "@/components/app/ui";
import { formatMoney } from "@/lib/money";
import { ORDER_FLOW, type LineItem } from "@/server/sales";
import { getTenant } from "@/server/tenant";

export const metadata = { title: "Orders & bookings" };
const VERB: Record<string, string> = { CONFIRMED: "Confirm", PAID: "Mark paid", SHIPPED: "Mark shipped", DELIVERED: "Mark delivered", CANCELLED: "Cancel" };

export default async function Sales({ params, searchParams }: { params: Promise<{ workspace: string }>; searchParams: Promise<{ tab?: string }> }) {
  const { workspace } = await params;
  const { tab = "orders" } = await searchParams;
  const t = await getTenant(workspace);
  const contact = { select: { id: true, name: true, phone: true, email: true } };
  const { orders, quotes, bookings } = await t.db(async (db) => ({
    orders: tab === "orders" ? await db.order.findMany({ orderBy: { createdAt: "desc" }, take: 200, include: { contact } }) : [],
    quotes: tab === "quotations" ? await db.quotation.findMany({ orderBy: { createdAt: "desc" }, take: 200, include: { contact } }) : [],
    bookings: tab === "bookings" ? await db.booking.findMany({ orderBy: { startsAt: "desc" }, take: 200, include: { contact } }) : [],
  }));
  const when = new Intl.DateTimeFormat("en-GB", { timeZone: t.workspace.timezone, dateStyle: "medium", timeStyle: "short" });
  const Who = ({ c }: { c: { id: string; name: string; phone: string | null; email: string | null } }) => <Link className="hover:underline" href={`/app/${workspace}/customers/${c.id}`}>{c.name || c.phone || c.email || "Website visitor"}</Link>;
  return (
    <>
      <PageHeader title="Orders & bookings" description="Your agent prepares drafts and requests. Nothing is final until someone on your team confirms it." />
      <nav className="mb-4 flex gap-1" aria-label="Type">{[["orders", "Orders"], ["quotations", "Quotations"], ["bookings", "Bookings"]].map(([k, l]) => <Link key={k} href={`?tab=${k}`} aria-current={k === tab ? "page" : undefined} className="rounded-md px-3 py-1.5 text-sm hover:bg-muted aria-[current]:bg-accent aria-[current]:font-medium">{l}</Link>)}</nav>
      {tab === "orders" && (orders.length ? <DataTable label="Orders" head={["Order", "Customer", "Items", "Total", "Status", ""]}>{orders.map((o) => <tr key={o.id}><td className="whitespace-nowrap"><span className="font-medium">{o.number}</span><span className="block text-xs text-muted-foreground">{when.format(o.createdAt)}{o.aiAssisted ? ", via AI" : ""}</span></td><td><Who c={o.contact} />{o.deliveryAddress && <span className="block text-xs text-muted-foreground">{o.deliveryAddress}</span>}</td><td>{(o.items as unknown as LineItem[]).map((i) => `${i.quantity} × ${i.name}`).join(", ")}</td><td className="tabular whitespace-nowrap">{formatMoney(o.totalMinor, o.currency)}</td><td><Pill tone={ORDER_TONE[o.status]}>{o.status[0] + o.status.slice(1).toLowerCase()}</Pill></td><td><div className="flex flex-wrap justify-end gap-1">{ORDER_FLOW[o.status].filter((s) => s !== "CANCELLED" || t.can("MANAGER")).map((s, i) => <ActionButton key={s} action={changeOrder} workspace={workspace} hidden={{ id: o.id, status: s }} size="sm" variant={i === 0 ? "outline" : "ghost"} confirm={s === "CANCELLED" ? `Cancel ${o.number}?` : undefined}>{VERB[s]}</ActionButton>)}</div></td></tr>)}</DataTable> : <Empty title="No orders yet">When a customer agrees to buy, your agent drafts the order here for you to confirm.</Empty>)}
      {tab === "quotations" && (quotes.length ? <DataTable label="Quotations" head={["Quotation", "Customer", "Items", "Total", "Valid until"]}>{quotes.map((q) => <tr key={q.id}><td><a className="font-medium text-primary hover:underline" href={`/q/${q.publicToken}`} target="_blank" rel="noreferrer">{q.number}</a>{q.aiAssisted && <span className="block text-xs text-muted-foreground">via AI</span>}</td><td><Who c={q.contact} /></td><td>{(q.items as unknown as LineItem[]).map((i) => `${i.quantity} × ${i.name}`).join(", ")}</td><td className="tabular">{formatMoney(q.totalMinor, q.currency)}</td><td>{q.validUntil < new Date() ? <Pill tone="bad">Expired</Pill> : q.validUntil.toISOString().slice(0, 10)}</td></tr>)}</DataTable> : <Empty title="No quotations yet">Ask your agent for a quote, or create one from a customer&apos;s profile.</Empty>)}
      {tab === "bookings" && (bookings.length ? <DataTable label="Bookings" head={["Booking", "Customer", "When", "Details", "Status", ""]}>{bookings.map((b) => <tr key={b.id}><td><span className="font-medium">{b.service}</span><span className="block text-xs text-muted-foreground">{b.number}</span></td><td><Who c={b.contact} /></td><td className="whitespace-nowrap">{when.format(b.startsAt)}</td><td>{b.partySize > 1 ? `${b.partySize} people. ` : ""}{b.notes}</td><td><Pill tone={BOOKING_TONE[b.status]}>{b.status}</Pill></td><td><div className="flex justify-end gap-1">{b.status === "requested" && <ActionButton action={changeBooking} workspace={workspace} hidden={{ id: b.id, status: "confirmed" }} size="sm" variant="outline">Confirm</ActionButton>}{b.status === "confirmed" && <ActionButton action={changeBooking} workspace={workspace} hidden={{ id: b.id, status: "completed" }} size="sm" variant="outline">Complete</ActionButton>}{(b.status === "requested" || b.status === "confirmed") && <ActionButton action={changeBooking} workspace={workspace} hidden={{ id: b.id, status: "cancelled" }} size="sm" variant="ghost" confirm={`Cancel ${b.number}?`}>Cancel</ActionButton>}</div></td></tr>)}</DataTable> : <Empty title="No bookings yet">Booking requests from customers appear here for you to confirm.</Empty>)}
    </>
  );
}
