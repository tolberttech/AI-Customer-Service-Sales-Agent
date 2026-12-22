import path from "node:path";
import { defineConfig } from "vitest/config";

const env = {
  DATABASE_URL: process.env.TEST_DATABASE_URL ?? "postgresql://asa:asa@localhost:5432/asa_test",
  APP_URL: "http://localhost:3000",
  AUTH_SECRET: "test-secret-test-secret-test-secret-00",
  APP_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString("base64"),
  CRON_SECRET: "cron-secret-for-tests-only",
  AI_OFFLINE_MODE: "true",
  META_APP_SECRET: "meta-app-secret",
  META_VERIFY_TOKEN: "meta-verify-token",
  STRIPE_SECRET_KEY: "sk_test_x",
  STRIPE_WEBHOOK_SECRET: "whsec_x",
  PAYSTACK_SECRET_KEY: "sk_paystack",
  FLUTTERWAVE_SECRET_KEY: "",
  FLUTTERWAVE_WEBHOOK_HASH: "",
  ANTHROPIC_API_KEY: "",
  OPENAI_API_KEY: "",
  GEMINI_API_KEY: "",
  SMTP_URL: "",
  STORAGE_DIR: "./test-results/storage",
};
const alias = { "@": path.resolve(import.meta.dirname, "src") };

export default defineConfig({
  test: {
    projects: [
      { resolve: { alias }, test: { name: "unit", include: ["tests/unit/**/*.test.ts"], env, testTimeout: 60_000 } },
      // These share one database and its job queue, so files run one after another.
      { resolve: { alias }, test: { name: "integration", include: ["tests/integration/**/*.test.ts"], env, fileParallelism: false, testTimeout: 30_000 } },
    ],
  },
});
