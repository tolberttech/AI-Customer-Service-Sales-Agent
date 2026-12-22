import { Bell, ChevronsUpDown } from "lucide-react";
import Link from "next/link";
import { SignOutButton } from "@/components/app/auth-forms";
import { Shell, type NavItem } from "@/components/app/shell";
import { ThemeToggle } from "@/components/app/theme-toggle";
import { LinkButton } from "@/components/app/ui";
import { getTenant } from "@/server/tenant";

export default async function WorkspaceLayout({ children, params }: { children: React.ReactNode; params: Promise<{ workspace: string }> }) {
  const { workspace } = await params;
  const t = await getTenant(workspace);
  const base = `/app/${workspace}`;
  const counts = await t.db(async (db) => ({
    waiting: await db.conversation.count({ where: { status: "WAITING", isTest: false } }),
    unread: await db.notification.count({ where: { readAt: null, OR: [{ userId: null }, { userId: t.user.id }] } }),
    approvals: await db.automationRun.count({ where: { status: "awaiting_approval" } }),
  }));
  const item = (href: string, label: string, icon: NavItem["icon"], badge?: number): NavItem => ({ href: href ? `${base}/${href}` : base, label, icon, badge });
  const admin = t.can("ADMIN");
  const manager = t.can("MANAGER");
  const sub = t.entitlements.subscription;
  const ws = t.workspace;
  return (
    <Shell
      top={<Link href="/app?all=1" className="flex items-center gap-2 rounded-md px-2 py-1.5 hover:bg-muted"><span className="min-w-0 flex-1"><span className="block truncate font-heading font-semibold">{ws.name}</span><span className="block text-xs text-muted-foreground">{t.entitlements.plan.name}{sub?.status === "TRIALING" ? " trial" : ""} plan</span></span><ChevronsUpDown className="size-4 text-muted-foreground" aria-label="Switch business" /></Link>}
      groups={[
        { items: [item("", "Overview", "LayoutDashboard"), item("inbox", "Inbox", "Inbox", counts.waiting), item("leads", "Leads", "Target"), item("customers", "Customers", "UserSquare2"), item("sales", "Orders & bookings", "Receipt"), item("analytics", "Analytics", "BarChart3")] },
        { label: "Your AI", items: [item("agents", "Agents", "Bot"), item("knowledge", "Knowledge", "BookOpen"), item("catalog", "Catalog", "Package"), ...(manager ? [item("automations", "Automations", "Workflow", counts.approvals)] : []), ...(admin ? [item("integrations", "Channels", "Plug")] : [])] },
        { label: "Business", items: [...(admin ? [item("team", "Team", "Users"), item("settings", "Settings", "Settings")] : []), item("billing", "Billing", "CreditCard"), item("support", "Support", "LifeBuoy")] },
      ]}
      banner={
        <>
          {ws.isDemo && <p className="bg-amber-100 px-4 py-2 text-center text-sm font-medium text-amber-950 dark:bg-amber-950 dark:text-amber-100">Demo workspace. Every customer, order and number here is sample data.</p>}
          {ws.status === "SUSPENDED" && <p role="alert" className="bg-destructive px-4 py-2 text-center text-sm font-medium text-white dark:text-black">This business is suspended: {ws.suspendedReason}. Agents are not replying. Contact support.</p>}
          {sub?.status === "PAST_DUE" && <p role="alert" className="bg-amber-100 px-4 py-2 text-center text-sm text-amber-950 dark:bg-amber-950 dark:text-amber-100">Your last payment is overdue. <Link className="font-medium underline" href={`${base}/billing`}>Pay now</Link> to keep your plan.</p>}
        </>
      }
      bottom={<div className="flex items-center justify-between gap-2"><div className="min-w-0 pl-2"><p className="truncate text-sm font-medium">{t.user.name}</p><p className="text-xs text-muted-foreground">{t.role.toLowerCase()}</p></div><SignOutButton size="sm" /></div>}
      actions={<><LinkButton href={`${base}#notifications`} variant="ghost" size="sm" aria-label={`${counts.unread} unread notifications`}><Bell aria-hidden />{counts.unread > 0 && <span className="tabular-nums">{counts.unread}</span>}</LinkButton><ThemeToggle /></>}
    >
      {children}
    </Shell>
  );
}
