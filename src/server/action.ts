import { unstable_rethrow } from "next/navigation";
import { z } from "zod";
import type { Prisma, Role } from "@/generated/prisma/client";
import { audit } from "./audit";
import { AppError, reportError } from "./errors";
import { getUser, requireRole, requireSuperAdmin, type Tenant } from "./tenant";

export interface ActionState {
  ok?: boolean;
  message?: string;
  error?: string;
  /** Changes on every submission so the client can react to repeats. */
  at?: number;
  data?: Record<string, string>;
}
type Result = void | string | { message?: string; data?: Record<string, string> };

/** Repeated names become arrays only for keys ending in "[]". Empty strings are dropped so optional() works. */
export function formToObject(form: FormData): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of form.entries()) {
    if (key.startsWith("$ACTION")) continue;
    if (key.endsWith("[]")) ((out[key.slice(0, -2)] ??= []) as unknown[]).push(value);
    else if (value !== "") out[key] = value;
  }
  return out;
}

async function guard(source: string, run: () => Promise<Result>, workspaceId?: string): Promise<ActionState> {
  try {
    const r = await run();
    return { ok: true, at: Date.now(), ...(typeof r === "string" ? { message: r } : (r ?? {})) };
  } catch (error) {
    unstable_rethrow(error);
    if (error instanceof z.ZodError) {
      const i = error.issues[0];
      return { error: `${i.path.length ? `${String(i.path[0])}: ` : ""}${i.message}`, at: Date.now() };
    }
    if (error instanceof AppError) return { error: error.message, at: Date.now() };
    await reportError(source, error, workspaceId);
    return { error: "Something went wrong on our side. Please try again.", at: Date.now() };
  }
}

/**
 * Wraps every tenant mutation: session, membership, role, suspension, input validation, audit entry.
 * The form must carry the workspace slug in a hidden `workspace` field.
 */
export function tenantAction<S extends z.ZodObject>(
  name: string,
  role: Role,
  schema: S,
  run: (t: Tenant, input: z.output<S>, form: FormData) => Promise<Result>,
  o: { audit?: boolean } = {},
) {
  return async (_prev: ActionState, form: FormData): Promise<ActionState> =>
    guard(name, async () => {
      const tenant = await requireRole(String(form.get("workspace") ?? ""), role);
      const input = schema.parse(formToObject(form)) as z.output<S>;
      const result = await run(tenant, input, form);
      if (o.audit !== false) {
        const id = (input as Record<string, unknown>).id;
        await audit({ workspaceId: tenant.workspace.id, actorId: tenant.user.id, actorLabel: tenant.user.name, action: name, target: typeof id === "string" ? id : undefined });
      }
      return result;
    });
}

export function adminAction<S extends z.ZodObject>(name: string, schema: S, run: (admin: { id: string; name: string }, input: z.output<S>) => Promise<Result>) {
  return async (_prev: ActionState, form: FormData): Promise<ActionState> =>
    guard(name, async () => {
      const admin = await requireSuperAdmin();
      const input = schema.parse(formToObject(form)) as z.output<S>;
      const result = await run(admin, input);
      await audit({ actorId: admin.id, actorLabel: `${admin.name} (platform)`, action: name, meta: JSON.parse(JSON.stringify(input)) as Prisma.InputJsonValue });
      return result;
    });
}

export function userAction<S extends z.ZodObject>(name: string, schema: S, run: (user: NonNullable<Awaited<ReturnType<typeof getUser>>>, input: z.output<S>) => Promise<Result>) {
  return async (_prev: ActionState, form: FormData): Promise<ActionState> =>
    guard(name, async () => {
      const user = await getUser();
      if (!user) throw new AppError("Please sign in again.", 401);
      return run(user, schema.parse(formToObject(form)) as z.output<S>);
    });
}

export const checkbox = z.literal("on").optional().transform((v) => v === "on");
export const text = (max: number) => z.string().trim().max(max).default("");
