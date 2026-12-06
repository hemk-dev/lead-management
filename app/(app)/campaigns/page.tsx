import { Suspense } from "react";
import { PageSkeleton } from "@/components/page-skeleton";
import Link from "next/link";
import { connection } from "next/server";
import { prisma } from "@/lib/db";
import { createCampaign } from "@/app/actions";
import { ActionForm, SubmitButton } from "@/components/forms";
import { Badge, Card, Empty, PageHeader, Table, fmtDate, input, label } from "@/components/ui";
import { StepsEditor } from "./steps-editor";

async function CampaignsContent() {
  await connection();
  const [campaigns, templates, stats] = await Promise.all([
    prisma.campaign.findMany({
      orderBy: { createdAt: "desc" },
      include: { _count: { select: { steps: true, enrollments: true } } },
    }),
    prisma.template.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true } }),
    prisma.$queryRaw<{ campaignId: string; sent: bigint; replied: bigint }[]>`
      SELECT e."campaignId",
             COUNT(*) FILTER (WHERE e."nextStep" > 0) AS sent,
             COUNT(*) FILTER (WHERE e."nextStep" > 0 AND l.status IN ('REPLIED','INTERESTED','NOT_INTERESTED')) AS replied
      FROM "Enrollment" e JOIN "Lead" l ON l.id = e."leadId"
      GROUP BY e."campaignId"`,
  ]);
  const byId = new Map(stats.map((s) => [s.campaignId, s]));

  return (
    <>
      <PageHeader title="Campaigns" description="Bulk emails with automatic follow-ups" />
      <div className="grid gap-6 lg:grid-cols-5">
        <div className="lg:col-span-3">
          {campaigns.length === 0 ? (
            <Empty>No campaigns yet. Create one on the right.</Empty>
          ) : (
            <div className="rounded-lg border border-zinc-200 bg-white">
              <Table>
                <thead>
                  <tr>
                    <th>Campaign</th>
                    <th>Status</th>
                    <th className="text-right">Leads</th>
                    <th className="text-right">Contacted</th>
                    <th className="text-right">Replied</th>
                  </tr>
                </thead>
                <tbody>
                  {campaigns.map((c) => {
                    const s = byId.get(c.id);
                    return (
                      <tr key={c.id}>
                        <td>
                          <Link href={`/campaigns/${c.id}`} className="font-medium hover:underline">
                            {c.name}
                          </Link>
                          <span className="block text-xs text-zinc-500">
                            {c._count.steps} email{c._count.steps === 1 ? "" : "s"} · created {fmtDate(c.createdAt, false)}
                          </span>
                        </td>
                        <td>
                          <Badge value={c.status} />
                        </td>
                        <td className="text-right tabular-nums">{c._count.enrollments}</td>
                        <td className="text-right tabular-nums">{Number(s?.sent ?? 0)}</td>
                        <td className="text-right tabular-nums">{Number(s?.replied ?? 0)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </Table>
            </div>
          )}
        </div>
        <Card title="New campaign" className="h-fit lg:col-span-2">
          <ActionForm action={createCampaign}>
            <div>
              <label className={label} htmlFor="name">
                Name
              </label>
              <input id="name" name="name" required className={input} placeholder="e.g. Agencies – December" />
            </div>
            <StepsEditor templates={templates} />
            {templates.length > 0 && <SubmitButton>Create campaign</SubmitButton>}
          </ActionForm>
        </Card>
      </div>
    </>
  );
}

// Each page has its own Suspense boundary so client navigations between pages
// show the skeleton instantly while the data streams in.
export default function CampaignsPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <CampaignsContent />
    </Suspense>
  );
}
