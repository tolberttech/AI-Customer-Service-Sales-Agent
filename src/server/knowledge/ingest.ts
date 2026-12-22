import { randomUUID } from "node:crypto";
import { systemDb } from "../db";
import { AppError, reportError } from "../errors";
import { storage } from "../storage";
import { embed } from "./embeddings";
import { chunkText, detectKind, extractFile, htmlToText, scanForInjection } from "./extract";
import { safeFetch } from "./safe-fetch";

/** Extract → scan → chunk → embed → publish. Old chunks stay searchable until the new ones are ready. */
export async function processSource(sourceId: string) {
  const source = await systemDb.knowledgeSource.findUnique({ where: { id: sourceId } });
  if (!source) return;
  await systemDb.knowledgeSource.update({ where: { id: sourceId }, data: { status: "PROCESSING", error: null } });
  try {
    let text = source.content;
    let title = source.title;
    if (source.type === "FILE" && source.storageKey) {
      const data = await storage.get(source.storageKey);
      text = await extractFile(data, detectKind(data, source.storageKey));
    } else if (source.type === "URL" && source.url) {
      const page = await safeFetch(source.url);
      if (/html/i.test(page.contentType)) {
        const parsed = htmlToText(page.body.toString("utf8"));
        text = parsed.text;
        if (title === source.url && parsed.title) title = parsed.title.slice(0, 200);
      } else if (/^text\//i.test(page.contentType)) text = page.body.toString("utf8");
      else throw new AppError("The URL did not return a web page.");
    }
    if (text.trim().length < 10) throw new AppError("No readable text was found in this source.");

    const flags = scanForInjection(text);
    if (flags.length && !source.flags.includes("approved")) {
      await systemDb.$transaction([
        systemDb.knowledgeChunk.deleteMany({ where: { sourceId } }),
        systemDb.knowledgeSource.update({ where: { id: sourceId }, data: { content: text, title, flags, status: "NEEDS_REVIEW" } }),
      ]);
      return;
    }
    await publish(source.workspaceId, sourceId, title, text);
  } catch (error) {
    if (!(error instanceof AppError)) await reportError("knowledge.ingest", error, source.workspaceId);
    await systemDb.knowledgeSource.updateMany({
      where: { id: sourceId },
      data: { status: "FAILED", error: error instanceof AppError ? error.message : "Processing failed. Try again or upload a different format." },
    });
  }
}

async function publish(workspaceId: string, sourceId: string, title: string, text: string) {
  const chunks = chunkText(text);
  let embedded: Awaited<ReturnType<typeof embed>> = null;
  try {
    embedded = await embed(workspaceId, chunks.map((c) => `${title}\n${c}`), "document");
  } catch (error) {
    // The source is still usable through full-text search; the failure is visible to operators.
    await reportError("knowledge.embed", error, workspaceId);
  }
  await systemDb.$transaction(
    async (tx) => {
      await tx.knowledgeChunk.deleteMany({ where: { sourceId } });
      for (const [ordinal, content] of chunks.entries()) {
        const vector = embedded ? `[${embedded.vectors[ordinal].join(",")}]` : null;
        await tx.$executeRaw`
          INSERT INTO "KnowledgeChunk" ("id","workspaceId","sourceId","ordinal","content","embedding","embeddingModel")
          VALUES (${randomUUID()}, ${workspaceId}, ${sourceId}, ${ordinal}, ${content}, ${vector}::vector, ${embedded?.model ?? null})`;
      }
      await tx.knowledgeSource.update({ where: { id: sourceId }, data: { status: "READY", content: text, title, error: null } });
    },
    { timeout: 120_000 },
  );
}
