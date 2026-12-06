import { Suspense } from "react";
import { PageSkeleton } from "@/components/page-skeleton";
import { connection } from "next/server";
import { runReplyCheckNow, runSendNow, testSmtp } from "@/app/actions";
import { ActionForm, RunButton, SubmitButton } from "@/components/forms";
import { Card, PageHeader, btnSecondary, fmtDate, input } from "@/components/ui";
import { authEnabled } from "@/lib/auth";
import { getConfig, isImapConfigured, isSmtpConfigured } from "@/lib/config";
import { getState, sentTodayCount } from "@/lib/engine";
import { appBaseUrl, cronSecret, schedulerMode } from "@/lib/queue";
import { appTimeZone } from "@/lib/time";

function Row({ k, v, env }: { k: string; v: React.ReactNode; env?: string }) {
  return (
    <div className="flex justify-between gap-4 border-b border-zinc-100 py-1.5 text-sm last:border-0">
      <span className="text-zinc-500">
        {k}
        {env && <code className="ml-1.5 text-[11px] text-zinc-400">{env}</code>}
      </span>
      <span className="text-right font-medium break-all">{v || <span className="text-zinc-400">not set</span>}</span>
    </div>
  );
}

async function SettingsContent() {
  await connection();
  const c = getConfig();
  const mode = schedulerMode();
  const [sentToday, lastRun, lastImap, imapError, smtpError, queueError] = await Promise.all([
    sentTodayCount(),
    getState("scheduler:lastRun"),
    getState("imap:lastRun"),
    getState("imap:lastError"),
    getState("smtp:lastError"),
    getState("queue:lastError"),
  ]);
  const mask = (v: string) => (v ? "••••••••" : "");

  return (
    <>
      <PageHeader
        title="Settings"
        description="Configuration is read from environment variables (.env). Restart the server after changing it."
      />
      <div className="grid gap-6 lg:grid-cols-2">
        <Card title={`SMTP (sending) ${isSmtpConfigured(c) ? "✓" : "– not configured"}`}>
          <Row k="Host" env="SMTP_HOST" v={c.smtp.host} />
          <Row k="Port / secure" env="SMTP_PORT / SMTP_SECURE" v={`${c.smtp.port} / ${c.smtp.secure ? "TLS" : "STARTTLS"}`} />
          <Row k="User" env="SMTP_USER" v={c.smtp.user} />
          <Row k="Password" env="SMTP_PASS" v={mask(c.smtp.pass)} />
          <Row k="From" env="SMTP_FROM_NAME / _EMAIL" v={c.smtp.fromName ? `${c.smtp.fromName} <${c.smtp.fromEmail}>` : c.smtp.fromEmail} />
          <Row k="Reply-To" env="SMTP_REPLY_TO" v={c.smtp.replyTo || "(same as from)"} />
          {smtpError && <p className="mt-2 rounded bg-rose-50 px-2 py-1 text-sm text-rose-700">Last sending error: {smtpError}</p>}
          <ActionForm action={testSmtp} className="mt-4 space-y-2">
            <div className="flex gap-2">
              <input name="to" type="email" placeholder="send test to (optional)" className={input} />
              <SubmitButton className={btnSecondary} pendingText="Testing…">
                Test SMTP
              </SubmitButton>
            </div>
          </ActionForm>
        </Card>

        <Card title={`IMAP (reply detection) ${isImapConfigured(c) ? "✓" : "– not configured"}`}>
          <Row k="Host" env="IMAP_HOST" v={c.imap.host} />
          <Row k="Port / secure" env="IMAP_PORT / IMAP_SECURE" v={`${c.imap.port} / ${c.imap.secure ? "TLS" : "plain"}`} />
          <Row k="User" env="IMAP_USER" v={c.imap.user} />
          <Row k="Password" env="IMAP_PASS" v={mask(c.imap.pass)} />
          <Row k="Mailbox" env="IMAP_MAILBOX" v={c.imap.mailbox} />
          <Row k="Check every" env="IMAP_POLL_MINUTES" v={`${c.imap.pollMinutes} min`} />
          <Row k="Last check" v={fmtDate(lastImap)} />
          {imapError && <p className="mt-2 rounded bg-rose-50 px-2 py-1 text-sm text-rose-700">Last error: {imapError}</p>}
          <div className="mt-4">
            <RunButton action={runReplyCheckNow}>Check replies now</RunButton>
          </div>
        </Card>

        <Card title="Sending limits & scheduler">
          <Row k="Daily limit" env="DAILY_SEND_LIMIT" v={`${sentToday} sent today / ${c.sending.dailyLimit}`} />
          <Row k="Delay between emails" env="SEND_DELAY_SECONDS" v={`${c.sending.delaySeconds}s`} />
          <Row
            k="Sending window (server time)"
            env="SEND_WINDOW_START_HOUR / _END_HOUR"
            v={`${String(c.sending.windowStartHour).padStart(2, "0")}:00 – ${String(c.sending.windowEndHour).padStart(2, "0")}:00`}
          />
          <Row k="Retries before giving up" env="SEND_MAX_FAILURES" v={c.sending.maxFailures} />
          <Row k="Time zone" env="TIMEZONE" v={appTimeZone() ?? "server time zone"} />
          <Row
            k="Background sending"
            env="SCHEDULER_MODE"
            v={
              mode === "queue"
                ? "queue worker + daily cron (serverless)"
                : c.scheduler.enabled
                  ? `interval timer, every ${c.scheduler.intervalSeconds}s`
                  : "off"
            }
          />
          {mode === "queue" && (
            <>
              <Row k="Worker secret" env="CRON_SECRET" v={cronSecret() ? "set" : ""} />
              <Row k="Worker URL" env="APP_URL" v={appBaseUrl()} />
              <p className="mt-2 text-xs text-zinc-500">
                Starting a campaign or adding leads starts the worker immediately; it sends in ~4-minute batches until
                nothing is due. Follow-ups and reply checks run once a day via Vercel Cron (time set in vercel.json,
                UTC).
              </p>
            </>
          )}
          {queueError && <p className="mt-2 rounded bg-rose-50 px-2 py-1 text-sm text-rose-700">Worker: {queueError}</p>}
          <Row k="Last send run" v={fmtDate(lastRun)} />
          <div className="mt-4">
            <RunButton action={runSendNow}>Send due emails now</RunButton>
            <p className="mt-1 text-xs text-zinc-500">
              Ignores the sending window but respects the daily limit and delay. Large batches take a while.
            </p>
          </div>
        </Card>

        <Card title="Dashboard login">
          <Row k="Login" env="ADMIN_USERNAME / ADMIN_PASSWORD" v={authEnabled() ? `enabled (${c.auth.username})` : "disabled"} />
          {!authEnabled() && (
            <p className="mt-2 text-sm text-amber-800">
              Anyone who can reach this server can use the dashboard. Set ADMIN_USERNAME, ADMIN_PASSWORD and AUTH_SECRET to require
              a login.
            </p>
          )}
        </Card>
      </div>
    </>
  );
}

// Each page has its own Suspense boundary so client navigations between pages
// show the skeleton instantly while the data streams in.
export default function SettingsPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <SettingsContent />
    </Suspense>
  );
}
