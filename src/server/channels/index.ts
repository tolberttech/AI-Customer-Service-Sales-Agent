import type { Channel, ChannelType } from "@/generated/prisma/client";
import { decryptJson } from "../crypto";
import { systemDb } from "../db";
import { env } from "../env";
import { sendMail } from "../mail";

export interface InboundMessage {
  externalId: string;
  from: string;
  name?: string;
  text: string;
  subject?: string;
}

export interface ChannelField {
  key: string;
  label: string;
  secret?: boolean;
  help?: string;
}
interface ChannelSpec {
  label: string;
  feature: "whatsapp" | "channels";
  /** The value inbound events use to identify this connection. */
  idField: ChannelField;
  fields: ChannelField[];
  maxLength: number;
  /** Hours after the customer's last message in which free-form replies are allowed. */
  windowHours?: number;
}
type Secrets = Record<string, string>;

export const CHANNELS: Record<Exclude<ChannelType, "WEB">, ChannelSpec> = {
  WHATSAPP: {
    label: "WhatsApp Business", feature: "whatsapp", maxLength: 4096, windowHours: 24,
    idField: { key: "phoneNumberId", label: "Phone number ID", help: "Meta App Dashboard → WhatsApp → API setup" },
    fields: [
      { key: "accessToken", label: "Permanent access token", secret: true, help: "System user token with whatsapp_business_messaging" },
      { key: "followUpTemplate", label: "Approved follow-up template name (optional)", help: "Used after 24 hours. Its body must have one variable." },
      { key: "templateLanguage", label: "Template language code (optional)", help: "For example en or en_US" },
    ],
  },
  MESSENGER: {
    label: "Facebook Messenger", feature: "channels", maxLength: 2000, windowHours: 24,
    idField: { key: "pageId", label: "Page ID" },
    fields: [{ key: "accessToken", label: "Page access token", secret: true }],
  },
  INSTAGRAM: {
    label: "Instagram", feature: "channels", maxLength: 1000, windowHours: 24,
    idField: { key: "accountId", label: "Instagram professional account ID" },
    fields: [{ key: "accessToken", label: "Access token", secret: true }],
  },
  TELEGRAM: {
    label: "Telegram", feature: "channels", maxLength: 4096,
    idField: { key: "botUsername", label: "Bot username", help: "Without the @" },
    fields: [{ key: "botToken", label: "Bot token", secret: true, help: "From @BotFather" }],
  },
  EMAIL: {
    label: "Email support", feature: "channels", maxLength: 20_000,
    idField: { key: "address", label: "Support email address" },
    fields: [],
  },
};

export const channelSecrets = (c: Channel) => decryptJson<Secrets>(c.secretsEnc);

async function post(url: string, body: unknown, token?: string) {
  const res = await fetch(url, {
    method: "POST", signal: AbortSignal.timeout(20_000),
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  });
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    const e = data.error as { message?: string; code?: number } | undefined;
    throw new Error(e?.message ? `${e.message} (code ${e.code})` : ((data.description as string) ?? `HTTP ${res.status}`));
  }
  return data;
}
const graph = (path: string) => `https://graph.facebook.com/${env.META_GRAPH_VERSION}/${path}`;

export class WindowClosedError extends Error {
  constructor() {
    super("The 24-hour reply window has closed. Only an approved template can be sent until the customer writes again.");
  }
}

/** Sends through the platform's official API and returns its message id. */
export async function deliver(channel: Channel, to: string, text: string, o: { lastCustomerAt: Date | null; replyTo?: string }): Promise<string | undefined> {
  const spec = CHANNELS[channel.type as Exclude<ChannelType, "WEB">];
  const secrets = channelSecrets(channel);
  const body = text.slice(0, spec.maxLength);
  const inWindow = !spec.windowHours || (!!o.lastCustomerAt && Date.now() - o.lastCustomerAt.getTime() < spec.windowHours * 36e5 - 60_000);

  if (channel.type === "WHATSAPP") {
    if (!inWindow && !secrets.followUpTemplate) throw new WindowClosedError();
    const message = inWindow
      ? { type: "text", text: { body } }
      : {
          type: "template",
          template: {
            name: secrets.followUpTemplate, language: { code: secrets.templateLanguage || "en" },
            // Template variables may not contain line breaks.
            components: [{ type: "body", parameters: [{ type: "text", text: body.replace(/\s+/g, " ").slice(0, 900) }] }],
          },
        };
    const r = await post(graph(`${channel.externalId}/messages`), { messaging_product: "whatsapp", recipient_type: "individual", to, ...message }, secrets.accessToken);
    return (r.messages as { id: string }[] | undefined)?.[0]?.id;
  }
  if (!inWindow) throw new WindowClosedError();
  if (channel.type === "MESSENGER") {
    const r = await post(graph(`${channel.externalId}/messages`), { recipient: { id: to }, messaging_type: "RESPONSE", message: { text: body } }, secrets.accessToken);
    return r.message_id as string;
  }
  if (channel.type === "INSTAGRAM") {
    const r = await post(`https://graph.instagram.com/${env.META_GRAPH_VERSION}/${channel.externalId}/messages`, { recipient: { id: to }, message: { text: body } }, secrets.accessToken);
    return r.message_id as string;
  }
  if (channel.type === "TELEGRAM") {
    const r = await post(`https://api.telegram.org/bot${secrets.botToken}/sendMessage`, { chat_id: to, text: body });
    return String((r.result as { message_id: number }).message_id);
  }
  await sendMail({ to, subject: "Re: your message", text: body, replyTo: channel.externalId, inReplyTo: o.replyTo });
  return undefined;
}

export async function registerTelegramWebhook(channelId: string, botToken: string, secret: string) {
  await post(`https://api.telegram.org/bot${botToken}/setWebhook`, { url: `${env.APP_URL}/api/webhooks/telegram/${channelId}`, secret_token: secret, allowed_updates: ["message"] });
}

type Json = Record<string, unknown>;
const list = (v: unknown): Json[] => (Array.isArray(v) ? (v as Json[]) : []);

export interface MetaEvent {
  type: ChannelType;
  externalId: string;
  message?: InboundMessage;
  status?: { id: string; status: string; error?: string };
}

/** Normalises WhatsApp, Messenger and Instagram webhook bodies into one shape. */
export function parseMetaWebhook(body: Json): MetaEvent[] {
  const events: MetaEvent[] = [];
  for (const entry of list(body.entry)) {
    if (body.object === "whatsapp_business_account") {
      for (const change of list(entry.changes)) {
        const v = (change.value ?? {}) as Json;
        const externalId = String((v.metadata as Json | undefined)?.phone_number_id ?? "");
        const names = new Map(list(v.contacts).map((c) => [String(c.wa_id), String((c.profile as Json)?.name ?? "")]));
        for (const m of list(v.messages)) {
          events.push({ type: "WHATSAPP", externalId, message: { externalId: String(m.id), from: String(m.from), name: names.get(String(m.from)), text: whatsappText(m) } });
        }
        for (const s of list(v.statuses)) {
          events.push({ type: "WHATSAPP", externalId, status: { id: String(s.id), status: String(s.status), error: list(s.errors)[0]?.title as string | undefined } });
        }
      }
    } else if (body.object === "page" || body.object === "instagram") {
      for (const m of list(entry.messaging)) {
        const msg = m.message as Json | undefined;
        if (!msg || msg.is_echo) continue;
        events.push({
          type: body.object === "page" ? "MESSENGER" : "INSTAGRAM", externalId: String(entry.id),
          message: { externalId: String(msg.mid), from: String((m.sender as Json).id), text: String(msg.text ?? "[The customer sent an attachment]") },
        });
      }
    }
  }
  return events;
}

function whatsappText(m: Json): string {
  const get = (k: string) => (m[k] ?? {}) as Json;
  switch (m.type) {
    case "text": return String(get("text").body ?? "");
    case "button": return String(get("button").text ?? "");
    case "interactive": {
      const i = get("interactive");
      return String(((i.button_reply ?? i.list_reply ?? {}) as Json).title ?? "");
    }
    case "location": return `[Location: ${get("location").latitude}, ${get("location").longitude}]`;
    default: return String(get(String(m.type)).caption ?? "") || `[The customer sent an attachment: ${m.type}]`;
  }
}

export async function markChannel(id: string, data: { lastEventAt?: Date; lastError?: string | null }) {
  await systemDb.channel.updateMany({ where: { id }, data });
}
