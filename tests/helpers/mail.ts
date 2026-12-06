import { SMTPServer } from "smtp-server";
import { simpleParser } from "mailparser";
import { createRequire } from "node:module";
import { ImapFlow } from "imapflow";
import type { AddressInfo } from "node:net";

const require = createRequire(import.meta.url);
const hoodiecrow = require("hoodiecrow-imap") as (opts: object) => {
  listen: (port: number, cb: () => void) => void;
  close: (cb?: () => void) => void;
  server?: { address(): AddressInfo };
  address?: () => AddressInfo;
};

export type CapturedMail = {
  to: string;
  subject: string;
  messageId: string;
  inReplyTo?: string;
  references?: string;
  text: string;
  html: string;
};

/**
 * Fake SMTP server that captures sent emails.
 * Recipients starting with "reject@" are refused with 550 (hard bounce);
 * set `down = true` to refuse connections (SMTP outage).
 */
export async function startSmtp() {
  const sent: CapturedMail[] = [];
  const state = { down: false };
  const server = new SMTPServer({
    authOptional: true,
    disabledCommands: ["STARTTLS"],
    onConnect(_session, cb) {
      if (state.down) {
        const err = new Error("Service unavailable") as Error & { responseCode: number };
        err.responseCode = 421;
        return cb(err);
      }
      cb();
    },
    onAuth(auth, _s, cb) {
      cb(null, { user: auth.username });
    },
    // Pooled connections stay open, so an outage must also fail on connections that already exist.
    onMailFrom(_addr, _s, cb) {
      if (state.down) {
        const err = new Error("Service unavailable") as Error & { responseCode: number };
        err.responseCode = 421;
        return cb(err);
      }
      cb();
    },
    onRcptTo(addr, _s, cb) {
      if (addr.address.startsWith("reject@")) {
        const err = new Error("5.1.1 User unknown") as Error & { responseCode: number };
        err.responseCode = 550;
        return cb(err);
      }
      cb();
    },
    async onData(stream, _s, cb) {
      const m = await simpleParser(stream);
      const refs = m.references;
      sent.push({
        to: (m.to && !Array.isArray(m.to) ? m.to.text : "") ?? "",
        subject: m.subject ?? "",
        messageId: m.messageId ?? "",
        inReplyTo: m.inReplyTo,
        references: Array.isArray(refs) ? refs.join(" ") : refs,
        text: m.text ?? "",
        html: typeof m.html === "string" ? m.html : "",
      });
      cb();
    },
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.server.address() as AddressInfo).port;
  process.env.SMTP_PORT = String(port);
  return {
    sent,
    state,
    port,
    clear: () => void sent.splice(0),
    to: (email: string) => sent.filter((m) => m.to.includes(email)),
    close: () => new Promise<void>((r) => server.close(() => r())),
  };
}

/** Fake IMAP inbox (hoodiecrow). Use `deliver()` to drop messages into INBOX. */
export async function startImap() {
  const server = hoodiecrow({});
  const port = 20000 + Math.floor(Math.random() * 20000);
  await new Promise<void>((r) => server.listen(port, r));
  process.env.IMAP_PORT = String(port);

  async function deliver(raw: string) {
    const c = new ImapFlow({
      host: "127.0.0.1",
      port,
      secure: false,
      auth: { user: "testuser", pass: "testpass" },
      logger: false,
    });
    await c.connect();
    await c.append("INBOX", raw.replace(/\r?\n/g, "\r\n"));
    await c.logout();
  }
  return { port, deliver, close: () => new Promise<void>((r) => server.close(() => r())) };
}

/** Builds a raw RFC 822 message. */
export function rawEmail(opts: {
  from: string;
  subject: string;
  body: string;
  inReplyTo?: string;
  headers?: Record<string, string>;
  date?: Date;
  messageId?: string;
}) {
  const lines = [
    `From: ${opts.from}`,
    "To: sender@agency.test",
    `Subject: ${opts.subject}`,
    `Date: ${(opts.date ?? new Date()).toUTCString()}`,
    `Message-ID: ${opts.messageId ?? `<${Math.random().toString(36).slice(2)}@client.test>`}`,
  ];
  if (opts.inReplyTo) lines.push(`In-Reply-To: ${opts.inReplyTo}`, `References: ${opts.inReplyTo}`);
  for (const [k, v] of Object.entries(opts.headers ?? {})) lines.push(`${k}: ${v}`);
  lines.push("Content-Type: text/plain; charset=utf-8", "", opts.body, "");
  return lines.join("\n");
}
