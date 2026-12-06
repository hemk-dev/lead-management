import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { GET as dailyCron } from "@/app/api/cron/daily/route";
import { POST as workerRoute } from "@/app/api/queue/process/route";
import { runReplyCheckNow, setLeadStatus } from "@/app/actions";
import { prisma, resetDb } from "./helpers/db";
import { drainAfter, routeWorkerFetch } from "./helpers/next";
import { rawEmail, startImap, startSmtp } from "./helpers/mail";

let smtp: Awaited<ReturnType<typeof startSmtp>>;
let imap: Awaited<ReturnType<typeof startImap>>;

beforeAll(async () => {
  smtp = await startSmtp();
  imap = await startImap();
  await routeWorkerFetch();
});
afterAll(async () => {
  await smtp.close();
  await imap.close();
});
beforeEach(async () => {
  await resetDb();
  smtp.clear();
});

const cronRequest = (secret = process.env.CRON_SECRET) =>
  new Request("http://app.test/api/cron/daily", {
    headers: secret ? { authorization: `Bearer ${secret}` } : {},
  });

/**
 * A running campaign whose first email already went out to every lead
 * (sent through the real engine so Message-IDs are real).
 */
async function campaignAfterFirstEmails(emails: string[]) {
  const intro = await prisma.template.create({ data: { name: "Intro", subject: "Hello {{firstName}}", body: "Hi {{firstName}}" } });
  const fu = await prisma.template.create({ data: { name: "FU", subject: "x", body: "Following up, {{firstName}}" } });
  const campaign = await prisma.campaign.create({
    data: {
      name: "Reply test",
      status: "RUNNING",
      steps: {
        create: [
          { order: 0, templateId: intro.id, dayOffset: 0, replyInThread: false },
          { order: 1, templateId: fu.id, dayOffset: 3 },
        ],
      },
    },
  });
  for (const email of emails) {
    const lead = await prisma.lead.create({ data: { email, firstName: email.split("@")[0] } });
    await prisma.enrollment.create({ data: { campaignId: campaign.id, leadId: lead.id, nextSendAt: new Date() } });
  }
  // Send the first emails via the worker.
  await workerRoute(
    new Request("http://app.test/api/queue/process", {
      method: "POST",
      headers: { authorization: `Bearer ${process.env.CRON_SECRET}` },
      body: "{}",
    }),
  );
  await drainAfter();
  expect(smtp.sent).toHaveLength(emails.length);
  smtp.clear();

  // Time passes: every follow-up becomes due later "today" (the cron sends what is due today).
  await prisma.enrollment.updateMany({
    where: { campaignId: campaign.id },
    data: { nextSendAt: new Date(Date.now() + 1000) },
  });
  return campaign.id;
}

const firstMessageId = async (email: string) =>
  (await prisma.emailLog.findFirstOrThrow({ where: { toEmail: email, stepOrder: 0 } })).messageId!;
const leadStatus = async (email: string) => (await prisma.lead.findUniqueOrThrow({ where: { email } })).status;

describe("daily cron endpoint", () => {
  it("refuses requests without the CRON_SECRET", async () => {
    expect((await dailyCron(cronRequest(""))).status).toBe(401);
    expect((await dailyCron(cronRequest("wrong"))).status).toBe(401);
    expect((await workerRoute(new Request("http://app.test/api/queue/process", { method: "POST" }))).status).toBe(401);
  });

  it("detects replies, bounces and auto-replies, then follows up only with active leads", async () => {
    const campaignId = await campaignAfterFirstEmails([
      "threaded@client.test", // replies in the thread
      "sender@client.test", // replies in a new email (matched by address)
      "ooo@client.test", // out-of-office: should still get the follow-up
      "bounced@client.test", // bounce from the mail system
      "silent@client.test", // no reply: should get the follow-up
      "manual@client.test", // replies, but was already marked Interested by hand
    ]);
    await setLeadStatus([(await prisma.lead.findUniqueOrThrow({ where: { email: "manual@client.test" } })).id], "INTERESTED");

    // ---- What arrives in the Gmail inbox ----
    await imap.deliver(
      rawEmail({
        from: "Threaded <threaded@client.test>",
        subject: "Re: Hello threaded",
        inReplyTo: await firstMessageId("threaded@client.test"),
        body: "Sounds good, let's talk Tuesday.",
      }),
    );
    await imap.deliver(
      rawEmail({ from: "sender@client.test", subject: "Your email", body: "Interested, send details." }),
    );
    await imap.deliver(
      rawEmail({
        from: "ooo@client.test",
        subject: "Automatic reply: Hello ooo",
        inReplyTo: await firstMessageId("ooo@client.test"),
        headers: { "Auto-Submitted": "auto-replied" },
        body: "I am out of the office until Monday.",
      }),
    );
    await imap.deliver(
      rawEmail({
        from: "Mail Delivery Subsystem <mailer-daemon@googlemail.com>",
        subject: "Delivery Status Notification (Failure)",
        body: `Your message wasn't delivered to bounced@client.test because the address couldn't be found.\n\nMessage-ID: ${await firstMessageId("bounced@client.test")}`,
      }),
    );
    await imap.deliver(
      rawEmail({
        from: "manual@client.test",
        subject: "Re: Hello manual",
        inReplyTo: await firstMessageId("manual@client.test"),
        body: "Yes please",
      }),
    );
    // Unrelated mail is ignored.
    await imap.deliver(rawEmail({ from: "newsletter@shop.test", subject: "Sale!", body: "50% off" }));

    // ---- Run the daily cron exactly like Vercel does ----
    const res = await dailyCron(cronRequest());
    expect(res.status).toBe(200);
    await drainAfter();

    // Statuses
    expect(await leadStatus("threaded@client.test")).toBe("REPLIED");
    expect(await leadStatus("sender@client.test")).toBe("REPLIED");
    expect(await leadStatus("ooo@client.test")).toBe("ACTIVE");
    expect(await leadStatus("bounced@client.test")).toBe("BOUNCED");
    expect(await leadStatus("silent@client.test")).toBe("ACTIVE");
    expect(await leadStatus("manual@client.test")).toBe("INTERESTED"); // manual status kept

    // Replies are stored with their kind
    const kinds = Object.fromEntries(
      (await prisma.reply.findMany({ include: { lead: true } })).map((r) => [r.lead.email, r.kind]),
    );
    expect(kinds).toEqual({
      "threaded@client.test": "REPLY",
      "sender@client.test": "REPLY",
      "ooo@client.test": "AUTO_REPLY",
      "bounced@client.test": "BOUNCE",
      "manual@client.test": "REPLY",
    });
    const reply = await prisma.reply.findFirstOrThrow({ where: { fromEmail: "threaded@client.test" } });
    expect(reply.snippet).toContain("Sounds good, let's talk Tuesday.");

    // Follow-ups went only to leads still active (no reply / out-of-office)
    expect(smtp.sent.map((m) => m.to).sort()).toEqual(["ooo@client.test", "silent@client.test"]);
    expect(smtp.to("silent@client.test")[0].subject).toBe("Re: Hello silent");

    // Sequences of the others are stopped
    const stopped = await prisma.enrollment.findMany({
      where: { campaignId, status: "STOPPED" },
      include: { lead: true },
    });
    expect(stopped.map((e) => e.lead.email).sort()).toEqual([
      "bounced@client.test",
      "manual@client.test",
      "sender@client.test",
      "threaded@client.test",
    ]);
  });

  it("does not process the same inbox messages twice", async () => {
    await campaignAfterFirstEmails(["once@client.test"]);
    await imap.deliver(rawEmail({ from: "once@client.test", subject: "Re", body: "hi" }));
    expect((await runReplyCheckNow()).ok).toBe(true);
    const second = await runReplyCheckNow();
    expect(second.message).toMatch(/^Scanned 0 messages/);
    expect(await prisma.reply.count({ where: { fromEmail: "once@client.test" } })).toBe(1);
  });

  it("ignores emails a lead sent before they were contacted", async () => {
    await campaignAfterFirstEmails(["old@client.test"]);
    await imap.deliver(
      rawEmail({ from: "old@client.test", subject: "Old thread", body: "from last month", date: new Date(Date.now() - 20 * 86400000) }),
    );
    await runReplyCheckNow();
    expect(await leadStatus("old@client.test")).toBe("ACTIVE");
  });

  it("does not send follow-ups that are due on a later day", async () => {
    const campaignId = await campaignAfterFirstEmails(["later@client.test"]);
    await prisma.enrollment.updateMany({ where: { campaignId }, data: { nextSendAt: new Date(Date.now() + 2 * 86400000) } });
    await dailyCron(cronRequest());
    await drainAfter();
    expect(smtp.sent).toHaveLength(0);
  });
});
