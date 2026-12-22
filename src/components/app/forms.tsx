"use client";

import { Loader2 } from "lucide-react";
import { createContext, useActionState, useContext, useEffect, useId, useRef, useState } from "react";
import { useFormStatus } from "react-dom";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { ActionState } from "@/server/action";

export type Action = (prev: ActionState, form: FormData) => Promise<ActionState>;
const FormState = createContext<ActionState>({});

/** Every mutation form: pending state, toast on success, inline error, optional reset. */
export function ActionForm({ action, workspace, hidden, reset, className, children, onDone, label }: {
  action: Action; workspace?: string; hidden?: Record<string, string | undefined>; reset?: boolean; className?: string; children: React.ReactNode; onDone?: (s: ActionState) => void; label?: string;
}) {
  const [state, dispatch] = useActionState(action, {});
  const ref = useRef<HTMLFormElement>(null);
  const done = useRef(onDone);
  useEffect(() => {
    done.current = onDone;
  });
  useEffect(() => {
    if (!state.at) return;
    if (state.ok) {
      if (state.message) toast.success(state.message);
      if (reset) ref.current?.reset();
      done.current?.(state);
    }
  }, [state, reset]);
  return (
    <FormState.Provider value={state}>
      <form ref={ref} action={dispatch} className={className} aria-label={label} onReset={reset ? undefined : (e) => e.preventDefault()}>
        {workspace && <input type="hidden" name="workspace" value={workspace} />}
        {Object.entries(hidden ?? {}).map(([k, v]) => v !== undefined && <input key={k} type="hidden" name={k} value={v} />)}
        {children}
        {state.error && (
          <p role="alert" className="mt-3 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">{state.error}</p>
        )}
      </form>
    </FormState.Provider>
  );
}
export const useFormResult = () => useContext(FormState);

type ButtonProps = React.ComponentProps<typeof Button>;
export function Submit({ children, ...props }: ButtonProps) {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" {...props} disabled={pending || props.disabled} aria-busy={pending}>
      {pending && <Loader2 className="animate-spin" aria-hidden />}
      {children}
    </Button>
  );
}

/** A one-button form. `confirm` asks first for anything hard to undo. Errors appear as toasts. */
export function ActionButton({ action, workspace, hidden, confirm, children, ...props }: { action: Action; workspace?: string; hidden?: Record<string, string>; confirm?: string } & Omit<ButtonProps, "action" | "hidden">) {
  const [state, dispatch] = useActionState(action, {});
  useEffect(() => {
    if (!state.at) return;
    if (state.error) toast.error(state.error);
    else if (state.message) toast.success(state.message);
  }, [state]);
  return (
    <form action={dispatch} className="contents" onSubmit={(e) => { if (confirm && !window.confirm(confirm)) e.preventDefault(); }}>
      {workspace && <input type="hidden" name="workspace" value={workspace} />}
      {Object.entries(hidden ?? {}).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
      <Submit {...props}>{children}</Submit>
    </form>
  );
}

export function Field({ label, hint, name, className, children, ...input }: { label: string; hint?: React.ReactNode; name: string; children?: React.ReactNode } & React.ComponentProps<"input">) {
  const id = useId();
  return (
    <div className={cn("space-y-1.5", className)}>
      <label htmlFor={id} className="text-sm font-medium">{label}</label>
      <input id={id} name={name} className="field" aria-describedby={hint ? `${id}-h` : undefined} {...input} />
      {children}
      {hint && <p id={`${id}-h`} className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

export function TextArea({ label, hint, name, className, rows = 4, ...props }: { label: string; hint?: React.ReactNode; name: string } & React.ComponentProps<"textarea">) {
  const id = useId();
  return (
    <div className={cn("space-y-1.5", className)}>
      <label htmlFor={id} className="text-sm font-medium">{label}</label>
      <textarea id={id} name={name} rows={rows} className="field min-h-20" aria-describedby={hint ? `${id}-h` : undefined} {...props} />
      {hint && <p id={`${id}-h`} className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

export function SelectField({ label, hint, name, options, className, hideLabel, ...props }: { label: string; hint?: React.ReactNode; name: string; hideLabel?: boolean; options: { value: string; label: string; disabled?: boolean }[] } & React.ComponentProps<"select">) {
  const id = useId();
  return (
    <div className={cn("space-y-1.5", className)}>
      <label htmlFor={id} className={hideLabel ? "sr-only" : "text-sm font-medium"}>{label}</label>
      <select id={id} name={name} className="field h-[42px] md:h-[38px]" aria-describedby={hint ? `${id}-h` : undefined} {...props}>
        {options.map((o) => <option key={o.value} value={o.value} disabled={o.disabled}>{o.label}</option>)}
      </select>
      {hint && <p id={`${id}-h`} className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

export function CheckField({ label, hint, name, className, ...props }: { label: string; hint?: React.ReactNode; name: string } & React.ComponentProps<"input">) {
  const id = useId();
  return (
    <div className={cn("flex items-start gap-3", className)}>
      <input id={id} type="checkbox" name={name} className="mt-0.5 size-5 shrink-0 accent-primary" aria-describedby={hint ? `${id}-h` : undefined} {...props} />
      <div>
        <label htmlFor={id} className="text-sm font-medium">{label}</label>
        {hint && <p id={`${id}-h`} className="text-xs text-muted-foreground">{hint}</p>}
      </div>
    </div>
  );
}

export function CopyBox({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex items-start gap-2 rounded-md border bg-muted p-3">
      <code className="min-w-0 flex-1 text-xs break-all whitespace-pre-wrap">{value}</code>
      <Button type="button" variant="outline" size="sm" aria-label={`Copy ${label}`} onClick={async () => {
        await navigator.clipboard.writeText(value);
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
      }}>{copied ? "Copied" : "Copy"}</Button>
    </div>
  );
}

/** Shows one-time values returned by an action, such as an invitation link or signing secret. */
export function ResultValues({ labels }: { labels: Record<string, string> }) {
  const { data } = useFormResult();
  if (!data) return null;
  return <div className="mt-4 space-y-3">{Object.entries(data).map(([k, v]) => <div key={k} className="space-y-1"><p className="text-sm font-medium">{labels[k] ?? k}</p><CopyBox value={v} label={labels[k] ?? k} /></div>)}</div>;
}
