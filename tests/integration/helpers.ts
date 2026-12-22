import { randomUUID } from "node:crypto";
import { systemDb } from "@/server/db";
import { openVisitorSession, widgetAgent } from "@/server/widget";
import { receiveMessage, replyToCustomer } from "@/server/conversations";
import { runDueJobs } from "@/server/jobs/runner";
import { seed } from "../../prisma/seed";

export async function makeWorkspace(plan = "growth", over: Record<string, unknown> = {}) {
  await seed();
  const id = randomUUID().slice(0, 8);
  const user = await systemDb.user.create({ data: { id: `u-${id}`, name: `Owner ${id}`, email: `owner-${id}@example.test`, emailVerified: true } });
  const ws = await systemDb.workspace.create({
    data: {
      slug: `shop-${id}`, name: `Shop ${id}`, country: "GH", currency: "GHS", timezone: "Africa/Accra", ...over,
      memberships: { create: { userId: user.id, role: "OWNER" } },
      subscription: { create: { planCode: plan, status: "ACTIVE", ...(plan === "free" ? {} : { periodEnd: new Date(Date.now() + 20 * 864e5) }) } },
      agents: { create: { publicKey: `key-${id}`, name: "Ama", escalation: { keywords: ["lawyer"], maxUnanswered: 2, onComplaint: true } } },
    },
    include: { agents: true },
  });
  return { ws, user, agent: ws.agents[0] };
}

export async function chat(publicKey: string) {
  const agent = (await widgetAgent(publicKey))!;
  const { conversation, token } = await openVisitorSession(agent);
  const id = conversation.id;
  return {
    id, token, contactId: conversation.contactId,
    async say(text: string) {
      await receiveMessage(agent.workspaceId, id, text, randomUUID());
      await replyToCustomer(agent.workspaceId, id);
      return (await systemDb.message.findFirst({ where: { conversationId: id, role: { not: "SYSTEM" } }, orderBy: [{ createdAt: "desc" }, { id: "desc" }] }))!;
    },
    get: () => systemDb.conversation.findUniqueOrThrow({ where: { id } }),
    messages: () => systemDb.message.findMany({ where: { conversationId: id }, orderBy: { createdAt: "asc" } }),
  };
}

/** Runs this workspace's queued jobs now, including delayed ones. */
export async function drain(workspaceId: string) {
  for (let i = 0; i < 10; i++) {
    const due = await systemDb.job.updateMany({ where: { workspaceId, status: "queued" }, data: { runAt: new Date(0) } });
    if (!due.count) return;
    await runDueJobs(50);
  }
}
