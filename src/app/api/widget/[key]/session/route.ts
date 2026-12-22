import { AppError } from "@/server/errors";
import { kick } from "@/server/jobs/kick";
import { clientIp, rateLimit } from "@/server/rate-limit";
import { openVisitorSession, visitorConversation, visitorMessages, widgetAgent } from "@/server/widget";

/** Resumes the visitor's conversation, or starts one. */
export async function POST(request: Request, { params }: { params: Promise<{ key: string }> }) {
  try {
    const agent = await widgetAgent((await params).key);
    if (!agent) return Response.json({ error: "Chat not found" }, { status: 404 });
    const existing = await visitorConversation(agent, request.headers.get("x-visitor"));
    if (existing) return Response.json({ messages: await visitorMessages(agent.workspaceId, existing.id), status: existing.status });
    await rateLimit(`widget-session:${agent.id}:${clientIp(request.headers)}`, 10, 3600);
    const { token, conversation } = await openVisitorSession(agent);
    kick();
    return Response.json({ token, messages: await visitorMessages(agent.workspaceId, conversation.id), status: conversation.status });
  } catch (error) {
    if (error instanceof AppError) return Response.json({ error: error.message }, { status: error.status });
    throw error;
  }
}
