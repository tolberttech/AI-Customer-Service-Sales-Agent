import { PAYMENT_PROVIDERS, SignatureError } from "@/server/billing/providers";
import { applyPayment } from "@/server/billing/service";
import { reportError } from "@/server/errors";

export async function POST(request: Request, { params }: { params: Promise<{ provider: string }> }) {
  const id = (await params).provider;
  const provider = Object.hasOwn(PAYMENT_PROVIDERS, id) ? PAYMENT_PROVIDERS[id] : undefined;
  if (!provider?.configured()) return new Response("Not found", { status: 404 });
  try {
    const event = await provider.parseWebhook(await request.text(), request.headers);
    if (event) await applyPayment(id, event);
    return new Response("OK");
  } catch (error) {
    if (error instanceof SignatureError) return new Response("Invalid signature", { status: 401 });
    await reportError(`payments.${id}`, error);
    return new Response("Error", { status: 500 }); // the provider will retry
  }
}
