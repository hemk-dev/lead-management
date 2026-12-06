"use client";

import { useState } from "react";
import { input, label } from "@/components/ui";

type Step = { key: number; templateId: string; dayOffset: number; replyInThread: boolean };

export function StepsEditor({
  templates,
  initial,
}: {
  templates: { id: string; name: string }[];
  initial?: { templateId: string; dayOffset: number; replyInThread: boolean }[];
}) {
  const [steps, setSteps] = useState<Step[]>(() =>
    initial?.length
      ? initial.map((s, i) => ({ ...s, key: i }))
      : [
          { key: 0, templateId: "", dayOffset: 0, replyInThread: true },
          { key: 1, templateId: "", dayOffset: 3, replyInThread: true },
          { key: 2, templateId: "", dayOffset: 7, replyInThread: true },
        ],
  );
  const update = (key: number, patch: Partial<Step>) => setSteps((s) => s.map((x) => (x.key === key ? { ...x, ...patch } : x)));

  if (!templates.length) {
    return (
      <p className="rounded-md bg-amber-50 p-3 text-sm text-amber-900">
        Create at least one email template first, then come back to build the sequence.
      </p>
    );
  }

  return (
    <div className="space-y-3">
      <div className={label}>Email sequence</div>
      <ol className="space-y-2">
        {steps.map((step, i) => (
          <li key={step.key} className="rounded-md border border-zinc-200 bg-zinc-50 p-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="w-24 shrink-0 text-sm font-medium">{i === 0 ? "First email" : `Follow-up ${i}`}</span>
              <select
                name="step_template"
                value={step.templateId}
                onChange={(e) => update(step.key, { templateId: e.target.value })}
                className={`${input} min-w-48 flex-1`}
                required
              >
                <option value="">Choose template…</option>
                {templates.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
              {i === 0 ? (
                <>
                  <input type="hidden" name="step_day" value={0} />
                  <input type="hidden" name="step_thread" value="no" />
                  <span className="text-sm text-zinc-500">sent when the campaign runs</span>
                </>
              ) : (
                <>
                  <span className="text-sm text-zinc-500">on day</span>
                  <input
                    type="number"
                    name="step_day"
                    min={1}
                    value={step.dayOffset}
                    onChange={(e) => update(step.key, { dayOffset: Number(e.target.value) })}
                    className={`${input} w-20`}
                    required
                  />
                  <select
                    name="step_thread"
                    value={step.replyInThread ? "yes" : "no"}
                    onChange={(e) => update(step.key, { replyInThread: e.target.value === "yes" })}
                    className={`${input} w-auto`}
                    title="Send as a reply in the same email thread"
                  >
                    <option value="yes">as reply in thread</option>
                    <option value="no">as new email</option>
                  </select>
                  <button
                    type="button"
                    onClick={() => setSteps((s) => s.filter((x) => x.key !== step.key))}
                    className="text-sm text-zinc-500 hover:text-rose-600"
                    aria-label={`Remove follow-up ${i}`}
                  >
                    Remove
                  </button>
                </>
              )}
            </div>
          </li>
        ))}
      </ol>
      <button
        type="button"
        onClick={() =>
          setSteps((s) => [
            ...s,
            {
              key: Math.max(...s.map((x) => x.key)) + 1,
              templateId: "",
              dayOffset: (s.at(-1)?.dayOffset ?? 0) + 4,
              replyInThread: true,
            },
          ])
        }
        className="text-sm font-medium text-zinc-700 hover:underline"
      >
        + Add follow-up
      </button>
      <p className="text-xs text-zinc-500">
        Days are counted from the first email. Follow-ups go only to leads still marked <b>Active</b>, so anyone who
        replied, bounced or was disqualified is skipped automatically.
      </p>
    </div>
  );
}
