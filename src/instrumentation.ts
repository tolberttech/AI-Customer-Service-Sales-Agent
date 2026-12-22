/** Single-server installs can run the job loop inside the web process; see RUN_WORKER_IN_PROCESS. */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs" || !["true", "1"].includes(process.env.RUN_WORKER_IN_PROCESS ?? "")) return;
  const { startWorker } = await import("./server/jobs/loop");
  startWorker();
}
