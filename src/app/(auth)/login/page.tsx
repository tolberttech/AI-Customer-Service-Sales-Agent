import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { LoginForm } from "@/components/app/auth-forms";
import { safeNext } from "@/lib/safe-next";
import { env } from "@/server/env";
import { getUser } from "@/server/tenant";

export const metadata: Metadata = { title: "Sign in" };
export default async function Page({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const next = safeNext((await searchParams).next);
  if (await getUser()) redirect(next);
  return <LoginForm next={next} google={!!env.GOOGLE_CLIENT_ID} />;
}
