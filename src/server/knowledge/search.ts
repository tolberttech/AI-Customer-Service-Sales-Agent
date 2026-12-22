import type { Tx } from "../db";
import { withTenant } from "../db";
import { reportError } from "../errors";
import { embed } from "./embeddings";

export interface Passage {
  id: string;
  sourceId: string;
  title: string;
  category: string;
  content: string;
  score: number;
}

const STOP = new Set("a an and are as at be but by can could do does for from get have how i if in is it me my of on or our please that the their there they this to want was we what when where which who will with would you your".split(" "));

export function toTsQuery(query: string): string {
  const words = query.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  const terms = [...new Set(words.filter((w) => w.length > 1 && !STOP.has(w)))].slice(0, 24);
  // Prefix-match a light stem: "deliveries"/"delivery" and "refunds"/"refund" meet without a language-specific dictionary.
  return terms.map((w) => `${w.length > 4 ? w.replace(/(ies|y|ing|ed|es|s)$/, "") : w}:*`).join(" | ");
}

/** Hybrid retrieval: vector similarity and full-text rank, merged with reciprocal rank fusion. */
export async function searchKnowledge(workspaceId: string, query: string, limit = 5): Promise<Passage[]> {
  let vector: { literal: string; model: string } | null = null;
  try {
    const e = await embed(workspaceId, [query.slice(0, 2000)], "query");
    if (e) vector = { literal: `[${e.vectors[0].join(",")}]`, model: e.model };
  } catch (error) {
    await reportError("knowledge.search", error, workspaceId);
  }
  return withTenant(workspaceId, (db) => hybrid(db, query, vector, limit));
}

type Row = Omit<Passage, "score"> & { rank: number };

async function hybrid(db: Tx, query: string, vector: { literal: string; model: string } | null, limit: number): Promise<Passage[]> {
  const ts = toTsQuery(query);
  // Row-level security restricts both queries to the current workspace.
  const text = ts
    ? await db.$queryRaw<Row[]>`
        SELECT c."id", c."sourceId", s."title", s."category", c."content",
               ts_rank(c."tsv", to_tsquery('simple', ${ts})) + CASE WHEN to_tsvector('simple', s."title") @@ to_tsquery('simple', ${ts}) THEN 0.05 ELSE 0 END AS rank
        FROM "KnowledgeChunk" c JOIN "KnowledgeSource" s ON s."id" = c."sourceId"
        WHERE s."status" IN ('READY','PROCESSING') AND (c."tsv" @@ to_tsquery('simple', ${ts}) OR to_tsvector('simple', s."title") @@ to_tsquery('simple', ${ts}))
        ORDER BY rank DESC LIMIT 20`
    : [];
  let semantic: Row[] = [];
  if (vector) {
    semantic = await db.$queryRaw<Row[]>`
      SELECT c."id", c."sourceId", s."title", s."category", c."content", 1 - (c."embedding" <=> ${vector.literal}::vector) AS rank
      FROM "KnowledgeChunk" c JOIN "KnowledgeSource" s ON s."id" = c."sourceId"
      WHERE s."status" IN ('READY','PROCESSING') AND c."embeddingModel" = ${vector.model}
      ORDER BY c."embedding" <=> ${vector.literal}::vector LIMIT 20`;
    semantic = semantic.filter((r) => Number(r.rank) > 0.2);
  }
  const merged = new Map<string, Passage>();
  for (const list of [semantic, text]) {
    list.forEach((r, i) => {
      const { rank: _rank, ...rest } = r;
      const prev = merged.get(r.id);
      merged.set(r.id, { ...rest, score: (prev?.score ?? 0) + 1 / (60 + i) });
    });
  }
  return [...merged.values()].sort((a, b) => b.score - a.score).slice(0, limit);
}
