import { cache } from "react";
import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import type { Role } from "@/generated/prisma/client";
import { getAuth } from "./auth";
import { systemDb, withTenant, type Tx } from "./db";
import { AppError } from "./errors";
import { getEntitlements } from "./plans";

const RANK: Record<Role, number> = { STAFF: 0, MANAGER: 1, ADMIN: 2, OWNER: 3 };
export const atLeast = (role: Role, min: Role) => RANK[role] >= RANK[min];

export const getUser = cache(async () => {
  const requestHeaders = await headers(); // first, so builds stop here instead of needing runtime settings
  const session = await getAuth().api.getSession({ headers: requestHeaders });
  if (!session) return null;
  // Read fresh so a suspension or role change applies at once, not when the session expires.
  const user = await systemDb.user.findUnique({ where: { id: session.user.id }, select: { id: true, name: true, email: true, isSuperAdmin: true, suspendedAt: true } });
  return user && !user.suspendedAt ? user : null;
});

export async function requireUser() {
  return (await getUser()) ?? redirect("/login");
}

/** Resolves the workspace in the URL for the signed-in member. Non-members get a 404, not a hint. */
export const getTenant = cache(async (slug: string) => {
  const user = await requireUser();
  const membership = await systemDb.membership.findFirst({ where: { userId: user.id, workspace: { slug } }, include: { workspace: true } });
  if (!membership) notFound();
  const { workspace, role } = membership;
  return {
    user, workspace, role,
    can: (min: Role) => atLeast(role, min),
    db: <T>(fn: (db: Tx) => Promise<T>) => withTenant(workspace.id, fn),
    entitlements: await getEntitlements(workspace.id),
  };
});
export type Tenant = Awaited<ReturnType<typeof getTenant>>;

export async function requireRole(slug: string, min: Role) {
  const tenant = await getTenant(slug);
  if (tenant.workspace.status === "SUSPENDED") throw new AppError("This workspace is suspended. Contact support.", 403);
  if (!tenant.can(min)) throw new AppError(`Only ${min.toLowerCase()}s and above can do this.`, 403);
  return tenant;
}

export async function requireSuperAdmin() {
  const user = await requireUser();
  if (!user.isSuperAdmin) notFound();
  return user;
}
