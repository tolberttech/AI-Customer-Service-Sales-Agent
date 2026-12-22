import { notFound } from "next/navigation";
import { updateSource } from "@/actions/agents";
import { ActionForm, Field, SelectField, Submit, TextArea } from "@/components/app/forms";
import { PageHeader, Panel } from "@/components/app/ui";
import { getTenant } from "@/server/tenant";

export const metadata = { title: "Knowledge source" };
export default async function Source({ params }: { params: Promise<{ workspace: string; id: string }> }) {
  const { workspace, id } = await params;
  const t = await getTenant(workspace);
  const s = await t.db((db) => db.knowledgeSource.findUnique({ where: { id } }));
  if (!s) notFound();
  const editable = (s.type === "TEXT" || s.type === "FAQ") && t.can("MANAGER");
  return (
    <>
      <PageHeader title={s.title} description={s.url ?? (editable ? undefined : "This is the text we read from the original.")} />
      <Panel>
        {editable ? (
          <ActionForm action={updateSource} workspace={workspace} hidden={{ id }} className="space-y-5"><Field label="Title" name="title" defaultValue={s.title} required /><SelectField label="Category" name="category" defaultValue={s.category} options={["general", "faq", "policies", "delivery", "payment", "pricing", "services", "booking", "contact", "support"].map((v) => ({ value: v, label: v }))} /><TextArea label="Text" name="content" defaultValue={s.content} rows={16} required /><Submit>Save</Submit></ActionForm>
        ) : <pre className="max-h-[70vh] overflow-auto font-sans text-sm whitespace-pre-wrap">{s.content || "Not processed yet."}</pre>}
      </Panel>
    </>
  );
}
