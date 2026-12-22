import { safeEqual } from "@/server/crypto";
import { env } from "@/server/env";
import { tick } from "@/server/jobs/runner";

export const maxDuration = 60;
export async function GET(request: Request) {
  if (!env.CRON_SECRET || !safeEqual(request.headers.get("authorization"), `Bearer ${env.CRON_SECRET}`)) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }
  return Response.json({ processed: await tick(45_000) });
}
