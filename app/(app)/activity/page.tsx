import { Suspense } from "react";
import { PageSkeleton } from "@/components/page-skeleton";
import Link from "next/link";
import { prisma } from "@/lib/db";
import { Badge, Card, Empty, PageHeader, Table, fmtDate, leadName } from "@/components/ui";

async function ActivityContent({ searchParams }: PageProps<"/activity">) {
  const sp = await searchParams;
  const tab = sp.tab === "replies" ? "replies" : sp.tab === "failed" ? "failed" : "sent";

  const tabs = [
    { key: "sent", label: "Sent emails" },
    { key: "failed", label: "Failed" },
    { key: "replies", label: "Replies & bounces" },
  ];

  return (
    <>
      <PageHeader title="Activity" description="Everything sent and received, newest first (last 300)" />
      <div className="mb-4 flex gap-1">
        {tabs.map((t) => (
          <Link
            key={t.key}
            href={`/activity?tab=${t.key}`}
            className={`rounded-md px-3 py-1.5 text-sm font-medium ${tab === t.key ? "bg-zinc-900 text-white" : "text-zinc-600 hover:bg-zinc-100"}`}
          >
            {t.label}
          </Link>
        ))}
      </div>
      <Card>{tab === "replies" ? <Replies /> : <Logs failed={tab === "failed"} />}</Card>
    </>
  );
}

async function Logs({ failed }: { failed: boolean }) {
  const logs = await prisma.emailLog.findMany({
    where: { status: failed ? "FAILED" : "SENT" },
    orderBy: { sentAt: "desc" },
    take: 300,
    include: { lead: true, enrollment: { include: { campaign: { select: { id: true, name: true } } } } },
  });
  if (!logs.length) return <Empty>Nothing here yet.</Empty>;
  return (
    <Table>
      <thead>
        <tr>
          <th>Date</th>
          <th>To</th>
          <th>Subject</th>
          <th>Campaign / step</th>
          <th>Status</th>
        </tr>
      </thead>
      <tbody>
        {logs.map((l) => (
          <tr key={l.id}>
            <td className="whitespace-nowrap text-zinc-500">{fmtDate(l.sentAt)}</td>
            <td>
              <Link href={`/leads/${l.leadId}`} className="hover:underline">
                {leadName(l.lead)}
              </Link>
            </td>
            <td className="max-w-xs">
              <span className="line-clamp-1">{l.subject}</span>
              {l.error && <span className="block text-xs text-rose-600">{l.error}</span>}
            </td>
            <td className="text-zinc-600">
              {l.enrollment ? (
                <Link href={`/campaigns/${l.enrollment.campaign.id}`} className="hover:underline">
                  {l.enrollment.campaign.name}
                </Link>
              ) : (
                "—"
              )}
              {l.stepOrder != null && <span className="text-xs text-zinc-400"> · {l.stepOrder === 0 ? "first" : `FU ${l.stepOrder}`}</span>}
            </td>
            <td>
              <Badge value={l.status} />
            </td>
          </tr>
        ))}
      </tbody>
    </Table>
  );
}

async function Replies() {
  const replies = await prisma.reply.findMany({ orderBy: { receivedAt: "desc" }, take: 300, include: { lead: true } });
  if (!replies.length) return <Empty>No replies detected yet. Configure IMAP in .env to detect replies automatically.</Empty>;
  return (
    <ul className="divide-y divide-zinc-100">
      {replies.map((r) => (
        <li key={r.id} className="flex items-start justify-between gap-4 py-3">
          <div className="min-w-0">
            <Link href={`/leads/${r.leadId}`} className="font-medium hover:underline">
              {leadName(r.lead)}
            </Link>{" "}
            <Badge value={r.lead.status} />
            <p className="mt-0.5 text-sm text-zinc-700">{r.subject}</p>
            {r.snippet && <p className="line-clamp-2 text-sm text-zinc-500">{r.snippet}</p>}
          </div>
          <div className="flex shrink-0 flex-col items-end gap-1">
            <Badge value={r.kind} />
            <span className="text-xs text-zinc-400">{fmtDate(r.receivedAt)}</span>
          </div>
        </li>
      ))}
    </ul>
  );
}

// Each page has its own Suspense boundary so client navigations between pages
// show the skeleton instantly while the data streams in.
export default function ActivityPage(props: PageProps<"/activity">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <ActivityContent {...props} />
    </Suspense>
  );
}
