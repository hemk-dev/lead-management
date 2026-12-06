import { Suspense } from "react";
import { PageSkeleton } from "@/components/page-skeleton";
import Link from "next/link";
import { connection } from "next/server";
import { prisma } from "@/lib/db";
import { getConfig, isImapConfigured, isSmtpConfigured } from "@/lib/config";
import { daysFromNow, getState, sentTodayCount } from "@/lib/engine";
import { LEAD_STATUSES, LEAD_STATUS_LABEL } from "@/lib/constants";
import { Badge, Card, Empty, PageHeader, Stat, Table, fmtDate, leadName } from "@/components/ui";

async function DashboardContent() {
  await connection();
  const cfg = getConfig();
  const in24h = daysFromNow(1);
  const weekAgo = daysFromNow(-7);

  const [statusCounts, sentToday, sentWeek, repliesWeek, dueSoon, campaigns, recentReplies, lastRun, lastImap, imapError, smtpError] =
    await Promise.all([
      prisma.lead.groupBy({ by: ["status"], _count: true }),
      sentTodayCount(),
      prisma.emailLog.count({ where: { status: "SENT", sentAt: { gte: weekAgo } } }),
      prisma.reply.count({ where: { kind: "REPLY", receivedAt: { gte: weekAgo } } }),
      prisma.enrollment.count({
        where: { status: "ACTIVE", nextSendAt: { lte: in24h }, campaign: { status: "RUNNING" } },
      }),
      prisma.campaign.findMany({
        where: { status: { in: ["RUNNING", "PAUSED"] } },
        orderBy: { updatedAt: "desc" },
        take: 6,
        include: { _count: { select: { enrollments: true } } },
      }),
      prisma.reply.findMany({
        where: { kind: { in: ["REPLY", "BOUNCE"] } },
        orderBy: { receivedAt: "desc" },
        take: 8,
        include: { lead: true },
      }),
      getState("scheduler:lastRun"),
      getState("imap:lastRun"),
      getState("imap:lastError"),
      getState("smtp:lastError"),
    ]);

  const counts = Object.fromEntries(statusCounts.map((s) => [s.status, s._count]));
  const totalLeads = statusCounts.reduce((a, s) => a + s._count, 0);

  return (
    <>
      <PageHeader title="Dashboard" description="Overview of your leads, campaigns and replies" />

      {(!isSmtpConfigured(cfg) || !isImapConfigured(cfg) || imapError || smtpError) && (
        <div className="mb-6 rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          {!isSmtpConfigured(cfg) && <p>SMTP is not configured. Set SMTP_* variables in .env to send emails.</p>}
          {!isImapConfigured(cfg) && (
            <p>IMAP is not configured, so replies are not detected automatically. Set IMAP_* in .env, or update statuses manually.</p>
          )}
          {smtpError && <p>Sending is paused by an SMTP error (retried every 5 minutes): {smtpError}</p>}
          {imapError && <p>Last reply check failed: {imapError}</p>}
          <Link href="/settings" className="mt-1 inline-block font-medium underline">
            Open settings
          </Link>
        </div>
      )}

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Stat label="Sent today" value={`${sentToday} / ${cfg.sending.dailyLimit}`} hint="Daily limit from env" href="/activity" />
        <Stat label="Due in next 24h" value={dueSoon} hint="First emails + follow-ups" />
        <Stat label="Sent (7 days)" value={sentWeek} href="/activity" />
        <Stat
          label="Replies (7 days)"
          value={repliesWeek}
          hint={sentWeek ? `${((repliesWeek / sentWeek) * 100).toFixed(1)}% reply rate` : undefined}
          href="/activity?tab=replies"
        />
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-3">
        <Card title={`Leads (${totalLeads})`} className="lg:col-span-1" actions={<Link href="/leads" className="text-xs text-zinc-500 hover:underline">View all</Link>}>
          <ul className="space-y-2">
            {LEAD_STATUSES.map((s) => (
              <li key={s}>
                <Link href={`/leads?status=${s}`} className="flex items-center justify-between rounded px-1 py-0.5 hover:bg-zinc-50">
                  <Badge value={s} label={LEAD_STATUS_LABEL[s]} />
                  <span className="text-sm tabular-nums text-zinc-700">{counts[s] ?? 0}</span>
                </Link>
              </li>
            ))}
          </ul>
        </Card>

        <Card title="Active campaigns" className="lg:col-span-2" actions={<Link href="/campaigns" className="text-xs text-zinc-500 hover:underline">All campaigns</Link>}>
          {campaigns.length === 0 ? (
            <Empty>
              No running campaigns. <Link href="/campaigns" className="underline">Create one</Link>
            </Empty>
          ) : (
            <Table>
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Status</th>
                  <th className="text-right">Leads</th>
                </tr>
              </thead>
              <tbody>
                {campaigns.map((c) => (
                  <tr key={c.id}>
                    <td>
                      <Link href={`/campaigns/${c.id}`} className="font-medium hover:underline">
                        {c.name}
                      </Link>
                    </td>
                    <td>
                      <Badge value={c.status} />
                    </td>
                    <td className="text-right tabular-nums">{c._count.enrollments}</td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </Card>
      </div>

      <Card title="Latest replies & bounces" className="mt-6" actions={<Link href="/activity?tab=replies" className="text-xs text-zinc-500 hover:underline">View all</Link>}>
        {recentReplies.length === 0 ? (
          <Empty>No replies detected yet.</Empty>
        ) : (
          <ul className="divide-y divide-zinc-100">
            {recentReplies.map((r) => (
              <li key={r.id} className="flex items-start justify-between gap-4 py-2.5">
                <div className="min-w-0">
                  <Link href={`/leads/${r.leadId}`} className="text-sm font-medium hover:underline">
                    {leadName(r.lead)}
                  </Link>
                  <p className="truncate text-sm text-zinc-500">{r.snippet || r.subject}</p>
                </div>
                <div className="flex shrink-0 flex-col items-end gap-1">
                  <Badge value={r.kind} />
                  <span className="text-xs text-zinc-400">{fmtDate(r.receivedAt)}</span>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <p className="mt-6 text-xs text-zinc-400">
        Scheduler last ran: {fmtDate(lastRun)} · Reply check last ran: {fmtDate(lastImap)}
      </p>
    </>
  );
}

// Each page has its own Suspense boundary so client navigations between pages
// show the skeleton instantly while the data streams in.
export default function DashboardPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <DashboardContent />
    </Suspense>
  );
}
