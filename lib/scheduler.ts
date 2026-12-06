import "server-only";
import { getConfig, isImapConfigured } from "./config";
import { processDueEmails } from "./engine";
import { checkReplies } from "./replies";

const g = globalThis as unknown as { __lmScheduler?: boolean };

/**
 * Background loops started once per server process (see instrumentation.ts).
 * - every SCHEDULER_INTERVAL_SECONDS: send due first emails & follow-ups
 * - every IMAP_POLL_MINUTES: check the inbox for replies/bounces
 * The two loops are independent, so replies keep being detected while a long
 * send batch is running (the engine re-checks each lead's status right before sending).
 */
export function startScheduler() {
  if (g.__lmScheduler) return;
  const cfg = getConfig();
  if (!cfg.scheduler.enabled) {
    console.log("[scheduler] disabled (SCHEDULER_ENABLED=false)");
    return;
  }
  g.__lmScheduler = true;

  let sending = false;
  const sendTick = async () => {
    if (sending) return;
    sending = true;
    try {
      const res = await processDueEmails();
      if (res.sent || res.failed) console.log(`[scheduler] sent ${res.sent}, failed ${res.failed}`);
      if (res.skipped?.startsWith("SMTP server error")) console.error(`[scheduler] ${res.skipped}`);
    } catch (err) {
      console.error("[scheduler] send error:", err instanceof Error ? err.message : err);
    } finally {
      sending = false;
    }
  };

  let checking = false;
  const replyTick = async () => {
    if (checking || !isImapConfigured()) return;
    checking = true;
    try {
      const r = await checkReplies();
      if (r.replies || r.bounces) console.log(`[scheduler] replies: ${r.replies}, bounces: ${r.bounces}`);
    } catch (err) {
      console.error("[scheduler] reply check failed:", err instanceof Error ? err.message : err);
    } finally {
      checking = false;
    }
  };

  console.log(
    `[scheduler] started: sending every ${cfg.scheduler.intervalSeconds}s, replies every ${cfg.imap.pollMinutes}m`,
  );
  // Check replies first so nobody who replied while the server was down gets a follow-up.
  setTimeout(async () => {
    await replyTick();
    await sendTick();
    setInterval(sendTick, cfg.scheduler.intervalSeconds * 1000);
    setInterval(replyTick, cfg.imap.pollMinutes * 60_000);
  }, 10_000);
}
