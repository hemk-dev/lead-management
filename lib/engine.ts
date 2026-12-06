import "server-only";
import { prisma } from "./db";
import { getConfig, isSmtpConfigured } from "./config";
import { sendEmail } from "./mailer";
import { leadVars, renderTemplate } from "./template";
import type { Prisma } from "@/lib/generated/prisma/client";
import { currentHour, startOfToday } from "./time";

export { startOfToday };

const DAY_MS = 24 * 60 * 60 * 1000;
const RETRY_DELAY_MS = 30 * 60 * 1000;

const g = globalThis as unknown as { __lmSending?: boolean };

export function isSendRunning() {
  return Boolean(g.__lmSending);
}

export function daysFromNow(days: number) {
  return new Date(Date.now() + days * DAY_MS);
}

export async function sentTodayCount() {
  return prisma.emailLog.count({ where: { status: "SENT", sentAt: { gte: startOfToday() } } });
}

export async function getState(key: string) {
  return (await prisma.appState.findUnique({ where: { key } }))?.value ?? null;
}
export async function setState(key: string, value: string) {
  await prisma.appState.upsert({ where: { key }, create: { key, value }, update: { value } });
}

function inSendingWindow() {
  const { windowStartHour, windowEndHour } = getConfig().sending;
  const h = currentHour();
  return windowStartHour <= windowEndHour
    ? h >= windowStartHour && h < windowEndHour
    : h >= windowStartHour || h < windowEndHour; // window that wraps midnight
}

/** When a step should be sent, given when the first email went out. */
export function stepDueAt(firstSentAt: Date, dayOffset: number) {
  const due = new Date(firstSentAt.getTime() + dayOffset * DAY_MS);
  return due;
}

export type RunResult = { sent: number; failed: number; skipped: string | null };

const CLAIM_TIMEOUT_MS = 15 * 60 * 1000;
const SMTP_BACKOFF_MS = 5 * 60 * 1000;

type SmtpError = { code?: string; responseCode?: number; command?: string; message?: string };

/**
 * Classifies a send error:
 * - "recipient": problem with this one address (rejected mailbox, ...) -> count against the lead
 * - "server": SMTP server/network/auth problem -> pause the whole run, don't blame the lead
 */
function classifySmtpError(err: unknown): { kind: "recipient" | "server"; hardBounce: boolean } {
  const e = (err ?? {}) as SmtpError;
  const rcpt = e.command === "RCPT TO" || e.code === "EENVELOPE";
  if (rcpt) return { kind: "recipient", hardBounce: (e.responseCode ?? 0) >= 500 };
  const serverCodes = [
    "ECONNECTION",
    "ETIMEDOUT",
    "ESOCKET",
    "EAUTH",
    "EDNS",
    "ECONNRESET",
    "ECONNREFUSED",
    "EPROTOCOL",
    "ETLS",
    "ESTREAM",
  ];
  if ((e.code && serverCodes.includes(e.code)) || (e.responseCode && e.responseCode >= 400 && e.responseCode < 500)) {
    return { kind: "server", hardBounce: false };
  }
  return { kind: "recipient", hardBounce: false };
}

/** Readable error text (connection errors can be an AggregateError with an empty message). */
export function describeError(err: unknown): string {
  if (!(err instanceof Error)) return String(err);
  const e = err as Error & { code?: string; errors?: unknown[] };
  const inner = Array.isArray(e.errors)
    ? e.errors.map((x) => (x instanceof Error ? x.message : String(x))).filter(Boolean).join("; ")
    : "";
  return [e.code, e.message || inner].filter(Boolean).join(": ") || "Unknown error";
}

/** Releases sends that were claimed but never finished (e.g. the server crashed mid-send). */
async function recoverStaleClaims() {
  await prisma.enrollment.updateMany({
    where: { status: "ACTIVE", claimedAt: { lt: new Date(Date.now() - CLAIM_TIMEOUT_MS) } },
    data: { claimedAt: null, nextSendAt: new Date() },
  });
}

// ---------- cross-instance sender lock ----------
// On serverless hosts (Vercel) several instances can run at once, so an in-memory flag is not
// enough. A lease row in AppState makes sure only one sender works at a time.

const LOCK_KEY = "lock:sender";

async function acquireSenderLock(leaseMs: number): Promise<string | null> {
  const token = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const now = Date.now();
  const value = `${now + leaseMs}|${token}`;
  const rows = await prisma.$queryRaw<{ key: string }[]>`
    INSERT INTO "AppState" ("key", "value", "updatedAt") VALUES (${LOCK_KEY}, ${value}, NOW())
    ON CONFLICT ("key") DO UPDATE SET "value" = EXCLUDED."value", "updatedAt" = NOW()
    WHERE split_part("AppState"."value", '|', 1)::bigint < ${now}
    RETURNING "key"`;
  return rows.length ? token : null;
}

async function releaseSenderLock(token: string) {
  await prisma.$executeRaw`
    UPDATE "AppState" SET "value" = '0|', "updatedAt" = NOW()
    WHERE "key" = ${LOCK_KEY} AND split_part("value", '|', 2) = ${token}`;
}

/** True when there are emails waiting to be sent now (or before `dueBefore`). */
export async function hasDueEmails(dueBefore: Date = new Date()) {
  const n = await prisma.enrollment.count({
    where: { status: "ACTIVE", nextSendAt: { lte: dueBefore }, campaign: { status: "RUNNING" } },
  });
  return n > 0;
}

export type ProcessOptions = {
  /** Send even outside SEND_WINDOW_* hours (manual "send now") */
  ignoreWindow?: boolean;
  /** Stop starting new emails after this many ms (serverless time limit). Default: no limit */
  budgetMs?: number;
  /** Treat emails due before this time as due now (the daily cron sends today's follow-ups) */
  dueBefore?: Date;
};

export type ProcessResult = RunResult & {
  /** Why the run ended */
  stop: "done" | "budget" | "limit" | "window" | "smtp" | "busy" | "config" | "backoff";
};

/**
 * Sends due emails (first emails and follow-ups) for running campaigns,
 * respecting the daily limit, sending window and delay between emails.
 * Only one run happens at a time (in-process flag + database lease).
 */
export async function processDueEmails(opts: ProcessOptions = {}): Promise<ProcessResult> {
  const started = Date.now();
  const budget = opts.budgetMs ?? Infinity;
  const end = (stop: ProcessResult["stop"], skipped: string | null, sent = 0, failed = 0): ProcessResult => ({
    sent,
    failed,
    skipped,
    stop,
  });

  if (g.__lmSending) return end("busy", "A send run is already in progress");
  if (!isSmtpConfigured()) return end("config", "SMTP not configured");
  if (!opts.ignoreWindow && !inSendingWindow()) return end("window", "Outside sending window");
  const backoffUntil = Number((await getState("smtp:backoffUntil")) ?? 0);
  if (!opts.ignoreWindow && backoffUntil > Date.now()) return end("backoff", "Waiting after an SMTP server error");

  const cfg = getConfig().sending;
  // Lease long enough for the whole run; expires on its own if the process dies.
  const leaseMs = Number.isFinite(budget) ? budget + cfg.delaySeconds * 1000 + 120_000 : 6 * 60 * 60 * 1000;
  const token = await acquireSenderLock(leaseMs);
  if (!token) return end("busy", "Another sender is already running");

  g.__lmSending = true;
  let sent = 0;
  let failed = 0;
  try {
    await setState("scheduler:lastRun", new Date().toISOString());
    await recoverStaleClaims();

    while (true) {
      // Re-check limits before every email: a batch can run for a long time.
      if (Date.now() - started > budget) return end("budget", null, sent, failed);
      if (!opts.ignoreWindow && !inSendingWindow()) return end("window", "Sending window ended", sent, failed);
      const remaining = cfg.dailyLimit - (await sentTodayCount());
      if (remaining <= 0) return end("limit", sent + failed === 0 ? "Daily limit reached" : null, sent, failed);

      const enrollment = await prisma.enrollment.findFirst({
        where: {
          status: "ACTIVE",
          nextSendAt: { lte: opts.dueBefore && opts.dueBefore > new Date() ? opts.dueBefore : new Date() },
          campaign: { status: "RUNNING" },
        },
        orderBy: [{ nextStep: "desc" }, { nextSendAt: "asc" }], // follow-ups first, then oldest
        include: {
          lead: true,
          campaign: { include: { steps: { include: { template: true }, orderBy: { order: "asc" } } } },
        },
      });
      if (!enrollment) break;

      const outcome = await sendStep(enrollment);
      if (typeof outcome === "object") {
        // SMTP server problem: stop and retry later without blaming leads.
        await setState("smtp:backoffUntil", String(Date.now() + SMTP_BACKOFF_MS));
        await setState("smtp:lastError", outcome.serverError);
        return end("smtp", `SMTP server error, retrying in 5 minutes: ${outcome.serverError}`, sent, failed);
      }
      if (outcome === "sent") sent++;
      else if (outcome === "failed") failed++;
      if (outcome !== "skipped" && cfg.delaySeconds > 0) {
        // Don't sleep past the budget; the next run continues.
        if (Date.now() - started + cfg.delaySeconds * 1000 > budget) return end("budget", null, sent, failed);
        await new Promise((r) => setTimeout(r, cfg.delaySeconds * 1000));
      }
    }
    if (sent) await setState("smtp:lastError", "");
    await completeFinishedCampaigns();
    return end("done", null, sent, failed);
  } finally {
    g.__lmSending = false;
    await releaseSenderLock(token).catch(() => {});
  }
}

type EnrollmentWithAll = Prisma.EnrollmentGetPayload<{
  include: {
    lead: true;
    campaign: { include: { steps: { include: { template: true } } } };
  };
}>;

type StepOutcome = "sent" | "failed" | "skipped" | { serverError: string };

async function sendStep(e: EnrollmentWithAll): Promise<StepOutcome> {
  const steps = e.campaign.steps;
  const step = steps.find((s) => s.order === e.nextStep);

  // Lead no longer active (replied, disqualified, ...) -> stop sequence
  if (e.lead.status !== "ACTIVE") {
    await prisma.enrollment.update({
      where: { id: e.id },
      data: { status: "STOPPED", nextSendAt: null, stopReason: `status:${e.lead.status}` },
    });
    return "skipped";
  }
  if (!step) {
    await prisma.enrollment.update({ where: { id: e.id }, data: { status: "COMPLETED", nextSendAt: null } });
    return "skipped";
  }

  // Claim the enrollment so two processes never send the same step twice.
  // The lead must still be ACTIVE at this exact moment (it may have replied meanwhile).
  const claimed = await prisma.enrollment.updateMany({
    where: {
      id: e.id,
      status: "ACTIVE",
      nextStep: e.nextStep,
      nextSendAt: e.nextSendAt,
      lead: { status: "ACTIVE" },
      campaign: { status: "RUNNING" },
    },
    data: { nextSendAt: null, claimedAt: new Date() },
  });
  if (claimed.count === 0) return "skipped";

  const vars = leadVars(e.lead);
  const isFollowUp = step.order > 0;
  const threaded = isFollowUp && step.replyInThread && e.threadMessageId;
  let subject = renderTemplate(step.template.subject, vars);
  if (threaded && e.threadSubject) {
    subject = /^re:/i.test(e.threadSubject) ? e.threadSubject : `Re: ${e.threadSubject}`;
  }
  const body = renderTemplate(step.template.body, vars, true);

  let messageId: string;
  try {
    messageId = await sendEmail({
      to: e.lead.email,
      subject,
      body,
      inReplyTo: threaded ? e.threadMessageId : null,
      references: threaded ? e.threadMessageId : null,
    });
  } catch (err) {
    const message = describeError(err).slice(0, 1000);
    const { kind, hardBounce } = classifySmtpError(err);

    if (kind === "server") {
      // Put the email back in the queue unchanged.
      await prisma.enrollment.update({
        where: { id: e.id },
        data: { nextSendAt: e.nextSendAt, claimedAt: null, lastError: message },
      });
      return { serverError: message };
    }

    const failCount = e.failCount + 1;
    const giveUp = hardBounce || failCount >= getConfig().sending.maxFailures;
    await prisma.$transaction([
      prisma.emailLog.create({
        data: {
          enrollmentId: e.id,
          leadId: e.leadId,
          stepOrder: step.order,
          toEmail: e.lead.email,
          subject,
          status: "FAILED",
          error: message,
        },
      }),
      prisma.enrollment.update({
        where: { id: e.id },
        data: {
          failCount,
          claimedAt: null,
          lastError: message,
          status: giveUp ? "STOPPED" : "ACTIVE",
          stopReason: giveUp ? (hardBounce ? "status:BOUNCED" : "failed") : null,
          nextSendAt: giveUp ? null : new Date(Date.now() + RETRY_DELAY_MS),
        },
      }),
    ]);
    if (hardBounce) {
      // Mailbox rejected by the server: mark the lead bounced so no campaign emails it again.
      await prisma.lead.updateMany({ where: { id: e.leadId, status: "ACTIVE" }, data: { status: "BOUNCED" } });
      await applyLeadStatus(e.leadId, "BOUNCED");
    }
    return "failed";
  }

  // The email is out: record it. Retried a few times, because if this never succeeds the claim
  // expires after CLAIM_TIMEOUT_MS and the email would be sent again.
  const now = new Date();
  const firstSentAt = e.firstSentAt ?? now;
  const next = steps.find((s) => s.order === step.order + 1);
  let nextSendAt: Date | null = null;
  if (next) {
    nextSendAt = stepDueAt(firstSentAt, next.dayOffset);
    if (nextSendAt < now) nextSendAt = new Date(now.getTime() + 60 * 60 * 1000); // never back-to-back
  }
  const record = () =>
    prisma.$transaction([
      prisma.emailLog.create({
        data: {
          enrollmentId: e.id,
          leadId: e.leadId,
          stepOrder: step.order,
          toEmail: e.lead.email,
          subject,
          messageId,
          status: "SENT",
        },
      }),
      prisma.enrollment.update({
        where: { id: e.id },
        data: {
          nextStep: step.order + 1,
          nextSendAt,
          status: next ? "ACTIVE" : "COMPLETED",
          firstSentAt,
          threadMessageId: e.threadMessageId ?? messageId,
          threadSubject: e.threadSubject ?? subject,
          lastError: null,
          failCount: 0,
          claimedAt: null,
        },
      }),
    ]);
  for (let attempt = 1; ; attempt++) {
    try {
      await record();
      break;
    } catch (err) {
      if (attempt >= 3) throw err;
      await new Promise((r) => setTimeout(r, 2000 * attempt));
    }
  }
  return "sent";
}

/** Marks running campaigns as completed once no enrollment is waiting anymore. */
export async function completeFinishedCampaigns() {
  const running = await prisma.campaign.findMany({
    where: { status: "RUNNING", enrollments: { none: { status: "ACTIVE" } } },
    select: { id: true, _count: { select: { enrollments: true } } },
  });
  const ids = running.filter((c) => c._count.enrollments > 0).map((c) => c.id);
  if (ids.length) await prisma.campaign.updateMany({ where: { id: { in: ids } }, data: { status: "COMPLETED" } });
}

/**
 * Recomputes nextSendAt for active enrollments of a campaign (after steps were edited
 * or the campaign was started/resumed).
 */
export async function rescheduleCampaign(campaignId: string) {
  const campaign = await prisma.campaign.findUnique({
    where: { id: campaignId },
    include: { steps: { orderBy: { order: "asc" } } },
  });
  if (!campaign) return;
  const enrollments = await prisma.enrollment.findMany({ where: { campaignId, status: "ACTIVE" } });
  const now = new Date();
  for (const e of enrollments) {
    const step = campaign.steps.find((s) => s.order === e.nextStep);
    if (!step) {
      await prisma.enrollment.update({ where: { id: e.id }, data: { status: "COMPLETED", nextSendAt: null } });
      continue;
    }
    const due = e.firstSentAt ? stepDueAt(e.firstSentAt, step.dayOffset) : now;
    await prisma.enrollment.update({ where: { id: e.id }, data: { nextSendAt: due < now ? now : due } });
  }
}

/**
 * Applies a lead status change to its campaign enrollments:
 * a non-active lead stops all sequences; switching back to ACTIVE resumes
 * sequences that were stopped only because of the status.
 */
export async function applyLeadStatus(leadId: string, status: string) {
  if (status !== "ACTIVE") {
    await prisma.enrollment.updateMany({
      where: { leadId, status: "ACTIVE" },
      data: { status: "STOPPED", nextSendAt: null, stopReason: `status:${status}` },
    });
    return;
  }
  const stopped = await prisma.enrollment.findMany({
    where: { leadId, status: "STOPPED", stopReason: { startsWith: "status:" } },
    select: { id: true, campaignId: true },
  });
  if (!stopped.length) return;
  await prisma.enrollment.updateMany({
    where: { id: { in: stopped.map((s) => s.id) } },
    data: { status: "ACTIVE", stopReason: null },
  });
  for (const cid of new Set(stopped.map((s) => s.campaignId))) await rescheduleCampaign(cid);
}
