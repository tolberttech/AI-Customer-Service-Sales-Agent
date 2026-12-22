import { reportError } from "../errors";
import { tick } from "./runner";

const state = globalThis as unknown as { asaWorker?: boolean };

export function startWorker(intervalMs = 5000) {
  if (state.asaWorker) return;
  state.asaWorker = true;
  const loop = async () => {
    try {
      await tick();
    } catch (error) {
      await reportError("worker", error);
    }
    setTimeout(loop, intervalMs);
  };
  setTimeout(loop, 1000);
}
