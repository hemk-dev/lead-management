import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  createLead,
  deleteTemplate,
  duplicateTemplate,
  importLeads,
  saveTemplate,
  sendTemplateTest,
} from "@/app/actions";
import { prisma, resetDb } from "./helpers/db";
import { expectRedirect, form } from "./helpers/next";
import { startSmtp } from "./helpers/mail";

let smtp: Awaited<ReturnType<typeof startSmtp>>;

beforeAll(async () => {
  smtp = await startSmtp();
});
afterAll(async () => {
  await smtp.close();
});
beforeEach(async () => {
  await resetDb();
  smtp.clear();
});

describe("email templates", () => {
  it("creates a template", async () => {
    const to = await expectRedirect(
      saveTemplate(null, null, form({ name: "Intro", subject: "Quick question, {{firstName|there}}", body: "Hi {{firstName}}" })),
    );
    expect(to).toBe("/templates");
    const t = await prisma.template.findFirstOrThrow();
    expect(t).toMatchObject({ name: "Intro", subject: "Quick question, {{firstName|there}}", body: "Hi {{firstName}}" });
  });

  it("rejects a template without subject or body", async () => {
    const res = await saveTemplate(null, null, form({ name: "Broken", subject: "", body: "x" }));
    expect(res).toEqual({ ok: false, message: "Name, subject and body are required" });
    expect(await prisma.template.count()).toBe(0);
  });

  it("edits an existing template", async () => {
    const t = await prisma.template.create({ data: { name: "Old", subject: "Old subject", body: "Old body" } });
    const res = await saveTemplate(t.id, null, form({ name: "New", subject: "New subject", body: "New body" }));
    expect(res.ok).toBe(true);
    expect(await prisma.template.findUniqueOrThrow({ where: { id: t.id } })).toMatchObject({
      name: "New",
      subject: "New subject",
      body: "New body",
    });
  });

  it("duplicates a template", async () => {
    const t = await prisma.template.create({ data: { name: "Intro", subject: "S", body: "B" } });
    await duplicateTemplate(t.id);
    const names = (await prisma.template.findMany({ orderBy: { createdAt: "asc" } })).map((x) => x.name);
    expect(names).toEqual(["Intro", "Intro (copy)"]);
  });

  it("deletes an unused template but refuses one used by a campaign", async () => {
    const unused = await prisma.template.create({ data: { name: "Unused", subject: "S", body: "B" } });
    await expectRedirect(deleteTemplate(unused.id));
    expect(await prisma.template.findUnique({ where: { id: unused.id } })).toBeNull();

    const used = await prisma.template.create({ data: { name: "Used", subject: "S", body: "B" } });
    await prisma.campaign.create({ data: { name: "C", steps: { create: [{ order: 0, templateId: used.id }] } } });
    await deleteTemplate(used.id);
    expect(await prisma.template.findUnique({ where: { id: used.id } })).not.toBeNull();
  });

  it("sends a test email with sample values", async () => {
    const t = await prisma.template.create({
      data: { name: "Intro", subject: "Hello {{firstName}}", body: "Hi {{firstName}} at {{company}}" },
    });
    const res = await sendTemplateTest(t.id, null, form({ to: "me@agency.test" }));
    expect(res.ok).toBe(true);
    expect(smtp.sent).toHaveLength(1);
    expect(smtp.sent[0].subject).toBe("[TEST] Hello Alex");
    expect(smtp.sent[0].text).toContain("Hi Alex at Sample Co");
  });
});

describe("leads", () => {
  it("adds a single lead and refuses duplicates and invalid emails", async () => {
    expect((await createLead(null, form({ email: "Jane@Acme.com", firstName: "Jane", tags: "Hot, hot,b2b" }))).ok).toBe(true);
    const lead = await prisma.lead.findUniqueOrThrow({ where: { email: "jane@acme.com" } });
    expect(lead.tags).toEqual(["hot", "b2b"]);
    expect((await createLead(null, form({ email: "jane@acme.com" }))).ok).toBe(false);
    expect((await createLead(null, form({ email: "not-an-email" }))).ok).toBe(false);
  });

  it("imports a CSV with custom fields, full names, tags and duplicates", async () => {
    const csv = [
      "Email,Name,Company,Website,Tags",
      "a@one.com,Ann Lee,One Ltd,one.com,design",
      "b@two.com,Bob,Two Ltd,,",
      "A@ONE.COM,Ann Again,,,", // duplicate (case-insensitive)
      "broken-email,X,,,",
    ].join("\n");
    const res = await importLeads(null, form({ csv, tags: "dec-batch" }));
    expect(res.message).toBe("Import finished: 2 created, 0 updated, 1 skipped (already exist), 1 invalid emails");

    const ann = await prisma.lead.findUniqueOrThrow({ where: { email: "a@one.com" } });
    expect(ann).toMatchObject({ firstName: "Ann", lastName: "Lee", company: "One Ltd" });
    expect(ann.customFields).toEqual({ Website: "one.com" });
    expect(ann.tags.sort()).toEqual(["dec-batch", "design"]);
  });

  it("updates existing leads on import when asked", async () => {
    await prisma.lead.create({ data: { email: "a@one.com", firstName: "Ann", tags: ["old"] } });
    const res = await importLeads(null, form({ csv: "email,company\na@one.com,New Co", updateExisting: "on" }));
    expect(res.message).toContain("1 updated");
    expect(await prisma.lead.findUniqueOrThrow({ where: { email: "a@one.com" } })).toMatchObject({
      firstName: "Ann",
      company: "New Co",
      tags: ["old"],
    });
  });
});
