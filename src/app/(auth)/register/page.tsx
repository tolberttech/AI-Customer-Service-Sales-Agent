import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { RegisterForm } from "@/components/app/auth-forms";
import { safeNext } from "@/lib/safe-next";
import { env } from "@/server/env";
import { mailConfigured } from "@/server/mail";
import { getUser } from "@/server/tenant";

export const metadata: Metadata = { title: "Create account" };
export default async function Page({ searchParams }: { searchParams: Promise<{ next?: string; email?: string }> }) {
  const q = await searchParams;
  const next = safeNext(q.next);
  if (await getUser()) redirect(next);
  return <RegisterForm next={next} google={!!env.GOOGLE_CLIENT_ID} verify={mailConfigured()} email={q.email} />;
}
