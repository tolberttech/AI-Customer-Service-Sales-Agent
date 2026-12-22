import { z } from "zod";
import { channelSecrets } from "@/server/channels";
import { hmac, safeEqual } from "@/server/crypto";
import { systemDb } from "@/server/db";
import { kick } from "@/server/jobs/kick";
import { enqueue } from "@/server/jobs/queue";

const Body = z.object({
  messageId: z.string().min(1).max(500), from: z.email(), name: z.string().max(200).optional(), subject: z.string().max(500).optional(), text: z.string().min(1).max(50_000),
});

/**
 * Inbound email in a provider-neutral shape. Point your mail provider's inbound parsing at a small
 * relay that signs the raw JSON body: X-Signature: hex(HMAC-SHA256(secret, body)).
 */
export async function POST(request: Request, { params }: { params: Promise<{ channelId: string }> }) {
  const { channelId } = await params;
  const raw = await request.text();
  const channel = await systemDb.channel.findFirst({ where: { id: channelId, type: "EMAIL" } });
  if (!channel || !safeEqual(request.headers.get("x-signature"), hmac("sha256", channelSecrets(channel).webhookSecret, raw))) {
    return new Response("Unauthorized", { status: 401 });
  }
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return new Response("Invalid JSON", { status: 400 });
  }
  const parsed = Body.safeParse(json);
  if (!parsed.success) return Response.json({ error: z.prettifyError(parsed.error) }, { status: 400 });
  const m = parsed.data;
  // Answering our own address would loop forever.
  if (m.from.toLowerCase() === channel.externalId.toLowerCase()) return new Response("Ignored");
  const body = m.text.split(/\n(?:On .{5,200}wrote:|-{2,}\s*Original Message)/)[0].trim();
  const event = { externalId: m.messageId, from: m.from.toLowerCase(), name: m.name, text: m.subject ? `Subject: ${m.subject}\n${body}` : body };
  await enqueue("channel.inbound", { channelId, event }, { workspaceId: channel.workspaceId, uniqueKey: `in:${channelId}:${m.messageId}` });
  kick();
  return new Response("OK");
}
