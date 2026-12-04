import "server-only";
import type { Queryable } from "@/shared/db/client";
import { subjects } from "./subject";

/**
 * What other modules use, inside their own business transaction. A business can ask whether someone it already
 * knows has opted out, and can add someone; it can never list the shared opt-out list or take anyone off it.
 */
export async function isOptedOut(q: Queryable, p: { email?: string | null; phone?: string | null }): Promise<boolean> {
  const { hashes } = subjects(p);
  if (!hashes.length) return false;
  return (await q.query("select privacy.opted_out($1::text[])", [hashes])).rows.length > 0;
}

/** The same check for a module that kept only the person's fingerprints (hashSubject), never their address. */
export async function isOptedOutHashed(q: Queryable, hashes: string[]): Promise<boolean> {
  const hs = hashes.filter((h) => /^[0-9a-f]{64}$/.test(h));
  if (!hs.length) return false;
  return (await q.query("select privacy.opted_out($1::text[])", [hs])).rows.length > 0;
}

/** Which of these fingerprints are on the opt-out list (platform work, e.g. stopping sequences already running). Up to 500. */
export async function optedOutAmong(q: Queryable, hashes: string[]): Promise<Set<string>> {
  const hs = [...new Set(hashes.filter((h) => /^[0-9a-f]{64}$/.test(h)))].slice(0, 500);
  if (!hs.length) return new Set();
  return new Set((await q.query<{ h: string }>("select privacy.opted_out($1::text[]) h", [hs])).rows.map((r) => r.h));
}

/** Records an opt-out from a business. Returns how many new entries were added (0 when already opted out). */
export async function recordOptOut(q: Queryable, p: { email?: string | null; phone?: string | null; note?: string }): Promise<number> {
  let added = 0;
  for (const s of subjects(p).items) {
    const r = await q.query<{ ok: boolean }>("select privacy.record_opt_out($1, $2, $3, $4) ok", [s.kind, s.hash, s.masked, (p.note ?? "").slice(0, 300)]);
    if (r.rows[0]?.ok) added++;
  }
  return added;
}
