import { prisma } from "@/lib/db";

/** Empties every table (test database only). */
export async function resetDb() {
  await prisma.$executeRawUnsafe(
    `TRUNCATE "EmailLog","Reply","Enrollment","CampaignStep","Campaign","Template","Lead","AppState" CASCADE`,
  );
}

/** Makes every waiting email of a campaign due now (simulates days passing). */
export async function makeDue(campaignId?: string) {
  await prisma.enrollment.updateMany({
    where: { status: "ACTIVE", nextSendAt: { not: null }, ...(campaignId ? { campaignId } : {}) },
    data: { nextSendAt: new Date(Date.now() - 60_000) },
  });
}

export { prisma };
