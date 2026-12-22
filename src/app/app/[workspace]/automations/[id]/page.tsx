import { notFound } from "next/navigation";
import { saveAutomation } from "@/actions/settings";
import { ActionForm, CheckField, Field, SelectField, Submit } from "@/components/app/forms";
import { PageHeader, Panel, Upgrade } from "@/components/app/ui";
import { PLACEHOLDERS } from "@/server/automation-runner";
import { RECIPES } from "@/server/automation-recipes";
import { ACTIONS, CONDITION_FIELDS, TRIGGERS, type AutomationAction, type AutomationCondition } from "@/server/automations";
import { getTenant } from "@/server/tenant";

export const metadata = { title: "Automation" };
export default async function AutomationPage({ params, searchParams }: { params: Promise<{ workspace: string; id: string }>; searchParams: Promise<{ recipe?: string }> }) {
  const { workspace, id } = await params;
  const t = await getTenant(workspace);
  if (!t.entitlements.has("automations")) return <Upgrade slug={workspace} feature="Automations">Upgrade to create workflows.</Upgrade>;
  const { recipe: key } = await searchParams;
  const saved = id === "new" ? null : await t.db((db) => db.automation.findUnique({ where: { id } }));
  if (id !== "new" && !saved) notFound();
  const recipe = RECIPES.find((r) => r.key === key);
  const actions = ((saved?.actions as unknown as AutomationAction[]) ?? recipe?.actions ?? []) as AutomationAction[];
  const cond = (saved?.conditions as unknown as AutomationCondition[])?.[0] ?? recipe?.condition;
  const advanced = t.entitlements.has("advanced_automations");
  const opts = (o: Record<string, string | { label: string }>) => Object.entries(o).map(([value, l]) => ({ value, label: typeof l === "string" ? l : l.label }));
  return (
    <>
      <PageHeader title={saved ? saved.name : "New automation"} />
      <ActionForm action={saveAutomation} workspace={workspace} hidden={{ id: saved?.id }} className="max-w-3xl space-y-5">
        <Panel><Field label="Name" name="name" required defaultValue={saved?.name ?? recipe?.name} /></Panel>
        <Panel title="When"><SelectField label="Event" name="trigger" defaultValue={saved?.trigger ?? recipe?.trigger} options={opts(TRIGGERS)} />
          <div className="mt-5 grid gap-4 sm:grid-cols-3"><SelectField label="Only if" name="field" defaultValue={cond?.field ?? "any"} options={[{ value: "any", label: "Always" }, ...opts(CONDITION_FIELDS)]} /><SelectField label="Comparison" name="op" defaultValue={cond?.op} options={[{ value: "eq", label: "is" }, { value: "neq", label: "is not" }, { value: "gte", label: "is at least" }, { value: "contains", label: "contains" }]} /><Field label="Value" name="value" defaultValue={cond?.value} hint="For example: whatsapp, or 60" /></div>
        </Panel>
        <Panel title="Then" description={`Text can include ${PLACEHOLDERS.join(" ")}`}>
          <ol className="space-y-4">{[0, 1, 2].map((n) => <li key={n} className="grid gap-3 sm:grid-cols-[240px_1fr]"><SelectField label={`Action ${n + 1}`} name="action[]" defaultValue={actions[n]?.type ?? ""} options={[{ value: "", label: n ? "Nothing more" : "Choose an action" }, ...opts(ACTIONS)]} /><Field label="Text" name="text[]" defaultValue={actions[n]?.text} maxLength={1000} hint={n === 0 ? "Message, reminder, tag, or stage name such as QUALIFIED" : undefined} /></li>)}</ol>
        </Panel>
        <Panel title="Control" description="Customer messages, quotations and orders wait for a manager to approve them.">
          <div className="grid gap-5 sm:grid-cols-2">
            <CheckField label="Run without approval" name="autoRun" defaultChecked={!!saved && !saved.requiresApproval && actions.some((a) => ACTIONS[a.type].sensitive)} disabled={!t.can("ADMIN")} hint={t.can("ADMIN") ? "Sends customer messages and prepares quotations and orders by itself." : "Only an administrator can turn this on."} />
            <Field label="Wait this many minutes first" name="delayMinutes" type="number" min={0} max={43200} defaultValue={saved?.delayMinutes ?? 0} disabled={!advanced} hint={advanced ? undefined : "Part of the Business plan"} />
          </div>
        </Panel>
        {t.can("MANAGER") && <Submit className="h-10">Save automation</Submit>}
      </ActionForm>
    </>
  );
}
