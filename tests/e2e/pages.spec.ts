import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { login, sql, toast } from "./helpers";

const W = "/app/demo-shop";
const PUBLIC = ["/", "/pricing", "/login", "/register", "/forgot-password"];
const TENANT = ["", "/inbox", "/leads", "/leads?view=list", "/customers", "/sales", "/sales?tab=quotations", "/sales?tab=bookings", "/analytics", "/agents", "/agents/new", "/knowledge", "/catalog", "/catalog?edit=new", "/automations", "/automations/new", "/integrations", "/team", "/billing", "/settings", "/support", "/setup"].map((p) => W + p);
const ADMIN = ["/admin", "/admin/businesses", "/admin/users", "/admin/plans", "/admin/ai", "/admin/support", "/admin/system", "/admin/audit"];

type Ids = Record<"c" | "l" | "k" | "a" | "s" | "w", string>;
const GROUPS: Record<string, (i: Ids) => string[]> = {
  public: () => PUBLIC,
  "workspace 1": () => TENANT.slice(0, 12),
  "workspace 2": (i) => [...TENANT.slice(12), `${W}/inbox/${i.c}`, `${W}/leads/${i.l}`, `${W}/customers/${i.k}`, `${W}/agents/${i.a}`, `${W}/knowledge/${i.s}`],
  admin: (i) => [...ADMIN, `/admin/businesses/${i.w}`],
};

for (const mode of ["light", "dark"] as const) for (const [group, paths] of Object.entries(GROUPS)) {
  test(`${group} pages render, are accessible and fit a phone (${mode})`, async ({ page }) => {
    const problems: string[] = [];
    page.on("pageerror", (e) => problems.push(`${page.url()} threw ${e.message}`));
    page.on("console", (m) => { if (m.type() === "error" && !/favicon|404/.test(m.text())) problems.push(`${page.url()} logged ${m.text().slice(0, 300)}`); });
    await page.addInitScript((m) => localStorage.setItem("theme", m), mode);
    if (group !== "public") await login(page, "demo@example.com", "demo-password-1");
    if (group === "admin") await sql(`UPDATE "User" SET "isSuperAdmin" = true WHERE "email" = 'demo@example.com'`);
    const [ids] = await sql(`SELECT (SELECT "id" FROM "Conversation" WHERE "workspaceId" = w."id" ORDER BY "lastMessageAt" DESC LIMIT 1) c, (SELECT "id" FROM "Lead" WHERE "workspaceId" = w."id" LIMIT 1) l, (SELECT "id" FROM "Contact" WHERE "workspaceId" = w."id" AND "name" <> '' LIMIT 1) k, (SELECT "id" FROM "Agent" WHERE "workspaceId" = w."id" LIMIT 1) a, (SELECT "id" FROM "KnowledgeSource" WHERE "workspaceId" = w."id" LIMIT 1) s, w."id" w FROM "Workspace" w WHERE w."isDemo"`);
    for (const path of paths(ids as Ids)) {
      await page.setViewportSize({ width: 1280, height: 900 });
      const res = await page.goto(path);
      if (!res?.ok()) problems.push(`${path} returned ${res?.status()}`);
      await page.locator("h1").first().waitFor();
      const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
      for (const v of axe.violations) problems.push(`${path}: ${v.id} on ${v.nodes.slice(0, 2).map((n) => n.html.slice(0, 160)).join(" | ")}`);
      await page.setViewportSize({ width: 360, height: 740 });
      const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      let wide = await overflow();
      // Charts re-measure just after a resize; only a lasting overflow counts.
      for (let i = 0; wide > 0 && i < 10; i++) { await page.waitForTimeout(100); wide = await overflow(); }
      if (wide > 0) problems.push(`${path} overflows a phone by ${wide}px`);
    }
    expect(problems).toEqual([]);
  });
}

test("the platform admin can suspend and restore a business, without reading its chats", async ({ page }) => {
  await login(page, "demo@example.com", "demo-password-1");
  await sql(`UPDATE "User" SET "isSuperAdmin" = true WHERE "email" = 'demo@example.com'`);
  const id = `sus${Date.now()}`;
  await sql(`INSERT INTO "Workspace" ("id","slug","name","updatedAt") VALUES ($1,$1,'Suspend Me',now())`, [id]);
  await sql(`INSERT INTO "Subscription" ("id","workspaceId","planCode","status","updatedAt") VALUES ($1,$1,'free','ACTIVE',now())`, [id]);
  await page.goto(`/admin/businesses/${id}`);
  await page.getByLabel("Reason shown to the business").fill("Policy check");
  await page.getByRole("button", { name: "Suspend business" }).click();
  await expect(page.getByRole("button", { name: "Restore business" })).toBeVisible();
  await page.getByRole("button", { name: "Restore business" }).click();
  await expect(page.getByRole("button", { name: "Suspend business" })).toBeVisible();
  await page.goto(`/app/${id}/inbox`);
  await expect(page.getByRole("heading", { name: /not found|find that page/i })).toBeVisible();
  await page.goto("/admin/plans");
  const code = "ZM";
  await page.getByLabel("Country code or *").fill(code);
  await page.getByLabel("Currency", { exact: true }).fill("ZMW");
  await page.getByLabel("Monthly price").fill("500");
  await page.getByLabel("Plan", { exact: true }).selectOption("growth");
  await page.getByRole("button", { name: "Save price" }).click();
  await toast(page, /saved/i);
  await expect(page.getByRole("row", { name: /Growth ZM/ })).toBeVisible();
});
