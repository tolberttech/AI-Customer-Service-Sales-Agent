import { getTenant } from "@/server/tenant";

/** Lightweight change marker the inbox polls; it refreshes only when this value changes. */
export async function GET(request: Request, { params }: { params: Promise<{ workspace: string }> }) {
  const t = await getTenant((await params).workspace);
  const conversationId = new URL(request.url).searchParams.get("conversation");
  const marker = await t.db(async (db) => {
    const latest = await db.conversation.findFirst({ where: { isTest: false }, orderBy: { lastMessageAt: "desc" }, select: { id: true, lastMessageAt: true, status: true } });
    const open = conversationId ? await db.message.findFirst({ where: { conversationId }, orderBy: { createdAt: "desc" }, select: { id: true, delivery: true } }) : null;
    const waiting = await db.conversation.count({ where: { status: "WAITING", isTest: false } });
    const unread = await db.notification.count({ where: { readAt: null, OR: [{ userId: null }, { userId: t.user.id }] } });
    return JSON.stringify([latest, open, waiting, unread]);
  });
  return Response.json({ marker }, { headers: { "cache-control": "no-store" } });
}
