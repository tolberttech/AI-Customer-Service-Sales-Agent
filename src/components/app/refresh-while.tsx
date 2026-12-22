"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

/** Re-renders server data every few seconds while something is still being processed. */
export function LiveRefreshWhile({ active }: { active: boolean }) {
  const router = useRouter();
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => router.refresh(), 2500);
    return () => clearInterval(t);
  }, [active, router]);
  return null;
}
