import { z } from "zod";

const bool = z
  .enum(["true", "false", "1", "0", ""])
  .optional()
  .transform((v) => v === "true" || v === "1");
const opt = z
  .string()
  .optional()
  .transform((v) => v?.trim() || undefined);

const schema = z.object({
  NODE_ENV: z.string().default("development"),
  DATABASE_URL: z.string().min(1),
  APP_URL: z.url().default("http://localhost:3000").transform((v) => v.replace(/\/$/, "")),
  AUTH_SECRET: z.string().min(32, "AUTH_SECRET must be at least 32 characters"),
  APP_ENCRYPTION_KEY: z
    .string()
    .refine((v) => Buffer.from(v, "base64").length === 32, "APP_ENCRYPTION_KEY must be 32 bytes, base64 encoded"),
  CRON_SECRET: opt,
  ANTHROPIC_API_KEY: opt,
  OPENAI_API_KEY: opt,
  GEMINI_API_KEY: opt,
  EMBEDDING_PROVIDER: opt,
  AI_OFFLINE_MODE: bool,
  GOOGLE_CLIENT_ID: opt,
  GOOGLE_CLIENT_SECRET: opt,
  SMTP_URL: opt,
  MAIL_FROM: z.string().default("AI Sales Agent Africa <no-reply@localhost>"),
  STORAGE_DRIVER: z.enum(["local", "s3"]).default("local"),
  STORAGE_DIR: z.string().default("./storage"),
  S3_BUCKET: opt,
  S3_REGION: opt,
  S3_ENDPOINT: opt,
  S3_ACCESS_KEY_ID: opt,
  S3_SECRET_ACCESS_KEY: opt,
  META_APP_SECRET: opt,
  META_VERIFY_TOKEN: opt,
  META_GRAPH_VERSION: z.string().default("v26.0"),
  STRIPE_SECRET_KEY: opt,
  STRIPE_WEBHOOK_SECRET: opt,
  PAYSTACK_SECRET_KEY: opt,
  FLUTTERWAVE_SECRET_KEY: opt,
  FLUTTERWAVE_WEBHOOK_HASH: opt,
  RUN_WORKER_IN_PROCESS: bool,
});

export type Env = z.infer<typeof schema>;
let cached: Env | undefined;

function load(): Env {
  if (cached) return cached;
  const parsed = schema.safeParse(process.env);
  if (!parsed.success) {
    throw new Error(
      `Invalid environment configuration:\n${parsed.error.issues.map((i) => `  ${i.path.join(".")}: ${i.message}`).join("\n")}\nSee .env.example.`,
    );
  }
  return (cached = parsed.data);
}

/** Lazily validated so that `next build` does not need runtime secrets. */
export const env = new Proxy({} as Env, { get: (_, key) => load()[key as keyof Env] });
