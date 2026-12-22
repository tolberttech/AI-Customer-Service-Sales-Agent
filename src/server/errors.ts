import { systemDb } from "./db";

/** An error whose message is safe and useful to show to the person who triggered it. */
export class AppError extends Error {
  constructor(
    message: string,
    public status = 400,
  ) {
    super(message);
  }
}

export async function reportError(source: string, error: unknown, workspaceId?: string | null) {
  const e = error instanceof Error ? error : new Error(String(error));
  console.error(`[${source}]`, e);
  await systemDb.systemError
    .create({ data: { source, message: e.message.slice(0, 2000), stack: e.stack?.slice(0, 6000), workspaceId } })
    .catch(() => undefined);
}
