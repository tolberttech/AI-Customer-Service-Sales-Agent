import { hmac, safeEqual } from "../crypto";
import { env } from "../env";
import { toMajor } from "@/lib/money";

export interface Charge {
  invoiceId: string;
  /** Our reference; echoed back by the provider. */
  reference: string;
  email: string;
  amountMinor: number;
  currency: string;
  description: string;
  returnUrl: string;
  saveMethod: boolean;
}
export interface PaymentEvent {
  id: string;
  reference: string;
  paid: boolean;
  amountMinor: number;
  currency: string;
  /** Reusable authorisation for automatic renewal, when the customer opted in. */
  authorization?: Record<string, string>;
}
export interface PaymentProvider {
  id: string;
  label: string;
  methods: string;
  /** Currencies the provider settles. Whether an account may use one still depends on its country. */
  currencies: string[];
  autoRenew: boolean;
  configured(): boolean;
  checkout(c: Charge): Promise<string>;
  /** Throws or returns null when the signature is wrong or the event is irrelevant. */
  parseWebhook(raw: string, headers: Headers): Promise<PaymentEvent | null>;
  chargeSaved?(c: Charge, authorization: Record<string, string>): Promise<PaymentEvent>;
}
export class SignatureError extends Error {}

type Json = Record<string, unknown>;

async function call(url: string, init: { method?: string; headers: Record<string, string>; body?: string }): Promise<Json> {
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(20_000) });
  const data = (await res.json().catch(() => ({}))) as Json;
  if (!res.ok) throw new Error(`Payment provider error: ${(data.message as string) ?? (data.error as Json | undefined)?.message ?? res.status}`);
  return data;
}

// ── Stripe ────────────────────────────────────────────────
const ZERO_DECIMAL = new Set(["BIF", "CLP", "DJF", "GNF", "JPY", "KMF", "KRW", "MGA", "PYG", "RWF", "VND", "VUV", "XAF", "XOF", "XPF"]);
/** Stripe takes two-decimal amounts for UGX even though the currency has no minor unit. */
export const stripeAmount = (minor: number, cur: string) => Math.round(toMajor(minor, cur) * (ZERO_DECIMAL.has(cur) ? 1 : 100));
const fromStripe = (amount: number, cur: string) => Math.round((amount / (ZERO_DECIMAL.has(cur) ? 1 : 100)) * 10 ** decimals(cur));
const decimals = (cur: string) => new Intl.NumberFormat("en", { style: "currency", currency: cur }).resolvedOptions().maximumFractionDigits ?? 2;

const stripeCall = (path: string, params: Record<string, string>, idempotencyKey?: string) =>
  call(`https://api.stripe.com/v1/${path}`, {
    method: "POST", body: new URLSearchParams(params).toString(),
    headers: { authorization: `Bearer ${env.STRIPE_SECRET_KEY}`, "content-type": "application/x-www-form-urlencoded", ...(idempotencyKey ? { "idempotency-key": idempotencyKey } : {}) },
  });

export function verifyStripeSignature(raw: string, header: string | null, secret: string, now = Date.now()) {
  const parts = (header ?? "").split(",").map((p) => p.split("=") as [string, string]);
  const t = parts.find(([k]) => k === "t")?.[1];
  if (!t || Math.abs(now / 1000 - Number(t)) > 300) return false;
  const expected = hmac("sha256", secret, `${t}.${raw}`);
  return parts.some(([k, v]) => k === "v1" && safeEqual(v, expected));
}

const stripe: PaymentProvider = {
  id: "stripe", label: "Stripe", methods: "Cards, Apple Pay, Google Pay", autoRenew: true,
  currencies: ["USD", "EUR", "GBP", "NGN", "GHS", "KES", "ZAR", "UGX", "TZS", "RWF", "ZMW", "EGP", "MAD", "XOF", "XAF"],
  configured: () => !!env.STRIPE_SECRET_KEY && !!env.STRIPE_WEBHOOK_SECRET,
  async checkout(c) {
    const s = await stripeCall("checkout/sessions", {
      mode: "payment", success_url: c.returnUrl, cancel_url: c.returnUrl, client_reference_id: c.reference, customer_email: c.email,
      "line_items[0][quantity]": "1", "line_items[0][price_data][currency]": c.currency.toLowerCase(),
      "line_items[0][price_data][unit_amount]": String(stripeAmount(c.amountMinor, c.currency)),
      "line_items[0][price_data][product_data][name]": c.description,
      "payment_intent_data[metadata][reference]": c.reference,
      ...(c.saveMethod ? { customer_creation: "always", "payment_intent_data[setup_future_usage]": "off_session" } : {}),
    });
    return s.url as string;
  },
  async parseWebhook(raw, headers) {
    if (!verifyStripeSignature(raw, headers.get("stripe-signature"), env.STRIPE_WEBHOOK_SECRET!)) throw new SignatureError();
    const event = JSON.parse(raw) as { id: string; type: string; data: { object: Json } };
    if (event.type !== "payment_intent.succeeded") return null;
    const o = event.data.object;
    const reference = (o.metadata as Json)?.reference as string | undefined;
    if (!reference) return null;
    const currency = String(o.currency).toUpperCase();
    return {
      id: event.id, reference, paid: true, currency, amountMinor: fromStripe(Number(o.amount_received), currency),
      authorization: o.setup_future_usage && o.customer && o.payment_method ? { customer: String(o.customer), paymentMethod: String(o.payment_method) } : undefined,
    };
  },
  async chargeSaved(c, a) {
    const p = await stripeCall("payment_intents", {
      amount: String(stripeAmount(c.amountMinor, c.currency)), currency: c.currency.toLowerCase(), customer: a.customer, payment_method: a.paymentMethod,
      off_session: "true", confirm: "true", description: c.description, "metadata[reference]": c.reference,
    }, c.reference);
    return { id: String(p.id), reference: c.reference, paid: p.status === "succeeded", amountMinor: c.amountMinor, currency: c.currency };
  },
};

// ── Paystack ──────────────────────────────────────────────
const paystackHeaders = () => ({ authorization: `Bearer ${env.PAYSTACK_SECRET_KEY}`, "content-type": "application/json" });
const subunit = (minor: number, cur: string) => Math.round(toMajor(minor, cur) * 100);
const fromSubunit = (amount: number, cur: string) => Math.round((amount / 100) * 10 ** decimals(cur));

const paystack: PaymentProvider = {
  id: "paystack", label: "Paystack", methods: "Cards, bank transfer, USSD, mobile money (Ghana, Kenya, Côte d'Ivoire)", autoRenew: true,
  currencies: ["NGN", "GHS", "KES", "ZAR", "XOF", "USD"],
  configured: () => !!env.PAYSTACK_SECRET_KEY,
  async checkout(c) {
    const r = await call("https://api.paystack.co/transaction/initialize", {
      method: "POST", headers: paystackHeaders(),
      body: JSON.stringify({ email: c.email, amount: subunit(c.amountMinor, c.currency), currency: c.currency, reference: c.reference, callback_url: c.returnUrl, metadata: { save: c.saveMethod } }),
    });
    return (r.data as Json).authorization_url as string;
  },
  async parseWebhook(raw, headers) {
    if (!safeEqual(headers.get("x-paystack-signature"), hmac("sha512", env.PAYSTACK_SECRET_KEY!, raw))) throw new SignatureError();
    const event = JSON.parse(raw) as { event: string; data: Json };
    if (event.event !== "charge.success") return null;
    return paystackEvent(event.data);
  },
  async chargeSaved(c, a) {
    const r = await call("https://api.paystack.co/transaction/charge_authorization", {
      method: "POST", headers: paystackHeaders(),
      body: JSON.stringify({ email: a.email, authorization_code: a.code, amount: subunit(c.amountMinor, c.currency), currency: c.currency, reference: c.reference }),
    });
    return paystackEvent(r.data as Json);
  },
};
function paystackEvent(d: Json): PaymentEvent {
  const currency = String(d.currency);
  const auth = d.authorization as Json | undefined;
  return {
    id: String(d.id), reference: String(d.reference), paid: d.status === "success", currency, amountMinor: fromSubunit(Number(d.amount), currency),
    authorization: auth?.reusable ? { code: String(auth.authorization_code), email: String((d.customer as Json).email) } : undefined,
  };
}

// ── Flutterwave ───────────────────────────────────────────
const flwHeaders = () => ({ authorization: `Bearer ${env.FLUTTERWAVE_SECRET_KEY}`, "content-type": "application/json" });
const flutterwave: PaymentProvider = {
  id: "flutterwave", label: "Flutterwave", methods: "Cards, bank transfer, mobile money (M-Pesa, MTN, Airtel and others, by country)", autoRenew: false,
  currencies: ["NGN", "GHS", "KES", "ZAR", "UGX", "TZS", "RWF", "ZMW", "XOF", "XAF", "EGP", "MWK", "USD", "EUR", "GBP"],
  configured: () => !!env.FLUTTERWAVE_SECRET_KEY && !!env.FLUTTERWAVE_WEBHOOK_HASH,
  async checkout(c) {
    const r = await call("https://api.flutterwave.com/v3/payments", {
      method: "POST", headers: flwHeaders(),
      body: JSON.stringify({ tx_ref: c.reference, amount: toMajor(c.amountMinor, c.currency), currency: c.currency, redirect_url: c.returnUrl, customer: { email: c.email }, customizations: { title: c.description } }),
    });
    return (r.data as Json).link as string;
  },
  async parseWebhook(raw, headers) {
    if (!safeEqual(headers.get("verif-hash"), env.FLUTTERWAVE_WEBHOOK_HASH)) throw new SignatureError();
    const event = JSON.parse(raw) as { event: string; data?: Json };
    if (event.event !== "charge.completed" || !event.data?.id) return null;
    // The webhook only carries a shared secret, so confirm the payment with Flutterwave itself.
    const v = (await call(`https://api.flutterwave.com/v3/transactions/${encodeURIComponent(String(event.data.id))}/verify`, { headers: flwHeaders() })).data as Json;
    const currency = String(v.currency);
    return { id: String(v.id), reference: String(v.tx_ref), paid: v.status === "successful", currency, amountMinor: Math.round(Number(v.amount) * 10 ** decimals(currency)) };
  },
};

export const PAYMENT_PROVIDERS: Record<string, PaymentProvider> = { stripe, paystack, flutterwave };
export const providersFor = (currency: string) => Object.values(PAYMENT_PROVIDERS).filter((p) => p.configured() && p.currencies.includes(currency));
