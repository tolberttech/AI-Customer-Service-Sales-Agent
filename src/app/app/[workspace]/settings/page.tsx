import Link from "next/link";
import { deleteWorkspace, updateHours, updatePolicies, updateProfile } from "@/actions/workspace";
import { ActionForm, Field, SelectField, Submit, TextArea } from "@/components/app/forms";
import { DataTable, PageHeader, Panel } from "@/components/app/ui";
import { COUNTRIES } from "@/lib/money";
import { DAYS, type Hours } from "@/lib/time";
import { getTenant } from "@/server/tenant";

export const metadata = { title: "Settings" };
const NAMES = { mon: "Monday", tue: "Tuesday", wed: "Wednesday", thu: "Thursday", fri: "Friday", sat: "Saturday", sun: "Sunday" };
export default async function Settings({ params }: { params: Promise<{ workspace: string }> }) {
  const { workspace } = await params;
  const t = await getTenant(workspace);
  if (!t.can("ADMIN")) return <p>Only administrators can change settings.</p>;
  const w = t.workspace;
  const hours = w.hours as Hours;
  const { log, views } = await t.db(async (db) => ({
    log: await db.auditLog.findMany({ where: { action: { not: "conversation.view" } }, orderBy: { createdAt: "desc" }, take: 40 }),
    views: await db.auditLog.findMany({ where: { action: "conversation.view" }, orderBy: { createdAt: "desc" }, take: 40 }),
  }));
  return (
    <>
      <PageHeader title="Settings" description="Your agents use these details when customers ask." />
      <div className="max-w-3xl space-y-5">
        <Panel title="Business profile"><ActionForm action={updateProfile} workspace={workspace} className="space-y-5"><Field label="Business name" name="name" defaultValue={w.name} required /><TextArea label="About the business" name="about" defaultValue={w.about} maxLength={2000} />
          <div className="grid gap-5 sm:grid-cols-3"><SelectField label="Country" name="country" defaultValue={w.country} options={Object.entries(COUNTRIES).map(([value, c]) => ({ value, label: c.name }))} /><Field label="Currency" name="currency" defaultValue={w.currency} maxLength={3} hint="Used for new prices and orders" /><Field label="Time zone" name="timezone" defaultValue={w.timezone} /></div>
          <div className="grid gap-5 sm:grid-cols-2"><Field label="Phone" name="phone" type="tel" defaultValue={w.phone ?? ""} /><Field label="Email" name="email" type="email" defaultValue={w.email ?? ""} /><Field label="Website" name="website" defaultValue={w.website ?? ""} /><Field label="Address" name="address" defaultValue={w.address ?? ""} /></div>
          <TextArea label="How customers pay you" name="paymentInfo" defaultValue={w.paymentInfo} maxLength={1000} hint="For example: pay by MoMo to 055 000 0000, or cash on delivery in Accra. The AI shares this with customers." /><Field label="Online checkout page (optional)" name="checkoutUrl" type="url" defaultValue={w.checkoutUrl ?? ""} /><Submit>Save profile</Submit></ActionForm></Panel>
        <Panel title="Opening hours" description={`Times are in ${w.timezone}. A closing time before the opening time means past midnight.`}><ActionForm action={updateHours} workspace={workspace}><ul className="space-y-3">{DAYS.map((d) => <li key={d} className="grid grid-cols-2 items-center gap-3 sm:grid-cols-[160px_130px_130px]"><label className="col-span-2 flex items-center gap-3 text-sm sm:col-span-1"><input type="checkbox" name={`${d}_open`} defaultChecked={!!hours[d]} className="size-5 accent-primary" />{NAMES[d]}</label><input type="time" name={`${d}_from`} aria-label={`${NAMES[d]} opens`} defaultValue={hours[d]?.[0] ?? "08:00"} className="field" /><input type="time" name={`${d}_to`} aria-label={`${NAMES[d]} closes`} defaultValue={hours[d]?.[1] ?? "18:00"} className="field" /></li>)}</ul><Submit className="mt-5">Save hours</Submit></ActionForm></Panel>
        {t.can("OWNER") && <Panel title="Data and handover"><ActionForm action={updatePolicies} workspace={workspace} className="space-y-5"><div className="grid gap-5 sm:grid-cols-2"><Field label="Delete conversations after (days)" name="retentionDays" type="number" min={0} max={3650} defaultValue={w.retentionDays} hint="Counted from the last message. 0 keeps them forever." /><Field label="Return to AI after staff are quiet for (minutes)" name="humanIdleReturn" type="number" min={0} max={10080} defaultValue={w.humanIdleReturn} hint="0 means the AI waits until someone returns the conversation." /></div><Submit>Save</Submit></ActionForm></Panel>}
        <Panel title="Activity log" description="Changes made by your team."><DataTable label="Activity log" head={["When", "Who", "What"]}>{log.map((l) => <tr key={l.id}><td className="whitespace-nowrap">{l.createdAt.toISOString().slice(0, 16).replace("T", " ")}</td><td>{l.actorLabel}</td><td>{l.action}</td></tr>)}</DataTable></Panel>
        <Panel title="Conversation access" description="Who opened which customer conversation. Repeat views within an hour are recorded once.">{views.length ? <DataTable label="Conversation access" head={["When", "Who", "Conversation"]}>{views.map((l) => <tr key={l.id}><td className="whitespace-nowrap">{l.createdAt.toISOString().slice(0, 16).replace("T", " ")}</td><td>{l.actorLabel}</td><td><Link className="text-primary hover:underline" href={`/app/${workspace}/inbox/${l.target}`}>Open</Link></td></tr>)}</DataTable> : <p className="text-sm text-muted-foreground">No conversations have been opened yet.</p>}</Panel>
        {t.can("OWNER") && <details className="rounded-xl border bg-card p-5"><summary className="cursor-pointer text-sm font-medium text-destructive">Delete this business</summary><ActionForm action={deleteWorkspace} workspace={workspace} className="mt-4 max-w-md space-y-3"><p className="text-sm text-muted-foreground">Deletes agents, knowledge, customers, conversations and orders for good. Paid time is not refunded automatically.</p><Field label={`Type “${w.name}” to confirm`} name="confirm" required autoComplete="off" /><Submit variant="destructive">Delete business</Submit></ActionForm></details>}
      </div>
    </>
  );
}
