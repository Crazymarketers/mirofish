import { timingSafeEqual } from "node:crypto";
import { runScheduled } from "@/modules/integrations/live";
import { checkDeadlines } from "@/modules/privacy";
import { deliverAlerts } from "@/modules/admin/notify";
import { retryDueSubscriptions } from "@/modules/billing/stripe";
import { refreshSignalSearches, syncDueMeetings } from "@/modules/sales";
import { dispatchEvents } from "@/shared/events/consume";
import "@/modules/sales"; // registers the sales timeline consumer
import "@/modules/billing/receipts"; // registers the receipt email consumer
import "@/modules/marketing"; // registers the ad-copy approval consumer
import * as AI from "@/modules/ai"; // registers the call-summary consumer

/**
 * Scheduled background work: live provider key checks and credit sync, due job retries, cache retention, saved signal
 * searches that are due (new matches notify the salesperson who saved them), calendar sync, alerts for
 * deletion requests close to their 30-day deadline, then sending new alerts and incidents to Slack/email, and handing new
 * events to the modules that consume them (sequence activity and calls onto lead timelines), and writing call summaries. Polling for email-sequence activity
 * whose webhooks aren't delivering runs inside runScheduled.
 * Called every few minutes by the Worker's Cron Trigger (worker.ts) with `Authorization: Bearer $JOBS_SECRET`.
 */
export async function POST(req: Request) {
  const want = process.env.JOBS_SECRET ?? "";
  const got = (req.headers.get("authorization") ?? "").replace(/^Bearer /, "");
  const a = Buffer.from(got), b = Buffer.from(want);
  if (want.length < 32 || a.length !== b.length || !timingSafeEqual(a, b)) return new Response("Not allowed", { status: 401 });
  try {
    const jobs = await runScheduled();
    // Two-way calendar sync: anyone whose calendar sent a notice, or is due a check, and channel renewals.
    const meetings = await syncDueMeetings().catch((e: Error) => { console.error(JSON.stringify({ level: "error", msg: "meeting sync failed", error: e.message.slice(0, 200) })); return { people: 0, changed: 0, failed: 1 }; });
    const searches = await refreshSignalSearches();
    // Subscriptions a Stripe outage left behind a plan change.
    const subs = await retryDueSubscriptions().catch((e: Error) => { console.error(JSON.stringify({ level: "error", msg: "subscription retry failed", error: e.message.slice(0, 200) })); return { synced: 0, failed: 1 }; });
    const privacy = await checkDeadlines();
    const delivered = await deliverAlerts();
    const events = await dispatchEvents();
    // Call summaries queued by the events just applied, then their own events (the summary appears on the lead).
    const summaries = await AI.runCallSummaries(10);
    if (summaries.written) await dispatchEvents(50);
    return Response.json({ ...jobs, subscriptionsSynced: subs.synced, searchesRefreshed: searches.ran, searchMatches: searches.matches, callSummaries: summaries.written, meetingsSynced: meetings.people, meetingsChanged: meetings.changed, privacyAlerts: privacy.alerts, alertsSent: delivered.sent, alertsFailed: delivered.failed, eventsApplied: events.applied, eventsFailed: events.failed });
  } catch (e) {
    console.error(JSON.stringify({ level: "error", msg: "scheduled jobs failed", error: (e as Error).message }));
    return new Response("Try again", { status: 500 });
  }
}
