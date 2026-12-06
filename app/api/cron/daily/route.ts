import { after } from "next/server";
import { dailyCronJob, isAuthorizedWorker, runWorker } from "@/lib/queue";

export const maxDuration = 300;

/**
 * Daily job (Vercel Cron, see vercel.json). Vercel sends `Authorization: Bearer <CRON_SECRET>`.
 * 1. checks the inbox for replies/bounces (so they don't get follow-ups)
 * 2. sends all follow-ups due today, continuing in new invocations until done
 */
export async function GET(request: Request) {
  if (!isAuthorizedWorker(request)) return new Response("Unauthorized", { status: 401 });
  after(async () => {
    try {
      await runWorker(dailyCronJob());
    } catch (err) {
      console.error("[cron] daily job failed:", err instanceof Error ? err.message : err);
    }
  });
  return Response.json({ started: true });
}
