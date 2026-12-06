export type ActionResult = { ok: boolean; message: string };

export const LEAD_STATUSES = [
  "ACTIVE",
  "REPLIED",
  "INTERESTED",
  "NOT_INTERESTED",
  "DISQUALIFIED",
  "BOUNCED",
  "UNSUBSCRIBED",
] as const;

export const LEAD_STATUS_LABEL: Record<string, string> = {
  ACTIVE: "Active",
  REPLIED: "Replied",
  INTERESTED: "Interested",
  NOT_INTERESTED: "Not interested",
  DISQUALIFIED: "Disqualified",
  BOUNCED: "Bounced",
  UNSUBSCRIBED: "Unsubscribed",
};

export const STATUS_COLOR: Record<string, string> = {
  ACTIVE: "bg-sky-100 text-sky-800",
  REPLIED: "bg-emerald-100 text-emerald-800",
  INTERESTED: "bg-green-100 text-green-800",
  NOT_INTERESTED: "bg-zinc-200 text-zinc-700",
  DISQUALIFIED: "bg-rose-100 text-rose-800",
  BOUNCED: "bg-orange-100 text-orange-800",
  UNSUBSCRIBED: "bg-zinc-200 text-zinc-700",
  // campaigns
  DRAFT: "bg-zinc-100 text-zinc-700",
  RUNNING: "bg-emerald-100 text-emerald-800",
  PAUSED: "bg-amber-100 text-amber-800",
  COMPLETED: "bg-indigo-100 text-indigo-800",
  // enrollments / logs
  STOPPED: "bg-zinc-200 text-zinc-700",
  SENT: "bg-emerald-100 text-emerald-800",
  FAILED: "bg-rose-100 text-rose-800",
  REPLY: "bg-emerald-100 text-emerald-800",
  AUTO_REPLY: "bg-zinc-100 text-zinc-700",
  BOUNCE: "bg-orange-100 text-orange-800",
};
