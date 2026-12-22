import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export function PageHeader({ title, description, children }: { title: string; description?: React.ReactNode; children?: React.ReactNode }) {
  return (
    <header className="mb-6 flex flex-wrap items-start justify-between gap-4">
      <div className="min-w-0">
        <h1 className="text-2xl font-semibold">{title}</h1>
        {description && <p className="mt-1 max-w-2xl text-sm text-muted-foreground">{description}</p>}
      </div>
      {children && <div className="flex flex-wrap items-center gap-2">{children}</div>}
    </header>
  );
}

export function Panel({ title, description, action, className, children, id }: { title?: string; description?: React.ReactNode; action?: React.ReactNode; className?: string; children: React.ReactNode; id?: string }) {
  return (
    <section id={id} className={cn("min-w-0 rounded-xl border bg-card p-5", className)}>
      {title && (
        <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold">{title}</h2>
            {description && <p className="mt-0.5 text-sm text-muted-foreground">{description}</p>}
          </div>
          {action}
        </div>
      )}
      {children}
    </section>
  );
}

export function Empty({ title, children, action }: { title: string; children?: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className="rounded-xl border border-dashed px-6 py-12 text-center">
      <p className="font-medium">{title}</p>
      {children && <p className="mx-auto mt-1 max-w-md text-sm text-muted-foreground">{children}</p>}
      {action && <div className="mt-5 flex justify-center">{action}</div>}
    </div>
  );
}

export function Stat({ label, value, note }: { label: string; value: React.ReactNode; note?: React.ReactNode }) {
  return (
    <div className="rounded-xl border bg-card p-4">
      <p className="text-sm text-muted-foreground">{label}</p>
      <p className="mt-1 font-heading text-2xl font-semibold">{value}</p>
      {note && <p className="mt-1 text-xs text-muted-foreground">{note}</p>}
    </div>
  );
}

const TONES = {
  neutral: "bg-secondary text-secondary-foreground",
  good: "bg-accent text-accent-foreground",
  warn: "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200",
  bad: "bg-destructive/12 text-destructive",
};
export type Tone = keyof typeof TONES;
export const Pill = ({ tone = "neutral", children }: { tone?: Tone; children: React.ReactNode }) => (
  <span className={cn("inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap", TONES[tone])}>{children}</span>
);

export const LinkButton = ({ href, variant, size, className, children, ...props }: { href: string; variant?: "default" | "outline" | "secondary" | "ghost"; size?: "default" | "sm" | "lg" } & React.ComponentProps<typeof Link>) => (
  <Link href={href} className={cn(buttonVariants({ variant, size }), className)} {...props}>{children}</Link>
);

export function DataTable({ head, children, label }: { head: string[]; children: React.ReactNode; label: string }) {
  return (
    <div className="relative overflow-x-auto rounded-xl border bg-card" tabIndex={0} role="region" aria-label={label}>
      <table className="w-full min-w-[640px] text-sm">
        <thead><tr className="border-b text-left text-muted-foreground">{head.map((h, i) => <th key={i} scope="col" className="px-4 py-3 font-medium whitespace-nowrap">{h || <span className="sr-only">Actions</span>}</th>)}</tr></thead>
        <tbody className="divide-y [&_td]:px-4 [&_td]:py-3 [&_td]:align-top">{children}</tbody>
      </table>
    </div>
  );
}

/** Explains a plan-gated page instead of hiding it. */
export function Upgrade({ slug, feature, children }: { slug: string; feature: string; children: React.ReactNode }) {
  return <Empty title={`${feature} is not in your current plan`} action={<LinkButton href={`/app/${slug}/billing`}>See plans</LinkButton>}>{children}</Empty>;
}

export function timeAgo(d: Date) {
  const s = Math.round((Date.now() - d.getTime()) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86_400) return `${Math.floor(s / 3600)} h ago`;
  if (s < 7 * 86_400) return `${Math.floor(s / 86_400)} d ago`;
  return d.toISOString().slice(0, 10);
}
export const Logo = ({ className }: { className?: string }) => (
  <span className={cn("inline-flex items-center gap-2 font-heading text-base font-semibold", className)}>
    <svg viewBox="0 0 28 28" className="size-7 shrink-0" aria-hidden><path d="M14 2C7.4 2 2 6.9 2 13c0 3 1.3 5.700 3.500 7.700L4.500 26l5.800-2.500c1.200.3 2.400.5 3.700.5 6.600 0 12-4.900 12-11S20.600 2 14 2Z" className="fill-primary" /><path d="m8.500 15 3.500-4 3.500 2.700 4-5" fill="none" strokeWidth="2.200" strokeLinecap="round" strokeLinejoin="round" className="stroke-primary-foreground" /></svg>
    AI Sales Agent Africa
  </span>
);
