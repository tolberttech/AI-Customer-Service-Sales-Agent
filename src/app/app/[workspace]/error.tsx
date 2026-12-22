"use client";

import { Button } from "@/components/ui/button";
import { Empty } from "@/components/app/ui";

export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return <Empty title="This page could not load" action={<Button onClick={reset}>Try again</Button>}>Your data is safe. If it keeps happening, contact support{error.digest ? ` and mention code ${error.digest}` : ""}.</Empty>;
}
