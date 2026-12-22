import { beforeEach, expect, it } from "vitest";
import { executeRun } from "@/server/automation-runner";
import { emit, type AutomationAction } from "@/server/automations";
import { systemDb } from "@/server/db";
import { scheduleFollowUp } from "@/server/leads";
import { chat, drain, makeWorkspace } from "./helpers";

let w: Awaited<ReturnType<typeof makeWorkspace>>;
beforeEach(async () => { w = await makeWorkspace("business"); });
const automate = (trigger: string, actions: AutomationAction[], over = {}) => systemDb.automation.create({ data: { workspaceId: w.ws.id, name: trigger, trigger, actions: actions as object[], ...over } });

it("runs once per event, filling in details", async () => {
  await automate("contact.captured", [{ type: "send_message", text: "Welcome {name} to {business}" }, { type: "add_tag", text: "new" }]);
  const c = await chat(w.agent.publicKey);
  await c.say("I'm Zuri, my email is zuri@example.test");
  await drain(w.ws.id);
  await emit(w.ws.id, "contact.captured", `contact:${c.contactId}`, { conversationId: c.id, contactId: c.contactId, facts: {} });
  await drain(w.ws.id);
  expect((await c.messages()).filter((m) => m.content === `Welcome Zuri to ${w.ws.name}`)).toHaveLength(1);
  expect((await systemDb.contact.findUniqueOrThrow({ where: { id: c.contactId } })).tags).toEqual(["new"]);
});

it("waits for approval when asked to", async () => {
  await automate("conversation.started", [{ type: "send_message", text: "Special offer" }], { requiresApproval: true });
  const c = await chat(w.agent.publicKey);
  await drain(w.ws.id);
  const run = await systemDb.automationRun.findFirstOrThrow({ where: { workspaceId: w.ws.id } });
  expect(run.status).toBe("awaiting_approval");
  await executeRun(run.id); // not approved, so this must do nothing
  expect((await c.messages()).some((m) => m.content === "Special offer")).toBe(false);
});

it("applies conditions and plan restrictions", async () => {
  await automate("conversation.started", [{ type: "notify_staff", text: "wa" }], { conditions: [{ field: "channel", op: "eq", value: "whatsapp" }] });
  await chat(w.agent.publicKey);
  expect(await systemDb.automationRun.count({ where: { workspaceId: w.ws.id } })).toBe(0);
  await automate("conversation.started", [{ type: "notify_staff", text: "any" }]);
  await systemDb.subscription.update({ where: { workspaceId: w.ws.id }, data: { planCode: "starter" } });
  await chat(w.agent.publicKey);
  expect(await systemDb.automationRun.count({ where: { workspaceId: w.ws.id } })).toBe(0);
});

it("sends follow-ups only with the customer's agreement", async () => {
  const c = await chat(w.agent.publicKey);
  await c.say("Hello");
  const make = () => scheduleFollowUp({ workspaceId: w.ws.id, contactId: c.contactId, conversationId: c.id, title: "x", message: "Still interested?", dueAt: new Date() });
  const refused = await make();
  await drain(w.ws.id);
  expect((await systemDb.followUp.findUniqueOrThrow({ where: { id: refused.id } })).error).toMatch(/not agreed/);
  await systemDb.contact.update({ where: { id: c.contactId }, data: { marketingConsent: true } });
  const allowed = await make();
  await drain(w.ws.id);
  expect((await systemDb.followUp.findUniqueOrThrow({ where: { id: allowed.id } })).doneAt).not.toBeNull();
  expect((await c.messages()).filter((m) => m.content === "Still interested?")).toHaveLength(1);
});
