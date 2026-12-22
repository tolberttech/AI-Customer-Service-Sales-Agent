import "dotenv/config";
import { systemDb } from "../src/server/db";

const unlimited = 1_000_000;
const PLANS = [
  {
    code: "free", name: "Free", description: "Try an AI assistant on your website.", sort: 0, trialDays: 0,
    limits: { agents: 1, conversations: 50, aiReplies: 300, sources: 5, seats: 1 }, features: [],
    highlights: ["1 AI agent", "Website chatbot", "50 conversations a month", "5 knowledge sources", "Basic analytics"], usd: 0, overage: 0,
  },
  {
    code: "starter", name: "Starter", description: "Answer customers and capture every enquiry.", sort: 1, trialDays: 0,
    limits: { agents: 1, conversations: 500, aiReplies: 3000, sources: 25, seats: 2 }, features: ["leads", "overage"],
    highlights: ["Website AI chatbot", "500 conversations a month", "Lead capture", "Full conversation history", "Basic sales analytics"], usd: 1900, overage: 5,
  },
  {
    code: "growth", name: "Growth", description: "Sell on WhatsApp with a CRM and human handover.", sort: 2, trialDays: 14,
    limits: { agents: 5, conversations: 2000, aiReplies: 12000, sources: 100, seats: 5 },
    features: ["leads", "crm", "sales", "whatsapp", "handover", "automations", "advanced_analytics", "overage"],
    highlights: ["5 AI agents", "WhatsApp Business", "2,000 conversations a month", "CRM, quotes and draft orders", "Human handover", "Sales automations", "Advanced analytics"], usd: 4900, overage: 4,
  },
  {
    code: "business", name: "Business", description: "Every channel, for teams that live in the inbox.", sort: 3, trialDays: 0,
    limits: { agents: 20, conversations: 6000, aiReplies: 40000, sources: 500, seats: 20 },
    features: ["leads", "crm", "sales", "whatsapp", "channels", "handover", "automations", "advanced_automations", "advanced_analytics", "custom_agent", "overage"],
    highlights: ["20 AI agents", "All messaging channels", "6,000 conversations a month", "Team of 20", "Delayed and approval-gated automations", "Choose your AI model", "Priority support"], usd: 9900, overage: 3,
  },
  {
    code: "enterprise", name: "Enterprise", description: "Large volumes, custom integrations and dedicated support.", sort: 4, trialDays: 0, customPriced: true,
    limits: { agents: unlimited, conversations: unlimited, aiReplies: unlimited, sources: unlimited, seats: unlimited },
    features: ["leads", "crm", "sales", "whatsapp", "channels", "handover", "automations", "advanced_automations", "advanced_analytics", "custom_agent", "overage"],
    highlights: ["Custom conversation volumes", "Custom integrations", "Dedicated support", "Advanced business controls"], usd: null, overage: 0,
  },
];

// USD per million tokens. Providers change prices: check them against your contract in Admin → AI models.
const MODELS = [
  ["anthropic", "claude-haiku-5-5", "Claude Haiku 5.5", "fast", 0.1, 0.5, 0.01, 10],
  ["anthropic", "claude-opus-5-6", "Claude Opus 5.6", "smart", 4, 20, 0.2, 10],
  ["anthropic", "claude-sonnet-5-6", "Claude Sonnet 5.6", "smart", 2, 10, 0.1, 15],
  ["openai", "gpt-5.4-mini", "GPT-5.4 mini", "fast", 0.75, 4.5, 0.075, 20],
  ["openai", "gpt-6.2-sol", "GPT-6.2 Sol", "smart", 2, 10, 0.2, 20],
  ["gemini", "gemini-3.8-flash", "Gemini 3.8 Flash", "fast", 0.75, 3.75, 0.075, 30],
  ["gemini", "gemini-3.1-pro-preview", "Gemini 3.1 Pro (preview)", "smart", 2, 12, 0.2, 30],
] as const;

/** Creates missing rows only, so re-running never overwrites pricing edited in the admin dashboard. */
export async function seed() {
  for (const { usd, overage, ...plan } of PLANS) {
    await systemDb.plan.upsert({ where: { code: plan.code }, create: plan, update: {} });
    if (usd !== null) {
      await systemDb.planPrice.upsert({
        where: { planCode_country_currency: { planCode: plan.code, country: "*", currency: "USD" } },
        create: { planCode: plan.code, currency: "USD", amountMinor: usd, overageMinor: overage }, update: {},
      });
    }
  }
  for (const [provider, model, label, tier, inputPerMTok, outputPerMTok, cacheReadPerMTok, priority] of MODELS) {
    const id = `${provider}:${model}`;
    await systemDb.aiModel.upsert({ where: { id }, create: { id, provider, model, label, tier, inputPerMTok, outputPerMTok, cacheReadPerMTok, priority }, update: {} });
  }
  await systemDb.platformSetting.upsert({ where: { key: "usage" }, create: { key: "usage", value: { monthlyCostCapUsd: 0 } }, update: {} });
}

if (process.argv[1]?.endsWith("seed.ts")) {
  seed().then(() => {
    console.log("Seeded plans and AI models.");
    process.exit(0);
  });
}
