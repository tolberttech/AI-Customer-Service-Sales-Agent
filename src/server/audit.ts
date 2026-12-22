import type { Prisma } from "@/generated/prisma/client";
import { systemDb } from "./db";

export async function audit(entry: {
  workspaceId?: string | null;
  actorId?: string | null;
  actorLabel?: string;
  action: string;
  target?: string;
  meta?: Prisma.InputJsonValue;
}) {
  await systemDb.auditLog.create({ data: { ...entry, meta: entry.meta ?? {} } });
}
