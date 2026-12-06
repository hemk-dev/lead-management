"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { removeEnrollments } from "@/app/actions";
import { Badge, Empty, Table, btnDanger } from "@/components/ui";
import { StatusSelect } from "../../leads/leads-table";

type Row = {
  id: string;
  leadId: string;
  email: string;
  name: string;
  company: string | null;
  leadStatus: string;
  status: string;
  nextStep: number;
  nextSendAt: string | null;
  lastError: string | null;
  stopReason: string | null;
};

function stepName(n: number) {
  return n === 0 ? "First email" : `Follow-up ${n}`;
}

export function EnrollmentsTable({ rows, totalSteps, campaignRunning }: { rows: Row[]; totalSteps: number; campaignRunning: boolean }) {
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [pending, start] = useTransition();
  if (!rows.length) return <Empty>No leads here yet.</Empty>;
  const allSelected = rows.every((r) => selected.has(r.id));

  return (
    <div>
      {selected.size > 0 && (
        <div className="mb-3 flex items-center gap-2 text-sm">
          <span className="font-medium">{selected.size} selected</span>
          <button
            className={btnDanger}
            disabled={pending}
            onClick={() => {
              if (!confirm("Remove selected leads from this campaign? Leads not yet emailed are removed; others stop receiving follow-ups.")) return;
              start(async () => {
                await removeEnrollments([...selected]);
                setSelected(new Set());
              });
            }}
          >
            Remove from campaign
          </button>
        </div>
      )}
      <Table>
        <thead>
          <tr>
            <th className="w-8">
              <input
                type="checkbox"
                checked={allSelected}
                onChange={() => setSelected(allSelected ? new Set() : new Set(rows.map((r) => r.id)))}
                aria-label="Select all"
              />
            </th>
            <th>Lead</th>
            <th>Lead status</th>
            <th>Progress</th>
            <th>Next email</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id}>
              <td>
                <input
                  type="checkbox"
                  checked={selected.has(r.id)}
                  onChange={() =>
                    setSelected((p) => {
                      const n = new Set(p);
                      if (n.has(r.id)) n.delete(r.id);
                      else n.add(r.id);
                      return n;
                    })
                  }
                  aria-label={`Select ${r.email}`}
                />
              </td>
              <td>
                <Link href={`/leads/${r.leadId}`} className="hover:underline">
                  <span className="font-medium">{r.name || r.email}</span>
                  <span className="block text-xs text-zinc-500">
                    {r.name ? r.email : ""}
                    {r.company ? `${r.name ? " · " : ""}${r.company}` : ""}
                  </span>
                </Link>
              </td>
              <td>
                <StatusSelect leadId={r.leadId} status={r.leadStatus} />
              </td>
              <td>
                <div className="flex items-center gap-2">
                  <div className="flex gap-0.5" aria-label={`${Math.min(r.nextStep, totalSteps)} of ${totalSteps} sent`}>
                    {Array.from({ length: totalSteps }, (_, i) => (
                      <span key={i} className={`h-1.5 w-4 rounded-full ${i < r.nextStep ? "bg-emerald-500" : "bg-zinc-200"}`} />
                    ))}
                  </div>
                  <Badge value={r.status} />
                </div>
                {r.lastError && <span className="mt-0.5 block text-xs text-rose-600">{r.lastError}</span>}
                {r.status === "STOPPED" && r.stopReason && (
                  <span className="mt-0.5 block text-xs text-zinc-500">reason: {r.stopReason.replace("status:", "").toLowerCase()}</span>
                )}
              </td>
              <td className="whitespace-nowrap text-zinc-600">
                {r.status === "ACTIVE" ? (
                  <>
                    {stepName(r.nextStep)}
                    <span className="block text-xs text-zinc-500" suppressHydrationWarning>
                      {r.nextSendAt
                        ? new Date(r.nextSendAt).toLocaleString(undefined, { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })
                        : campaignRunning
                          ? "sending…"
                          : "when campaign starts"}
                    </span>
                  </>
                ) : (
                  "—"
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </Table>
    </div>
  );
}
