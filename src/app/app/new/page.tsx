import type { Metadata } from "next";
import { createWorkspace } from "@/actions/workspace";
import { ActionForm, Field, SelectField, Submit, TextArea } from "@/components/app/forms";
import { Logo } from "@/components/app/ui";
import { SignOutButton } from "@/components/app/auth-forms";
import { COUNTRIES } from "@/lib/money";
import { TEMPLATES } from "@/server/ai/templates";
import { requireUser } from "@/server/tenant";

export const metadata: Metadata = { title: "Add your business" };
export default async function NewWorkspace() {
  await requireUser();
  return (
    <main className="mx-auto max-w-xl px-4 py-12">
      <div className="flex items-center justify-between"><Logo /><SignOutButton /></div>
      <h1 className="mt-10 text-2xl font-semibold">Tell us about your business</h1>
      <p className="mt-1 text-muted-foreground">Your assistant introduces the business using these details. You can change them later.</p>
      <ActionForm action={createWorkspace} className="mt-6 space-y-5 rounded-xl border bg-card p-6">
        <Field label="Business name" name="name" required minLength={2} maxLength={80} autoComplete="organization" />
        <SelectField label="Type of assistant" name="industry" options={TEMPLATES.map((t) => ({ value: t.key, label: t.name }))} hint="Sets a starting tone and instructions." />
        <SelectField label="Country" name="country" defaultValue="NG" options={Object.entries(COUNTRIES).map(([value, c]) => ({ value, label: c.name }))} hint="Sets your currency and time zone." />
        <TextArea label="What do you do?" name="about" maxLength={2000} placeholder="We sell kitchen appliances to homes and restaurants in Accra, with same-day delivery." />
        <div className="grid gap-5 sm:grid-cols-2"><Field label="Phone (optional)" name="phone" type="tel" autoComplete="tel" /><Field label="Website (optional)" name="website" placeholder="example.com" /></div>
        <Submit className="h-10 w-full">Create assistant</Submit>
      </ActionForm>
    </main>
  );
}
