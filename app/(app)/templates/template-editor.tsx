"use client";

import { useEffect, useRef, useState } from "react";
import type { ActionResult } from "@/lib/constants";
import { ActionForm, SubmitButton } from "@/components/forms";
import { input, label } from "@/components/ui";
import { renderTemplate, toHtml, TEMPLATE_VARIABLES } from "@/lib/template";

const SAMPLE = {
  firstName: "Jane",
  lastName: "Doe",
  fullName: "Jane Doe",
  company: "Acme Inc",
  email: "jane@acme.com",
};

export function TemplateEditor({
  action,
  initial,
  customFields,
}: {
  action: (prev: ActionResult | null, fd: FormData) => Promise<ActionResult>;
  initial?: { name: string; subject: string; body: string };
  customFields: string[];
}) {
  const [subject, setSubject] = useState(initial?.subject ?? "");
  const [body, setBody] = useState(initial?.body ?? "");
  const [dirty, setDirty] = useState(false);

  // Warn before leaving the page with unsaved edits.
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
  const [focus, setFocus] = useState<"subject" | "body">("body");
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const subjectRef = useRef<HTMLInputElement>(null);

  const insert = (v: string) => {
    const token = `{{${v}}}`;
    const el = focus === "subject" ? subjectRef.current : bodyRef.current;
    const value = focus === "subject" ? subject : body;
    const set = focus === "subject" ? setSubject : setBody;
    const start = el?.selectionStart ?? value.length;
    const end = el?.selectionEnd ?? value.length;
    set(value.slice(0, start) + token + value.slice(end));
    setDirty(true);
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(start + token.length, start + token.length);
    });
  };

  const vars = { ...Object.fromEntries(customFields.map((f) => [f, `[${f}]`])), ...SAMPLE };

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <ActionForm
        action={action}
        className="space-y-4"
        onResult={(r) => {
          if (r.ok) setDirty(false);
        }}
      >
        <div>
          <label className={label} htmlFor="name">
            Template name (internal)
          </label>
          <input
            id="name"
            name="name"
            defaultValue={initial?.name}
            onChange={() => setDirty(true)}
            required
            className={input}
            placeholder="e.g. Intro – web design"
          />
        </div>
        <div>
          <label className={label} htmlFor="subject">
            Subject
          </label>
          <input
            id="subject"
            name="subject"
            ref={subjectRef}
            value={subject}
            onChange={(e) => {
              setSubject(e.target.value);
              setDirty(true);
            }}
            onFocus={() => setFocus("subject")}
            required
            className={input}
            placeholder="Quick question, {{firstName}}"
          />
        </div>
        <div>
          <div className="mb-1 flex flex-wrap items-center gap-1">
            <span className="mr-1 text-xs font-medium text-zinc-600">Insert into {focus}:</span>
            {[...TEMPLATE_VARIABLES, ...customFields].map((v) => (
              <button
                key={v}
                type="button"
                onClick={() => insert(v)}
                className="rounded border border-zinc-200 bg-zinc-50 px-1.5 py-0.5 font-mono text-xs text-zinc-700 hover:bg-zinc-100"
              >
                {v}
              </button>
            ))}
          </div>
          <textarea
            id="body"
            name="body"
            ref={bodyRef}
            value={body}
            onChange={(e) => {
              setBody(e.target.value);
              setDirty(true);
            }}
            onFocus={() => setFocus("body")}
            rows={16}
            required
            className={`${input} font-mono text-[13px] leading-relaxed`}
            placeholder={"Hi {{firstName|there}},\n\nI noticed {{company}} ...\n\nBest,\nYour name"}
          />
          <p className="mt-1 text-xs text-zinc-500">
            Plain text or HTML. Use <code>{"{{firstName|there}}"}</code> to give a fallback when a value is empty.
          </p>
        </div>
        <div className="flex items-center gap-3">
          <SubmitButton pendingText="Saving…">{initial ? "Save changes" : "Create template"}</SubmitButton>
          {dirty && <span className="text-xs font-medium text-amber-700">Unsaved changes</span>}
        </div>
      </ActionForm>

      <div>
        <div className={label}>Preview (sample lead)</div>
        <div className="overflow-hidden rounded-lg border border-zinc-200 bg-white">
          <div className="border-b border-zinc-100 px-4 py-3 text-sm">
            <span className="text-zinc-500">Subject: </span>
            <span className="font-medium">{renderTemplate(subject, vars) || "—"}</span>
          </div>
          <div
            className="prose-sm px-4 py-3 text-sm leading-relaxed [&_a]:text-blue-600 [&_a]:underline [&_p]:mb-3"
            dangerouslySetInnerHTML={{ __html: toHtml(renderTemplate(body, vars, true)) }}
          />
        </div>
      </div>
    </div>
  );
}
