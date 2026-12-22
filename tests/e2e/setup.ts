import { execSync } from "node:child_process";
import { Client } from "pg";
import { E2E_DB } from "../../playwright.config";

export default async function setup() {
  const env = { ...process.env, DATABASE_URL: E2E_DB, APP_URL: "http://localhost:3100", AUTH_SECRET: "e2e-secret-e2e-secret-e2e-secret-0000", APP_ENCRYPTION_KEY: Buffer.alloc(32, 9).toString("base64"), DEMO_PASSWORD: "demo-password-1" };
  execSync("npx prisma migrate deploy && npx tsx scripts/demo.ts", { env, stdio: "pipe" });
  const db = new Client({ connectionString: E2E_DB });
  await db.connect();
  await db.query(`DELETE FROM "AuthRateLimit"; DELETE FROM "RateLimit"; UPDATE "User" SET "isSuperAdmin" = false`);
  await db.end();
}
