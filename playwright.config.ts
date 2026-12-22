import { defineConfig, devices } from "@playwright/test";

const PORT = 3100;
export const E2E_DB = process.env.E2E_DATABASE_URL ?? "postgresql://asa:asa@localhost:5432/asa_e2e";

/** Runs against a production build (`npm run build` first) and its own database. */
export default defineConfig({
  testDir: "tests/e2e",
  outputDir: "test-results/e2e",
  globalSetup: "./tests/e2e/setup.ts",
  timeout: 90_000,
  expect: { timeout: 15_000 },
  fullyParallel: true,
  workers: 3,
  reporter: [["list"]],
  use: { baseURL: `http://localhost:${PORT}`, screenshot: "only-on-failure" },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    command: `npx next start -p ${PORT}`, url: `http://localhost:${PORT}/api/health`, reuseExistingServer: false, timeout: 60_000,
    env: {
      DATABASE_URL: E2E_DB, APP_URL: `http://localhost:${PORT}`, AUTH_SECRET: "e2e-secret-e2e-secret-e2e-secret-0000", APP_ENCRYPTION_KEY: Buffer.alloc(32, 9).toString("base64"),
      CRON_SECRET: "e2e-cron-secret-0000", AI_OFFLINE_MODE: "true", RUN_WORKER_IN_PROCESS: "true", STORAGE_DIR: "./test-results/e2e-storage",
      PAYSTACK_SECRET_KEY: "sk_test_e2e", ANTHROPIC_API_KEY: "", OPENAI_API_KEY: "", GEMINI_API_KEY: "", SMTP_URL: "",
    },
  },
});
