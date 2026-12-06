import "server-only";
import { ImapFlow } from "imapflow";
import { simpleParser, type ParsedMail } from "mailparser";
import { prisma } from "./db";
import { getConfig, isImapConfigured } from "./config";
import { applyLeadStatus, getState, setState } from "./engine";

const g = globalThis as unknown as { __lmImapRunning?: boolean };

export type ReplyCheckResult = {
  scanned: number;
  replies: number;
  bounces: number;
  autoReplies: number;
  skipped?: string;
};

const MSGID_RE = /<[^<>\s]+@[^<>\s]+>/g;
const EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;

function headerText(mail: ParsedMail, name: string): string {
  const v = mail.headers.get(name);
  if (!v) return "";
  if (typeof v === "string") return v;
  if (Array.isArray(v)) return v.join(" ");
  if (typeof v === "object" && "value" in v) return String((v as { value: unknown }).value);
  return String(v);
}

function isBounce(mail: ParsedMail, from: string) {
  const subject = mail.subject ?? "";
  return (
    /mailer-daemon|postmaster|mail delivery (subsystem|system)/i.test(from) ||
    /undeliver|delivery status notification|returned mail|delivery (has )?failed|failure notice|mail delivery failed/i.test(
      subject,
    ) ||
    /multipart\/report/i.test(headerText(mail, "content-type"))
  );
}

function isAutoReply(mail: ParsedMail) {
  const autoSubmitted = headerText(mail, "auto-submitted").toLowerCase();
  const subject = mail.subject ?? "";
  return (
    (autoSubmitted && autoSubmitted !== "no") ||
    Boolean(headerText(mail, "x-autoreply") || headerText(mail, "x-autorespond")) ||
    /^(auto(matic)?[ -]?reply|out of (the )?office|autoreply|abwesenheit|absence)/i.test(subject) ||
    /out of (the )?office/i.test(subject)
  );
}

/** Finds the lead a message belongs to: first by thread headers, then by sender address. */
async function matchLead(mail: ParsedMail, from: string, bounce: boolean) {
  const refs = new Set<string>();
  for (const id of [headerText(mail, "in-reply-to"), headerText(mail, "references")].join(" ").match(MSGID_RE) ?? [])
    refs.add(id);
  if (bounce) {
    // Bounce bodies usually quote the original headers
    const raw = `${mail.text ?? ""}\n${mail.html || ""}`;
    for (const id of raw.match(MSGID_RE) ?? []) refs.add(id);
  }
  if (refs.size) {
    const log = await prisma.emailLog.findFirst({
      where: { messageId: { in: [...refs] } },
      select: { leadId: true },
    });
    if (log) return log.leadId;
  }

  if (bounce) {
    const raw = `${mail.text ?? ""}\n${mail.html || ""}`;
    const emails = [...new Set((raw.match(EMAIL_RE) ?? []).map((e) => e.toLowerCase()))].slice(0, 50);
    if (emails.length) {
      const lead = await prisma.lead.findFirst({
        // lead emails are stored lowercase
        where: { email: { in: emails }, emailLogs: { some: { status: "SENT" } } },
        select: { id: true },
      });
      if (lead) return lead.id;
    }
    return null;
  }

  // Fallback: sender address matches a lead we emailed BEFORE this message arrived
  // (so older conversations found on the first scan are not counted as replies).
  // 10 min tolerance: Date headers have 1-second precision and the sender's clock may be off.
  const received = new Date((mail.date ?? new Date()).getTime() + 10 * 60 * 1000);
  const lead = await prisma.lead.findFirst({
    where: {
      email: { equals: from, mode: "insensitive" },
      emailLogs: { some: { status: "SENT", sentAt: { lte: received } } },
    },
    select: { id: true },
  });
  return lead?.id ?? null;
}

async function processMessage(client: ImapFlow, uid: number, validity: string, result: ReplyCheckResult) {
  const msg = await client.fetchOne(String(uid), { uid: true, source: { maxLength: 256 * 1024 } }, { uid: true });
  if (!msg || !msg.source) return;
  result.scanned++;
  const mail = await simpleParser(msg.source);
  const from = (mail.from?.value?.[0]?.address ?? "").toLowerCase();
  if (!from || from === getConfig().smtp.fromEmail.toLowerCase()) return;

  const bounce = isBounce(mail, from);
  const auto = !bounce && isAutoReply(mail);
  const leadId = await matchLead(mail, from, bounce);
  if (!leadId) return;

  const messageId = mail.messageId ?? `<imap-${validity}-${uid}@local>`;
  const exists = await prisma.reply.findUnique({ where: { messageId } });
  if (exists) return;

  const kind = bounce ? "BOUNCE" : auto ? "AUTO_REPLY" : "REPLY";
  await prisma.reply.create({
    data: {
      leadId,
      fromEmail: from,
      subject: mail.subject?.slice(0, 500),
      snippet: (mail.text ?? "").replace(/\s+/g, " ").trim().slice(0, 500),
      messageId,
      kind,
      receivedAt: mail.date ?? new Date(),
    },
  });

  if (kind === "AUTO_REPLY") {
    result.autoReplies++;
    return;
  }
  if (kind === "BOUNCE") result.bounces++;
  else result.replies++;
  // Only auto-change leads that are still ACTIVE; never overwrite a status set by hand.
  const newStatus = kind === "BOUNCE" ? "BOUNCED" : "REPLIED";
  const changed = await prisma.lead.updateMany({
    where: { id: leadId, status: "ACTIVE" },
    data: { status: newStatus },
  });
  if (changed.count) await applyLeadStatus(leadId, newStatus);
}

/**
 * Connects to the IMAP inbox, reads messages received since the last check and
 * marks matching leads as REPLIED (stopping follow-ups) or BOUNCED.
 */
export async function checkReplies(): Promise<ReplyCheckResult> {
  const result: ReplyCheckResult = { scanned: 0, replies: 0, bounces: 0, autoReplies: 0 };
  if (!isImapConfigured()) return { ...result, skipped: "IMAP not configured" };
  if (g.__lmImapRunning) return { ...result, skipped: "A reply check is already running" };
  g.__lmImapRunning = true;

  const { imap } = getConfig();
  const client = new ImapFlow({
    host: imap.host,
    port: imap.port,
    secure: imap.secure,
    auth: { user: imap.user, pass: imap.pass },
    logger: false,
  });

  try {
    await client.connect();
    const lock = await client.getMailboxLock(imap.mailbox);
    try {
      const mailbox = client.mailbox;
      if (!mailbox) throw new Error(`Could not open mailbox ${imap.mailbox}`);
      const stateKey = `imap:${imap.user}:${imap.mailbox}`;
      const saved = await getState(stateKey);
      const [savedValidity, savedUid] = saved ? saved.split(":") : [];
      const validity = String(mailbox.uidValidity);

      let uids: number[];
      if (saved && savedValidity === validity) {
        const from = Number(savedUid) + 1;
        const found = await client.search({ uid: `${from}:*` }, { uid: true });
        uids = (found || []).filter((u) => u >= from);
      } else {
        // First run (or mailbox reset): look back 30 days
        const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
        uids = (await client.search({ since }, { uid: true })) || [];
      }

      let maxUid = Number(savedValidity === validity ? savedUid : 0) || 0;
      let processed = 0;
      try {
        for (const uid of uids.sort((a, b) => a - b)) {
          try {
            await processMessage(client, uid, validity, result);
          } catch (err) {
            // Connection lost: stop here so the remaining messages are retried next time.
            if (!client.usable) throw err;
            // Otherwise skip a message that cannot be read/parsed instead of blocking all future checks.
            console.error(`[imap] skipped message uid ${uid}:`, err instanceof Error ? err.message : err);
          }
          maxUid = Math.max(maxUid, uid);
          // Save progress regularly so a crash doesn't re-scan everything.
          if (++processed % 25 === 0) await setState(stateKey, `${validity}:${maxUid}`);
        }
      } finally {
        await setState(stateKey, `${validity}:${maxUid}`);
      }
    } finally {
      lock.release();
    }
    await setState("imap:lastRun", new Date().toISOString());
    await setState("imap:lastError", "");
    return result;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await setState("imap:lastError", message).catch(() => {});
    throw err;
  } finally {
    g.__lmImapRunning = false;
    await client.logout().catch(() => {});
  }
}
