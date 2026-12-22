import type { Job } from "@/generated/prisma/client";
import { analyseConversation } from "../ai/insights";
import { executeRun } from "../automation-runner";
import { emit, notify } from "../automations";
import { runBillingCycle } from "../billing/service";
import type { InboundMessage } from "../channels";
import { handleInbound, replyToCustomer, sendAutomatedMessage } from "../conversations";
import { systemDb } from "../db";
import { reportError } from "../errors";
import { processSource } from "../knowledge/ingest";
import { mailConfigured, sendMail } from "../mail";
import { enqueue, type JobPayloads, type JobType } from "./queue";

const handlers: { [T in JobType]: (payload: JobPayloads[T], job: Job) => Promise<void> } = {
  "source.process": ({ sourceId }) => processSource(sourceId),
  "message.reply": ({ conversationId }, job) => replyToCustomer(job.workspaceId!, conversationId),
  "conversation.analyse": ({ conversationId }) => analyseConversation(conversationId),
  "automation.run": ({ runId }) => executeRun(runId),
  "followup.send": ({ followUpId }) => sendFollowUp(followUpId),
  "channel.inbound": ({ channelId, event }) => handleInbound(channelId, event as unknown as InboundMessage),
  "maintenance.hourly": () => maintenance(),
};

async function sendFollowUp(id: string) {
  const f = await systemDb.followUp.findUnique({ where: { id }, include: { lead: true } });
  if (!f || f.doneAt || f.error) return;
  if (!f.message) return notify(f.workspaceId, `Reminder: ${f.title}`, "", f.leadId ? `leads/${f.leadId}` : `customers/${f.contactId}`, f.assigneeId);

  const contact = await systemDb.contact.findUniqueOrThrow({ where: { id: f.contactId } });
  let error: string | null = null;
  if (!contact.marketingConsent) error = "The customer has not agreed to follow-ups.";
  else {
    const conversation = f.conversationId ? await systemDb.conversation.findUnique({ where: { id: f.conversationId } }) : null;
    // A visitor is unlikely to still have the website open, so prefer email there.
    if ((!conversation || conversation.channelType === "WEB") && contact.email && mailConfigured()) {
      const ws = await systemDb.workspace.findUniqueOrThrow({ where: { id: f.workspaceId } });
      await sendMail({ to: contact.email, subject: `A message from ${ws.name}`, text: `${f.message}\n\nYou asked ${ws.name} to follow up. Reply to this email to stop these messages.`, replyTo: ws.email ?? undefined });
    } else if (conversation) error = await sendAutomatedMessage(f.workspaceId, conversation.id, f.message);
    else error = "There is no channel to reach this customer on.";
  }
  await systemDb.followUp.update({ where: { id }, data: error ? { error } : { doneAt: new Date() } });
  if (error) await notify(f.workspaceId, "A follow-up was not sent", error, `customers/${f.contactId}`);
}

async function maintenance() {
  await runBillingCycle();
  const now = Date.now();

  // Give conversations back to the AI where the workspace has set a handover timeout.
  const idle = await systemDb.workspace.findMany({ where: { humanIdleReturn: { gt: 0 } }, select: { id: true, humanIdleReturn: true } });
  for (const w of idle) {
    const returned = await systemDb.conversation.updateManyAndReturn({
      where: { workspaceId: w.id, status: "HUMAN", lastStaffAt: { lt: new Date(now - w.humanIdleReturn * 60_000) } },
      data: { status: "AI", assigneeId: null, unansweredCount: 0 }, select: { id: true },
    });
    for (const c of returned) await enqueue("message.reply", { conversationId: c.id }, { workspaceId: w.id });
  }

  const quiet = await systemDb.conversation.findMany({
    where: { isTest: false, status: "AI", lastCustomerAt: { lt: new Date(now - 24 * 36e5), gt: new Date(now - 48 * 36e5) } }, take: 1000,
  });
  for (const c of quiet) {
    const lead = await systemDb.lead.findFirst({ where: { workspaceId: c.workspaceId, conversationId: c.id } });
    await emit(c.workspaceId, "conversation.idle", `idle:${c.id}:${c.lastCustomerAt!.getTime()}`, {
      conversationId: c.id, contactId: c.contactId, leadId: lead?.id,
      facts: { channel: c.channelType.toLowerCase(), topic: c.topic ?? "", ...(lead ? { stage: lead.stage, score: lead.score } : {}) },
    });
  }

  // Data retention: each workspace chooses how long conversations are kept.
  await systemDb.$executeRaw`
    DELETE FROM "Conversation" c USING "Workspace" w
    WHERE w."id" = c."workspaceId" AND w."retentionDays" > 0 AND c."lastMessageAt" < now() - make_interval(days => w."retentionDays")`;
  await systemDb.conversation.deleteMany({ where: { isTest: true, lastMessageAt: { lt: new Date(now - 7 * 864e5) } } });
  await systemDb.job.deleteMany({ where: { status: "done", createdAt: { lt: new Date(now - 7 * 864e5) } } });
  await systemDb.webhookEvent.deleteMany({ where: { receivedAt: { lt: new Date(now - 90 * 864e5) } } });
  await systemDb.rateLimit.deleteMany({ where: { resetAt: { lt: new Date(now - 864e5) } } });
  await systemDb.systemError.deleteMany({ where: { createdAt: { lt: new Date(now - 90 * 864e5) } } });
}

/** Claims up to `limit` due jobs. SKIP LOCKED lets any number of workers run side by side. */
export async function runDueJobs(limit = 10): Promise<number> {
  const jobs = await systemDb.$queryRaw<Job[]>`
    UPDATE "Job" SET "status" = 'running', "lockedAt" = now(), "attempts" = "attempts" + 1
    WHERE "id" IN (
      SELECT "id" FROM "Job"
      WHERE ("status" = 'queued' AND "runAt" <= now()) OR ("status" = 'running' AND "lockedAt" < now() - interval '10 minutes')
      ORDER BY "runAt" LIMIT ${limit} FOR UPDATE SKIP LOCKED)
    RETURNING *`;
  await Promise.all(
    jobs.map(async (job) => {
      try {
        await (handlers[job.type as JobType] as (p: unknown, j: Job) => Promise<void>)(job.payload, job);
        await systemDb.job.update({ where: { id: job.id }, data: { status: "done", lockedAt: null } });
      } catch (error) {
        const dead = job.attempts >= job.maxAttempts;
        await reportError(`job.${job.type}`, error, job.workspaceId);
        await systemDb.job.update({
          where: { id: job.id },
          data: { status: dead ? "dead" : "queued", lockedAt: null, lastError: (error as Error).message.slice(0, 1000), runAt: new Date(Date.now() + 2 ** job.attempts * 15_000) },
        });
      }
    }),
  );
  return jobs.length;
}

export async function tick(maxMs = 50_000) {
  const end = Date.now() + maxMs;
  const hour = new Date().toISOString().slice(0, 13);
  await enqueue("maintenance.hourly", {}, { uniqueKey: `maintenance:${hour}` });
  let total = 0;
  while (Date.now() < end) {
    const n = await runDueJobs();
    total += n;
    if (!n) break;
  }
  return total;
}
