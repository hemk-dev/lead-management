import { after } from "next/server";
import { isAuthorizedWorker, runWorker, type WorkerJob } from "@/lib/queue";

// Vercel Hobby allows up to 300s per invocation; the worker stops sending earlier
// (WORKER_BUDGET_SECONDS, default 240s) and hands off to a new invocation.
export const maxDuration = 300;

/** Send worker: processes the email queue for one time slice. Called by the app itself. */
export async function POST(request: Request) {
  if (!isAuthorizedWorker(request)) return new Response("Unauthorized", { status: 401 });
  let job: WorkerJob = {};
  try {
    job = (await request.json()) as WorkerJob;
  } catch {
    // empty body is fine
  }
  // Respond right away so the caller isn't kept waiting; the work continues in after().
  after(async () => {
    try {
      await runWorker(job);
    } catch (err) {
      console.error("[queue] worker crashed:", err instanceof Error ? err.message : err);
    }
  });
  return Response.json({ accepted: true, hop: job.hop ?? 0 }, { status: 202 });
}
