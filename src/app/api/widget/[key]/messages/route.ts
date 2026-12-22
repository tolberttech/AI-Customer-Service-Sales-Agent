import { z } from "zod";
import { receiveMessage, replyToCustomer } from "@/server/conversations";
import { systemDb } from "@/server/db";
import { AppError } from "@/server/errors";
import { kick } from "@/server/jobs/kick";
import { clientIp, rateLimit } from "@/server/rate-limit";
import { visitorConversation, visitorMessages, widgetAgent } from "@/server/widget";

export const maxDuration = 120;
const Body = z.union([
  z.object({ text: z.string().trim().min(1).max(2000), id: z.uuid() }),
  z.object({ rating: z.int().min(1).max(5) }),
]);

async function load(request: Request, key: string) {
  const agent = await widgetAgent(key);
  const conversation = agent && (await visitorConversation(agent, request.headers.get("x-visitor")));
  if (!agent || !conversation) throw new AppError("This chat session has ended. Please reload.", 401);
  return { agent, conversation };
}

/** Polled by the widget to pick up staff replies. */
export async function GET(request: Request, { params }: { params: Promise<{ key: string }> }) {
  try {
    const { agent, conversation } = await load(request, (await params).key);
    const after = new Date(new URL(request.url).searchParams.get("after") ?? 0);
    return Response.json({ status: conversation.status, messages: await visitorMessages(agent.workspaceId, conversation.id, Number.isNaN(after.getTime()) ? undefined : after) });
  } catch (error) {
    if (error instanceof AppError) return Response.json({ error: error.message }, { status: error.status });
    throw error;
  }
}

export async function POST(request: Request, { params }: { params: Promise<{ key: string }> }) {
  try {
    const { agent, conversation } = await load(request, (await params).key);
    const body = Body.safeParse(await request.json().catch(() => null));
    if (!body.success) throw new AppError("Please enter a message of up to 2,000 characters.");
    if ("rating" in body.data) {
      await systemDb.conversation.update({ where: { id: conversation.id }, data: { rating: body.data.rating } });
      return Response.json({ ok: true });
    }
    await Promise.all([
      rateLimit(`widget-msg:${conversation.id}`, 15, 60),
      rateLimit(`widget-msg-ip:${agent.id}:${clientIp(request.headers)}`, 120, 3600),
    ]);
    const started = new Date();
    await receiveMessage(agent.workspaceId, conversation.id, body.data.text, body.data.id);
    await replyToCustomer(agent.workspaceId, conversation.id);
    kick();
    const fresh = await systemDb.conversation.findUniqueOrThrow({ where: { id: conversation.id } });
    const messages = (await visitorMessages(agent.workspaceId, conversation.id, new Date(started.getTime() - 1))).filter((m) => m.from !== "you");
    return Response.json({ status: fresh.status, messages });
  } catch (error) {
    if (error instanceof AppError) return Response.json({ error: error.message }, { status: error.status });
    throw error;
  }
}
