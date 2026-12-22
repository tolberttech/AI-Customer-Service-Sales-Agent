import type { Prisma } from "@/generated/prisma/client";
import { parseMetaWebhook } from "@/server/channels";
import { hmac, safeEqual } from "@/server/crypto";
import { systemDb } from "@/server/db";
import { env } from "@/server/env";
import { kick } from "@/server/jobs/kick";
import { enqueue } from "@/server/jobs/queue";

/** Meta's subscription handshake. */
export async function GET(request: Request) {
  const q = new URL(request.url).searchParams;
  if (q.get("hub.mode") === "subscribe" && safeEqual(q.get("hub.verify_token"), env.META_VERIFY_TOKEN)) {
    return new Response(q.get("hub.challenge") ?? "", { headers: { "content-type": "text/plain" } });
  }
  return new Response("Forbidden", { status: 403 });
}

/** WhatsApp, Messenger and Instagram events. Verified, queued, and acknowledged fast. */
export async function POST(request: Request) {
  const raw = await request.text();
  if (!env.META_APP_SECRET || !safeEqual(request.headers.get("x-hub-signature-256"), `sha256=${hmac("sha256", env.META_APP_SECRET, raw)}`)) {
    return new Response("Invalid signature", { status: 401 });
  }
  let queued = false;
  for (const event of parseMetaWebhook(JSON.parse(raw))) {
    const channel = await systemDb.channel.findUnique({ where: { type_externalId: { type: event.type, externalId: event.externalId } } });
    if (!channel) continue;
    if (event.message) {
      await enqueue("channel.inbound", { channelId: channel.id, event: event.message as unknown as Prisma.InputJsonValue }, { workspaceId: channel.workspaceId, uniqueKey: `in:${channel.id}:${event.message.externalId}` });
      queued = true;
    } else if (event.status && ["delivered", "read", "failed"].includes(event.status.status)) {
      const { id, status, error } = event.status;
      // Receipts can arrive out of order; never move "read" back to "delivered".
      await systemDb.message.updateMany({ where: { workspaceId: channel.workspaceId, externalId: id, ...(status === "delivered" ? { delivery: "sent" } : {}) }, data: { delivery: status, deliveryError: error } });
    }
  }
  if (queued) kick();
  return new Response("OK");
}
