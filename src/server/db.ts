import { PrismaPg } from "@prisma/adapter-pg";
import { Prisma, PrismaClient } from "@/generated/prisma/client";
import { env } from "./env";

const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

function create() {
  return new PrismaClient({ adapter: new PrismaPg({ connectionString: env.DATABASE_URL, max: 10 }) });
}

/**
 * Platform-level client. It bypasses row-level security, so use it only for code that is not acting
 * on behalf of one tenant (auth, billing, webhooks, job runner, super-admin), and always filter by
 * workspaceId explicitly. Everything tenant-facing goes through `withTenant`.
 */
export const systemDb: PrismaClient = new Proxy({} as PrismaClient, {
  get(_, key) {
    const client = (globalForPrisma.prisma ??= create());
    const value = client[key as keyof PrismaClient];
    return typeof value === "function" ? (value as (...a: unknown[]) => unknown).bind(client) : value;
  },
});

export type Tx = Prisma.TransactionClient;

/** Runs `fn` as the restricted database role, able to see exactly one workspace. */
export function withTenant<T>(workspaceId: string, fn: (db: Tx) => Promise<T>): Promise<T> {
  return systemDb.$transaction(
    async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.workspace_id', ${workspaceId}, true)`;
      await tx.$executeRawUnsafe("SET LOCAL ROLE asa_tenant");
      return fn(tx);
    },
    { timeout: 20_000, maxWait: 10_000 },
  );
}

export { Prisma };
