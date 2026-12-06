"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { refresh } from "next/cache";
import Papa from "papaparse";
import { prisma } from "@/lib/db";
import {
  authEnabled,
  checkCredentials,
  createSessionToken,
  SESSION_COOKIE,
  SESSION_DAYS,
  verifySessionToken,
} from "@/lib/auth";
import {
  applyLeadStatus,
  completeFinishedCampaigns,
  describeError,
  isSendRunning,
  rescheduleCampaign,
} from "@/lib/engine";
import { kickSender, schedulerMode } from "@/lib/queue";
import { checkReplies } from "@/lib/replies";
import { sendEmail, verifySmtp } from "@/lib/mailer";
import { leadVars, renderTemplate } from "@/lib/template";
import { LEAD_STATUSES, type ActionResult } from "@/lib/constants";
import type { LeadStatus } from "@/lib/generated/prisma/client";

// ---------- helpers ----------

async function requireAuth() {
  if (!authEnabled()) return;
  const ok = await verifySessionToken((await cookies()).get(SESSION_COOKIE)?.value);
  if (!ok) redirect("/login");
}

function s(fd: FormData, key: string) {
  const v = fd.get(key);
  return typeof v === "string" ? v.trim() : "";
}
function opt(fd: FormData, key: string) {
  return s(fd, key) || null;
}
function isEmail(v: string) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
}
function parseTags(v: string) {
  return [...new Set(v.split(",").map((t) => t.trim().toLowerCase()).filter(Boolean))];
}
function asStatus(v: string): LeadStatus | null {
  return (LEAD_STATUSES as readonly string[]).includes(v) ? (v as LeadStatus) : null;
}
function errMsg(e: unknown) {
  return describeError(e);
}

// ---------- auth ----------

export async function login(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  if (!checkCredentials(s(fd, "username"), String(fd.get("password") ?? ""))) {
    await new Promise((r) => setTimeout(r, 1500)); // slow down password guessing
    return { ok: false, message: "Invalid username or password" };
  }
  (await cookies()).set(SESSION_COOKIE, await createSessionToken(), {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production" && process.env.COOKIE_SECURE !== "false",
    maxAge: SESSION_DAYS * 24 * 60 * 60,
    path: "/",
  });
  const next = s(fd, "next");
  redirect(next.startsWith("/") && !next.startsWith("//") ? next : "/");
}

export async function logout() {
  (await cookies()).delete(SESSION_COOKIE);
  redirect("/login");
}

// ---------- leads ----------

export async function createLead(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  await requireAuth();
  const email = s(fd, "email").toLowerCase();
  if (!isEmail(email)) return { ok: false, message: "Enter a valid email" };
  const existing = await prisma.lead.findUnique({ where: { email } });
  if (existing) return { ok: false, message: "A lead with this email already exists" };
  await prisma.lead.create({
    data: {
      email,
      firstName: opt(fd, "firstName"),
      lastName: opt(fd, "lastName"),
      company: opt(fd, "company"),
      tags: parseTags(s(fd, "tags")),
      notes: opt(fd, "notes"),
    },
  });
  refresh();
  return { ok: true, message: `Lead ${email} added` };
}

export async function updateLead(leadId: string, _prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  await requireAuth();
  const email = s(fd, "email").toLowerCase();
  if (!isEmail(email)) return { ok: false, message: "Enter a valid email" };
  const clash = await prisma.lead.findFirst({ where: { email, NOT: { id: leadId } } });
  if (clash) return { ok: false, message: "Another lead already uses this email" };
  let customFields: Record<string, string> | undefined;
  const rawCustom = s(fd, "customFields");
  if (rawCustom) {
    customFields = {};
    for (const line of rawCustom.split("\n")) {
      const i = line.indexOf(":");
      if (i > 0) customFields[line.slice(0, i).trim()] = line.slice(i + 1).trim();
    }
  }
  await prisma.lead.update({
    where: { id: leadId },
    data: {
      email,
      firstName: opt(fd, "firstName"),
      lastName: opt(fd, "lastName"),
      company: opt(fd, "company"),
      tags: parseTags(s(fd, "tags")),
      notes: opt(fd, "notes"),
      customFields: customFields ?? {},
    },
  });
  refresh();
  return { ok: true, message: "Lead saved" };
}

export async function setLeadStatus(leadIds: string[], status: string) {
  await requireAuth();
  const st = asStatus(status);
  if (!st || !leadIds.length) return;
  await prisma.lead.updateMany({ where: { id: { in: leadIds } }, data: { status: st } });
  for (const id of leadIds) await applyLeadStatus(id, st);
  await completeFinishedCampaigns();
  // Switching back to Active can resume sequences: let the sender pick them up.
  if (st === "ACTIVE") kickSender();
  refresh();
}

export async function deleteLeads(leadIds: string[]) {
  await requireAuth();
  if (!leadIds.length) return;
  await prisma.lead.deleteMany({ where: { id: { in: leadIds } } });
  refresh();
}

export async function deleteLead(leadId: string) {
  await requireAuth();
  await prisma.lead.delete({ where: { id: leadId } });
  redirect("/leads");
}

const FIELD_ALIASES: Record<string, "email" | "firstName" | "lastName" | "fullName" | "company" | "tags" | "notes"> = {
  email: "email",
  "e-mail": "email",
  emailaddress: "email",
  firstname: "firstName",
  first: "firstName",
  fname: "firstName",
  name: "fullName",
  fullname: "fullName",
  contactname: "fullName",
  lastname: "lastName",
  last: "lastName",
  lname: "lastName",
  surname: "lastName",
  company: "company",
  companyname: "company",
  organization: "company",
  organisation: "company",
  tags: "tags",
  tag: "tags",
  notes: "notes",
  note: "notes",
};

export async function importLeads(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  await requireAuth();
  let text = s(fd, "csv");
  const file = fd.get("file");
  if (file && typeof file === "object" && "text" in file && file.size > 0) text = await file.text();
  if (!text) return { ok: false, message: "Upload a CSV file or paste CSV text" };

  const parsed = Papa.parse<Record<string, string>>(text, { header: true, skipEmptyLines: true });
  if (!parsed.meta.fields?.length) return { ok: false, message: "CSV needs a header row (email, firstName, ...)" };
  const extraTags = parseTags(s(fd, "tags"));
  const updateExisting = fd.get("updateExisting") === "on";

  let created = 0;
  let updated = 0;
  let skipped = 0;
  const invalid: string[] = [];
  for (const row of parsed.data) {
    const data: {
      email?: string;
      firstName?: string;
      lastName?: string;
      fullName?: string;
      company?: string;
      tags?: string;
      notes?: string;
    } = {};
    const custom: Record<string, string> = {};
    for (const [key, value] of Object.entries(row)) {
      const v = (value ?? "").trim();
      const norm = key.toLowerCase().replace(/[\s_]/g, "");
      const field = FIELD_ALIASES[norm];
      if (field) data[field] = v;
      else if (key.trim() && v) custom[key.trim()] = v;
    }
    if (data.fullName && !data.firstName && !data.lastName) {
      const [first, ...rest] = data.fullName.split(/\s+/);
      data.firstName = first;
      data.lastName = rest.join(" ") || undefined;
    }
    const email = (data.email ?? "").toLowerCase();
    if (!isEmail(email)) {
      if (email || Object.values(row).some(Boolean)) invalid.push(email || "(empty)");
      continue;
    }
    const tags = [...new Set([...parseTags(data.tags ?? ""), ...extraTags])];
    const existing = await prisma.lead.findUnique({ where: { email } });
    if (existing) {
      if (!updateExisting) {
        skipped++;
        continue;
      }
      await prisma.lead.update({
        where: { email },
        data: {
          firstName: data.firstName || existing.firstName,
          lastName: data.lastName || existing.lastName,
          company: data.company || existing.company,
          notes: data.notes || existing.notes,
          tags: [...new Set([...existing.tags, ...tags])],
          customFields: {
            ...((existing.customFields as Record<string, string> | null) ?? {}),
            ...custom,
          },
        },
      });
      updated++;
    } else {
      await prisma.lead.create({
        data: {
          email,
          firstName: data.firstName || null,
          lastName: data.lastName || null,
          company: data.company || null,
          notes: data.notes || null,
          tags,
          customFields: custom,
        },
      });
      created++;
    }
  }
  refresh();
  const parts = [`${created} created`, `${updated} updated`, `${skipped} skipped (already exist)`];
  if (invalid.length) parts.push(`${invalid.length} invalid emails`);
  return { ok: true, message: `Import finished: ${parts.join(", ")}` };
}

// ---------- templates ----------

export async function saveTemplate(
  templateId: string | null,
  _prev: ActionResult | null,
  fd: FormData,
): Promise<ActionResult> {
  await requireAuth();
  const name = s(fd, "name");
  const subject = s(fd, "subject");
  const body = String(fd.get("body") ?? "");
  if (!name || !subject || !body.trim()) return { ok: false, message: "Name, subject and body are required" };
  if (templateId) {
    await prisma.template.update({ where: { id: templateId }, data: { name, subject, body } });
    refresh();
    return { ok: true, message: "Template saved" };
  }
  await prisma.template.create({ data: { name, subject, body } });
  redirect("/templates");
}

export async function duplicateTemplate(templateId: string) {
  await requireAuth();
  const t = await prisma.template.findUniqueOrThrow({ where: { id: templateId } });
  await prisma.template.create({ data: { name: `${t.name} (copy)`, subject: t.subject, body: t.body } });
  refresh();
}

export async function deleteTemplate(templateId: string) {
  await requireAuth();
  const used = await prisma.campaignStep.count({ where: { templateId } });
  if (used) return;
  await prisma.template.delete({ where: { id: templateId } });
  redirect("/templates");
}

export async function sendTemplateTest(
  templateId: string,
  _prev: ActionResult | null,
  fd: FormData,
): Promise<ActionResult> {
  await requireAuth();
  const to = s(fd, "to");
  if (!isEmail(to)) return { ok: false, message: "Enter a valid email" };
  const t = await prisma.template.findUniqueOrThrow({ where: { id: templateId } });
  const vars = leadVars({ email: to, firstName: "Alex", lastName: "Sample", company: "Sample Co" });
  try {
    await sendEmail({
      to,
      subject: `[TEST] ${renderTemplate(t.subject, vars)}`,
      body: renderTemplate(t.body, vars, true),
    });
    return { ok: true, message: `Test email sent to ${to}` };
  } catch (e) {
    return { ok: false, message: `Send failed: ${errMsg(e)}` };
  }
}

// ---------- campaigns ----------

type StepInput = { templateId: string; dayOffset: number; replyInThread: boolean };

function readSteps(fd: FormData): StepInput[] | string {
  const templateIds = fd.getAll("step_template").map(String);
  const offsets = fd.getAll("step_day").map((v) => Number(v));
  const threads = fd.getAll("step_thread").map(String);
  const steps: StepInput[] = [];
  templateIds.forEach((templateId, i) => {
    if (!templateId) return;
    steps.push({
      templateId,
      dayOffset: i === 0 ? 0 : Math.max(1, Math.round(offsets[i] || 0)),
      replyInThread: threads[i] !== "no",
    });
  });
  if (!steps.length) return "Add at least the first email";
  for (let i = 1; i < steps.length; i++) {
    if (steps[i].dayOffset <= steps[i - 1].dayOffset) {
      return `Follow-up ${i} must be on a later day than the previous email`;
    }
  }
  return steps;
}

export async function createCampaign(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  await requireAuth();
  const name = s(fd, "name");
  if (!name) return { ok: false, message: "Campaign name is required" };
  const steps = readSteps(fd);
  if (typeof steps === "string") return { ok: false, message: steps };
  const c = await prisma.campaign.create({
    data: { name, steps: { create: steps.map((st, order) => ({ ...st, order })) } },
  });
  redirect(`/campaigns/${c.id}`);
}

export async function saveCampaign(campaignId: string, _prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  await requireAuth();
  const name = s(fd, "name");
  if (!name) return { ok: false, message: "Campaign name is required" };
  const steps = readSteps(fd);
  if (typeof steps === "string") return { ok: false, message: steps };
  await prisma.$transaction([
    prisma.campaign.update({ where: { id: campaignId }, data: { name } }),
    prisma.campaignStep.deleteMany({ where: { campaignId } }),
    prisma.campaignStep.createMany({ data: steps.map((st, order) => ({ ...st, order, campaignId })) }),
  ]);
  // Leads that finished before new follow-ups were added get picked up again.
  const reopened = await prisma.enrollment.updateMany({
    where: { campaignId, status: "COMPLETED", nextStep: { lt: steps.length } },
    data: { status: "ACTIVE" },
  });
  await rescheduleCampaign(campaignId);
  const current = await prisma.campaign.findUnique({ where: { id: campaignId }, select: { status: true } });
  if (current?.status === "RUNNING") kickSender();
  if (reopened.count) {
    // A finished campaign got new follow-ups: pause it so you can review, then resume.
    await prisma.campaign.updateMany({ where: { id: campaignId, status: "COMPLETED" }, data: { status: "PAUSED" } });
  }
  refresh();
  return {
    ok: true,
    message: reopened.count
      ? `Campaign saved. ${reopened.count} finished leads will get the new follow-ups once you resume the campaign.`
      : "Campaign saved. Pending emails were rescheduled.",
  };
}

export async function enrollLeads(campaignId: string, _prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  await requireAuth();
  const campaign = await prisma.campaign.findUniqueOrThrow({ where: { id: campaignId } });
  const mode = s(fd, "mode");
  const limit = Math.min(5000, Math.max(1, Number(s(fd, "limit")) || 100));
  let leadIds: string[] = [];

  if (mode === "emails") {
    const emails = [...new Set((s(fd, "emails").match(/[^\s,;]+@[^\s,;]+/g) ?? []).map((e) => e.toLowerCase()))];
    const leads = await prisma.lead.findMany({ where: { email: { in: emails } }, select: { id: true, status: true } });
    leadIds = leads.filter((l) => l.status === "ACTIVE").map((l) => l.id);
    const missing = emails.length - leads.length;
    if (missing > 0 && !leadIds.length) return { ok: false, message: `${missing} emails are not in your leads list` };
  } else {
    const tag = s(fd, "tag");
    const notContacted = fd.get("notContacted") === "on";
    const leads = await prisma.lead.findMany({
      where: {
        status: "ACTIVE",
        ...(tag ? { tags: { has: tag } } : {}),
        enrollments: notContacted ? { none: {} } : { none: { campaignId } },
      },
      orderBy: { createdAt: "asc" },
      take: limit,
      select: { id: true },
    });
    leadIds = leads.map((l) => l.id);
  }

  const already = new Set(
    (
      await prisma.enrollment.findMany({
        where: { campaignId, leadId: { in: leadIds } },
        select: { leadId: true },
      })
    ).map((e) => e.leadId),
  );
  const toAdd = leadIds.filter((id) => !already.has(id));
  if (!toAdd.length) return { ok: false, message: "No new active leads matched" };

  await prisma.enrollment.createMany({
    data: toAdd.map((leadId) => ({
      campaignId,
      leadId,
      nextSendAt: campaign.status === "RUNNING" ? new Date() : null,
    })),
    skipDuplicates: true,
  });
  if (campaign.status === "COMPLETED") {
    await prisma.campaign.update({ where: { id: campaignId }, data: { status: "PAUSED" } });
  }
  if (campaign.status === "RUNNING") kickSender();
  refresh();
  return {
    ok: true,
    message: `${toAdd.length} leads added to the campaign${campaign.status === "RUNNING" ? " — sending has started" : ""}`,
  };
}

export async function removeEnrollments(enrollmentIds: string[]) {
  await requireAuth();
  await prisma.enrollment.deleteMany({ where: { id: { in: enrollmentIds }, nextStep: 0, claimedAt: null } });
  await prisma.enrollment.updateMany({
    where: { id: { in: enrollmentIds }, status: "ACTIVE" },
    data: { status: "STOPPED", nextSendAt: null, claimedAt: null, stopReason: "removed" },
  });
  refresh();
}

export async function startCampaign(campaignId: string) {
  await requireAuth();
  const c = await prisma.campaign.findUniqueOrThrow({
    where: { id: campaignId },
    include: { _count: { select: { steps: true } } },
  });
  if (!c._count.steps) return;
  await prisma.campaign.update({
    where: { id: campaignId },
    data: { status: "RUNNING", startedAt: c.startedAt ?? new Date() },
  });
  await rescheduleCampaign(campaignId);
  // Start sending right away (queue worker on Vercel, background run on a server).
  kickSender();
  refresh();
}

export async function pauseCampaign(campaignId: string) {
  await requireAuth();
  await prisma.campaign.update({ where: { id: campaignId }, data: { status: "PAUSED" } });
  refresh();
}

export async function deleteCampaign(campaignId: string) {
  await requireAuth();
  await prisma.campaign.delete({ where: { id: campaignId } });
  redirect("/campaigns");
}

// ---------- system ----------

export async function runSendNow(): Promise<ActionResult> {
  await requireAuth();
  if (isSendRunning()) return { ok: false, message: "A send run is already in progress" };
  // A batch can take a long time (delay between emails), so it runs in the background.
  kickSender({ ignoreWindow: true });
  return {
    ok: true,
    message:
      schedulerMode() === "queue"
        ? "Send worker started. It sends in batches until nothing is due; refresh Activity to watch progress."
        : "Sending started in the background. Refresh Activity to watch progress.",
  };
}

export async function runReplyCheckNow(): Promise<ActionResult> {
  await requireAuth();
  try {
    const r = await checkReplies();
    refresh();
    if (r.skipped) return { ok: false, message: r.skipped };
    return {
      ok: true,
      message: `Scanned ${r.scanned} messages: ${r.replies} replies, ${r.bounces} bounces, ${r.autoReplies} auto-replies`,
    };
  } catch (e) {
    return { ok: false, message: `IMAP error: ${errMsg(e)}` };
  }
}

export async function testSmtp(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  await requireAuth();
  const to = s(fd, "to");
  try {
    await verifySmtp();
    if (!to) return { ok: true, message: "SMTP connection OK" };
    if (!isEmail(to)) return { ok: false, message: "Enter a valid email" };
    await sendEmail({
      to,
      subject: "SMTP test from Lead Manager",
      body: "This is a test email. Your SMTP settings are working.",
    });
    return { ok: true, message: `SMTP OK, test email sent to ${to}` };
  } catch (e) {
    return { ok: false, message: `SMTP error: ${errMsg(e)}` };
  }
}
