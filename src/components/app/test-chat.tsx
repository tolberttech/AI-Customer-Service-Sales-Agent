"use client";

import { useRef, useState } from "react";
import { testChat } from "@/actions/agents";
import { Button } from "@/components/ui/button";

type Msg = { id: string; from: string; text: string };

export function TestChat({ workspace, agentId, welcome }: { workspace: string; agentId: string; welcome: string }) {
  const [messages, setMessages] = useState<Msg[]>([{ id: "w", from: "ai", text: welcome }]);
  const [token, setToken] = useState<string | null>(null);
  const [meta, setMeta] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  async function send(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const text = input.current?.value.trim();
    if (!text || busy) return;
    input.current!.value = "";
    setBusy(true);
    setError("");
    setMessages((m) => [...m, { id: crypto.randomUUID(), from: "you", text }]);
    try {
      const r = await testChat(workspace, agentId, token, text);
      if (r.error !== undefined) setError(r.error);
      else {
        setToken(r.token);
        setMessages(r.messages);
        setMeta([r.model ?? "Handover rule", r.latencyMs ? `${(r.latencyMs / 1000).toFixed(1)} s` : "", r.tools.length ? `Tools: ${r.tools.map((t) => t.name).join(", ")}` : "", r.sources.length ? `Read: ${r.sources.map((s) => s.title).join(", ")}` : "No documents matched", r.status !== "AI" ? "Handed to a person" : ""].filter(Boolean).join(" · "));
      }
    } catch {
      setError("We couldn't reach the server. Try again.");
    }
    setBusy(false);
  }
  return (
    <div>
      <ol className="flex h-80 flex-col gap-2.5 overflow-y-auto rounded-lg border bg-background p-3" aria-live="polite" aria-label="Test conversation">
        {messages.map((m) => <li key={m.id} className={m.from === "you" ? "max-w-[85%] self-end rounded-2xl rounded-br-sm bg-primary px-3 py-2 text-sm whitespace-pre-wrap text-primary-foreground" : "max-w-[85%] self-start rounded-2xl rounded-bl-sm border bg-card px-3 py-2 text-sm whitespace-pre-wrap"}>{m.text}</li>)}
        {busy && <li className="self-start text-sm text-muted-foreground">Typing…</li>}
      </ol>
      {meta && <p className="mt-2 text-xs text-muted-foreground">{meta}</p>}
      {error && <p role="alert" className="mt-2 text-sm text-destructive">{error}</p>}
      <form onSubmit={send} className="mt-3 flex gap-2"><input ref={input} className="field" aria-label="Test message" placeholder="Ask what a customer would ask" maxLength={2000} /><Button type="submit" className="h-auto" disabled={busy}>Send</Button></form>
      <Button variant="ghost" size="sm" className="mt-2" disabled={busy} onClick={() => { setToken(null); setMeta(""); setMessages([{ id: "w", from: "ai", text: welcome }]); }}>Start over</Button>
    </div>
  );
}
