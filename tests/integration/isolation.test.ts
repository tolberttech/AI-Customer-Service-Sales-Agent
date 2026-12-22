import { beforeAll, expect, it } from "vitest";
import { systemDb, withTenant } from "@/server/db";
import { searchKnowledge } from "@/server/knowledge/search";
import { processSource } from "@/server/knowledge/ingest";
import { chat, makeWorkspace } from "./helpers";

let a: Awaited<ReturnType<typeof makeWorkspace>>, b: typeof a, chatB: Awaited<ReturnType<typeof chat>>;
beforeAll(async () => {
  [a, b] = [await makeWorkspace(), await makeWorkspace()];
  chatB = await chat(b.agent.publicKey);
  await chatB.say("Private question, my email is secret@example.test");
  for (const w of [a, b]) {
    const s = await systemDb.knowledgeSource.create({ data: { workspaceId: w.ws.id, type: "TEXT", title: "Warranty", content: `The warranty code is ${w.ws.slug}.` } });
    await processSource(s.id);
  }
});

const TABLES = ["Membership", "Invitation", "Agent", "KnowledgeSource", "KnowledgeChunk", "Product", "Channel", "Contact", "ContactIdentity", "Conversation", "Message", "Note", "Lead", "LeadEvent", "FollowUp", "Quotation", "Order", "Booking", "Automation", "AutomationRun", "Notification", "Insight", "SupportTicket", "Subscription", "Invoice", "UsageCounter", "AiCall", "AuditLog"];

it("the database hides other workspaces' rows even from unfiltered queries", async () => {
  await withTenant(a.ws.id, async (db) => {
    for (const table of TABLES) {
      const [{ n }] = await db.$queryRawUnsafe<{ n: number }[]>(`SELECT count(*)::int AS n FROM "${table}" WHERE "workspaceId" <> '${a.ws.id}'`);
      expect(n, table).toBe(0);
    }
    expect(await db.conversation.findUnique({ where: { id: chatB.id } })).toBeNull();
    expect((await db.workspace.findMany({ select: { id: true } })).map((w) => w.id)).toEqual([a.ws.id]);
    expect((await db.user.findMany({ select: { id: true } })).map((u) => u.id)).toEqual([a.user.id]);
  });
});

it("every table that belongs to a workspace has row-level security", async () => {
  const rows = await systemDb.$queryRaw<{ name: string }[]>`
    SELECT c.relname AS name FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace JOIN pg_attribute t ON t.attrelid = c.oid
    WHERE n.nspname = 'public' AND c.relkind = 'r' AND t.attname = 'workspaceId' AND NOT c.relrowsecurity`;
  // These are platform tables the tenant role has no grant on at all.
  for (const { name } of rows) await expect(withTenant(a.ws.id, (db) => db.$queryRawUnsafe(`SELECT 1 FROM "${name}"`)), name).rejects.toThrow(/permission denied/);
});

it("writes cannot cross into another workspace", async () => {
  const lead = { title: "x", currency: "GHS", contactId: chatB.contactId };
  await expect(withTenant(a.ws.id, (db) => db.lead.create({ data: { ...lead, workspaceId: b.ws.id } }))).rejects.toThrow(/row-level security/);
  expect((await withTenant(a.ws.id, (db) => db.message.updateMany({ data: { content: "hacked" }, where: { conversationId: chatB.id } }))).count).toBe(0);
  expect((await withTenant(a.ws.id, (db) => db.contact.deleteMany({ where: { id: chatB.contactId } }))).count).toBe(0);
});

it("tenant code cannot change billing, usage, credentials, status or the audit trail", async () => {
  const forbidden = [
    `UPDATE "Subscription" SET "planCode" = 'enterprise'`, `UPDATE "UsageCounter" SET "conversations" = 0`, `UPDATE "Workspace" SET "status" = 'ACTIVE'`,
    `DELETE FROM "AuditLog"`, `SELECT * FROM "Account"`, `SELECT * FROM "Session"`, `SELECT "isSuperAdmin" FROM "User"`, `UPDATE "User" SET "isSuperAdmin" = true`, `SELECT * FROM "Job"`,
  ];
  for (const sql of forbidden) await expect(withTenant(a.ws.id, (db) => db.$executeRawUnsafe(sql)), sql).rejects.toThrow(/permission denied/);
});

it("retrieval only returns the workspace's own knowledge", async () => {
  const hits = await searchKnowledge(a.ws.id, "what is the warranty code?");
  expect(hits.map((h) => h.content)).toEqual([`The warranty code is ${a.ws.slug}.`]);
});

it("without a workspace set, the tenant role sees nothing", async () => {
  expect(await withTenant("", (db) => db.conversation.count())).toBe(0);
});
