import { changeRole, inviteMember, removeMember, revokeInvite } from "@/actions/workspace";
import { ActionButton, ActionForm, Field, ResultValues, SelectField, Submit } from "@/components/app/forms";
import { DataTable, PageHeader, Panel } from "@/components/app/ui";
import type { Role } from "@/generated/prisma/client";
import { atLeast, getTenant } from "@/server/tenant";

export const metadata = { title: "Team" };
const ROLES: [Role, string, string][] = [["STAFF", "Staff", "Replies to customers and works on leads and orders"], ["MANAGER", "Manager", "Also edits knowledge, catalog and automations, and approves actions"], ["ADMIN", "Administrator", "Also manages agents, channels, team and settings"], ["OWNER", "Owner", "Everything, including billing and deleting the business"]];
export default async function Team({ params }: { params: Promise<{ workspace: string }> }) {
  const { workspace } = await params;
  const t = await getTenant(workspace);
  if (!t.can("ADMIN")) return <p>Only administrators can manage the team.</p>;
  const { members, invites } = await t.db(async (db) => ({ members: await db.membership.findMany({ orderBy: { createdAt: "asc" }, include: { user: { select: { id: true, name: true, email: true } } } }), invites: await db.invitation.findMany({ where: { acceptedAt: null, expiresAt: { gt: new Date() } } }) }));
  const options = ROLES.filter(([r]) => atLeast(t.role, r)).map(([value, label]) => ({ value, label }));
  return (
    <>
      <PageHeader title="Team" description={`${members.length + invites.length} of ${t.entitlements.limits.seats.toLocaleString("en")} places used.`} />
      <DataTable label="Team members" head={["Name", "Email", "Role", ""]}>
        {members.map((m) => <tr key={m.id}><td className="font-medium">{m.user.name}{m.userId === t.user.id ? " (you)" : ""}</td><td>{m.user.email}</td><td>{atLeast(t.role, m.role) ? <ActionForm action={changeRole} workspace={workspace} hidden={{ id: m.id }} className="flex items-center gap-2"><SelectField key={m.role} label={`Role for ${m.user.name}`} hideLabel name="role" defaultValue={m.role} options={options} /><Submit size="sm" variant="ghost">Change</Submit></ActionForm> : ROLES.find(([r]) => r === m.role)?.[1]}</td><td className="text-right">{m.userId !== t.user.id && atLeast(t.role, m.role) && <ActionButton action={removeMember} workspace={workspace} hidden={{ id: m.id }} size="sm" variant="ghost" confirm={`Remove ${m.user.name} from the team?`}>Remove</ActionButton>}</td></tr>)}
        {invites.map((i) => <tr key={i.id} className="text-muted-foreground"><td>Invited</td><td>{i.email}</td><td>{ROLES.find(([r]) => r === i.role)?.[1]}</td><td className="text-right"><ActionButton action={revokeInvite} workspace={workspace} hidden={{ id: i.id }} size="sm" variant="ghost">Cancel invitation</ActionButton></td></tr>)}
      </DataTable>
      <div className="mt-5 grid gap-5 lg:grid-cols-2">
        <Panel title="Invite someone"><ActionForm action={inviteMember} workspace={workspace} className="space-y-4"><Field label="Email" name="email" type="email" required /><SelectField label="Role" name="role" options={options} /><Submit>Send invitation</Submit><ResultValues labels={{ link: "Invitation link" }} /></ActionForm></Panel>
        <Panel title="What each role can do"><dl className="space-y-3 text-sm">{ROLES.map(([k, l, d]) => <div key={k}><dt className="font-medium">{l}</dt><dd className="text-muted-foreground">{d}</dd></div>)}</dl></Panel>
      </div>
    </>
  );
}
