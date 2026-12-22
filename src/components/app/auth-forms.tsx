"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { authClient } from "@/lib/auth-client";
import { Field } from "./forms";

type Outcome = { error?: { message?: string } | null };

function useSubmit(run: (v: Record<string, string>) => Promise<Outcome>, done: (v: Record<string, string>) => void) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  return {
    error, busy,
    onSubmit: async (e: React.FormEvent<HTMLFormElement>) => {
      e.preventDefault();
      const values = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
      setBusy(true);
      setError("");
      try {
        const r = await run(values);
        if (r.error) setError(r.error.message || "That didn't work. Please try again.");
        else done(values);
      } catch {
        setError("We couldn't reach the server. Check your connection and try again.");
      }
      setBusy(false);
    },
  };
}
const Alert = ({ children }: { children: string }) => (children ? <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">{children}</p> : null);

function Google({ next }: { next: string }) {
  return (
    <>
      <Button type="button" variant="outline" className="h-10 w-full" onClick={() => authClient.signIn.social({ provider: "google", callbackURL: next })}>Continue with Google</Button>
      <p className="my-4 text-center text-sm text-muted-foreground">or use your email</p>
    </>
  );
}

export function LoginForm({ next, google }: { next: string; google: boolean }) {
  const router = useRouter();
  const f = useSubmit((v) => authClient.signIn.email({ email: v.email, password: v.password, callbackURL: next }), () => { router.push(next); router.refresh(); });
  return (
    <>
      <h1 className="mb-6 text-2xl font-semibold">Sign in</h1>
      {google && <Google next={next} />}
      <form method="post" onSubmit={f.onSubmit} className="space-y-4">
        <Field label="Email" name="email" type="email" autoComplete="email" required />
        <Field label="Password" name="password" type="password" autoComplete="current-password" required />
        <Alert>{f.error}</Alert>
        <Button type="submit" className="h-10 w-full" disabled={f.busy}>{f.busy ? "Signing in…" : "Sign in"}</Button>
      </form>
      <div className="mt-6 flex justify-between text-sm"><Link className="text-primary hover:underline" href="/forgot-password">Forgot password?</Link><Link className="text-primary hover:underline" href={`/register?next=${encodeURIComponent(next)}`}>Create account</Link></div>
    </>
  );
}

export function RegisterForm({ next, google, verify, email }: { next: string; google: boolean; verify: boolean; email?: string }) {
  const router = useRouter();
  const [sent, setSent] = useState("");
  const f = useSubmit((v) => authClient.signUp.email({ name: v.name, email: v.email, password: v.password, callbackURL: next }), (v) => { if (verify) setSent(v.email); else { router.push(next); router.refresh(); } });
  if (sent) return <><h1 className="text-2xl font-semibold">Check your email</h1><p className="mt-3 text-muted-foreground">We sent a confirmation link to {sent}. Open it to finish creating your account.</p></>;
  return (
    <>
      <h1 className="mb-6 text-2xl font-semibold">Create your account</h1>
      {google && <Google next={next} />}
      <form method="post" onSubmit={f.onSubmit} className="space-y-4">
        <Field label="Your name" name="name" autoComplete="name" required maxLength={100} />
        <Field label="Work email" name="email" type="email" autoComplete="email" required defaultValue={email} />
        <Field label="Password" name="password" type="password" autoComplete="new-password" required minLength={10} maxLength={128} hint="At least 10 characters" />
        <Alert>{f.error}</Alert>
        <Button type="submit" className="h-10 w-full" disabled={f.busy}>{f.busy ? "Creating account…" : "Create account"}</Button>
      </form>
      <p className="mt-6 text-sm">Already registered? <Link className="text-primary hover:underline" href={`/login?next=${encodeURIComponent(next)}`}>Sign in</Link></p>
    </>
  );
}

export function ForgotForm() {
  const [sent, setSent] = useState(false);
  const f = useSubmit((v) => authClient.requestPasswordReset({ email: v.email, redirectTo: "/reset-password" }), () => setSent(true));
  if (sent) return <><h1 className="text-2xl font-semibold">Check your email</h1><p className="mt-3 text-muted-foreground">If an account exists for that address, a reset link is on its way.</p></>;
  return (
    <form method="post" onSubmit={f.onSubmit} className="space-y-4">
      <h1 className="text-2xl font-semibold">Reset your password</h1>
      <Field label="Email" name="email" type="email" autoComplete="email" required />
      <Alert>{f.error}</Alert>
      <Button type="submit" className="h-10 w-full" disabled={f.busy}>{f.busy ? "Sending…" : "Send reset link"}</Button>
      <Link className="block text-sm text-primary hover:underline" href="/login">Back to sign in</Link>
    </form>
  );
}

export function ResetForm({ token }: { token: string }) {
  const router = useRouter();
  const f = useSubmit((v) => authClient.resetPassword({ newPassword: v.password, token }), () => router.push("/login"));
  return (
    <form method="post" onSubmit={f.onSubmit} className="space-y-4">
      <h1 className="text-2xl font-semibold">Choose a new password</h1>
      <Field label="New password" name="password" type="password" autoComplete="new-password" required minLength={10} maxLength={128} hint="At least 10 characters. You will be signed out everywhere." />
      <Alert>{f.error}</Alert>
      <Button type="submit" className="h-10 w-full" disabled={f.busy}>{f.busy ? "Saving…" : "Save password"}</Button>
    </form>
  );
}

export function SignOutButton({ to = "/login", label = "Sign out", ...props }: { to?: string; label?: string } & React.ComponentProps<typeof Button>) {
  const router = useRouter();
  return <Button variant="ghost" {...props} onClick={async () => { await authClient.signOut(); router.push(to); router.refresh(); }}>{props.children ?? label}</Button>;
}
