"use client";

import { ActionForm, Submit, type Action } from "./forms";

export function ReplyBox({ action, workspace, id, hint }: { action: Action; workspace: string; id: string; hint?: string }) {
  return (
    <ActionForm action={action} workspace={workspace} hidden={{ id }} reset>
      <div className="flex items-end gap-2">
        <textarea name="text" required maxLength={4000} rows={2} className="field resize-none" aria-label="Reply" placeholder="Write a reply" onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); e.currentTarget.form?.requestSubmit(); } }} />
        <Submit className="h-10">Send</Submit>
      </div>
      {hint && <p className="mt-1.5 text-xs text-muted-foreground">{hint}</p>}
    </ActionForm>
  );
}
