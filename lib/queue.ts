import "server-only";
import { after } from "next/server";
import { hasDueEmails, processDueEmails, setState, type ProcessResult } from "./engine";
import { checkReplies } from "./replies";
import { isImapConfigured } from "./config";
import { endOfToday } from "./time";

/**
 * Two ways to run sending in the background:
 *
 * - "interval" (VPS / your own server): a timer inside the long-running Node process
 *   (lib/scheduler.ts) checks the queue every minute.
 *
 * - "queue" (Vercel / serverless): there is no long-running process. The queue is the
 *   Enrollment table (nextSendAt). A worker route (/api/queue/process) sends for up to
 *   WORKER_BUDGET_SECONDS, then calls itself again while emails are still due. Workers are
 *   started when a campaign starts / leads are added, and once a day by Vercel Cron
 *   (/api/cron/daily), which also checks replies first.
 */
export function schedulerMode(): "interval" | "queue" {
  const m = process.env.SCHEDULER_MODE?.trim().toLowerCase();
  if (m === "interval" || m === "queue") return m;
  return process.env.VERCEL ? "queue" : "interval";
}

export function cronSecret() {
  return process.env.CRON_SECRET?.trim() || "";
}

/** Public base URL the worker uses to call itself. */
export function appBaseUrl() {
  const explicit = process.env.APP_URL?.trim().replace(/\/$/, "");
  if (explicit) return explicit;
  // Production domain is reachable even with Vercel's standard Deployment Protection.
  if (process.env.VERCEL_PROJECT_PRODUCTION_URL) return `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`;
  if (process.env.VERCEL_URL) return `https://${process.env.VERCEL_URL}`;
  return `http://localhost:${process.env.PORT || 3000}`;
}

/** Checks the `Authorization: Bearer <CRON_SECRET>` header (Vercel Cron sends it automatically). */
export function isAuthorizedWorker(request: Request) {
  const secret = cronSecret();
  if (!secret) return false;
  const header = request.headers.get("authorization") ?? "";
  const expected = `Bearer ${secret}`;
  if (header.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < header.length; i++) diff |= header.charCodeAt(i) ^ expected.charCodeAt(i);
  return diff === 0;
}

export type WorkerJob = {
  /** Send emails due before this ISO time (daily cron: end of today) */
  dueBefore?: string;
  /** Ignore SEND_WINDOW_* (manual send / cron runs) */
  ignoreWindow?: boolean;
  /** Check the inbox for replies before sending */
  checkReplies?: boolean;
  /** How many times the worker has re-triggered itself (safety limit) */
  hop?: number;
};

const MAX_HOPS = 500;

function budgetMs() {
  const s = Number(process.env.WORKER_BUDGET_SECONDS);
  // Vercel Hobby functions stop at 300s; keep headroom for the last email and the hand-off.
  return (Number.isFinite(s) && s > 0 ? s : 240) * 1000;
}

/** Asks the worker route to start a new run (a separate function invocation). */
export async function triggerWorker(job: WorkerJob = {}) {
  const secret = cronSecret();
  if (!secret) {
    console.error("[queue] CRON_SECRET is not set; cannot start the send worker");
    await setState("queue:lastError", "CRON_SECRET is not set").catch(() => {});
    return;
  }
  try {
    const res = await fetch(`${appBaseUrl()}/api/queue/process`, {
      method: "POST",
      headers: { authorization: `Bearer ${secret}`, "content-type": "application/json" },
      body: JSON.stringify(job),
      cache: "no-store",
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) throw new Error(`worker responded ${res.status}`);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error("[queue] could not start worker:", msg);
    await setState("queue:lastError", `Could not start worker at ${appBaseUrl()}: ${msg}`).catch(() => {});
  }
}

/**
 * One worker run: optionally check replies, send for up to the time budget, then hand off
 * to a fresh invocation if emails are still due. Runs inside `after()` of the worker route.
 */
export async function runWorker(job: WorkerJob): Promise<ProcessResult | null> {
  const started = Date.now();
  const hop = job.hop ?? 0;

  if (job.checkReplies && isImapConfigured()) {
    try {
      await checkReplies();
    } catch (err) {
      console.error("[queue] reply check failed:", err instanceof Error ? err.message : err);
    }
  }

  const dueBefore = job.dueBefore ? new Date(job.dueBefore) : undefined;
  // Time left after the reply check; always leave some time to send (30s, or half a small budget).
  const minSend = Math.min(30_000, budgetMs() / 2);
  const remaining = Math.max(minSend, budgetMs() - (Date.now() - started));
  const result = await processDueEmails({ budgetMs: remaining, dueBefore, ignoreWindow: job.ignoreWindow });
  await setState("queue:lastRun", new Date().toISOString()).catch(() => {});
  if (result.sent || result.failed) console.log(`[queue] hop ${hop}: sent ${result.sent}, failed ${result.failed}`);

  // Continue in a new invocation while there is work. Stops on daily limit, sending window,
  // SMTP errors or when another worker holds the lock (that worker continues instead).
  const keepGoing = result.stop === "budget" || result.stop === "done";
  if (keepGoing && hop < MAX_HOPS && (await hasDueEmails(dueBefore))) {
    await triggerWorker({ dueBefore: job.dueBefore, ignoreWindow: job.ignoreWindow, hop: hop + 1 });
  } else if (hop >= MAX_HOPS) {
    console.error("[queue] hop limit reached; the daily cron will continue");
  } else {
    await setState("queue:lastError", "").catch(() => {});
  }
  return result;
}

/**
 * Start sending soon, without blocking the current request. Call after a campaign starts,
 * leads are added, or "send now" is clicked.
 */
export function kickSender(opts: { ignoreWindow?: boolean } = {}) {
  after(async () => {
    if (schedulerMode() === "queue") {
      await triggerWorker({ ignoreWindow: opts.ignoreWindow });
    } else {
      // Long-running server: just run in this process (in the background).
      await processDueEmails({ ignoreWindow: opts.ignoreWindow }).catch((err) =>
        console.error("[sender] error:", err instanceof Error ? err.message : err),
      );
    }
  });
}

/** Job used by the daily cron: check replies, then send everything due today. */
export function dailyCronJob(): WorkerJob {
  return { checkReplies: true, ignoreWindow: true, dueBefore: endOfToday().toISOString(), hop: 0 };
}
