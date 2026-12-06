import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  createCampaign,
  enrollLeads,
  importLeads,
  pauseCampaign,
  runSendNow,
  saveTemplate,
  setLeadStatus,
  startCampaign,
} from "@/app/actions";
import { runWorker } from "@/lib/queue";
import { getState, setState } from "@/lib/engine";
import { makeDue, prisma, resetDb } from "./helpers/db";
import { drainAfter, expectRedirect, form, routeWorkerFetch } from "./helpers/next";
import { startSmtp } from "./helpers/mail";

const DAY = 24 * 60 * 60 * 1000;
let smtp: Awaited<ReturnType<typeof startSmtp>>;
let worker: { count: number };
const envBackup = { ...process.env };

beforeAll(async () => {
  smtp = await startSmtp();
  worker = await routeWorkerFetch();
});
afterAll(async () => {
  await smtp.close();
});
beforeEach(async () => {
  await resetDb();
  smtp.clear();
  worker.count = 0;
});
afterEach(() => {
  for (const k of ["DAILY_SEND_LIMIT", "SEND_DELAY_SECONDS", "WORKER_BUDGET_SECONDS"]) process.env[k] = envBackup[k];
});

/** Builds 3 templates via the app's own action, like a user would. */
async function buildTemplates() {
  const make = async (name: string, subject: string, body: string) => {
    await expectRedirect(saveTemplate(null, null, form({ name, subject, body })));
    return (await prisma.template.findFirstOrThrow({ where: { name } })).id;
  };
  return {
    intro: await make("Intro", "Quick question, {{firstName|there}}", "Hi {{firstName|there}},\n\nI saw {{company}} – {{website|your site}}."),
    fu1: await make("Follow-up 1", "(unused when threaded)", "Just bumping this, {{firstName}}."),
    fu2: await make("Follow-up 2", "(unused when threaded)", "Last note from me, {{firstName}}."),
  };
}

async function newCampaign(t: { intro: string; fu1: string; fu2: string }, name = "December outreach") {
  const to = await expectRedirect(
    createCampaign(
      null,
      form({
        name,
        step_template: [t.intro, t.fu1, t.fu2],
        step_day: ["0", "3", "7"],
        step_thread: ["no", "yes", "yes"],
      }),
    ),
  );
  return to.replace("/campaigns/", "");
}

async function importBatch(rows: string[], tag = "batch") {
  await importLeads(null, form({ csv: ["email,firstName,company,website", ...rows].join("\n"), tags: tag }));
}

describe("full campaign: template → campaign → first emails → follow-ups", () => {
  it("runs the whole sequence and only follows up with active leads", async () => {
    const t = await buildTemplates();
    const campaignId = await newCampaign(t);

    await importBatch([
      "ann@a.test,Ann,Alpha,alpha.io",
      "bob@b.test,Bob,Beta,",
      "cy@c.test,,Gamma,",
      "dee@d.test,Dee,Delta,",
      "eve@e.test,Eve,Epsilon,",
    ]);
    await importBatch(["other@x.test,Other,Other Co,"], "other-tag");

    // Enrol 5 leads by tag; nothing is sent while the campaign is a draft.
    const enrol = await enrollLeads(campaignId, null, form({ mode: "filter", tag: "batch", limit: "100", notContacted: "on" }));
    expect(enrol).toEqual({ ok: true, message: "5 leads added to the campaign" });
    await drainAfter();
    expect(smtp.sent).toHaveLength(0);

    // ---- Start: first emails go out immediately through the queue worker ----
    await startCampaign(campaignId);
    await drainAfter();
    expect(worker.count).toBeGreaterThanOrEqual(1);
    expect(smtp.sent).toHaveLength(5);
    expect(smtp.to("ann@a.test")[0].subject).toBe("Quick question, Ann");
    expect(smtp.to("ann@a.test")[0].text).toContain("I saw Alpha – alpha.io.");
    expect(smtp.to("cy@c.test")[0].subject).toBe("Quick question, there"); // fallback
    expect(smtp.to("bob@b.test")[0].text).toContain("I saw Beta – your site.");
    expect(smtp.to("other@x.test")).toHaveLength(0);

    // Follow-up 1 is scheduled exactly 3 days after the first email.
    const e = await prisma.enrollment.findFirstOrThrow({ where: { lead: { email: "ann@a.test" } } });
    expect(e.nextStep).toBe(1);
    expect(e.nextSendAt!.getTime() - e.firstSentAt!.getTime()).toBe(3 * DAY);

    // ---- Bob is disqualified: his sequence stops ----
    const bob = await prisma.lead.findUniqueOrThrow({ where: { email: "bob@b.test" } });
    await setLeadStatus([bob.id], "DISQUALIFIED");
    expect((await prisma.enrollment.findFirstOrThrow({ where: { leadId: bob.id } })).status).toBe("STOPPED");

    // ---- Day 3: follow-up 1, threaded as a reply ----
    smtp.clear();
    await makeDue(campaignId);
    await runSendNow();
    await drainAfter();
    expect(smtp.sent.map((m) => m.to).sort()).toEqual(["ann@a.test", "cy@c.test", "dee@d.test", "eve@e.test"]);
    const firstAnn = await prisma.emailLog.findFirstOrThrow({ where: { toEmail: "ann@a.test", stepOrder: 0 } });
    const fu1Ann = smtp.to("ann@a.test")[0];
    expect(fu1Ann.subject).toBe("Re: Quick question, Ann");
    expect(fu1Ann.inReplyTo).toBe(firstAnn.messageId);
    expect(fu1Ann.text).toContain("Just bumping this, Ann.");

    // Follow-up 2 is due on day 7 counted from the first email.
    const e2 = await prisma.enrollment.findFirstOrThrow({ where: { lead: { email: "ann@a.test" } } });
    expect(e2.nextSendAt!.getTime() - e2.firstSentAt!.getTime()).toBe(7 * DAY);

    // ---- Day 7: follow-up 2, then the campaign is completed ----
    smtp.clear();
    await makeDue(campaignId);
    await runSendNow();
    await drainAfter();
    expect(smtp.sent).toHaveLength(4);
    expect(smtp.to("ann@a.test")[0].text).toContain("Last note from me, Ann.");
    expect((await prisma.campaign.findUniqueOrThrow({ where: { id: campaignId } })).status).toBe("COMPLETED");
    expect(await prisma.enrollment.count({ where: { campaignId, status: "COMPLETED" } })).toBe(4);
    expect(await prisma.emailLog.count({ where: { status: "SENT" } })).toBe(5 + 4 + 4);
    expect(smtp.to("bob@b.test")).toHaveLength(0);
  });

  it("rejects a sequence whose follow-up days don't increase", async () => {
    const t = await buildTemplates();
    const res = await createCampaign(
      null,
      form({ name: "Bad", step_template: [t.intro, t.fu1, t.fu2], step_day: ["0", "5", "3"], step_thread: ["no", "yes", "yes"] }),
    );
    expect(res).toEqual({ ok: false, message: "Follow-up 2 must be on a later day than the previous email" });
  });

  it("does not send while paused and continues after resume", async () => {
    const t = await buildTemplates();
    const id = await newCampaign(t);
    await importBatch(["p1@p.test,P1,,", "p2@p.test,P2,,"]);
    await enrollLeads(id, null, form({ mode: "filter", tag: "batch", limit: "10" }));
    await pauseCampaign(id);
    await runSendNow();
    await drainAfter();
    expect(smtp.sent).toHaveLength(0);
    await startCampaign(id);
    await drainAfter();
    expect(smtp.sent).toHaveLength(2);
  });
});

describe("sending safeguards", () => {
  async function runningCampaignWith(emails: string[]) {
    const t = await buildTemplates();
    const id = await newCampaign(t);
    await importBatch(emails.map((e) => `${e},X,,`));
    await enrollLeads(id, null, form({ mode: "filter", tag: "batch", limit: "100" }));
    return id;
  }

  it("respects the daily send limit", async () => {
    process.env.DAILY_SEND_LIMIT = "2";
    const id = await runningCampaignWith(["l1@t.test", "l2@t.test", "l3@t.test", "l4@t.test"]);
    await startCampaign(id);
    await drainAfter();
    expect(smtp.sent).toHaveLength(2);
    expect(await prisma.enrollment.count({ where: { campaignId: id, nextStep: 0, status: "ACTIVE" } })).toBe(2);
  });

  it("marks a lead Bounced when the mail server rejects the mailbox", async () => {
    const id = await runningCampaignWith(["good@t.test", "reject@t.test"]);
    await startCampaign(id);
    await drainAfter();
    expect(smtp.sent.map((m) => m.to)).toEqual(["good@t.test"]);
    const bad = await prisma.lead.findUniqueOrThrow({ where: { email: "reject@t.test" }, include: { enrollments: true } });
    expect(bad.status).toBe("BOUNCED");
    expect(bad.enrollments[0].status).toBe("STOPPED");
  });

  it("pauses on an SMTP outage without blaming leads, then recovers", async () => {
    const id = await runningCampaignWith(["o1@t.test", "o2@t.test"]);
    await prisma.campaign.update({ where: { id }, data: { status: "RUNNING" } });
    await prisma.enrollment.updateMany({ where: { campaignId: id }, data: { nextSendAt: new Date() } });

    smtp.state.down = true;
    const r = await runWorker({});
    expect(r?.stop).toBe("smtp");
    expect(await prisma.emailLog.count({ where: { status: "FAILED" } })).toBe(0);
    expect(await prisma.enrollment.count({ where: { campaignId: id, status: "ACTIVE", failCount: 0 } })).toBe(2);
    expect(await getState("smtp:lastError")).toMatch(/421|Service unavailable/);
    expect((await runWorker({}))?.stop).toBe("backoff"); // waits before retrying

    smtp.state.down = false;
    await setState("smtp:backoffUntil", "0");
    await runWorker({});
    await drainAfter();
    expect(smtp.sent).toHaveLength(2);
  });

  it("hands off to new worker runs when the time budget is used up", async () => {
    process.env.SEND_DELAY_SECONDS = "1";
    process.env.WORKER_BUDGET_SECONDS = "2";
    const emails = ["h1@t.test", "h2@t.test", "h3@t.test", "h4@t.test", "h5@t.test"];
    const id = await runningCampaignWith(emails);
    await startCampaign(id);
    await drainAfter();
    expect(worker.count).toBeGreaterThan(1); // several worker invocations
    expect(smtp.sent.map((m) => m.to).sort()).toEqual(emails);
  });

  it("never double-sends when two workers run at the same time", async () => {
    const emails = Array.from({ length: 8 }, (_, i) => `c${i}@t.test`);
    const id = await runningCampaignWith(emails);
    await prisma.campaign.update({ where: { id }, data: { status: "RUNNING" } });
    await prisma.enrollment.updateMany({ where: { campaignId: id }, data: { nextSendAt: new Date() } });
    const results = await Promise.all([runWorker({}), runWorker({}), runWorker({})]);
    await drainAfter();
    expect(results.filter((r) => r?.stop === "busy").length).toBeGreaterThanOrEqual(1);
    expect(smtp.sent).toHaveLength(8);
    expect(new Set(smtp.sent.map((m) => m.to)).size).toBe(8);
  });

  it("recovers an email that was being sent when the server crashed", async () => {
    const id = await runningCampaignWith(["crash@t.test"]);
    await prisma.campaign.update({ where: { id }, data: { status: "RUNNING" } });
    await prisma.enrollment.updateMany({
      where: { campaignId: id },
      data: { nextSendAt: null, claimedAt: new Date(Date.now() - 20 * 60 * 1000) },
    });
    await runWorker({});
    await drainAfter();
    expect(smtp.to("crash@t.test")).toHaveLength(1);
  });
});
