import { env } from "../../env";
import type { LlmProvider, LlmSession, SessionOptions, StepResult, ToolCall, ToolResult } from "../types";

/**
 * Development/test stand-in, enabled by AI_OFFLINE_MODE=true. It is NOT a language model: it picks
 * tools with keyword rules and quotes what they return. It exists so the real agent loop (retrieval,
 * tools, permissions, handover, metering) can run without an API key.
 */
class OfflineSession implements LlmSession {
  private stepNo = 0;
  constructor(private o: SessionOptions) {}

  async step(results?: ToolResult[]): Promise<StepResult> {
    this.stepNo++;
    const usage = { input: 0, output: 0, cached: 0 };
    const last = this.o.turns.at(-1)?.content ?? "";
    if (this.o.output) return { text: JSON.stringify(structured(this.o.output, last)), toolCalls: [], usage, stop: "end" };

    const question = last.replace(/<business_documents>[\s\S]*?<\/business_documents>/g, "").replace(/<\/?customer_message>/g, "").trim();
    if (this.stepNo === 1) {
      const calls = this.plan(question);
      if (calls.length) return { text: "", toolCalls: calls, usage, stop: "tools" };
    }
    return { text: this.compose(last, results ?? []), toolCalls: [], usage, stop: "end" };
  }

  private plan(q: string): ToolCall[] {
    const has = (name: string) => this.o.tools?.some((t) => t.name === name);
    const calls: ToolCall[] = [];
    const add = (name: string, input: unknown) => has(name) && calls.push({ id: `offline_${calls.length}`, name, input });
    const email = q.match(/[\w.+-]+@[\w-]+\.[\w.]+/)?.[0];
    const phone = q.match(/\+?\d[\d\s-]{7,}\d/)?.[0];
    const order = q.match(/ORD-\d+/i)?.[0];
    if (order) add("get_order_status", { orderNumber: order.toUpperCase(), phoneOrEmail: email ?? phone });
    else if (/\b(human|real person|manager|representative)\b/i.test(q)) add("request_human", { reason: "Customer asked for a person" });
    else {
      if (email || phone) {
        const name = q.match(/(?:[Mm]y name is|[Ii] am|[Ii]'m)\s+([A-Z][\w'-]+(?:\s[A-Z][\w'-]+)?)/)?.[1];
        add("capture_lead", { name, email, phone, interest: q.slice(0, 200), intent: /buy|order|purchase/i.test(q) ? "high" : "medium" });
      }
      if (/price|cost|how much|buy|have|sell|recommend|product|looking for/i.test(q)) add("search_products", { query: q.slice(0, 200) });
    }
    return calls;
  }

  private compose(last: string, results: ToolResult[]): string {
    const parts: string[] = [];
    for (const r of results) {
      const data = JSON.parse(r.isError ? "{}" : r.output);
      if (r.name === "search_products" && data.products?.length) {
        parts.push(data.products.slice(0, 3).map((p: { name: string; price: string; description: string }) => `${p.name}: ${p.price}. ${p.description}`).join("\n"));
      } else if (data.message && r.name !== "search_products") parts.push(data.message);
    }
    if (!parts.length) {
      const doc = last.match(/<document [^>]*>\n([\s\S]*?)\n<\/document>/)?.[1];
      if (doc) parts.push(doc.slice(0, 500));
    }
    return parts.join("\n\n") || "I don't have that information. Would you like me to connect you with our team?";
  }
}

function structured(schema: Record<string, unknown>, text: string): unknown {
  const props = (schema.properties ?? {}) as Record<string, { type?: string; enum?: string[] }>;
  const out: Record<string, unknown> = {};
  // Only the customer's own words count, not the business's policies quoted in the prompt.
  const said = [...text.matchAll(/^CUSTOMER: (.*)$/gm)].map((m) => m[1]).join("\n");
  for (const [key, def] of Object.entries(props)) {
    if (key === "isComplaint") out[key] = /\b(complain|complaint|terrible|broken|angry|late)\b/i.test(said);
    else if (key === "sentiment") out[key] = /\b(terrible|angry|bad|broken)\b/i.test(said) ? "negative" : "neutral";
    else if (def.enum) out[key] = def.enum[0];
    else if (def.type === "array") out[key] = [];
    else if (def.type === "integer" || def.type === "number") out[key] = 50;
    else if (def.type === "boolean") out[key] = false;
    else out[key] = key === "topic" ? "general enquiry" : "Generated in offline mode (no AI provider configured).";
  }
  return out;
}

export const offlineProvider: LlmProvider = {
  id: "offline",
  label: "Offline (development only)",
  configured: () => env.AI_OFFLINE_MODE,
  open: (o) => new OfflineSession(o),
};
