import Link from "next/link";
import { createLead, importLeads } from "@/app/actions";
import { ActionForm, SubmitButton } from "@/components/forms";
import { Card, PageHeader, input, label } from "@/components/ui";

export default function ImportLeadsPage() {
  return (
    <>
      <PageHeader
        title="Add leads"
        description={
          <Link href="/leads" className="hover:underline">
            ← Back to leads
          </Link>
        }
      />
      <div className="grid gap-6 lg:grid-cols-5">
        <Card title="Import from CSV" className="lg:col-span-3">
          <ActionForm action={importLeads} resetOnSuccess>
            <p className="text-sm text-zinc-600">
              The first row must be a header. Recognised columns: <code>email</code> (required), <code>firstName</code>,{" "}
              <code>lastName</code>, <code>company</code>, <code>tags</code>, <code>notes</code>. Any other column is saved as a
              custom field and can be used in templates, e.g. a <code>website</code> column becomes{" "}
              <code>{"{{website}}"}</code>.
            </p>
            <div>
              <label className={label} htmlFor="file">
                CSV file
              </label>
              <input id="file" name="file" type="file" accept=".csv,text/csv" className="text-sm" />
            </div>
            <div>
              <label className={label} htmlFor="csv">
                …or paste CSV
              </label>
              <textarea
                id="csv"
                name="csv"
                rows={7}
                className={`${input} font-mono text-xs`}
                placeholder={"email,firstName,lastName,company\njane@acme.com,Jane,Doe,Acme Inc"}
              />
            </div>
            <div>
              <label className={label} htmlFor="tags">
                Add tags to all imported leads (comma separated)
              </label>
              <input id="tags" name="tags" className={input} placeholder="e.g. agencies-dec" />
            </div>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" name="updateExisting" /> Update leads that already exist (matched by email)
            </label>
            <SubmitButton pendingText="Importing…">Import</SubmitButton>
          </ActionForm>
        </Card>

        <Card title="Add a single lead" className="lg:col-span-2">
          <ActionForm action={createLead} resetOnSuccess className="space-y-3">
            <div>
              <label className={label} htmlFor="email">
                Email *
              </label>
              <input id="email" name="email" type="email" required className={input} />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className={label} htmlFor="firstName">
                  First name
                </label>
                <input id="firstName" name="firstName" className={input} />
              </div>
              <div>
                <label className={label} htmlFor="lastName">
                  Last name
                </label>
                <input id="lastName" name="lastName" className={input} />
              </div>
            </div>
            <div>
              <label className={label} htmlFor="company">
                Company
              </label>
              <input id="company" name="company" className={input} />
            </div>
            <div>
              <label className={label} htmlFor="tags1">
                Tags
              </label>
              <input id="tags1" name="tags" className={input} placeholder="comma separated" />
            </div>
            <div>
              <label className={label} htmlFor="notes">
                Notes
              </label>
              <textarea id="notes" name="notes" rows={2} className={input} />
            </div>
            <SubmitButton>Add lead</SubmitButton>
          </ActionForm>
        </Card>
      </div>
    </>
  );
}
