import type { Metadata } from "next";
import { SignOutButton } from "@/components/app/auth-forms";
import { Shell } from "@/components/app/shell";
import { ThemeToggle } from "@/components/app/theme-toggle";
import { LinkButton } from "@/components/app/ui";
import { systemDb } from "@/server/db";
import { requireSuperAdmin } from "@/server/tenant";

export const metadata: Metadata = { title: { default: "Platform admin", template: "%s · Platform admin" }, robots: { index: false } };
export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const user = await requireSuperAdmin();
  const [tickets, errors] = await Promise.all([systemDb.supportTicket.count({ where: { status: "open" } }), systemDb.systemError.count({ where: { resolvedAt: null } })]);
  return (
    <Shell top={<p className="px-2 font-heading font-semibold">Platform admin</p>}
      groups={[{ items: [{ href: "/admin", label: "Overview", icon: "LayoutDashboard" }, { href: "/admin/businesses", label: "Businesses", icon: "Building2" }, { href: "/admin/users", label: "Users", icon: "Users" }, { href: "/admin/plans", label: "Plans & pricing", icon: "Tag" }, { href: "/admin/ai", label: "AI & integrations", icon: "Bot" }, { href: "/admin/support", label: "Support", icon: "LifeBuoy", badge: tickets }, { href: "/admin/system", label: "System health", icon: "ServerCog", badge: errors }, { href: "/admin/audit", label: "Audit log", icon: "ScrollText" }] }]}
      bottom={<div className="flex items-center justify-between"><p className="truncate pl-2 text-sm">{user.name}</p><SignOutButton size="sm" /></div>} actions={<><LinkButton href="/app?all=1" variant="ghost" size="sm">My businesses</LinkButton><ThemeToggle /></>}>{children}</Shell>
  );
}
