import Link from "next/link";
import { ThemeToggle } from "@/components/app/theme-toggle";
import { LinkButton, Logo } from "@/components/app/ui";
import { getUser } from "@/server/tenant";

export default async function MarketingLayout({ children }: { children: React.ReactNode }) {
  const user = await getUser();
  return (
    <>
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:bg-card focus:p-3">Skip to content</a>
      <header className="border-b bg-card">
        <div className="mx-auto flex h-16 max-w-6xl items-center gap-2 px-4">
          <Link href="/" className="mr-auto" aria-label="AI Sales Agent Africa home"><Logo className="max-sm:[font-size:0]" /></Link>
          <nav className="flex items-center gap-1 sm:gap-2" aria-label="Main">
            <LinkButton href="/pricing" variant="ghost">Pricing</LinkButton>
            {user ? <LinkButton href="/app">Open dashboard</LinkButton> : <><LinkButton href="/login" variant="ghost">Sign in</LinkButton><LinkButton href="/register">Start free</LinkButton></>}
            <ThemeToggle />
          </nav>
        </div>
      </header>
      <main id="main">{children}</main>
      <footer className="border-t bg-card">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-4 py-8 text-sm text-muted-foreground">
          <Logo className="text-foreground" />
          <nav className="flex gap-5" aria-label="Footer"><Link href="/pricing" className="hover:text-foreground">Pricing</Link><Link href="/login" className="hover:text-foreground">Sign in</Link><Link href="/register" className="hover:text-foreground">Create account</Link></nav>
        </div>
      </footer>
    </>
  );
}
