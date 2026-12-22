import type { Metadata } from "next";
import { acceptInvite } from "@/actions/workspace";
import { SignOutButton } from "@/components/app/auth-forms";
import { ActionForm, Submit } from "@/components/app/forms";
import { LinkButton } from "@/components/app/ui";
import { sha256 } from "@/server/crypto";
import { systemDb } from "@/server/db";
import { getUser } from "@/server/tenant";

export const metadata: Metadata = { title: "Invitation", referrer: "no-referrer" };
export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const invite = await systemDb.invitation.findUnique({ where: { tokenHash: sha256(token) } });
  if (!invite || invite.acceptedAt || invite.expiresAt < new Date()) return <><h1 className="text-2xl font-semibold">This invitation has expired</h1><p className="mt-3 text-muted-foreground">Ask the person who invited you to send a new one.</p></>;
  const [ws, user] = await Promise.all([systemDb.workspace.findUniqueOrThrow({ where: { id: invite.workspaceId } }), getUser()]);
  const next = encodeURIComponent(`/invite/${token}`);
  return (
    <>
      <h1 className="text-2xl font-semibold">Join {ws.name}</h1>
      <p className="mt-3 text-muted-foreground">You were invited as {invite.role.toLowerCase()} using {invite.email}.</p>
      {!user ? <div className="mt-6 flex gap-3"><LinkButton href={`/register?next=${next}&email=${encodeURIComponent(invite.email)}`}>Create account</LinkButton><LinkButton href={`/login?next=${next}`} variant="outline">Sign in</LinkButton></div>
        : user.email.toLowerCase() === invite.email ? <ActionForm action={acceptInvite} hidden={{ token }} className="mt-6"><Submit>Accept invitation</Submit></ActionForm>
        : <div className="mt-6"><p className="mb-3 text-sm">You are signed in as {user.email}. Sign out to continue with {invite.email}.</p><SignOutButton to={`/invite/${token}`} variant="outline" /></div>}
    </>
  );
}
