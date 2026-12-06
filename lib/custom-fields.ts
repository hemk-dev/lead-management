import "server-only";
import { prisma } from "./db";

/** Distinct custom field keys used by leads (for template variable hints). */
export async function customFieldKeys(): Promise<string[]> {
  const rows = await prisma.$queryRaw<{ key: string }[]>`
    SELECT DISTINCT jsonb_object_keys("customFields") AS key
    FROM "Lead"
    WHERE jsonb_typeof("customFields") = 'object'
    ORDER BY key
    LIMIT 50`;
  return rows.map((r) => r.key);
}
