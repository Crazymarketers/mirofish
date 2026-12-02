import "server-only";
import type { Queryable } from "@/shared/db/client";

/**
 * Opens an incident for the super admin when a system part fails on its own (for example a provider's breaker
 * opening). Runs in the caller's platform transaction. Not announced to businesses; the super admin decides.
 */
export async function openSystemIncident(q: Queryable, i: { title: string; summary: string; affected: string[] }): Promise<void> {
  const open = (await q.query<{ n: number }>("select count(*)::int n from admin.incidents where title = $1 and status <> 'resolved'", [i.title])).rows[0].n;
  if (open) return; // one open incident per failure, not one per call
  await q.query("insert into admin.incidents(title, severity, summary, affected, notify) values ($1, 'major', $2, $3, false)", [i.title.slice(0, 200), i.summary.slice(0, 1000), JSON.stringify(i.affected)]);
}
