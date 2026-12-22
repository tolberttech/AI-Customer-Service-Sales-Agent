import { channelSecrets } from "@/server/channels";
import { safeEqual } from "@/server/crypto";
import { systemDb } from "@/server/db";
import { kick } from "@/server/jobs/kick";
import { enqueue } from "@/server/jobs/queue";

interface Update {
  update_id: number;
  message?: { message_id: number; text?: string; caption?: string; chat: { id: number; type: string }; from?: { first_name?: string; last_name?: string } };
}

export async function POST(request: Request, { params }: { params: Promise<{ channelId: string }> }) {
  const { channelId } = await params;
  const channel = await systemDb.channel.findFirst({ where: { id: channelId, type: "TELEGRAM" } });
  if (!channel || !safeEqual(request.headers.get("x-telegram-bot-api-secret-token"), channelSecrets(channel).webhookSecret)) {
    return new Response("Unauthorized", { status: 401 });
  }
  const { message, update_id } = (await request.json()) as Update;
  if (message?.chat.type === "private") {
    const event = {
      externalId: String(message.message_id), from: String(message.chat.id),
      name: [message.from?.first_name, message.from?.last_name].filter(Boolean).join(" "),
      text: message.text ?? message.caption ?? "[The customer sent an attachment]",
    };
    await enqueue("channel.inbound", { channelId, event }, { workspaceId: channel.workspaceId, uniqueKey: `in:${channelId}:${update_id}` });
    kick();
  }
  return new Response("OK");
}
