import { Suspense } from "react";
import { PageSkeleton } from "@/components/page-skeleton";
import Link from "next/link";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/db";
import type { Prisma } from "@/lib/generated/prisma/client";
import { deleteCampaign, enrollLeads, pauseCampaign, saveCampaign, startCampaign } from "@/app/actions";
import { ActionForm, ConfirmButton, SubmitButton } from "@/components/forms";
import { Badge, Card, PageHeader, Stat, btnDanger, btnPrimary, btnSecondary, input, label } from "@/components/ui";
import { StepsEditor } from "../steps-editor";
import { EnrollmentsTable } from "./enrollments-table";

const FILTERS = ["all", "waiting", "in-progress", "replied", "completed", "stopped"] as const;

async function CampaignContent({ params, searchParams }: PageProps<"/campaigns/[id]">) {
  const { id } = await params;
  const sp = await searchParams;
  const filter = (FILTERS as readonly string[]).includes(String(sp.show)) ? String(sp.show) : "all";

  const campaign = await prisma.campaign.findUnique({
    where: { id },
    include: { steps: { orderBy: { order: "asc" }, include: { template: { select: { name: true } } } } },
  });
  if (!campaign) notFound();

  const enrollmentWhere: Prisma.EnrollmentWhereInput = { campaignId: id };
  if (filter === "waiting") Object.assign(enrollmentWhere, { status: "ACTIVE", nextStep: 0 });
  if (filter === "in-progress") Object.assign(enrollmentWhere, { status: "ACTIVE", nextStep: { gt: 0 } });
  if (filter === "replied") Object.assign(enrollmentWhere, { lead: { status: { in: ["REPLIED", "INTERESTED", "NOT_INTERESTED"] } } });
  if (filter === "completed") Object.assign(enrollmentWhere, { status: "COMPLETED" });
  if (filter === "stopped") Object.assign(enrollmentWhere, { status: "STOPPED" });

  const [templates, enrollments, counts, perStep, replied, tagRows] = await Promise.all([
    prisma.template.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true } }),
    prisma.enrollment.findMany({
      where: enrollmentWhere,
      include: { lead: { select: { id: true, email: true, firstName: true, lastName: true, company: true, status: true } } },
      orderBy: [{ status: "asc" }, { nextSendAt: "asc" }],
      take: 500,
    }),
    prisma.enrollment.groupBy({ by: ["status"], where: { campaignId: id }, _count: true }),
    prisma.emailLog.groupBy({
      by: ["stepOrder"],
      where: { enrollment: { campaignId: id }, status: "SENT" },
      _count: true,
    }),
    prisma.enrollment.count({
      where: { campaignId: id, nextStep: { gt: 0 }, lead: { status: { in: ["REPLIED", "INTERESTED", "NOT_INTERESTED"] } } },
    }),
    prisma.$queryRaw<{ tag: string }[]>`SELECT DISTINCT unnest(tags) AS tag FROM "Lead" ORDER BY tag`,
  ]);
  const byStatus = Object.fromEntries(counts.map((c) => [c.status, c._count]));
  const total = counts.reduce((a, c) => a + c._count, 0);
  const sentByStep = Object.fromEntries(perStep.map((p) => [p.stepOrder ?? -1, p._count]));
  const contacted = sentByStep[0] ?? 0;

  return (
    <>
      <PageHeader
        title={campaign.name}
        description={
          <span className="flex items-center gap-2">
            <Link href="/campaigns" className="hover:underline">
              ← Campaigns
            </Link>
            <Badge value={campaign.status} />
          </span>
        }
        actions={
          <>
            {campaign.status === "RUNNING" ? (
              <ConfirmButton action={pauseCampaign.bind(null, id)} className={btnSecondary}>
                Pause
              </ConfirmButton>
            ) : (
              <ConfirmButton
                action={startCampaign.bind(null, id)}
                confirm={
                  total
                    ? `Start sending to ${byStatus.ACTIVE ?? 0} pending leads? Emails go out respecting the daily limit and delay.`
                    : "No leads are enrolled yet. Start anyway?"
                }
                className={btnPrimary}
              >
                {campaign.status === "DRAFT" ? "Start campaign" : "Resume"}
              </ConfirmButton>
            )}
            <ConfirmButton
              action={deleteCampaign.bind(null, id)}
              confirm="Delete this campaign? Leads stay; the send history of this campaign is detached."
              className={btnDanger}
            >
              Delete
            </ConfirmButton>
          </>
        }
      />

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-5">
        <Stat label="Leads" value={total} />
        <Stat label="Contacted" value={contacted} />
        <Stat
          label="Replied"
          value={replied}
          hint={contacted ? `${((replied / contacted) * 100).toFixed(1)}% reply rate` : undefined}
        />
        <Stat label="In sequence" value={byStatus.ACTIVE ?? 0} hint="waiting for next email" />
        <Stat label="Finished / stopped" value={`${byStatus.COMPLETED ?? 0} / ${byStatus.STOPPED ?? 0}`} />
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-5">
        <Card title="Sequence" className="lg:col-span-3">
          <div className="mb-4 flex flex-wrap gap-2">
            {campaign.steps.map((s) => (
              <div key={s.id} className="rounded-md border border-zinc-200 px-3 py-2 text-xs">
                <div className="font-medium">{s.order === 0 ? "First email" : `Follow-up ${s.order} · day ${s.dayOffset}`}</div>
                <div className="text-zinc-500">
                  <Link href={`/templates/${s.templateId}`} className="underline-offset-2 hover:underline" title="Edit template">
                    {s.template.name}
                  </Link>{" "}
                  · {sentByStep[s.order] ?? 0} sent
                </div>
              </div>
            ))}
          </div>
          <details>
            <summary className="cursor-pointer text-sm font-medium text-zinc-700">Edit name & sequence</summary>
            <ActionForm action={saveCampaign.bind(null, id)} className="mt-4 space-y-4">
              <div>
                <label className={label} htmlFor="name">
                  Name
                </label>
                <input id="name" name="name" defaultValue={campaign.name} required className={input} />
              </div>
              <StepsEditor
                templates={templates}
                initial={campaign.steps.map((s) => ({
                  templateId: s.templateId,
                  dayOffset: s.dayOffset,
                  replyInThread: s.replyInThread,
                }))}
              />
              <SubmitButton>Save sequence</SubmitButton>
            </ActionForm>
          </details>
        </Card>

        <Card title="Add leads" className="lg:col-span-2">
          <ActionForm action={enrollLeads.bind(null, id)} className="space-y-3">
            <input type="hidden" name="mode" value="filter" />
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className={label} htmlFor="tag">
                  Tag
                </label>
                <select id="tag" name="tag" className={input}>
                  <option value="">Any tag</option>
                  {tagRows.map((t) => (
                    <option key={t.tag} value={t.tag}>
                      #{t.tag}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className={label} htmlFor="limit">
                  How many
                </label>
                <input id="limit" name="limit" type="number" min={1} max={5000} defaultValue={100} className={input} />
              </div>
            </div>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" name="notContacted" defaultChecked /> Only leads not in any other campaign
            </label>
            <p className="text-xs text-zinc-500">Only leads with status Active are added (oldest first).</p>
            <SubmitButton className={btnSecondary}>Add matching leads</SubmitButton>
          </ActionForm>
          <details className="mt-4 border-t border-zinc-100 pt-3">
            <summary className="cursor-pointer text-sm font-medium text-zinc-700">…or paste specific emails</summary>
            <ActionForm action={enrollLeads.bind(null, id)} className="mt-3 space-y-3" resetOnSuccess>
              <input type="hidden" name="mode" value="emails" />
              <textarea name="emails" rows={4} className={`${input} font-mono text-xs`} placeholder="one@a.com, two@b.com" />
              <SubmitButton className={btnSecondary}>Add these leads</SubmitButton>
            </ActionForm>
          </details>
        </Card>
      </div>

      <Card
        title={`Leads in this campaign${enrollments.length === 500 ? " (first 500)" : ""}`}
        className="mt-6"
        actions={
          <div className="flex flex-wrap gap-1">
            {FILTERS.map((f) => (
              <Link
                key={f}
                href={f === "all" ? `/campaigns/${id}` : `/campaigns/${id}?show=${f}`}
                className={`rounded-md px-2 py-1 text-xs font-medium capitalize ${filter === f ? "bg-zinc-900 text-white" : "text-zinc-600 hover:bg-zinc-100"}`}
              >
                {f.replace("-", " ")}
              </Link>
            ))}
          </div>
        }
      >
        <EnrollmentsTable
          totalSteps={campaign.steps.length}
          rows={enrollments.map((e) => ({
            id: e.id,
            leadId: e.lead.id,
            email: e.lead.email,
            name: [e.lead.firstName, e.lead.lastName].filter(Boolean).join(" "),
            company: e.lead.company,
            leadStatus: e.lead.status,
            status: e.status,
            nextStep: e.nextStep,
            nextSendAt: e.nextSendAt?.toISOString() ?? null,
            lastError: e.lastError,
            stopReason: e.stopReason,
          }))}
          campaignRunning={campaign.status === "RUNNING"}
        />
      </Card>
    </>
  );
}

// Each page has its own Suspense boundary so client navigations between pages
// show the skeleton instantly while the data streams in.
export default function CampaignPage(props: PageProps<"/campaigns/[id]">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <CampaignContent {...props} />
    </Suspense>
  );
}
