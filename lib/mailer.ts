import "server-only";
import nodemailer, { type Transporter } from "nodemailer";
import { randomUUID } from "node:crypto";
import { getConfig, isSmtpConfigured } from "./config";
import { htmlToText, toHtml } from "./template";

const g = globalThis as unknown as { __lmTransport?: { key: string; t: Transporter } };

function getTransport(): Transporter {
  const { smtp } = getConfig();
  if (!isSmtpConfigured()) throw new Error("SMTP is not configured. Set SMTP_HOST and SMTP_FROM_EMAIL in .env");
  const key = JSON.stringify([smtp.host, smtp.port, smtp.secure, smtp.user, smtp.pass]);
  if (g.__lmTransport?.key === key) return g.__lmTransport.t;
  const t = nodemailer.createTransport({
    host: smtp.host,
    port: smtp.port,
    secure: smtp.secure,
    auth: smtp.user ? { user: smtp.user, pass: smtp.pass } : undefined,
    pool: true,
    maxConnections: 1,
  });
  g.__lmTransport = { key, t };
  return t;
}

export async function verifySmtp() {
  await getTransport().verify();
}

export type OutgoingEmail = {
  to: string;
  subject: string;
  body: string; // HTML or plain text
  inReplyTo?: string | null;
  references?: string | null;
};

/** Sends an email and returns the Message-ID used (for reply tracking/threading). */
export async function sendEmail(mail: OutgoingEmail): Promise<string> {
  const { smtp } = getConfig();
  const domain = smtp.fromEmail.split("@")[1] || "localhost";
  const messageId = `<${randomUUID()}@${domain}>`;
  const html = toHtml(mail.body);
  await getTransport().sendMail({
    from: smtp.fromName ? { name: smtp.fromName, address: smtp.fromEmail } : smtp.fromEmail,
    replyTo: smtp.replyTo || undefined,
    to: mail.to,
    subject: mail.subject,
    html,
    text: htmlToText(html),
    messageId,
    inReplyTo: mail.inReplyTo || undefined,
    references: mail.references || undefined,
  });
  return messageId;
}
