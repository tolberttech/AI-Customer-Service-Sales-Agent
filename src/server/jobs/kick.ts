import { after } from "next/server";
import { reportError } from "../errors";

/** Runs due jobs right after the current response is sent, so work starts immediately without a separate worker. */
export function kick() {
  after(async () => {
    try {
      const { runDueJobs } = await import("./runner");
      for (let i = 0; i < 5 && (await runDueJobs()); i++);
    } catch (error) {
      await reportError("jobs.kick", error);
    }
  });
}
