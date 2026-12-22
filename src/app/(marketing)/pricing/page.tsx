import type { Metadata } from "next";
import { Check } from "lucide-react";
import Link from "next/link";
import { LinkButton } from "@/components/app/ui";
import { COUNTRIES, formatMoney } from "@/lib/money";
import { pickPrice } from "@/server/billing/service";
import { systemDb } from "@/server/db";

export const metadata: Metadata = { title: "Pricing" };

export default async function Pricing({ searchParams }: { searchParams: Promise<{ country?: string }> }) {
  const plans = await systemDb.plan.findMany({ where: { isPublic: true }, orderBy: { sort: "asc" }, include: { prices: true } });
  const { country = "" } = await searchParams;
  const place = COUNTRIES[country] ? country : "OTHER";
  // Only offer a country choice once an administrator has set a local price.
  const localised = [...new Set(plans.flatMap((p) => p.prices.map((x) => x.country)))].filter((c) => c !== "*" && COUNTRIES[c]);
  return (
    <div className="mx-auto max-w-6xl px-4 py-14">
      <h1 className="text-4xl font-semibold">Pricing</h1>
      <p className="mt-3 max-w-2xl text-lg text-muted-foreground">Pay monthly and change plan whenever you like. If you reach your limit, the AI pauses and messages wait for your team, unless you choose to pay for extra conversations.</p>
      {localised.length > 0 && <nav className="mt-6 flex flex-wrap gap-2" aria-label="Prices by country">{["OTHER", ...localised].map((c) => <Link key={c} href={`/pricing?country=${c}`} aria-current={c === place ? "true" : undefined} className="rounded-full border bg-card px-3 py-1 text-sm aria-[current]:border-primary aria-[current]:bg-accent">{c === "OTHER" ? "International" : COUNTRIES[c].name}</Link>)}</nav>}
      <div className="mt-10 grid gap-4 md:grid-cols-2 lg:grid-cols-4">
        {plans.filter((p) => !p.customPriced).map((p) => {
          const price = pickPrice(p.prices, place, COUNTRIES[place].currency);
          return (
            <article key={p.code} className="flex flex-col rounded-xl border bg-card p-6">
              <h2 className="text-xl font-semibold">{p.name}</h2>
              <p className="mt-1 min-h-10 text-sm text-muted-foreground">{p.description}</p>
              <p className="mt-5"><span className="font-heading text-4xl font-semibold">{price ? formatMoney(price.amountMinor, price.currency) : "–"}</span><span className="text-muted-foreground"> / month</span></p>
              <LinkButton href="/register" variant={p.code === "growth" ? "default" : "outline"} className="mt-5">{p.trialDays ? `Try free for ${p.trialDays} days` : p.code === "free" ? "Start free" : `Choose ${p.name}`}</LinkButton>
              <ul className="mt-6 space-y-2.5 text-sm">{(p.highlights as string[]).map((h) => <li key={h} className="flex gap-2"><Check className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />{h}</li>)}</ul>
              {!!price?.overageMinor && <p className="mt-auto pt-5 text-xs text-muted-foreground">Optional extra conversations: {formatMoney(price.overageMinor, price.currency)} each</p>}
            </article>
          );
        })}
      </div>
      {plans.filter((p) => p.customPriced).map((p) => (
        <section key={p.code} className="mt-4 flex flex-wrap items-center justify-between gap-6 rounded-xl border bg-card p-6">
          <div className="max-w-2xl"><h2 className="text-xl font-semibold">{p.name}</h2><p className="mt-1 text-muted-foreground">{p.description} {(p.highlights as string[]).join(", ")}.</p></div>
          <p className="text-sm text-muted-foreground">Create a free account, then contact us<br />from the Support page for a quote.</p>
        </section>
      ))}
      <p className="mt-6 text-sm text-muted-foreground">WhatsApp charges some message types separately and bills you directly. Payment methods depend on your country and currency.</p>
    </div>
  );
}
