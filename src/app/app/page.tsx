import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { SignOutButton } from "@/components/app/auth-forms";
import { LinkButton, Logo } from "@/components/app/ui";
import { systemDb } from "@/server/db";
import { requireUser } from "@/server/tenant";

export const metadata: Metadata = { title: "Your businesses" };
export default async function Workspaces({ searchParams }: { searchParams: Promise<{ all?: string }> }) {
  const user = await requireUser();
  const list = await systemDb.membership.findMany({ where: { userId: user.id }, include: { workspace: true }, orderBy: { createdAt: "asc" } });
  const { all } = await searchParams;
  if (!list.length) redirect("/app/new");
  if (list.length === 1 && !all) redirect(`/app/${list[0].workspace.slug}`);
  return (
    <main className="mx-auto max-w-xl px-4 py-14">
      <div className="flex items-center justify-between"><Logo /><SignOutButton /></div>
      <h1 className="mt-10 mb-5 text-2xl font-semibold">Your businesses</h1>
      <ul className="divide-y rounded-xl border bg-card">{list.map((m) => <li key={m.id}><Link href={`/app/${m.workspace.slug}`} className="flex items-center justify-between px-5 py-4 hover:bg-muted"><span className="font-medium">{m.workspace.name}</span><span className="text-sm text-muted-foreground">{m.role.toLowerCase()}</span></Link></li>)}</ul>
      <div className="mt-5 flex gap-3"><LinkButton href="/app/new" variant="outline">Add a business</LinkButton>{user.isSuperAdmin && <LinkButton href="/admin" variant="ghost">Platform admin</LinkButton>}</div>
    </main>
  );
}
