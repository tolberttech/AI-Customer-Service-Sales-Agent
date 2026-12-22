import { expect, it, vi } from "vitest";
import { GET as cron } from "@/app/api/cron/tick/route";
import { GET as verify, POST as meta } from "@/app/api/webhooks/meta/route";
import { POST as payments } from "@/app/api/webhooks/payments/[provider]/route";
import { GET as poll } from "@/app/api/widget/[key]/messages/route";
import { createInvoice } from "@/server/billing/service";
import { encryptJson, hmac } from "@/server/crypto";
import { systemDb } from "@/server/db";
import { chat, makeWorkspace } from "./helpers";

vi.mock("@/server/jobs/kick", () => ({ kick: () => {} }));
const post = (body: string, headers: Record<string, string>) => new Request("http://x.test/", { method: "POST", body, headers });

it("verifies Meta's handshake and signatures, and queues each message once", async () => {
  const ask = (token: string) => verify(new Request(`http://x.test/?hub.mode=subscribe&hub.verify_token=${token}&hub.challenge=42`));
  expect(await (await ask("meta-verify-token")).text()).toBe("42");
  expect((await ask("nope")).status).toBe(403);

  const { ws, agent } = await makeWorkspace();
  const externalId = `pn-${ws.id}`;
  await systemDb.channel.create({ data: { workspaceId: ws.id, agentId: agent.id, type: "WHATSAPP", name: "WA", externalId, secretsEnc: encryptJson({ accessToken: "t" }) } });
  const body = JSON.stringify({ object: "whatsapp_business_account", entry: [{ changes: [{ value: { metadata: { phone_number_id: externalId }, messages: [{ id: "wamid.q", from: "1", type: "text", text: { body: "Hi" } }] } }] }] });
  const good = { "x-hub-signature-256": `sha256=${hmac("sha256", "meta-app-secret", body)}` };
  expect((await meta(post(body, { "x-hub-signature-256": "sha256=00" }))).status).toBe(401);
  expect((await meta(post(body, good))).status).toBe(200);
  expect((await meta(post(body, good))).status).toBe(200);
  expect(await systemDb.job.count({ where: { workspaceId: ws.id, type: "channel.inbound" } })).toBe(1);
  await systemDb.job.deleteMany({ where: { workspaceId: ws.id } });
});

it("applies a signed payment and ignores a forged one", async () => {
  const { ws } = await makeWorkspace("free");
  const invoice = await createInvoice(ws.id, "starter", "subscription");
  const body = JSON.stringify({ event: "charge.success", data: { id: invoice.id, status: "success", reference: `asa-${invoice.id}-z`, amount: 1900, currency: "USD" } });
  const send = (sig: string) => payments(post(body, { "x-paystack-signature": sig }), { params: Promise.resolve({ provider: "paystack" }) });
  expect((await send("bad")).status).toBe(401);
  expect((await systemDb.subscription.findUniqueOrThrow({ where: { workspaceId: ws.id } })).planCode).toBe("free");
  expect((await send(hmac("sha512", "sk_paystack", body))).status).toBe(200);
  expect((await systemDb.subscription.findUniqueOrThrow({ where: { workspaceId: ws.id } })).planCode).toBe("starter");
  expect((await payments(post(body, {}), { params: Promise.resolve({ provider: "flutterwave" }) })).status).toBe(404);
});

it("shows a chat only to the visitor holding its token", async () => {
  const [one, two] = [await makeWorkspace(), await makeWorkspace()];
  const c = await chat(one.agent.publicKey);
  const get = (key: string, token: string) => poll(new Request("http://x.test/", { headers: { "x-visitor": token } }), { params: Promise.resolve({ key }) });
  expect((await get(one.agent.publicKey, c.token)).status).toBe(200);
  expect((await get(one.agent.publicKey, "guess")).status).toBe(401);
  expect((await get(two.agent.publicKey, c.token)).status).toBe(401);
});

it("protects the scheduler endpoint", async () => {
  expect((await cron(new Request("http://x.test/"))).status).toBe(401);
});
