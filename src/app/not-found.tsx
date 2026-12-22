import { LinkButton } from "@/components/app/ui";

export default function NotFound() {
  return <main className="mx-auto max-w-md px-4 py-28 text-center"><h1 className="text-3xl font-semibold">Page not found</h1><p className="mt-3 mb-6 text-muted-foreground">It may have moved, or you may not have access to it.</p><LinkButton href="/app">Go to your dashboard</LinkButton></main>;
}
