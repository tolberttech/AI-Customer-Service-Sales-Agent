import Link from "next/link";
import { Logo } from "@/components/app/ui";

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center px-4 py-10">
      <Link href="/" className="mb-8 self-start" aria-label="AI Sales Agent Africa home"><Logo /></Link>
      <div className="rounded-xl border bg-card p-6 sm:p-8">{children}</div>
    </main>
  );
}
