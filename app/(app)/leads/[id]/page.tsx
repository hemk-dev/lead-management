import { Suspense } from "react";
import { PageSkeleton } from "@/components/page-skeleton";
import Link from "next/link";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/db";
import { deleteLead, updateLead } from "@/app/actions";
import { ActionForm, ConfirmButton, SubmitButton } from "@/components/forms";
import { Badge, Card, Empty, PageHeader, Table, btnDanger, fmtDate, input, label, leadName } from "@/components/ui";
import { StatusSelect } from "../leads-table";

async function LeadContent({ params }: PageProps<"/leads/[id]">) {
  const { id } = await params;
  const lead = await prisma.lead.findUnique({
    where: { id },
    include: {
      enrollments: { include: { campaign: { include: { _count: { select: { steps: true } } } } }, orderBy: { createdAt: "desc" } },
      emailLogs: { orderBy: { sentAt: "desc" }, take: 50 },
      replies: { orderBy: { receivedAt: "desc" }, take: 50 },
    },
  });
  if (!lead) notFound();

  const custom = (lead.customFields as Record<string, string> | null) ?? {};
  const customText = Object.entries(custom)
    .map(([k, v]) => `${k}: ${v}`)
    .join("\n");

  return (
    <>
      <PageHeader
        title={leadName(lead)}
        description={
          <>
            <Link href="/leads" className="hover:underline">
              ← Leads
            </Link>{" "}
            · {lead.email} · added {fmtDate(lead.createdAt, false)}
          </>
        }
        actions={
          <>
            <StatusSelect leadId={lead.id} status={lead.status} />
            <ConfirmButton action={deleteLead.bind(null, lead.id)} confirm="Delete this lead and all its history?" className={btnDanger}>
              Delete
            </ConfirmButton>
          </>
        }
      />

      <div className="grid gap-6 lg:grid-cols-5">
        <div className="space-y-6 lg:col-span-3">
          <Card title="Campaigns">
            {lead.enrollments.length === 0 ? (
              <Empty>Not in any campaign yet.</Empty>
            ) : (
              <Table>
                <thead>
                  <tr>
                    <th>Campaign</th>
                    <th>Progress</th>
                    <th>Status</th>
                    <th>Next email</th>
                  </tr>
                </thead>
                <tbody>
                  {lead.enrollments.map((e) => (
                    <tr key={e.id}>
                      <td>
                        <Link href={`/campaigns/${e.campaignId}`} className="font-medium hover:underline">
                          {e.campaign.name}
                        </Link>
                      </td>
                      <td className="tabular-nums">
                        {Math.min(e.nextStep, e.campaign._count.steps)} / {e.campaign._count.steps} sent
                      </td>
                      <td>
                        <Badge value={e.status} />
                        {e.stopReason && <span className="ml-1 text-xs text-zinc-500">{e.stopReason.replace("status:", "")}</span>}
                      </td>
                      <td className="text-zinc-600">{e.status === "ACTIVE" ? fmtDate(e.nextSendAt) : "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            )}
          </Card>

          <Card title="Replies">
            {lead.replies.length === 0 ? (
              <Empty>No replies detected.</Empty>
            ) : (
              <ul className="divide-y divide-zinc-100">
                {lead.replies.map((r) => (
                  <li key={r.id} className="py-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-medium">{r.subject || "(no subject)"}</span>
                      <span className="flex items-center gap-2">
                        <Badge value={r.kind} />
                        <span className="text-xs text-zinc-400">{fmtDate(r.receivedAt)}</span>
                      </span>
                    </div>
                    {r.snippet && <p className="mt-1 text-sm text-zinc-600">{r.snippet}</p>}
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card title="Emails sent">
            {lead.emailLogs.length === 0 ? (
              <Empty>No emails sent yet.</Empty>
            ) : (
              <Table>
                <thead>
                  <tr>
                    <th>Subject</th>
                    <th>Step</th>
                    <th>Status</th>
                    <th>Date</th>
                  </tr>
                </thead>
                <tbody>
                  {lead.emailLogs.map((l) => (
                    <tr key={l.id}>
                      <td>
                        {l.subject}
                        {l.error && <span className="block text-xs text-rose-600">{l.error}</span>}
                      </td>
                      <td className="text-zinc-600">{l.stepOrder == null ? "—" : l.stepOrder === 0 ? "First" : `Follow-up ${l.stepOrder}`}</td>
                      <td>
                        <Badge value={l.status} />
                      </td>
                      <td className="whitespace-nowrap text-zinc-500">{fmtDate(l.sentAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            )}
          </Card>
        </div>

        <Card title="Details" className="h-fit lg:col-span-2">
          <ActionForm action={updateLead.bind(null, lead.id)} className="space-y-3">
            <div>
              <label className={label} htmlFor="email">
                Email
              </label>
              <input id="email" name="email" type="email" defaultValue={lead.email} required className={input} />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className={label} htmlFor="firstName">
                  First name
                </label>
                <input id="firstName" name="firstName" defaultValue={lead.firstName ?? ""} className={input} />
              </div>
              <div>
                <label className={label} htmlFor="lastName">
                  Last name
                </label>
                <input id="lastName" name="lastName" defaultValue={lead.lastName ?? ""} className={input} />
              </div>
            </div>
            <div>
              <label className={label} htmlFor="company">
                Company
              </label>
              <input id="company" name="company" defaultValue={lead.company ?? ""} className={input} />
            </div>
            <div>
              <label className={label} htmlFor="tags">
                Tags
              </label>
              <input id="tags" name="tags" defaultValue={lead.tags.join(", ")} className={input} />
            </div>
            <div>
              <label className={label} htmlFor="customFields">
                Custom fields (one <code>key: value</code> per line)
              </label>
              <textarea id="customFields" name="customFields" rows={3} defaultValue={customText} className={`${input} font-mono text-xs`} />
            </div>
            <div>
              <label className={label} htmlFor="notes">
                Notes
              </label>
              <textarea id="notes" name="notes" rows={4} defaultValue={lead.notes ?? ""} className={input} />
            </div>
            <SubmitButton>Save</SubmitButton>
          </ActionForm>
        </Card>
      </div>
    </>
  );
}

// Each page has its own Suspense boundary so client navigations between pages
// show the skeleton instantly while the data streams in.
export default function LeadPage(props: PageProps<"/leads/[id]">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <LeadContent {...props} />
    </Suspense>
  );
}
