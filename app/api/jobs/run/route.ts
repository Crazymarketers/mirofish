import { timingSafeEqual } from "node:crypto";
import { runScheduled } from "@/modules/integrations/live";
import { checkDeadlines } from "@/modules/privacy";
import { deliverAlerts } from "@/modules/admin/notify";
import { refreshSignalSearches } from "@/modules/sales";

/**
 * Scheduled background work: live provider key checks and credit sync, due job retries, cache retention, saved signal
 * searches that are due (new matches notify the salesperson who saved them), alerts for
 * deletion requests close to their 30-day deadline, then sending new alerts and incidents to Slack/email.
 * Called every few minutes by the Worker's Cron Trigger (worker.ts) with `Authorization: Bearer $JOBS_SECRET`.
 */
export async function POST(req: Request) {
  const want = process.env.JOBS_SECRET ?? "";
  const got = (req.headers.get("authorization") ?? "").replace(/^Bearer /, "");
  const a = Buffer.from(got), b = Buffer.from(want);
  if (want.length < 32 || a.length !== b.length || !timingSafeEqual(a, b)) return new Response("Not allowed", { status: 401 });
  try {
    const jobs = await runScheduled();
    const searches = await refreshSignalSearches();
    const privacy = await checkDeadlines();
    const delivered = await deliverAlerts();
    return Response.json({ ...jobs, searchesRefreshed: searches.ran, searchMatches: searches.matches, privacyAlerts: privacy.alerts, alertsSent: delivered.sent, alertsFailed: delivered.failed });
  } catch (e) {
    console.error(JSON.stringify({ level: "error", msg: "scheduled jobs failed", error: (e as Error).message }));
    return new Response("Try again", { status: 500 });
  }
}
