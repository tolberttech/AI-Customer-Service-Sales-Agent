import { expect, type Page } from "@playwright/test";
import { Client } from "pg";
import { E2E_DB } from "../../playwright.config";

export async function sql(text: string, params: unknown[] = []) {
  const db = new Client({ connectionString: E2E_DB });
  await db.connect();
  try { return (await db.query(text, params)).rows; } finally { await db.end(); }
}
export const uid = () => Math.random().toString(36).slice(2, 9);

export async function register(page: Page, name: string, next?: string) {
  const email = `${name.toLowerCase()}-${uid()}@example.test`;
  await page.goto(`/register${next ? `?next=${encodeURIComponent(next)}` : ""}`);
  await page.getByLabel("Your name").fill(name);
  await page.getByLabel("Work email").fill(email);
  await page.getByLabel("Password").fill("correct horse battery");
  await page.getByRole("button", { name: "Create account" }).click();
  return email;
}
export async function login(page: Page, email: string, password: string) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL(/\/app\/.+/);
}
/** Registers and creates a business; returns its slug. */
export async function createBusiness(page: Page, owner: string) {
  await register(page, owner);
  await page.waitForURL("**/app/new");
  const name = `${owner} Store ${uid()}`;
  await page.getByLabel("Business name").fill(name);
  await page.getByLabel("Country").selectOption("GH");
  await page.getByLabel("What do you do?").fill("We sell shoes in Accra.");
  await page.getByRole("button", { name: "Create assistant" }).click();
  await page.waitForURL("**/setup");
  return { slug: new URL(page.url()).pathname.split("/")[2], name };
}
export const toast = (page: Page, text: string | RegExp) => expect(page.locator("[data-sonner-toast]").filter({ hasText: text }).first()).toBeVisible();
