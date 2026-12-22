import { createAgent } from "@/actions/agents";
import { ActionForm, Field, Submit } from "@/components/app/forms";
import { PageHeader } from "@/components/app/ui";
import { TEMPLATES } from "@/server/ai/templates";

export const metadata = { title: "New agent" };
export default async function NewAgent({ params }: { params: Promise<{ workspace: string }> }) {
  const { workspace } = await params;
  return (
    <>
      <PageHeader title="New agent" description="Pick a starting point. Everything can be changed afterwards." />
      <ActionForm action={createAgent} workspace={workspace} className="max-w-3xl space-y-6">
        <Field label="Agent name" name="name" required minLength={2} maxLength={80} placeholder="Ama from Accra Appliances" hint="Customers see this name." className="max-w-md" />
        <fieldset><legend className="mb-2 text-sm font-medium">Template</legend>
          <div className="grid gap-3 sm:grid-cols-2">
            {[...TEMPLATES, { key: "custom", name: "Start from scratch", description: "Write every instruction yourself." }].map((x, i) => (
              <label key={x.key} className="flex cursor-pointer gap-3 rounded-xl border bg-card p-4 has-checked:border-primary has-checked:bg-accent has-focus-visible:ring-3 has-focus-visible:ring-ring/25">
                <input type="radio" name="template" value={x.key} defaultChecked={i === 0} className="mt-1 accent-primary" /><span><span className="block font-medium">{x.name}</span><span className="text-sm text-muted-foreground">{x.description}</span></span>
              </label>
            ))}
          </div>
        </fieldset>
        <Submit>Create agent</Submit>
      </ActionForm>
    </>
  );
}
