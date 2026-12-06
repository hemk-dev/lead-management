export type TemplateVars = Record<string, string | null | undefined>;

export type LeadLike = {
  email: string;
  firstName?: string | null;
  lastName?: string | null;
  company?: string | null;
  customFields?: unknown;
};

export function leadVars(lead: LeadLike): TemplateVars {
  const custom =
    lead.customFields && typeof lead.customFields === "object" && !Array.isArray(lead.customFields)
      ? Object.fromEntries(
          Object.entries(lead.customFields as Record<string, unknown>).map(([k, v]) => [
            k,
            v == null ? "" : String(v),
          ]),
        )
      : {};
  const fullName = [lead.firstName, lead.lastName].filter(Boolean).join(" ");
  return {
    ...custom,
    email: lead.email,
    firstName: lead.firstName ?? "",
    lastName: lead.lastName ?? "",
    fullName,
    company: lead.company ?? "",
  };
}

/**
 * Replaces {{name}} placeholders. Supports a fallback: {{firstName|there}}.
 * Variable names are matched case-insensitively.
 */
export function renderTemplate(text: string, vars: TemplateVars, escape = false): string {
  const lower = new Map(Object.entries(vars).map(([k, v]) => [k.toLowerCase(), v ?? ""]));
  return text.replace(/\{\{\s*([\w.-]+)\s*(?:\|([^}]*))?\}\}/g, (_m, key: string, fallback?: string) => {
    const value = lower.get(key.toLowerCase()) || (fallback ?? "").trim();
    return escape ? escapeHtml(value) : value;
  });
}

export function escapeHtml(s: string) {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** Plain text bodies (no HTML tags) get their line breaks preserved. */
export function toHtml(body: string): string {
  if (/<(p|div|br|table|html|body|span|a|ul|ol|h\d)\b/i.test(body)) return body;
  return body
    .split(/\n{2,}/)
    .map((para) => `<p>${para.replace(/\n/g, "<br>")}</p>`)
    .join("\n");
}

export function htmlToText(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|h\d|li|tr)>/gi, "\n\n")
    .replace(/<a [^>]*href="([^"]+)"[^>]*>(.*?)<\/a>/gi, "$2 ($1)")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export const TEMPLATE_VARIABLES = ["firstName", "lastName", "fullName", "company", "email"];
