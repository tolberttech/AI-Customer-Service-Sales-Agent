import { Check } from "lucide-react";
import Link from "next/link";
import { finishSetup } from "@/actions/workspace";
import { ActionForm, Submit } from "@/components/app/forms";
import { PageHeader } from "@/components/app/ui";
import { getTenant } from "@/server/tenant";

export default async function Setup({ params }: { params: Promise<{ workspace: string }> }) {
  const { workspace } = await params;
  const t = await getTenant(workspace);
  const s = await t.db(async (db) => ({
    agent: await db.agent.findFirst({ orderBy: { createdAt: "asc" } }), sources: await db.knowledgeSource.count(), products: await db.product.count(),
    tested: await db.conversation.count({ where: { isTest: true } }), live: await db.conversation.count({ where: { isTest: false } }), channels: await db.channel.count(),
  }));
  const hours = Object.values(t.workspace.hours as object).some(Boolean);
  const steps = [
    { done: hours, title: "Set your opening hours", body: "So customers know when a person will reply.", href: "settings" },
    { done: s.sources > 0, title: "Add your business information", body: "Policies, FAQs, price lists or your website.", href: "knowledge" },
    { done: s.products > 0, title: "Add products or services", body: "The AI quotes prices only from here.", href: "catalog" },
    { done: s.tested > 0, title: "Try your assistant", body: "Ask what your customers ask, and fix any gaps.", href: `agents/${s.agent?.id}#test` },
    { done: s.live > 0 || s.channels > 0, title: "Go live", body: "Add the chat to your website or connect a channel.", href: `agents/${s.agent?.id}#install` },
  ];
  return (
    <div className="max-w-2xl">
      <PageHeader title={`Get ${t.workspace.name} ready`} description={t.entitlements.subscription?.status === "TRIALING" ? `Your ${t.entitlements.plan.name} trial runs until ${t.entitlements.subscription.periodEnd?.toISOString().slice(0, 10)}. No card is needed.` : undefined} />
      <ol className="divide-y rounded-xl border bg-card">
        {steps.map((x) => (
          <li key={x.title}><Link href={`/app/${workspace}/${x.href}`} className="flex items-start gap-4 p-5 hover:bg-muted">
            <span className={`mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full border-2 ${x.done ? "border-primary bg-primary text-primary-foreground" : "border-input"}`}>{x.done && <Check className="size-4" aria-label="Done" />}</span>
            <span><span className="block font-medium">{x.title}</span><span className="text-sm text-muted-foreground">{x.body}</span></span>
          </Link></li>
        ))}
      </ol>
      {t.can("ADMIN") && !t.workspace.onboardedAt && <ActionForm action={finishSetup} workspace={workspace} className="mt-5"><Submit variant={steps.every((x) => x.done) ? "default" : "outline"}>Go to dashboard</Submit></ActionForm>}
    </div>
  );
}
