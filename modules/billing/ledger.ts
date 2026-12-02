import "server-only";
import type { Queryable } from "@/shared/db/client";

/** The billing module's credit ledger as functions other modules may call, inside the caller's transaction. */

export type LedgerKind = "purchase" | "promo" | "promotion" | "correction" | "refund" | "adjustment" | "opening" | "usage";

export async function balance(q: Queryable, tenantId: string): Promise<number> {
  return (await q.query<{ b: number }>("select coalesce(sum(delta),0)::int b from billing.credit_ledger where tenant_id = $1", [tenantId])).rows[0].b;
}
export async function balances(q: Queryable): Promise<Map<string, number>> {
  const r = await q.query<{ tenant_id: string; b: number }>("select tenant_id, sum(delta)::int b from billing.credit_ledger group by tenant_id");
  return new Map(r.rows.map((x) => [x.tenant_id, x.b]));
}
export async function addEntry(q: Queryable, e: { tenantId: string; delta: number; reason: string; kind: LedgerKind; actorUserId: string | null }): Promise<void> {
  await q.query("insert into billing.credit_ledger(tenant_id, delta, reason, kind, actor_user_id) values ($1,$2,$3,$4,$5)", [e.tenantId, e.delta, e.reason, e.kind, e.actorUserId]);
}
/** Movements made by people (not usage), newest first. */
export async function movements(q: Queryable, limit: number) {
  const r = await q.query<{ id: string; tenant_id: string; delta: number; reason: string; kind: string; created_at: Date }>(
    "select id::text, tenant_id, delta, reason, kind, created_at from billing.credit_ledger where kind <> 'usage' order by created_at desc, id desc limit $1", [limit]);
  return r.rows.map((x) => ({ id: x.id, tenantId: x.tenant_id, delta: Number(x.delta), reason: x.reason, kind: x.kind, at: x.created_at }));
}
/** Every wallet together for a period: opening + added − used = closing. */
export async function totalsFor(q: Queryable, from: Date, to: Date) {
  const r = (await q.query(`select
      coalesce(sum(delta) filter (where created_at < $1), 0)::bigint opening,
      coalesce(sum(delta) filter (where created_at >= $1 and created_at < $2 and delta > 0), 0)::bigint added,
      coalesce(-sum(delta) filter (where created_at >= $1 and created_at < $2 and delta < 0), 0)::bigint used,
      coalesce(sum(delta) filter (where created_at < $2), 0)::bigint closing
    from billing.credit_ledger`, [from, to])).rows[0];
  return { opening: Number(r.opening), added: Number(r.added), used: Number(r.used), closing: Number(r.closing) };
}

/** Adds a purchase once per reference (a Stripe Checkout Session id). Returns false if it was already credited. */
export async function addPurchase(q: Queryable, e: { tenantId: string; credits: number; ref: string; reason: string; actorUserId: string | null }): Promise<boolean> {
  return !!(await q.query(
    "insert into billing.credit_ledger(tenant_id, delta, reason, kind, actor_user_id, ref) values ($1,$2,$3,'purchase',$4,$5) on conflict (tenant_id, ref) where ref is not null do nothing",
    [e.tenantId, e.credits, e.reason, e.actorUserId, e.ref])).rowCount;
}

/** Credits a business used since a date (usage entries are negative). */
export async function usedSince(q: Queryable, tenantId: string, since: Date): Promise<number> {
  return (await q.query<{ n: number }>("select coalesce(-sum(delta), 0)::int n from billing.credit_ledger where tenant_id = $1 and kind = 'usage' and created_at >= $2",
    [tenantId, since])).rows[0].n;
}
