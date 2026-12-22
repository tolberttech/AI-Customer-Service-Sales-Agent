"use client";

import { BarChart3, Bell, BookOpen, Bot, Building2, CreditCard, Inbox, LayoutDashboard, LifeBuoy, Menu, Package, Plug, Receipt, Settings, Target, Users, UserSquare2, Workflow, X, ServerCog, AlertTriangle, ScrollText, Tag } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const ICONS = { BarChart3, Bell, BookOpen, Bot, Building2, CreditCard, Inbox, LayoutDashboard, LifeBuoy, Package, Plug, Receipt, Settings, Target, Users, UserSquare2, Workflow, ServerCog, AlertTriangle, ScrollText, Tag };
export interface NavItem {
  href: string;
  label: string;
  icon: keyof typeof ICONS;
  badge?: number;
}

export function Shell({ groups, top, bottom, banner, actions, children }: { groups: { label?: string; items: NavItem[] }[]; top: React.ReactNode; bottom: React.ReactNode; banner?: React.ReactNode; actions?: React.ReactNode; children: React.ReactNode }) {
  const path = usePathname();
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("keydown", esc);
    return () => document.removeEventListener("keydown", esc);
  }, [open]);
  const root = groups[0].items[0].href;
  return (
    <div className="lg:grid lg:grid-cols-[248px_1fr]">
      <a href="#content" className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:bg-card focus:p-3">Skip to content</a>
      {open && <button aria-label="Close menu" className="fixed inset-0 z-30 bg-black/45 lg:hidden" onClick={() => setOpen(false)} />}
      <aside id="sidebar" className={cn("fixed inset-y-0 left-0 z-40 flex w-[272px] flex-col border-r bg-sidebar lg:sticky lg:top-0 lg:h-dvh lg:w-auto", open ? "flex" : "hidden lg:flex")}>
        <div className="flex items-center gap-2 border-b p-3"><div className="min-w-0 flex-1">{top}</div><Button variant="ghost" size="icon" className="lg:hidden" aria-label="Close menu" onClick={() => setOpen(false)}><X /></Button></div>
        <nav aria-label="Dashboard" className="flex-1 space-y-5 overflow-y-auto p-3">
          {groups.map((g, i) => (
            <div key={i}>
              {g.label && <p className="mb-1 px-3 text-xs font-medium text-muted-foreground">{g.label}</p>}
              <ul className="space-y-0.5">
                {g.items.map((n) => {
                  const Icon = ICONS[n.icon];
                  const active = n.href === root ? path === root : path === n.href || path.startsWith(`${n.href}/`);
                  return (
                    <li key={n.href}>
                      <Link href={n.href} onClick={() => setOpen(false)} aria-current={active ? "page" : undefined} className={cn("flex h-10 items-center gap-3 rounded-md px-3 text-sm lg:h-9", active ? "bg-sidebar-accent font-medium text-sidebar-accent-foreground" : "hover:bg-muted")}>
                        <Icon className="size-4 shrink-0" aria-hidden />{n.label}
                        {!!n.badge && <span className="ml-auto rounded-full bg-primary px-1.5 text-xs font-medium text-primary-foreground tabular-nums"><span className="sr-only">Waiting: </span>{n.badge}</span>}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </nav>
        <div className="border-t p-3">{bottom}</div>
      </aside>
      <div className="min-w-0">
        {banner}
        <div className="flex h-14 items-center justify-between gap-2 border-b bg-card px-4 lg:justify-end">
          <Button variant="ghost" size="icon" className="lg:hidden" aria-label="Open menu" aria-expanded={open} aria-controls="sidebar" onClick={() => setOpen(true)}><Menu /></Button>
          <div className="flex items-center gap-1">{actions}</div>
        </div>
        <main id="content" className="mx-auto max-w-6xl p-4 sm:p-6 lg:p-8">{children}</main>
      </div>
    </div>
  );
}
