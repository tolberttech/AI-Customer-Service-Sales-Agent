import type { Tenant } from "./tenant";

const num = (v: unknown) => Number(v ?? 0);

/** All figures cover real (non-test) activity in the last `days` days. */
export async function getAnalytics(t: Tenant, days: number) {
  const since = new Date(Date.now() - days * 864e5);
  const tz = t.workspace.timezone;
  const currency = t.workspace.currency;
  return t.db(async (db) => {
    const [c] = await db.$queryRaw<Record<string, unknown>[]>`
      SELECT count(*) AS total, count(DISTINCT "contactId") AS customers, count("handoverAt") AS handovers, count("rating") AS ratings, avg("rating") AS rating,
             count(*) FILTER (WHERE "isComplaint") AS complaints, count(*) FILTER (WHERE "status" = 'RESOLVED') AS resolved
      FROM "Conversation" WHERE NOT "isTest" AND "createdAt" >= ${since}`;
    // Only messages written by a model count as AI replies; welcomes and handover notices do not.
    const [m] = await db.$queryRaw<Record<string, unknown>[]>`
      SELECT count(*) FILTER (WHERE m."role" = 'AI' AND m."model" IS NOT NULL) AS ai, count(*) FILTER (WHERE m."role" = 'AI' AND m."answered") AS answered,
             avg(m."latencyMs") FILTER (WHERE m."role" = 'AI') AS latency, avg(m."grounded") AS grounded, count(*) FILTER (WHERE m."role" = 'CUSTOMER') AS customer
      FROM "Message" m JOIN "Conversation" c ON c."id" = m."conversationId" WHERE NOT c."isTest" AND m."createdAt" >= ${since}`;
    const [l] = await db.$queryRaw<Record<string, unknown>[]>`
      SELECT count(*) AS total, count(*) FILTER (WHERE "stage" IN ('QUALIFIED','NEGOTIATION','CONVERTED')) AS qualified, count(*) FILTER (WHERE "stage" = 'CONVERTED') AS converted
      FROM "Lead" WHERE "createdAt" >= ${since}`;
    // Measured: orders staff marked as paid. Attributed to AI only if the AI took part in creating them.
    const [o] = await db.$queryRaw<Record<string, unknown>[]>`
      SELECT coalesce(sum("totalMinor") FILTER (WHERE "aiAssisted"), 0) AS ai, coalesce(sum("totalMinor"), 0) AS total, count(*) AS orders
      FROM "Order" WHERE "paidAt" >= ${since} AND "status" <> 'CANCELLED' AND "currency" = ${currency}`;
    // Estimated: value staff put on converted AI leads that have no paid order recorded here.
    const [e] = await db.$queryRaw<Record<string, unknown>[]>`
      SELECT coalesce(sum(l."valueMinor"), 0) AS value FROM "Lead" l
      WHERE l."aiGenerated" AND l."stage" = 'CONVERTED' AND l."convertedAt" >= ${since} AND l."currency" = ${currency}
        AND NOT EXISTS (SELECT 1 FROM "Order" o WHERE o."contactId" = l."contactId" AND o."paidAt" IS NOT NULL)`;
    const [u] = await db.$queryRaw<Record<string, unknown>[]>`SELECT coalesce(sum("costMicros"), 0) AS cost, count(*) AS calls FROM "AiCall" WHERE "createdAt" >= ${since}`;
    const daily = await db.$queryRaw<{ day: string; conversations: bigint; leads: bigint }[]>`
      SELECT to_char(d, 'YYYY-MM-DD') AS day,
        (SELECT count(*) FROM "Conversation" WHERE NOT "isTest" AND ("createdAt" AT TIME ZONE 'UTC' AT TIME ZONE ${tz})::date = d::date) AS conversations,
        (SELECT count(*) FROM "Lead" WHERE ("createdAt" AT TIME ZONE 'UTC' AT TIME ZONE ${tz})::date = d::date) AS leads
      FROM generate_series((now() AT TIME ZONE ${tz})::date - ${days - 1}::int, (now() AT TIME ZONE ${tz})::date, '1 day') d`;
    const channels = await db.$queryRaw<{ name: string; count: bigint }[]>`SELECT "channelType"::text AS name, count(*) FROM "Conversation" WHERE NOT "isTest" AND "createdAt" >= ${since} GROUP BY 1 ORDER BY 2 DESC`;
    const topics = await db.$queryRaw<{ name: string; count: bigint }[]>`SELECT "topic" AS name, count(*) FROM "Conversation" WHERE NOT "isTest" AND "topic" IS NOT NULL AND "createdAt" >= ${since} GROUP BY 1 ORDER BY 2 DESC LIMIT 8`;
    const complaints = await db.$queryRaw<{ name: string; count: bigint }[]>`SELECT coalesce("topic", 'uncategorised') AS name, count(*) FROM "Conversation" WHERE NOT "isTest" AND "isComplaint" AND "createdAt" >= ${since} GROUP BY 1 ORDER BY 2 DESC LIMIT 8`;
    const products = await db.$queryRaw<{ name: string; count: bigint }[]>`
      SELECT p."name", count(DISTINCT m."conversationId") AS count FROM "Product" p
      JOIN "Message" m ON m."role" = 'CUSTOMER' AND m."createdAt" >= ${since} AND position(lower(p."name") in lower(m."content")) > 0
      JOIN "Conversation" c ON c."id" = m."conversationId" AND NOT c."isTest" GROUP BY 1 ORDER BY 2 DESC LIMIT 8`;
    const gaps = await db.$queryRaw<{ name: string; count: bigint }[]>`
      SELECT substring(m."content" from 13) AS name, count(*) FROM "Message" m JOIN "Conversation" c ON c."id" = m."conversationId"
      WHERE m."role" = 'SYSTEM' AND m."content" LIKE 'Unanswered: %' AND NOT c."isTest" AND m."createdAt" >= ${since} GROUP BY 1 ORDER BY 2 DESC LIMIT 10`;
    const rows = (x: { name: string; count: bigint }[]) => x.map((r) => ({ name: r.name, count: num(r.count) }));
    const total = num(c.total);
    const ai = num(m.ai);
    const leads = num(l.total);
    const pct = (a: number, b: number) => (b ? Math.round((a / b) * 100) : null);
    return {
      days, currency, conversations: total, customers: num(c.customers), resolved: num(c.resolved), leads, qualified: num(l.qualified), converted: num(l.converted), conversionRate: pct(num(l.converted), leads),
      aiReplies: ai, customerMessages: num(m.customer), answerRate: pct(num(m.answered), ai), handoverRate: pct(num(c.handovers), total), complaintCount: num(c.complaints),
      satisfaction: num(c.ratings) ? Math.round(num(c.rating) * 10) / 10 : null, ratings: num(c.ratings), avgResponseSeconds: m.latency === null ? null : Math.round(num(m.latency) / 100) / 10, groundedness: m.grounded === null ? null : Math.round(num(m.grounded)),
      measuredAiRevenueMinor: num(o.ai), measuredTotalRevenueMinor: num(o.total), paidOrders: num(o.orders), estimatedAiRevenueMinor: num(e.value), aiCostUsd: num(u.cost) / 1e6, aiCalls: num(u.calls),
      daily: daily.map((d) => ({ day: d.day, conversations: num(d.conversations), leads: num(d.leads) })), channels: rows(channels), topics: rows(topics), complaints: rows(complaints), products: rows(products), gaps: rows(gaps),
    };
  });
}
export type Analytics = Awaited<ReturnType<typeof getAnalytics>>;
