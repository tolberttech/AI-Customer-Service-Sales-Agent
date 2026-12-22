import Link from "next/link";
import { Empty, LinkButton, PageHeader, Pill } from "@/components/app/ui";
import { TEMPLATES } from "@/server/ai/templates";
import { getTenant } from "@/server/tenant";

export const metadata = { title: "Agents" };
export default async function Agents({ params }: { params: Promise<{ workspace: string }> }) {
  const { workspace } = await params;
  const t = await getTenant(workspace);
  const agents = await t.db((db) => db.agent.findMany({ orderBy: { createdAt: "asc" }, include: { channels: { select: { name: true } }, _count: { select: { conversations: { where: { isTest: false } } } } } }));
  return (
    <>
      <PageHeader title="Agents" description={`${agents.length} of ${t.entitlements.limits.agents.toLocaleString("en")} on your plan.`}>{t.can("ADMIN") && <LinkButton href={`/app/${workspace}/agents/new`}>New agent</LinkButton>}</PageHeader>
      {agents.length ? (
        <ul className="grid gap-4 md:grid-cols-2">
          {agents.map((a) => (
            <li key={a.id}><Link href={`/app/${workspace}/agents/${a.id}`} className="block rounded-xl border bg-card p-5 hover:border-primary">
              <div className="flex items-start justify-between gap-3"><h2 className="text-lg font-semibold">{a.name}</h2><Pill tone={a.enabled ? "good" : "neutral"}>{a.enabled ? "On" : "Off"}</Pill></div>
              <p className="mt-1 text-sm text-muted-foreground">{TEMPLATES.find((x) => x.key === a.template)?.name ?? "Custom agent"}</p>
              <p className="mt-4 text-sm">{a._count.conversations} conversations · {["Website", ...a.channels.map((c) => c.name)].join(", ")}</p>
            </Link></li>
          ))}
        </ul>
      ) : <Empty title="No agents yet" action={<LinkButton href={`/app/${workspace}/agents/new`}>Create an agent</LinkButton>}>An agent answers customers using your knowledge and catalog.</Empty>}
    </>
  );
}
