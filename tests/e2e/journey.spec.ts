import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, test, type Page } from "@playwright/test";
import { createBusiness, register, sql } from "./helpers";

const say = async (page: Page, text: string) => {
  await page.getByLabel("Message", { exact: true }).fill(text);
  await page.getByRole("button", { name: "Send", exact: true }).click();
};

test("a business signs up, teaches its agent, serves a customer and starts paying", async ({ page, browser, baseURL }) => {
  const { slug } = await createBusiness(page, "Owner");
  const base = `/app/${slug}`;
  const [agent] = await sql(`SELECT a."id", a."publicKey" FROM "Agent" a JOIN "Workspace" w ON w."id" = a."workspaceId" WHERE w."slug" = $1`, [slug]);

  await test.step("adds knowledge and a product", async () => {
    await page.goto(`${base}/knowledge`);
    await page.getByLabel("Question").fill("How long does delivery take?");
    await page.getByLabel("Answer").fill("Delivery in Accra takes one working day.");
    await page.getByRole("button", { name: "Add FAQ" }).click();
    await expect(page.getByRole("row", { name: /How long does delivery take/ })).toContainText("Ready");
    await page.locator('input[type="file"]').setInputFiles("tests/fixtures/policy.pdf");
    await page.getByRole("button", { name: "Upload" }).click();
    await expect(page.getByRole("row", { name: /policy/ })).toContainText("Ready", { timeout: 30_000 });
    await page.goto(`${base}/catalog?edit=new`);
    await page.getByLabel("Name", { exact: true }).fill("Runner Shoes");
    await page.getByLabel("Price (GHS)").fill("350");
    await page.getByLabel("In stock").fill("4");
    await page.getByRole("button", { name: "Add item" }).click();
    await expect(page.getByRole("cell", { name: "Runner Shoes", exact: true })).toBeVisible();
  });

  await test.step("creates another agent and tests it", async () => {
    await page.goto(`${base}/agents/new`);
    await page.getByLabel("Agent name").fill("Support Sam");
    await page.getByRole("radio", { name: /Customer Support/ }).check({ force: true });
    await page.getByRole("button", { name: /Create/ }).click();
    await page.waitForURL(/\/agents\/(?!new)/);
    await page.getByLabel("Test message").fill("How long is delivery?");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    await expect(page.getByLabel("Test conversation")).toContainText("one working day");
  });

  const visitor = await (await browser.newContext({ viewport: { width: 375, height: 700 }, isMobile: true, hasTouch: true, baseURL })).newPage();
  const log = visitor.getByRole("log");
  await test.step("a customer asks questions and becomes a lead", async () => {
    await visitor.goto(`/embed/${agent.publicKey}`);
    await say(visitor, "How long is delivery?");
    await expect(log).toContainText("one working day");
    await say(visitor, "How much are the runner shoes?");
    await expect(log).toContainText("350");
    await say(visitor, "I'm Kwame Asare and I want to buy them, 0551234567");
    await expect(log).toContainText("saved your details");
    await page.goto(`${base}/leads`);
    await expect(page.getByRole("link", { name: /Kwame Asare/ })).toBeVisible();
  });

  await test.step("staff takes over, the AI stays silent, then it resumes", async () => {
    await say(visitor, "Can I speak to a real person?");
    await expect(log).toContainText(/member of our team/);
    await page.goto(`${base}/inbox?view=waiting`);
    await page.getByRole("link", { name: /Kwame Asare/ }).click();
    await page.getByRole("button", { name: "Take over" }).click();
    await expect(page.getByRole("button", { name: "Return to AI" })).toBeVisible();
    await page.getByLabel("Reply").fill("Hello Kwame, this is Owner.");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    await expect(log).toContainText("this is Owner", { timeout: 15_000 });
    await say(visitor, "How long is delivery again?");
    await expect(page.getByRole("log")).toContainText("delivery again?", { timeout: 15_000 }); // live update
    await expect(visitor.locator(".m.ai").last()).not.toContainText("one working day");
    expect(await log.locator(".m").last().or(log.locator(".m.you").last()).count()).toBeGreaterThan(0);
    const [{ role }] = await sql(`SELECT m."role" FROM "Message" m JOIN "Conversation" c ON c."id" = m."conversationId" JOIN "Workspace" w ON w."id" = c."workspaceId" WHERE w."slug" = $1 AND NOT c."isTest" AND m."role" <> 'SYSTEM' ORDER BY m."createdAt" DESC LIMIT 1`, [slug]);
    expect(role).toBe("CUSTOMER");
    await page.getByRole("button", { name: "Return to AI" }).click();
    await expect(visitor.locator(".m.ai").last()).toContainText("one working day", { timeout: 20_000 });
  });

  await test.step("chooses a plan and gets a payable invoice", async () => {
    await page.goto(`${base}/billing`);
    await expect(page.getByText(/Your trial ends/)).toBeVisible();
    await page.getByRole("button", { name: "Subscribe to Growth" }).click();
    await expect(page.getByRole("heading", { name: /Invoice INV-/ })).toBeVisible();
    await expect(page.getByRole("button", { name: "Pay with Paystack" })).toBeVisible();
    await expect(page.getByRole("button", { name: /Pay with Stripe/ })).toHaveCount(0); // not configured here
  });

  await test.step("automation is created and paused", async () => {
    await page.goto(`${base}/automations`);
    await page.getByRole("link", { name: /Alert staff about strong leads/ }).click();
    await page.getByRole("button", { name: "Save automation" }).click();
    await page.waitForURL(/\/automations$/);
    await expect(page.getByText("Needs approval")).toHaveCount(0); // only alerts staff
    await page.getByRole("link", { name: /Ask for feedback/ }).click();
    await page.getByRole("button", { name: "Save automation" }).click();
    await page.waitForURL(/\/automations$/);
    await expect(page.getByRole("row", { name: /Ask for feedback/ })).toContainText("Needs approval"); // messages customers
    await page.getByRole("row", { name: /Alert staff/ }).getByRole("button", { name: "Turn off" }).click();
    await expect(page.getByRole("button", { name: "Turn on" })).toBeVisible();
  });
});

test("businesses cannot see each other, and staff cannot manage", async ({ page, browser, baseURL }) => {
  const { slug } = await createBusiness(page, "First");
  const other = await (await browser.newContext({ baseURL })).newPage();
  const second = await createBusiness(other, "Second");
  for (const path of ["", "/inbox", "/customers", "/billing", "/settings"]) {
    await other.goto(`/app/${slug}${path}`);
    await expect(other.getByRole("heading", { name: /not found|find that page/i })).toBeVisible();
  }
  expect((await other.request.get(`/api/app/${slug}/export`)).status()).toBe(404);
  await other.goto("/admin");
  await expect(other.getByRole("heading", { name: /not found|find that page/i })).toBeVisible();

  await page.goto(`/app/${slug}/team`);
  await page.getByLabel("Email").fill("staff-x@example.test");
  await page.getByLabel("Role", { exact: true }).selectOption("STAFF");
  await page.getByRole("button", { name: "Send invitation" }).click();
  const box = page.locator("code").filter({ hasText: "/invite/" });
  await expect(box).toBeVisible();
  const link = await box.innerText();
  // Someone else's account cannot use an invitation meant for another address.
  await other.goto(link);
  await expect(other.getByText(/staff-x@example.test|different|another/i).first()).toBeVisible();
  await expect(other.getByRole("button", { name: "Accept invitation" })).toHaveCount(0);
  await sql(`UPDATE "Invitation" SET "email" = $1 WHERE "email" = 'staff-x@example.test'`, [(await sql(`SELECT u."email" FROM "User" u JOIN "Membership" m ON m."userId" = u."id" JOIN "Workspace" w ON w."id" = m."workspaceId" WHERE w."slug" = $1`, [second.slug]))[0].email]);
  await other.goto(link);
  await other.getByRole("button", { name: "Accept invitation" }).click();
  await other.waitForURL(`**/app/${slug}`);
  await other.goto(`/app/${slug}/team`);
  await expect(other.getByText("Only administrators can manage the team.")).toBeVisible();
  await expect(other.getByRole("link", { name: "Settings" })).toHaveCount(0);
  expect((await other.request.get(`/api/app/${slug}/export`)).status()).toBe(403);
});

test("the widget works on another website", async ({ page, baseURL }) => {
  const [{ publicKey }] = await sql(`SELECT a."publicKey" FROM "Agent" a JOIN "Workspace" w ON w."id" = a."workspaceId" WHERE w."isDemo"`);
  // A real second origin; Chromium blocks mocked pages from loading scripts off localhost.
  const site = createServer((_, res) => res.setHeader("content-type", "text/html").end(`<h1>Shop</h1><script async src="${baseURL}/widget.js" data-agent="${publicKey}"></script>`)).listen(0, "127.0.0.1");
  await once(site, "listening");
  await page.goto(`http://127.0.0.1:${(site.address() as AddressInfo).port}/`);
  await page.getByRole("button", { name: "Open chat" }).click();
  const chat = page.frameLocator('iframe[title="Chat"]');
  await chat.getByLabel("Message", { exact: true }).fill("How much is delivery to Kumasi?");
  await chat.getByRole("button", { name: "Send" }).click();
  await expect(chat.getByRole("log")).toContainText("GHS 45");
  await expect(chat.getByText("sample data")).toBeVisible();
  await chat.getByRole("button", { name: "Close chat" }).click();
  await expect(page.locator('iframe[title="Chat"]')).toBeHidden();
  site.close();
});

test("a message sent before the chat has connected still arrives", async ({ page }) => {
  const [{ publicKey }] = await sql(`SELECT a."publicKey" FROM "Agent" a JOIN "Workspace" w ON w."id" = a."workspaceId" WHERE w."isDemo"`);
  await page.route("**/session", async (r) => { await new Promise((done) => setTimeout(done, 2000)); await r.continue(); });
  await page.goto(`/embed/${publicKey}`);
  await say(page, "How much is delivery to Kumasi?");
  await expect(page.locator(".m.ai").last()).toContainText("GHS 45");
  await expect(page.getByRole("log").locator(".m:not(#t)").first()).toContainText("This is a demo shop"); // greeting stays first

  // A lost session is replaced without the customer noticing.
  await page.evaluate(() => { for (const k of Object.keys(localStorage)) localStorage.setItem(k, "expired"); });
  await say(page, "Can I return a dress?");
  await expect(page.locator(".m.ai").last()).toContainText("7 days");
});

test("signed-out visitors are sent to sign in and back", async ({ page }) => {
  await page.goto("/app/demo-shop/inbox");
  await expect(page).toHaveURL(/\/login/);
  await register(page, "Lost", "https://evil.example/");
  await expect(page).toHaveURL(/localhost:3100\/app/);
});
