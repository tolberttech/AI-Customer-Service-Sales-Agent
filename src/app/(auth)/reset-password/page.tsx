import type { Metadata } from "next";
import Link from "next/link";
import { ResetForm } from "@/components/app/auth-forms";

export const metadata: Metadata = { title: "Choose a new password", referrer: "no-referrer" };
export default async function Page({ searchParams }: { searchParams: Promise<{ token?: string }> }) {
  const { token } = await searchParams;
  if (!token) return <p>This link has expired. <Link className="text-primary underline" href="/forgot-password">Request a new one</Link>.</p>;
  return <ResetForm token={token} />;
}
