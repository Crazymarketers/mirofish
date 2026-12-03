import "server-only";
import { createHash } from "node:crypto";
import { z } from "zod";
import type { Queryable } from "@/shared/db/client";
import { INDUSTRIES, SIGNALS, SIZE_BANDS, ProviderUnavailable, type CompanyFilters, type CompanyHit, type ContactHit, type EnrichedContact, type ProspectAdapter } from "./contract";
import { mockProspects } from "./adapters/mock-prospects";
import { COST } from "./routing";
import { CREDIT_CENTS, liveAdapter } from "./live";
import type { DataProvider } from "./ports";
import { ProviderError, asPlatform, runProviderJob, type CallCtx } from "./runtime";
import { termsFor } from "./terms";
import { hitOf, normaliseCompanies, normaliseContact, type Contact } from "./models";
import { findStored, storeRecord } from "./store";
import { recordLookup } from "./ledger";

export { ProviderUnavailable } from "./contract";
export type { CompanyFilters, CompanyHit, ContactHit, EnrichedContact } from "./contract";

/**
 * The prospect functions other modules call: findCompanies, findContacts and enrichContact. They pick the data source
 * from the business's routing, check our store first where the provider's terms allow, run live calls as jobs
 * (retries, rate limit, timeout, breaker), fall back down the route and then to stored data, and log every call.
 * Every result says where it came from (source, retrieved, verified) so the caller can store that; it never names
 * the provider in anything a business sees.
 */

let adapter: ProspectAdapter = mockProspects;
/** For tests: swap the demo adapter behind the contract. */
export function setProspectAdapter(a?: ProspectAdapter) { adapter = a ?? mockProspects; }

const Text = (max: number) => z.string().trim().max(max, "That’s too long.");
export const Filters = z.object({
  industry: z.enum(INDUSTRIES, { message: "Pick an industry from the list." }),
  location: Text(80).optional(),
  size: z.enum(SIZE_BANDS).optional(),
  keywords: Text(120).optional(),
  signals: z.array(z.enum(SIGNALS)).max(SIGNALS.length).optional(),
}).strict();
const Ref = z.string().trim().min(1).max(200);

/** Where a record came from: stored with it so we can honour opt-outs, deletion and each provider's terms. */
export type Provenance = { source: string; retrievedAt: string };
export type Sourced<T> = T & Provenance;

/** How long the business may reuse contact details from this source before they are checked again. */
export const contactReuseDays = (source: string) => termsFor(source).contactReuseDays;

// ---------- Routing ----------

type Cap = "sig" | "con";
async function route(q: Queryable, cap: Cap): Promise<string> {
  return (await q.query<{ c: string | null }>("select integrations.route_for($1) c", [cap])).rows[0]?.c ?? "";
}
/** "Apollo → Lusha" → the live adapters in that order. Empty means demo data. */
async function liveChain(q: Queryable): Promise<{ key: string; a: DataProvider & { source: string } }[]> {
  const keys = (await route(q, "con")).split("→").map((s) => s.replace(/ only$/, "").trim()).filter(Boolean);
  return keys.flatMap((key) => { const a = liveAdapter(key); return a ? [{ key, a: Object.assign(Object.create(a), { source: key.toLowerCase() }) }] : []; });
}
async function caller(q: Queryable): Promise<CallCtx & { tenantId: string }> {
  const r = (await q.query<{ t: string | null; u: string | null }>("select app.current_tenant() t, app.current_user_id() u")).rows[0];
  if (!r?.t) throw new Error("Prospect calls need a business context");
  return { tenantId: r.t, userId: r.u };
}

// ---------- Demo data (no live provider switched on) ----------

async function costCents(q: Queryable, cap: Cap): Promise<number> { return Math.round((COST[await route(q, cap)] ?? 0) * 100); }
const record = (q: Queryable, cap: Cap, operation: string, credits: number, cents: number, result: "ok" | "error") =>
  q.query("select integrations.record_call($1, $2, $3, $4, $5)", [cap, operation, credits, cents, result]);
async function demo<T>(q: Queryable, cap: Cap, operation: string, fn: () => Promise<T>, credits: (r: T) => number): Promise<T> {
  const cents = await costCents(q, cap);
  let out: T;
  try {
    out = await fn();
  } catch (e) {
    await record(q, cap, operation, 0, 0, "error");
    throw e instanceof ProviderUnavailable ? e : new ProviderUnavailable(operation);
  }
  const c = credits(out);
  await record(q, cap, operation, c, c > 0 ? cents : 0, "ok");
  return out;
}
const stamp = <T extends object>(rows: T[], source: string, at = new Date().toISOString()): Sourced<T>[] => rows.map((r) => ({ ...r, source, retrievedAt: at }));

// ---------- Search cache (per business, never shared) ----------

const keyOf = (f: unknown) => createHash("sha256").update(JSON.stringify(f)).digest("hex");
async function cached(tenantId: string, op: string, hash: string, maxAgeDays: number | null) {
  return asPlatform(async (q) => (await q.query<{ provider_key: string; result: CompanyHit[]; retrieved_at: Date }>(
    `select provider_key, result, retrieved_at from integrations.query_cache where tenant_id = $1 and operation = $2 and key_hash = $3
     and ($4::int is null or retrieved_at > now() - make_interval(days => $4))`, [tenantId, op, hash, maxAgeDays])).rows[0] ?? null);
}
async function logCached(ctx: CallCtx, key: string, operation: string) {
  await asPlatform((q) => q.query(`insert into integrations.provider_calls(tenant_id, user_id, provider_id, operation, result, duration_ms)
    select $1, $2, id, $4, 'cached', 0 from integrations.providers where key = $3`, [ctx.tenantId, ctx.userId, key, operation]));
}

// ---------- The contract ----------

export async function findCompanies(q: Queryable, filters: CompanyFilters): Promise<Sourced<CompanyHit>[]> {
  const f = Filters.parse(filters);
  const chain = await liveChain(q);
  if (!chain.length) return stamp(await demo(q, "sig", "search", () => adapter.findCompanies(f), () => 0), "demo");
  const ctx = await caller(q);
  const hash = keyOf(f);
  const hit = await cached(ctx.tenantId, "search", hash, null);
  if (hit && termsFor(hit.provider_key).cacheAllowed && +hit.retrieved_at > Date.now() - termsFor(hit.provider_key).searchReuseDays * 86400000) {
    await logCached(ctx, chain[0].key, "search");
    return stamp(hit.result, hit.provider_key, hit.retrieved_at.toISOString());
  }
  for (const { key, a } of chain) {
    try {
      const m = await runProviderJob(key, ctx, "search", f, (signal) => a.findCompanies(f, { signal }), (x) => ({ credits: 0, costCents: x.units * (CREDIT_CENTS[key] ?? 0) }));
      const companies = normaliseCompanies(m.value, a.source);
      for (const c of companies) await storeRecord(q, "company", c);
      const cost = m.units * (CREDIT_CENTS[key] ?? 0);
      if (cost > 0) await recordLookup(q, { operation: "search", subjectRef: hash.slice(0, 32), providerKey: key, servedFrom: "provider", costCents: cost, creditsCharged: 0 });
      const r = { hits: companies.map(hitOf) };
      let at = new Date();
      if (termsFor(a.source).cacheAllowed)
        at = await asPlatform(async (pq) => (await pq.query<{ at: Date }>(`insert into integrations.query_cache(tenant_id, operation, key_hash, provider_key, result) values ($1,'search',$2,$3,$4)
          on conflict (tenant_id, operation, key_hash) do update set provider_key = excluded.provider_key, result = excluded.result, retrieved_at = now() returning retrieved_at at`,
          [ctx.tenantId, hash, a.source, JSON.stringify(r.hits)])).rows[0].at);
      return stamp(r.hits, a.source, at.toISOString());
    } catch (e) { if (!(e instanceof ProviderError)) throw e; }
  }
  // Every provider failed: the business's own earlier results are better than nothing, if the terms let us keep them.
  if (hit && termsFor(hit.provider_key).cacheAllowed) return stamp(hit.result, hit.provider_key, hit.retrieved_at.toISOString());
  throw new ProviderUnavailable("search");
}

export async function findContacts(q: Queryable, companyRef: string): Promise<Sourced<ContactHit>[]> {
  const ref = Ref.parse(companyRef);
  const chain = await liveChain(q);
  if (!chain.length || /^mk-/.test(ref)) return stamp(await demo(q, "con", "people", () => adapter.findContacts(ref), () => 0), "demo");
  const ctx = await caller(q);
  for (const { key, a } of chain) {
    try {
      const r = await runProviderJob(key, ctx, "people", { companyRef: ref }, (signal) => a.findContacts(ref, { signal }), (x) => ({ credits: 0, costCents: x.units * (CREDIT_CENTS[key] ?? 0) }));
      return stamp(r.value, a.source);
    } catch (e) { if (!(e instanceof ProviderError)) throw e; }
  }
  throw new ProviderUnavailable("people"); // the caller keeps showing the people it already has
}

export type Enriched = EnrichedContact & Provenance & { verifiedAt: string | null; name?: string | null };

/**
 * Reveals one person's contact details. `credits` is the price of a lookup, charged only when something verified came back.
 * `charge` lets the caller say what the business is finally charged (it may hide a suppressed or opted-out person and
 * charge nothing), so the lookup ledger always matches billing.
 */
export async function enrichContact(q: Queryable, contactRef: string, opts: { credits: number; charge?: (r: Enriched) => Promise<number> }): Promise<Enriched | null> {
  const ref = Ref.parse(contactRef);
  const charged = async (r: Enriched | null) => (!r ? 0 : opts.charge ? opts.charge(r) : r.verified ? opts.credits : 0);
  const chain = await liveChain(q);
  const now = new Date().toISOString();
  if (!chain.length || /^mk-/.test(ref)) {
    const r = await demo(q, "con", "lookup", () => adapter.enrichContact(ref), (x) => (x?.verified ? opts.credits : 0));
    const out: Enriched | null = r && { ...r, source: "demo", retrievedAt: now, verifiedAt: r.verified ? now : null };
    if (out?.verified) await recordLookup(q, { operation: "lookup", subjectRef: ref, providerKey: "demo", servedFrom: "mock", costCents: await costCents(q, "con"), creditsCharged: await charged(out) });
    return out;
  }
  const ctx = await caller(q);
  // Our store first (Rule 3): a verified record within its source's freshness window is reused, at the same credit price.
  const fromStore = async (maxAgeDays: number | null): Promise<Enriched | null> => {
    const s = (await findStored(q, "contact", ref, maxAgeDays)) as Contact | null;
    if (!s || !(s.email || s.phone)) return null;
    if (maxAgeDays !== null && +new Date(s.retrievedAt) < Date.now() - termsFor(s.source).contactReuseDays * 86400000) return null;
    const verified = !!s.lastVerifiedAt && !!s.email;
    const out: Enriched = { ref, email: s.email, phone: s.phone, verified, name: s.name || null, source: s.source, retrievedAt: s.retrievedAt, verifiedAt: s.lastVerifiedAt };
    await recordLookup(q, { operation: "lookup", subjectRef: ref, providerKey: s.source, servedFrom: "store", costCents: 0, creditsCharged: await charged(out) });
    return out;
  };
  const fresh = await fromStore(Math.max(...chain.map(({ a }) => termsFor(a.source).contactReuseDays), 0));
  if (fresh) return fresh;
  for (const { key, a } of chain) {
    try {
      const r = await runProviderJob(key, ctx, "lookup", { contactRef: ref }, (signal) => a.enrichContact(ref, { signal }),
        (x) => ({ credits: x.value?.verified ? opts.credits : 0, costCents: x.units * (CREDIT_CENTS[key] ?? 0) }));
      const h = r.value;
      const cost = r.units * (CREDIT_CENTS[key] ?? 0);
      let rec: Contact | null = null;
      if (h) try { rec = normaliseContact({ ref, name: h.name ?? "Name hidden", email: h.email, phone: h.phone }, a.source, { retrievedAt: now, lastVerifiedAt: h.verified ? now : null }); } catch { /* unusable: not stored */ }
      if (rec) await storeRecord(q, "contact", rec);
      const out: Enriched | null = h && { ref: h.ref, email: rec ? rec.email : null, phone: rec ? rec.phone : null, verified: h.verified && !!rec?.email, name: h.name, source: a.source, retrievedAt: now, verifiedAt: h.verified ? now : null };
      if (cost > 0 || out?.verified) await recordLookup(q, { operation: "lookup", subjectRef: ref, providerKey: key, servedFrom: "provider", costCents: cost, creditsCharged: await charged(out) });
      return out;
    } catch (e) { if (!(e instanceof ProviderError)) throw e; }
  }
  // Every provider failed: the business's own stored record, whatever its age, with its real last-verified date.
  const stale = await fromStore(null);
  if (stale) return stale;
  throw new ProviderUnavailable("lookup");
}
