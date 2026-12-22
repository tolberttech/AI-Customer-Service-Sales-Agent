import type { Prisma } from "@/generated/prisma/client";
import { systemDb } from "../db";

export interface JobPayloads {
  "source.process": { sourceId: string };
  "message.reply": { conversationId: string };
  "conversation.analyse": { conversationId: string };
  "automation.run": { runId: string };
  "followup.send": { followUpId: string };
  "channel.inbound": { channelId: string; event: Prisma.InputJsonValue };
  "maintenance.hourly": Record<string, never>;
}
export type JobType = keyof JobPayloads;

/** uniqueKey makes enqueueing idempotent: a second job with the same key is ignored. */
export async function enqueue<T extends JobType>(
  type: T,
  payload: JobPayloads[T],
  opts: { workspaceId?: string; runAt?: Date; uniqueKey?: string } = {},
) {
  await systemDb.job.createMany({
    data: [{ type, payload: payload as Prisma.InputJsonValue, workspaceId: opts.workspaceId, runAt: opts.runAt, uniqueKey: opts.uniqueKey }],
    skipDuplicates: true,
  });
}
