import { Suspense } from "react";
import { PageSkeleton } from "@/components/page-skeleton";
import Link from "next/link";
import { prisma } from "@/lib/db";
import type { Prisma } from "@/lib/generated/prisma/client";
import { LEAD_STATUSES, LEAD_STATUS_LABEL } from "@/lib/constants";
import { PageHeader, btnPrimary, btnSecondary, input } from "@/components/ui";
import { LeadsTable } from "./leads-table";

const PAGE_SIZE = 50;

async function LeadsContent({ searchParams }: PageProps<"/leads">) {
  const sp = await searchParams;
  const q = typeof sp.q === "string" ? sp.q.trim() : "";
  const status = typeof sp.status === "string" && (LEAD_STATUSES as readonly string[]).includes(sp.status) ? sp.status : "";
  const tag = typeof sp.tag === "string" ? sp.tag : "";
  const page = Math.max(1, Number(sp.page) || 1);

  const where: Prisma.LeadWhereInput = {
    ...(status ? { status: status as Prisma.LeadWhereInput["status"] } : {}),
    ...(tag ? { tags: { has: tag } } : {}),
    ...(q
      ? {
          OR: [
            { email: { contains: q, mode: "insensitive" } },
            { firstName: { contains: q, mode: "insensitive" } },
            { lastName: { contains: q, mode: "insensitive" } },
            { company: { contains: q, mode: "insensitive" } },
          ],
        }
      : {}),
  };

  const [leads, total, tagRows] = await Promise.all([
    prisma.lead.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
      include: {
        _count: { select: { emailLogs: { where: { status: "SENT" } }, replies: { where: { kind: "REPLY" } } } },
        emailLogs: { where: { status: "SENT" }, orderBy: { sentAt: "desc" }, take: 1, select: { sentAt: true } },
      },
    }),
    prisma.lead.count({ where }),
    prisma.$queryRaw<{ tag: string }[]>`SELECT DISTINCT unnest(tags) AS tag FROM "Lead" ORDER BY tag`,
  ]);
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const qs = (p: number) => {
    const u = new URLSearchParams();
    if (q) u.set("q", q);
    if (status) u.set("status", status);
    if (tag) u.set("tag", tag);
    if (p > 1) u.set("page", String(p));
    return `/leads${u.size ? `?${u}` : ""}`;
  };

  return (
    <>
      <PageHeader
        title="Leads"
        description={`${total} lead${total === 1 ? "" : "s"}${status ? ` · ${LEAD_STATUS_LABEL[status]}` : ""}${tag ? ` · #${tag}` : ""}`}
        actions={
          <Link href="/leads/import" className={btnPrimary}>
            Add / import leads
          </Link>
        }
      />

      <form className="mb-4 flex flex-wrap items-end gap-2" action="/leads">
        <input name="q" defaultValue={q} placeholder="Search email, name, company…" className={`${input} max-w-xs`} />
        <select name="status" defaultValue={status} className={`${input} w-auto`}>
          <option value="">All statuses</option>
          {LEAD_STATUSES.map((s) => (
            <option key={s} value={s}>
              {LEAD_STATUS_LABEL[s]}
            </option>
          ))}
        </select>
        <select name="tag" defaultValue={tag} className={`${input} w-auto`}>
          <option value="">All tags</option>
          {tagRows.map((t) => (
            <option key={t.tag} value={t.tag}>
              #{t.tag}
            </option>
          ))}
        </select>
        <button className={btnSecondary}>Filter</button>
        {(q || status || tag) && (
          <Link href="/leads" className="text-sm text-zinc-500 hover:underline">
            Clear
          </Link>
        )}
      </form>

      <LeadsTable
        leads={leads.map((l) => ({
          id: l.id,
          email: l.email,
          name: [l.firstName, l.lastName].filter(Boolean).join(" "),
          company: l.company,
          status: l.status,
          tags: l.tags,
          sent: l._count.emailLogs,
          replies: l._count.replies,
          lastSent: l.emailLogs[0]?.sentAt.toISOString() ?? null,
        }))}
      />

      {pages > 1 && (
        <div className="mt-4 flex items-center justify-between text-sm">
          <span className="text-zinc-500">
            Page {page} of {pages}
          </span>
          <div className="flex gap-2">
            {page > 1 && (
              <Link href={qs(page - 1)} className={btnSecondary}>
                Previous
              </Link>
            )}
            {page < pages && (
              <Link href={qs(page + 1)} className={btnSecondary}>
                Next
              </Link>
            )}
          </div>
        </div>
      )}
    </>
  );
}

// Each page has its own Suspense boundary so client navigations between pages
// show the skeleton instantly while the data streams in.
export default function LeadsPage(props: PageProps<"/leads">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <LeadsContent {...props} />
    </Suspense>
  );
}
