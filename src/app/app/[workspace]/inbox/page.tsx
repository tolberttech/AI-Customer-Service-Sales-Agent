import Link from "next/link";
import { LiveRefresh } from "@/components/app/live";
import { Empty, PageHeader, Pill, timeAgo } from "@/components/app/ui";
import { STATUS } from "@/components/app/status";
import type { Prisma } from "@/generated/prisma/client";
import { getTenant } from "@/server/tenant";

export const metadata = { title: "Inbox" };
const PAGE = 40;

export default async function Inbox({ params, searchParams }: { params: Promise<{ workspace: string }>; searchParams: Promise<{ view?: string; q?: string; page?: string }> }) {
  const { workspace } = await params;
  const { view = "open", q, page: p } = await searchParams;
  const page = Math.max(1, Number(p) || 1);
  const t = await getTenant(workspace);
  const views: Record<string, [string, Prisma.ConversationWhereInput]> = {
    open: ["Open", { status: { not: "RESOLVED" } }], waiting: ["Waiting", { status: "WAITING" }], mine: ["Mine", { status: "HUMAN", assigneeId: t.user.id }], ai: ["AI", { status: "AI" }], complaints: ["Complaints", { isComplaint: true }], resolved: ["Resolved", { status: "RESOLVED" }],
  };
  const filter = (views[view] ?? views.open)[1];
  const where: Prisma.ConversationWhereInput = { isTest: false, ...filter, ...(q ? { OR: [{ contact: { name: { contains: q, mode: "insensitive" } } }, { contact: { email: { contains: q, mode: "insensitive" } } }, { contact: { phone: { contains: q } } }, { messages: { some: { content: { contains: q, mode: "insensitive" } } } }] } : {}) };
  const { rows, team } = await t.db(async (db) => ({
    // Visitors who opened the chat but never wrote are not conversations worth showing.
    rows: await db.conversation.findMany({ where: { ...where, lastCustomerAt: { not: null } }, orderBy: { lastMessageAt: "desc" }, skip: (page - 1) * PAGE, take: PAGE + 1, include: { contact: { select: { name: true, email: true, phone: true } }, messages: { where: { role: { not: "SYSTEM" } }, orderBy: { createdAt: "desc" }, take: 1 } } }),
    team: await db.membership.findMany({ include: { user: { select: { id: true, name: true } } } }),
  }));
  const link = (o: Record<string, string>) => `/app/${workspace}/inbox?${new URLSearchParams({ view, ...(q ? { q } : {}), ...o })}`;
  return (
    <>
      <LiveRefresh workspace={workspace} />
      <PageHeader title="Inbox" />
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <nav aria-label="Conversation views" className="flex flex-wrap gap-1">{Object.entries(views).map(([k, [label]]) => <Link key={k} href={link({ view: k, page: "1" })} aria-current={k === view ? "page" : undefined} className="rounded-md px-3 py-1.5 text-sm hover:bg-muted aria-[current]:bg-accent aria-[current]:font-medium aria-[current]:text-accent-foreground">{label}</Link>)}</nav>
        <form className="flex gap-2"><input type="hidden" name="view" value={view} /><input name="q" defaultValue={q} className="field" aria-label="Search conversations" placeholder="Search messages" /></form>
      </div>
      {rows.length ? (
        <ul className="divide-y rounded-xl border bg-card">
          {rows.slice(0, PAGE).map((c) => {
            const [label, tone] = STATUS[c.status];
            return (
              <li key={c.id}><Link href={`/app/${workspace}/inbox/${c.id}`} className="grid gap-x-4 gap-y-1 px-5 py-4 hover:bg-muted sm:grid-cols-[1fr_auto]">
                <span className="flex min-w-0 items-center gap-2"><span className={`truncate ${c.unread ? "font-semibold" : "font-medium"}`}>{c.contact.name || c.contact.phone || c.contact.email || "Website visitor"}</span>{c.unread && <span className="size-2 shrink-0 rounded-full bg-primary"><span className="sr-only">Unread</span></span>}{c.isComplaint && <Pill tone="bad">Complaint</Pill>}</span>
                <span className="flex items-center gap-3 text-sm text-muted-foreground sm:row-span-2 sm:flex-col sm:items-end sm:gap-1"><Pill tone={tone}>{c.status === "HUMAN" ? (team.find((m) => m.userId === c.assigneeId)?.user?.name ?? label) : label}</Pill><time>{timeAgo(c.lastMessageAt)}</time></span>
                <span className="truncate text-sm text-muted-foreground">{c.messages[0]?.role === "CUSTOMER" ? "" : c.messages[0]?.role === "STAFF" ? "You: " : "AI: "}{c.messages[0]?.content}</span>
              </Link></li>
            );
          })}
        </ul>
      ) : <Empty title={q ? "No messages matched" : view === "waiting" ? "Nobody is waiting" : "No conversations here"}>{view === "open" && !q ? "Conversations appear as soon as a customer writes to one of your agents." : undefined}</Empty>}
      <div className="mt-4 flex justify-between text-sm">{page > 1 ? <Link className="text-primary hover:underline" href={link({ page: String(page - 1) })}>Newer</Link> : <span />}{rows.length > PAGE && <Link className="text-primary hover:underline" href={link({ page: String(page + 1) })}>Older</Link>}</div>
    </>
  );
}
