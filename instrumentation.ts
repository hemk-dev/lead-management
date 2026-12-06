export async function register() {
  // Start the interval scheduler only on a long-running Node server (VPS, your machine).
  // On Vercel (serverless) sending is driven by the queue worker + daily cron instead (lib/queue.ts).
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const mode = process.env.SCHEDULER_MODE?.trim().toLowerCase();
  const useQueue = mode === "queue" || (mode !== "interval" && Boolean(process.env.VERCEL));
  if (useQueue) {
    console.log("[scheduler] queue mode: sending runs via /api/queue/process and the daily cron");
    return;
  }
  const { startScheduler } = await import("./lib/scheduler");
  startScheduler();
}
