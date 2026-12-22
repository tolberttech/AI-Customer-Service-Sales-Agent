"use server";

import { randomUUID } from "node:crypto";
import path from "node:path";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { toMinor } from "@/lib/money";
import { checkbox, tenantAction, text } from "@/server/action";
import { TEMPLATES } from "@/server/ai/templates";
import { receiveMessage, replyToCustomer } from "@/server/conversations";
import { randomToken, sha256 } from "@/server/crypto";
import { systemDb } from "@/server/db";
import { AppError } from "@/server/errors";
import { kick } from "@/server/jobs/kick";
import { enqueue } from "@/server/jobs/queue";
import { detectKind, MIME } from "@/server/knowledge/extract";
import { assertWithinLimit } from "@/server/plans";
import { rateLimit } from "@/server/rate-limit";
import { storage } from "@/server/storage";
import { openVisitorSession, visitorMessages, widgetAgent } from "@/server/widget";

const refresh = () => revalidatePath("/app", "layout");
const lines = (max: number) => z.string().max(3000).default("").transform((v) => [...new Set(v.split(/[\n,]/).map((s) => s.trim()).filter(Boolean))].slice(0, max));

export const createAgent = tenantAction("agent.create", "ADMIN", z.object({ template: z.string(), name: z.string().trim().min(2).max(80) }), async (t, i) => {
  const tpl = TEMPLATES.find((x) => x.key === i.template);
  await assertWithinLimit(t.workspace.id, "agents", await t.db((db) => db.agent.count()));
  const agent = await t.db((db) =>
    db.agent.create({
      data: {
        workspaceId: t.workspace.id, publicKey: randomToken(12), name: i.name, template: tpl?.key ?? "custom", personality: tpl?.personality ?? "", tone: tpl?.tone ?? "friendly", welcomeMessage: tpl?.welcome,
        serviceInstructions: tpl?.service ?? "", salesInstructions: tpl?.sales ?? "", salesEnabled: tpl?.salesEnabled ?? true, escalation: { keywords: [], maxUnanswered: 2, onComplaint: true }, widget: { color: "#0b6b4f", position: "right" },
      },
    }),
  );
  refresh();
  redirect(`/app/${t.workspace.slug}/agents/${agent.id}`);
});

export const updateAgent = tenantAction(
  "agent.update", "ADMIN",
  z.object({
    id: z.string(), name: z.string().trim().min(2).max(80), personality: text(1000), tone: z.enum(["friendly", "professional", "playful", "formal"]), languages: lines(12), welcomeMessage: z.string().trim().min(1).max(500),
    serviceInstructions: text(5000), salesInstructions: text(5000), salesEnabled: checkbox, enabled: checkbox, model: z.string().max(100).default("auto"), monthlyReplyLimit: z.coerce.number().int().min(0).default(0),
    keywords: lines(30), maxUnanswered: z.coerce.number().int().min(0).max(10).default(0), onComplaint: checkbox,
    color: z.string().regex(/^#[0-9a-f]{6}$/i, "Choose a colour").default("#0b6b4f"), position: z.enum(["left", "right"]).default("right"), title: text(60), subtitle: text(100),
    allowedDomains: lines(20),
  }),
  async (t, i) => {
    const domains = i.allowedDomains.map((d) => d.toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/\/.*$/, ""));
    const bad = domains.find((d) => !/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(d));
    if (bad) throw new AppError(`"${bad}" is not a valid domain. Use a form like example.com.`);
    if (i.model !== "auto") {
      if (!t.entitlements.has("custom_agent")) throw new AppError("Choosing a specific AI model needs the Business plan.", 402);
      if (!(await systemDb.aiModel.findFirst({ where: { id: i.model, enabled: true } }))) throw new AppError("That AI model is not available.");
    }
    const { count } = await t.db((db) =>
      db.agent.updateMany({
        where: { id: i.id },
        data: {
          name: i.name, personality: i.personality, tone: i.tone, languages: i.languages.length ? i.languages : ["English"], welcomeMessage: i.welcomeMessage, serviceInstructions: i.serviceInstructions, salesInstructions: i.salesInstructions,
          salesEnabled: i.salesEnabled, enabled: i.enabled, model: i.model, monthlyReplyLimit: i.monthlyReplyLimit, escalation: { keywords: i.keywords, maxUnanswered: i.maxUnanswered, onComplaint: i.onComplaint },
          widget: { color: i.color, position: i.position, title: i.title, subtitle: i.subtitle }, allowedDomains: domains,
        },
      }),
    );
    if (!count) throw new AppError("Agent not found.", 404);
    refresh();
    return "Agent saved. Changes are live.";
  },
);

export const deleteAgent = tenantAction("agent.delete", "OWNER", z.object({ id: z.string(), confirm: z.string() }), async (t, i) => {
  const agent = await t.db((db) => db.agent.findUnique({ where: { id: i.id } }));
  if (!agent) throw new AppError("Agent not found.", 404);
  if (i.confirm !== agent.name) throw new AppError("Type the agent's name exactly to confirm.");
  await t.db((db) => db.agent.delete({ where: { id: agent.id } }));
  refresh();
  redirect(`/app/${t.workspace.slug}/agents`);
});

/** Runs the real agent in a conversation flagged as a test: excluded from CRM, analytics and plan usage. */
export async function testChat(workspace: string, agentId: string, token: string | null, message: string) {
  const { getTenant } = await import("@/server/tenant");
  const t = await getTenant(workspace);
  const parsed = z.string().trim().min(1).max(2000).safeParse(message);
  if (!parsed.success) return { error: "Enter a message." };
  try {
    await rateLimit(`test-chat:${t.user.id}`, 60, 3600);
    const row = await t.db((db) => db.agent.findUnique({ where: { id: agentId }, select: { publicKey: true } }));
    const agent = row && (await widgetAgent(row.publicKey));
    if (!agent) return { error: "Agent not found." };
    let conversation = token ? await systemDb.conversation.findFirst({ where: { workspaceId: t.workspace.id, visitorTokenHash: sha256(token), isTest: true } }) : null;
    let nextToken = token;
    if (!conversation) ({ conversation, token: nextToken } = await openVisitorSession(agent, true));
    await receiveMessage(t.workspace.id, conversation.id, parsed.data);
    await replyToCustomer(t.workspace.id, conversation.id);
    const last = await systemDb.message.findFirst({ where: { conversationId: conversation.id, role: "AI" }, orderBy: { createdAt: "desc" } });
    const fresh = await systemDb.conversation.findUniqueOrThrow({ where: { id: conversation.id } });
    return { token: nextToken, status: fresh.status, messages: await visitorMessages(t.workspace.id, conversation.id), sources: (last?.sources ?? []) as { title: string }[], tools: (last?.tools ?? []) as { name: string }[], model: last?.model, latencyMs: last?.latencyMs };
  } catch (error) {
    if (error instanceof AppError) return { error: error.message };
    throw error;
  }
}

// ── Knowledge ─────────────────────────────────────────────
const category = z.enum(["general", "faq", "policies", "delivery", "payment", "pricing", "services", "booking", "contact", "support"]).default("general");

async function addSource(t: Parameters<Parameters<typeof tenantAction>[3]>[0], data: { type: "FILE" | "URL" | "FAQ" | "TEXT"; title: string; category: string; url?: string; content?: string; storageKey?: string; mimeType?: string; sizeBytes?: number }) {
  await assertWithinLimit(t.workspace.id, "sources", await t.db((db) => db.knowledgeSource.count()));
  const source = await t.db((db) => db.knowledgeSource.create({ data: { workspaceId: t.workspace.id, ...data } }));
  await enqueue("source.process", { sourceId: source.id }, { workspaceId: t.workspace.id });
}

export const addTextSource = tenantAction("knowledge.add_text", "MANAGER", z.object({ title: z.string().trim().min(2).max(200), category, content: z.string().trim().min(10, "Write at least a sentence").max(100_000) }), async (t, i) => {
  await addSource(t, { type: "TEXT", ...i });
  kick();
  refresh();
  return "Added. It will be searchable in a moment.";
});

export const addFaq = tenantAction("knowledge.add_faq", "MANAGER", z.object({ question: z.string().trim().min(5).max(300), answer: z.string().trim().min(2).max(5000) }), async (t, i) => {
  await addSource(t, { type: "FAQ", category: "faq", title: i.question, content: `Question: ${i.question}\nAnswer: ${i.answer}` });
  kick();
  refresh();
  return "FAQ added.";
});

export const addUrl = tenantAction("knowledge.add_url", "MANAGER", z.object({ url: z.url("Enter a full address, starting with https://").max(2000), category }), async (t, i) => {
  await addSource(t, { type: "URL", title: i.url, url: i.url, category: i.category });
  kick();
  refresh();
  return "Page added. We are reading it now.";
});

export const uploadFiles = tenantAction("knowledge.upload", "MANAGER", z.object({ category }).loose(), async (t, i, form) => {
  const files = form.getAll("files").filter((f): f is File => f instanceof File && f.size > 0);
  if (!files.length) throw new AppError("Choose at least one file.");
  if (files.length > 10) throw new AppError("Upload up to 10 files at a time.");
  for (const file of files) {
    const data = Buffer.from(await file.arrayBuffer());
    const kind = detectKind(data, file.name);
    const ext = kind === "text" ? path.extname(file.name).toLowerCase() : kind === "image" ? ".img" : `.${kind}`;
    const storageKey = `${t.workspace.id}/${randomUUID()}${ext}`;
    await storage.put(storageKey, data, MIME[kind]);
    try {
      await addSource(t, { type: "FILE", title: path.basename(file.name).slice(0, 200), category: i.category, storageKey, mimeType: MIME[kind], sizeBytes: data.length });
    } catch (error) {
      await storage.remove(storageKey);
      throw error;
    }
  }
  kick();
  refresh();
  return files.length === 1 ? "File uploaded. We are reading it now." : `${files.length} files uploaded. We are reading them now.`;
});

const sourceId = z.object({ id: z.string() });

export const updateSource = tenantAction("knowledge.update", "MANAGER", z.object({ id: z.string(), title: z.string().trim().min(2).max(300), category, content: z.string().trim().min(10).max(1_000_000) }), async (t, i) => {
  const s = await t.db((db) => db.knowledgeSource.findUnique({ where: { id: i.id } }));
  if (!s) throw new AppError("Source not found.", 404);
  if (s.type === "FILE" || s.type === "URL") throw new AppError("Edit the original file or page, then refresh this source.");
  await t.db((db) => db.knowledgeSource.update({ where: { id: s.id }, data: { title: i.title, category: i.category, content: i.content, flags: [], status: "PENDING" } }));
  await enqueue("source.process", { sourceId: s.id }, { workspaceId: t.workspace.id });
  kick();
  refresh();
  return "Saved.";
});

export const refreshSource = tenantAction("knowledge.refresh", "MANAGER", sourceId, async (t, i) => {
  // A refreshed page may have changed, so an earlier approval no longer counts.
  const r = await t.db((db) => db.knowledgeSource.updateMany({ where: { id: i.id }, data: { status: "PENDING", flags: [], error: null } }));
  if (!r.count) throw new AppError("Source not found.", 404);
  await enqueue("source.process", { sourceId: i.id }, { workspaceId: t.workspace.id });
  kick();
  refresh();
  return "Refreshing this source.";
});

export const approveSource = tenantAction("knowledge.approve", "MANAGER", sourceId, async (t, i) => {
  const s = await t.db((db) => db.knowledgeSource.findUnique({ where: { id: i.id } }));
  if (s?.status !== "NEEDS_REVIEW") throw new AppError("This source is not waiting for review.");
  await t.db((db) => db.knowledgeSource.update({ where: { id: s.id }, data: { flags: [...s.flags, "approved"], status: "PENDING" } }));
  await enqueue("source.process", { sourceId: s.id }, { workspaceId: t.workspace.id });
  kick();
  refresh();
  return "Approved.";
});

export const deleteSource = tenantAction("knowledge.delete", "MANAGER", sourceId, async (t, i) => {
  const s = await t.db((db) => db.knowledgeSource.findUnique({ where: { id: i.id } }));
  if (!s) throw new AppError("Source not found.", 404);
  await t.db((db) => db.knowledgeSource.delete({ where: { id: s.id } }));
  if (s.storageKey) await storage.remove(s.storageKey);
  refresh();
  return "Deleted. The AI no longer uses it.";
});

// ── Catalog ───────────────────────────────────────────────
const price = z.coerce.number().min(0).max(1e12).optional();
const stock = z.coerce.number().int().min(0).max(1e9).optional();

export const saveProduct = tenantAction(
  "catalog.save", "MANAGER",
  z.object({ id: z.string().optional(), kind: z.enum(["product", "service"]).default("product"), name: z.string().trim().min(2).max(200), sku: z.string().trim().max(60).optional(), category: text(80), description: text(3000), benefits: text(1000), price, stock, url: z.url().optional(), active: checkbox }),
  async (t, { id, price: major, ...i }) => {
    const currency = t.workspace.currency;
    const data = { ...i, sku: i.sku ?? null, url: i.url ?? null, stock: i.kind === "service" ? null : (i.stock ?? null), currency, priceMinor: major === undefined ? null : toMinor(major, currency) };
    if (id) {
      const r = await t.db((db) => db.product.updateMany({ where: { id }, data }));
      if (!r.count) throw new AppError("Item not found.", 404);
    } else await t.db((db) => db.product.create({ data: { ...data, workspaceId: t.workspace.id } }));
    refresh();
    return id ? "Saved." : "Added to your catalog.";
  },
);

export const deleteProduct = tenantAction("catalog.delete", "MANAGER", sourceId, async (t, i) => {
  await t.db((db) => db.product.deleteMany({ where: { id: i.id } }));
  refresh();
  return "Item deleted.";
});

export const importProducts = tenantAction("catalog.import", "MANAGER", z.object({}).loose(), async (t, _i, form) => {
  const { parseCsv } = await import("@/lib/csv");
  const file = form.get("file");
  if (!(file instanceof File) || !file.size) throw new AppError("Choose a CSV file.");
  if (file.size > 5 * 1024 * 1024) throw new AppError("The file can be at most 5 MB.");
  const rows = parseCsv(await file.text());
  const header = rows.shift()?.map((h) => h.trim().toLowerCase()) ?? [];
  if (!header.includes("name")) throw new AppError("The first row must contain column names, including “name”.");
  if (rows.length > 5000) throw new AppError("Import up to 5,000 rows at a time.");
  const get = (r: string[], k: string) => (header.includes(k) ? (r[header.indexOf(k)] ?? "").trim() : "");
  const num = (v: string, label: string, line: number) => {
    if (!v) return null;
    const n = Number(v.replace(/[,\s]/g, ""));
    if (!Number.isFinite(n) || n < 0) throw new AppError(`Row ${line}: "${v}" is not a valid ${label}. Nothing was imported.`);
    return n;
  };
  const data = rows.map((r, idx) => {
    const p = num(get(r, "price"), "price", idx + 2);
    const s = num(get(r, "stock"), "stock", idx + 2);
    const url = get(r, "url");
    return {
      workspaceId: t.workspace.id, name: get(r, "name").slice(0, 200), sku: get(r, "sku").slice(0, 60) || null, category: get(r, "category").slice(0, 80), description: get(r, "description").slice(0, 3000), benefits: get(r, "benefits").slice(0, 1000),
      kind: get(r, "kind").toLowerCase() === "service" ? "service" : "product", currency: t.workspace.currency, priceMinor: p === null ? null : toMinor(p, t.workspace.currency), stock: s === null ? null : Math.floor(s), url: z.url().safeParse(url).success ? url : null,
    };
  }).filter((d) => d.name);
  if (!data.length) throw new AppError("No items were found in the file.");
  const updated = await t.db(async (db) => {
    let n = 0;
    const fresh: typeof data = [];
    const known = new Map((await db.product.findMany({ where: { sku: { not: null } }, select: { id: true, sku: true } })).map((p) => [p.sku, p.id]));
    for (const d of data) {
      const id = d.sku ? known.get(d.sku) : undefined;
      if (id) {
        await db.product.update({ where: { id }, data: d });
        n++;
      } else fresh.push(d);
    }
    await db.product.createMany({ data: fresh });
    return n;
  });
  refresh();
  return `Imported ${data.length} items (${data.length - updated} new, ${updated} updated).`;
});
