import Link from "next/link";
import { addFaq, addTextSource, addUrl, approveSource, deleteSource, refreshSource, uploadFiles } from "@/actions/agents";
import { ActionButton, ActionForm, Field, SelectField, Submit, TextArea } from "@/components/app/forms";
import { LiveRefreshWhile } from "@/components/app/refresh-while";
import { DataTable, Empty, PageHeader, Panel, Pill, timeAgo, type Tone } from "@/components/app/ui";
import { embeddingProvider } from "@/server/knowledge/embeddings";
import { searchKnowledge } from "@/server/knowledge/search";
import { getTenant } from "@/server/tenant";

export const metadata = { title: "Knowledge" };
const STATUS: Record<string, [string, Tone]> = { PENDING: ["Queued", "neutral"], PROCESSING: ["Reading", "neutral"], READY: ["Ready", "good"], NEEDS_REVIEW: ["Needs review", "warn"], FAILED: ["Failed", "bad"] };
const CATEGORIES = ["general", "faq", "policies", "delivery", "payment", "pricing", "services", "booking", "contact", "support"].map((v) => ({ value: v, label: v === "faq" ? "FAQ" : v[0].toUpperCase() + v.slice(1) }));

export default async function Knowledge({ params, searchParams }: { params: Promise<{ workspace: string }>; searchParams: Promise<{ q?: string }> }) {
  const { workspace } = await params;
  const { q } = await searchParams;
  const t = await getTenant(workspace);
  const sources = await t.db((db) => db.knowledgeSource.findMany({ orderBy: { createdAt: "desc" }, select: { id: true, type: true, title: true, category: true, status: true, error: true, flags: true, updatedAt: true, _count: { select: { chunks: true } } } }));
  const results = q ? await searchKnowledge(t.workspace.id, q.slice(0, 300), 5) : null;
  const edit = t.can("MANAGER");
  return (
    <>
      <LiveRefreshWhile active={sources.some((s) => s.status === "PENDING" || s.status === "PROCESSING")} />
      <PageHeader title="Knowledge" description={`Everything your agents may say about your business. ${sources.length} of ${t.entitlements.limits.sources.toLocaleString("en")} sources used.`} />
      {edit && (
        <div className="mb-6 grid gap-4 lg:grid-cols-2">
          <Panel title="Upload documents" description="PDF, Word, TXT, MD, CSV, or a photo or scan. Up to 15 MB each."><ActionForm action={uploadFiles} workspace={workspace} reset className="space-y-4"><Field label="Files" name="files" type="file" multiple required accept=".pdf,.docx,.txt,.md,.csv,.png,.jpg,.jpeg" /><SelectField label="Category" name="category" options={CATEGORIES} /><Submit>Upload</Submit></ActionForm></Panel>
          <Panel title="Add a web page" description="We read the text of one public page. Refresh it when it changes."><ActionForm action={addUrl} workspace={workspace} reset className="space-y-4"><Field label="Page address" name="url" type="url" required placeholder="https://example.com/delivery" /><SelectField label="Category" name="category" options={CATEGORIES} /><Submit>Add page</Submit></ActionForm></Panel>
          <Panel title="Add a question and answer"><ActionForm action={addFaq} workspace={workspace} reset className="space-y-4"><Field label="Question" name="question" required minLength={5} placeholder="Do you deliver on Sundays?" /><TextArea label="Answer" name="answer" required rows={3} /><Submit>Add FAQ</Submit></ActionForm></Panel>
          <Panel title="Write it yourself" description="Policies, procedures or anything else."><ActionForm action={addTextSource} workspace={workspace} reset className="space-y-4"><div className="grid gap-4 sm:grid-cols-2"><Field label="Title" name="title" required minLength={2} placeholder="Refund policy" /><SelectField label="Category" name="category" options={CATEGORIES} /></div><TextArea label="Text" name="content" required minLength={10} rows={3} /><Submit>Add text</Submit></ActionForm></Panel>
        </div>
      )}
      {sources.length ? (
        <DataTable label="Knowledge sources" head={["Source", "Category", "Status", "Updated", ""]}>
          {sources.map((s) => {
            const [label, tone] = STATUS[s.status];
            return (
              <tr key={s.id}>
                <td className="max-w-md"><Link href={`/app/${workspace}/knowledge/${s.id}`} className="font-medium break-words hover:underline">{s.title}</Link><p className="text-xs text-muted-foreground">{s.type === "URL" ? "Web page" : s.type === "FAQ" ? "FAQ" : s.type === "FILE" ? "File" : "Text"}{s._count.chunks ? `, ${s._count.chunks} passages` : ""}</p>{s.error && <p className="mt-1 text-xs text-destructive">{s.error}</p>}{s.status === "NEEDS_REVIEW" && <p className="mt-1 text-xs">Paused: {s.flags.join("; ")}. Read it before approving.</p>}</td>
                <td>{CATEGORIES.find((c) => c.value === s.category)?.label}</td><td><Pill tone={tone}>{label}</Pill></td><td className="whitespace-nowrap text-muted-foreground">{timeAgo(s.updatedAt)}</td>
                <td>{edit && <div className="flex justify-end gap-1">{s.status === "NEEDS_REVIEW" && <ActionButton action={approveSource} workspace={workspace} hidden={{ id: s.id }} size="sm" variant="outline" confirm="Approve this source? Your agents will start using its content.">Approve</ActionButton>}{(s.type === "URL" || s.status === "FAILED") && <ActionButton action={refreshSource} workspace={workspace} hidden={{ id: s.id }} size="sm" variant="ghost">{s.status === "FAILED" ? "Try again" : "Refresh"}</ActionButton>}<ActionButton action={deleteSource} workspace={workspace} hidden={{ id: s.id }} size="sm" variant="ghost" confirm={`Delete “${s.title}”? Your agents will stop using it.`}>Delete</ActionButton></div>}</td>
              </tr>
            );
          })}
        </DataTable>
      ) : <Empty title="Your agents don't know anything yet">Start with delivery, payment and refund policies. Those are what customers ask about most.</Empty>}
      <Panel title="Check what the AI will find" className="mt-6" description={embeddingProvider() ? "Searches by meaning and by words." : "Searching by words only. Meaning-based search turns on when the platform has an embedding provider."}>
        <form className="flex gap-2"><input name="q" defaultValue={q} className="field" aria-label="Search knowledge" placeholder="How long does delivery take?" /><Submit variant="outline" className="h-auto">Search</Submit></form>
        {results && (results.length ? <ul className="mt-4 space-y-3">{results.map((r) => <li key={r.id} className="rounded-lg border p-3 text-sm"><p className="font-medium">{r.title}</p><p className="mt-1 whitespace-pre-wrap text-muted-foreground">{r.content.slice(0, 400)}</p></li>)}</ul> : <p className="mt-4 text-sm text-muted-foreground">Nothing matched. The agent would say it doesn&apos;t know.</p>)}
      </Panel>
    </>
  );
}
