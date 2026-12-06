import { Suspense } from "react";
import { PageSkeleton } from "@/components/page-skeleton";
import { connection } from "next/server";
import Link from "next/link";
import { prisma } from "@/lib/db";
import { deleteTemplate, duplicateTemplate } from "@/app/actions";
import { ConfirmButton } from "@/components/forms";
import { Empty, PageHeader, btnDanger, btnPrimary, btnSecondary, fmtDate } from "@/components/ui";
import { htmlToText } from "@/lib/template";

async function TemplatesContent() {
  await connection();
  const templates = await prisma.template.findMany({
    orderBy: { updatedAt: "desc" },
    include: { _count: { select: { steps: true } } },
  });
  return (
    <>
      <PageHeader
        title="Email templates"
        description="Reusable emails for first contact and follow-ups"
        actions={
          <Link href="/templates/new" className={btnPrimary}>
            New template
          </Link>
        }
      />
      {templates.length === 0 ? (
        <Empty>
          No templates yet.{" "}
          <Link href="/templates/new" className="underline">
            Create your first template
          </Link>
        </Empty>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {templates.map((t) => (
            <div
              key={t.id}
              className="group relative flex flex-col rounded-lg border border-zinc-200 bg-white p-4 transition-colors hover:border-zinc-400"
            >
              {/* The whole card opens the editor; the buttons below sit above this link. */}
              <Link
                href={`/templates/${t.id}`}
                className="font-medium after:absolute after:inset-0 group-hover:underline"
              >
                {t.name}
              </Link>
              <p className="mt-1 truncate text-sm text-zinc-700">{t.subject}</p>
              <p className="mt-2 line-clamp-3 flex-1 text-sm text-zinc-500">{htmlToText(t.body)}</p>
              <div className="mt-3 text-xs text-zinc-400">
                Used in {t._count.steps} campaign step{t._count.steps === 1 ? "" : "s"} · edited{" "}
                {fmtDate(t.updatedAt, false)}
              </div>
              <div className="relative z-10 mt-3 flex items-center gap-2 border-t border-zinc-100 pt-3">
                <Link href={`/templates/${t.id}`} className={btnSecondary}>
                  Edit
                </Link>
                <ConfirmButton action={duplicateTemplate.bind(null, t.id)} className={btnSecondary}>
                  Duplicate
                </ConfirmButton>
                {t._count.steps === 0 ? (
                  <ConfirmButton
                    action={deleteTemplate.bind(null, t.id)}
                    confirm={`Delete template "${t.name}"?`}
                    className={`${btnDanger} ml-auto`}
                  >
                    Delete
                  </ConfirmButton>
                ) : (
                  <span className="ml-auto text-xs text-zinc-400" title="Remove it from all campaigns before deleting">
                    In use
                  </span>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </>
  );
}

// Each page has its own Suspense boundary so client navigations between pages
// show the skeleton instantly while the data streams in.
export default function TemplatesPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <TemplatesContent />
    </Suspense>
  );
}
