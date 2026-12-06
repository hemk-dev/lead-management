import "server-only";

function str(name: string, fallback = ""): string {
  return process.env[name]?.trim() || fallback;
}
function num(name: string, fallback: number): number {
  const v = Number(process.env[name]);
  return Number.isFinite(v) && process.env[name]?.trim() ? v : fallback;
}
function bool(name: string, fallback: boolean): boolean {
  const v = process.env[name]?.trim().toLowerCase();
  if (!v) return fallback;
  return ["1", "true", "yes", "on"].includes(v);
}

/** All runtime configuration comes from environment variables (.env). */
export function getConfig() {
  const smtpPort = num("SMTP_PORT", 587);
  const imapPort = num("IMAP_PORT", 993);
  return {
    smtp: {
      host: str("SMTP_HOST"),
      port: smtpPort,
      secure: bool("SMTP_SECURE", smtpPort === 465),
      user: str("SMTP_USER"),
      pass: str("SMTP_PASS"),
      fromEmail: str("SMTP_FROM_EMAIL", str("SMTP_USER")),
      fromName: str("SMTP_FROM_NAME"),
      replyTo: str("SMTP_REPLY_TO"),
    },
    imap: {
      host: str("IMAP_HOST"),
      port: imapPort,
      secure: bool("IMAP_SECURE", imapPort === 993),
      user: str("IMAP_USER", str("SMTP_USER")),
      pass: str("IMAP_PASS", str("SMTP_PASS")),
      mailbox: str("IMAP_MAILBOX", "INBOX"),
      pollMinutes: Math.max(1, num("IMAP_POLL_MINUTES", 10)),
    },
    sending: {
      /** Seconds to wait between two emails */
      delaySeconds: Math.max(0, num("SEND_DELAY_SECONDS", 30)),
      /** Max emails sent per calendar day (server time zone) */
      dailyLimit: Math.max(0, num("DAILY_SEND_LIMIT", 200)),
      /** Optional sending window, hours in server time zone, e.g. 9 and 18 */
      windowStartHour: num("SEND_WINDOW_START_HOUR", 0),
      windowEndHour: num("SEND_WINDOW_END_HOUR", 24),
      /** Stop retrying a step after this many failed attempts */
      maxFailures: Math.max(1, num("SEND_MAX_FAILURES", 3)),
    },
    scheduler: {
      enabled: bool("SCHEDULER_ENABLED", true),
      intervalSeconds: Math.max(15, num("SCHEDULER_INTERVAL_SECONDS", 60)),
    },
    auth: {
      username: str("ADMIN_USERNAME"),
      password: str("ADMIN_PASSWORD"),
    },
  };
}

export type AppConfig = ReturnType<typeof getConfig>;

export function isSmtpConfigured(c = getConfig()) {
  return Boolean(c.smtp.host && c.smtp.fromEmail);
}
export function isImapConfigured(c = getConfig()) {
  return Boolean(c.imap.host && c.imap.user && c.imap.pass);
}
