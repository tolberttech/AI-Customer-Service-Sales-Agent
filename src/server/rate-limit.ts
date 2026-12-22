import { systemDb } from "./db";
import { AppError } from "./errors";

/** Fixed-window limiter shared by every server instance through Postgres. */
export async function rateLimit(key: string, max: number, windowSeconds: number) {
  const rows = await systemDb.$queryRaw<{ count: number }[]>`
    INSERT INTO "RateLimit" ("key", "count", "resetAt")
    VALUES (${key}, 1, now() + make_interval(secs => ${windowSeconds}))
    ON CONFLICT ("key") DO UPDATE SET
      "count" = CASE WHEN "RateLimit"."resetAt" < now() THEN 1 ELSE "RateLimit"."count" + 1 END,
      "resetAt" = CASE WHEN "RateLimit"."resetAt" < now() THEN now() + make_interval(secs => ${windowSeconds}) ELSE "RateLimit"."resetAt" END
    RETURNING "count"`;
  if (rows[0].count > max) throw new AppError("Too many requests. Please wait a moment and try again.", 429);
}

/** The first X-Forwarded-For entry is written by the client, so use the one our own proxy added. */
export function clientIp(headers: Headers) {
  return headers.get("x-real-ip") ?? headers.get("x-forwarded-for")?.split(",").at(-1)?.trim() ?? "unknown";
}
