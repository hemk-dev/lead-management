import { Suspense } from "react";
import { PageSkeleton } from "@/components/page-skeleton";
import Link from "next/link";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/db";
import { deleteTemplate, saveTemplate, sendTemplateTest } from "@/app/actions";
import { ActionForm, ConfirmButton, SubmitButton } from "@/components/forms";
import { Card, PageHeader, btnDanger, btnSecondary, fmtDate, input } from "@/components/ui";
import { customFieldKeys } from "@/lib/custom-fields";
import { TemplateEditor } from "../template-editor";

async function EditTemplateContent({ params }: PageProps<"/templates/[id]">) {
  const { id } = await params;
  const [template, fields] = await Promise.all([
    prisma.template.findUnique({
      where: { id },
      include: { steps: { include: { campaign: { select: { id: true, name: true } } } } },
    }),
    customFieldKeys(),
  ]);
  if (!template) notFound();
  const campaigns = [...new Map(template.steps.map((s) => [s.campaign.id, s.campaign])).values()];

  return (
    <>
      <PageHeader
        title={`Edit: ${template.name}`}
        description={
          <>
            <Link href="/templates" className="hover:underline">
              ← Templates
            </Link>{" "}
            · last saved {fmtDate(template.updatedAt)}
          </>
        }
        actions={
          campaigns.length === 0 ? (
            <ConfirmButton action={deleteTemplate.bind(null, template.id)} confirm="Delete this template?" className={btnDanger}>
              Delete
            </ConfirmButton>
          ) : null
        }
      />
      {campaigns.length > 0 && (
        <p className="mb-4 text-sm text-zinc-600">
          Used in:{" "}
          {campaigns.map((c, i) => (
            <span key={c.id}>
              {i > 0 && ", "}
              <Link href={`/campaigns/${c.id}`} className="underline">
                {c.name}
              </Link>
            </span>
          ))}
          . Changes apply to emails not sent yet.
        </p>
      )}
      <TemplateEditor
        action={saveTemplate.bind(null, template.id)}
        initial={{ name: template.name, subject: template.subject, body: template.body }}
        customFields={fields}
      />
      <Card title="Send a test" className="mt-6 max-w-xl">
        <ActionForm action={sendTemplateTest.bind(null, template.id)} className="space-y-3">
          <p className="text-sm text-zinc-500">Sends the saved version with sample values (Alex Sample, Sample Co).</p>
          <div className="flex gap-2">
            <input name="to" type="email" required placeholder="you@example.com" className={input} />
            <SubmitButton className={btnSecondary} pendingText="Sending…">
              Send test
            </SubmitButton>
          </div>
        </ActionForm>
      </Card>
    </>
  );
}

// Each page has its own Suspense boundary so client navigations between pages
// show the skeleton instantly while the data streams in.
export default function EditTemplatePage(props: PageProps<"/templates/[id]">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <EditTemplateContent {...props} />
    </Suspense>
  );
}
