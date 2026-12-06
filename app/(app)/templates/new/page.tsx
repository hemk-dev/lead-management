import { Suspense } from "react";
import { PageSkeleton } from "@/components/page-skeleton";
import { connection } from "next/server";
import Link from "next/link";
import { saveTemplate } from "@/app/actions";
import { PageHeader } from "@/components/ui";
import { customFieldKeys } from "@/lib/custom-fields";
import { TemplateEditor } from "../template-editor";

async function NewTemplateContent() {
  await connection();
  const fields = await customFieldKeys();
  return (
    <>
      <PageHeader
        title="New template"
        description={
          <Link href="/templates" className="hover:underline">
            ← Templates
          </Link>
        }
      />
      <TemplateEditor action={saveTemplate.bind(null, null)} customFields={fields} />
    </>
  );
}

// Each page has its own Suspense boundary so client navigations between pages
// show the skeleton instantly while the data streams in.
export default function NewTemplatePage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <NewTemplateContent />
    </Suspense>
  );
}
