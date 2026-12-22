"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef } from "react";

/** Polls a tiny change marker and re-renders server data only when it moves. Pauses in background tabs. */
export function LiveRefresh({ workspace, conversation, every = 5000 }: { workspace: string; conversation?: string; every?: number }) {
  const router = useRouter();
  const last = useRef<string | null>(null);
  useEffect(() => {
    const check = async () => {
      if (document.hidden) return;
      try {
        const r = await fetch(`/api/app/${workspace}/pulse${conversation ? `?conversation=${conversation}` : ""}`);
        if (!r.ok) return;
        const { marker } = await r.json();
        if (last.current !== null && last.current !== marker) router.refresh();
        last.current = marker;
      } catch {
        /* offline: the next poll tries again */
      }
    };
    void check();
    const t = setInterval(check, every);
    return () => clearInterval(t);
  }, [workspace, conversation, every, router]);
  return null;
}

export function ScrollToEnd({ dep }: { dep: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const box = ref.current?.parentElement;
    if (box) box.scrollTop = box.scrollHeight;
  }, [dep]);
  return <div ref={ref} />;
}
