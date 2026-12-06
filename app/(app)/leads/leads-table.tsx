"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { deleteLeads, setLeadStatus } from "@/app/actions";
import { LEAD_STATUSES, LEAD_STATUS_LABEL, STATUS_COLOR } from "@/lib/constants";
import { Empty, Table, btnDanger, btnSecondary, input } from "@/components/ui";

type Row = {
  id: string;
  email: string;
  name: string;
  company: string | null;
  status: string;
  tags: string[];
  sent: number;
  replies: number;
  lastSent: string | null;
};

export function StatusSelect({ leadId, status }: { leadId: string; status: string }) {
  const [pending, start] = useTransition();
  return (
    <select
      value={status}
      disabled={pending}
      onChange={(e) => {
        const v = e.target.value;
        start(() => setLeadStatus([leadId], v));
      }}
      className={`cursor-pointer rounded-full border-0 py-0.5 pr-6 pl-2 text-xs font-medium ${STATUS_COLOR[status] ?? ""} ${pending ? "opacity-50" : ""}`}
      aria-label="Lead status"
    >
      {LEAD_STATUSES.map((s) => (
        <option key={s} value={s}>
          {LEAD_STATUS_LABEL[s]}
        </option>
      ))}
    </select>
  );
}

export function LeadsTable({ leads }: { leads: Row[] }) {
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulkStatus, setBulkStatus] = useState("");
  const [pending, start] = useTransition();
  const allSelected = leads.length > 0 && leads.every((l) => selected.has(l.id));

  if (!leads.length)
    return (
      <Empty>
        No leads found. <Link href="/leads/import" className="underline">Add or import leads</Link>
      </Empty>
    );

  const toggle = (id: string) =>
    setSelected((prev) => {
      const n = new Set(prev);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  return (
    <div className="rounded-lg border border-zinc-200 bg-white">
      {selected.size > 0 && (
        <div className="flex flex-wrap items-center gap-2 border-b border-zinc-200 bg-zinc-50 px-3 py-2 text-sm">
          <span className="font-medium">{selected.size} selected</span>
          <select value={bulkStatus} onChange={(e) => setBulkStatus(e.target.value)} className={`${input} w-auto`}>
            <option value="">Set status…</option>
            {LEAD_STATUSES.map((s) => (
              <option key={s} value={s}>
                {LEAD_STATUS_LABEL[s]}
              </option>
            ))}
          </select>
          <button
            className={btnSecondary}
            disabled={!bulkStatus || pending}
            onClick={() =>
              start(async () => {
                await setLeadStatus([...selected], bulkStatus);
                setSelected(new Set());
                setBulkStatus("");
              })
            }
          >
            Apply
          </button>
          <button
            className={btnDanger}
            disabled={pending}
            onClick={() => {
              if (!confirm(`Delete ${selected.size} leads and their history?`)) return;
              start(async () => {
                await deleteLeads([...selected]);
                setSelected(new Set());
              });
            }}
          >
            Delete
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
                onChange={() => setSelected(allSelected ? new Set() : new Set(leads.map((l) => l.id)))}
                aria-label="Select all"
              />
            </th>
            <th>Lead</th>
            <th>Company</th>
            <th>Status</th>
            <th>Tags</th>
            <th className="text-right">Sent</th>
            <th>Last sent</th>
          </tr>
        </thead>
        <tbody>
          {leads.map((l) => (
            <tr key={l.id}>
              <td>
                <input type="checkbox" checked={selected.has(l.id)} onChange={() => toggle(l.id)} aria-label={`Select ${l.email}`} />
              </td>
              <td>
                <Link href={`/leads/${l.id}`} className="block hover:underline">
                  <span className="font-medium">{l.name || l.email}</span>
                  {l.name && <span className="block text-xs text-zinc-500">{l.email}</span>}
                </Link>
              </td>
              <td className="text-zinc-600">{l.company || "—"}</td>
              <td>
                <StatusSelect leadId={l.id} status={l.status} />
              </td>
              <td>
                <div className="flex flex-wrap gap-1">
                  {l.tags.map((t) => (
                    <Link key={t} href={`/leads?tag=${encodeURIComponent(t)}`} className="rounded bg-zinc-100 px-1.5 py-0.5 text-xs text-zinc-600 hover:bg-zinc-200">
                      #{t}
                    </Link>
                  ))}
                </div>
              </td>
              <td className="text-right tabular-nums">
                {l.sent}
                {l.replies > 0 && <span className="ml-1 text-xs text-emerald-700">· {l.replies} repl.</span>}
              </td>
              <td className="whitespace-nowrap text-zinc-500" suppressHydrationWarning>
                {l.lastSent ? new Date(l.lastSent).toLocaleDateString(undefined, { day: "2-digit", month: "short" }) : "—"}
              </td>
            </tr>
          ))}
        </tbody>
      </Table>
    </div>
  );
}
