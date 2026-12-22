import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { formatMoney } from "@/lib/money";
import { systemDb } from "@/server/db";
import type { LineItem } from "@/server/sales";

export const metadata: Metadata = { title: "Quotation", robots: { index: false }, referrer: "no-referrer" };

/** Public, unguessable link the agent shares with a customer. Printable. */
export default async function Quote({ params }: { params: Promise<{ token: string }> }) {
  const q = await systemDb.quotation.findUnique({ where: { publicToken: (await params).token }, include: { contact: { select: { name: true } } } });
  if (!q) notFound();
  const ws = await systemDb.workspace.findUniqueOrThrow({ where: { id: q.workspaceId } });
  const expired = q.validUntil < new Date();
  return (
    <main className="mx-auto max-w-2xl px-4 py-10">
      <article className="rounded-xl border bg-card p-6 sm:p-10">
        <header className="flex flex-wrap justify-between gap-6">
          <div><h1 className="text-2xl font-semibold">{ws.name}</h1><p className="mt-1 text-sm whitespace-pre-line text-muted-foreground">{[ws.address, ws.phone, ws.email].filter(Boolean).join("\n")}</p></div>
          <div className="text-sm sm:text-right"><p className="font-semibold">Quotation {q.number}</p><p className="text-muted-foreground">Issued {q.createdAt.toISOString().slice(0, 10)}</p><p className={expired ? "text-destructive" : "text-muted-foreground"}>{expired ? "Expired" : "Valid until"} {q.validUntil.toISOString().slice(0, 10)}</p></div>
        </header>
        {q.contact.name && <p className="mt-8 text-sm">Prepared for <strong>{q.contact.name}</strong></p>}
        <table className="tabular mt-6 w-full text-sm">
          <thead><tr className="border-b text-left text-muted-foreground"><th className="py-2 font-medium">Item</th><th className="py-2 text-right font-medium">Qty</th><th className="py-2 text-right font-medium">Price</th><th className="py-2 text-right font-medium">Total</th></tr></thead>
          <tbody className="divide-y">{(q.items as unknown as LineItem[]).map((i) => <tr key={i.productId}><td className="py-3 pr-3">{i.name}</td><td className="py-3 text-right">{i.quantity}</td><td className="py-3 text-right">{formatMoney(i.unitMinor, q.currency)}</td><td className="py-3 text-right">{formatMoney(i.totalMinor, q.currency)}</td></tr>)}</tbody>
          <tfoot><tr className="border-t-2"><th scope="row" colSpan={3} className="py-3 text-left font-semibold">Total</th><td className="py-3 text-right text-base font-semibold">{formatMoney(q.totalMinor, q.currency)}</td></tr></tfoot>
        </table>
        {ws.paymentInfo && <p className="mt-6 text-sm text-muted-foreground"><span className="font-medium text-foreground">How to pay: </span>{ws.paymentInfo}</p>}
      </article>
    </main>
  );
}
