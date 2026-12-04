import "server-only";
import type { Queryable } from "@/shared/db/client";
import { getAdapter, mockFor, resolve, servesTenant, supports } from "./catalog";
import { accessToken } from "./connections";
import { ProviderUnavailable } from "./contract";
import { ProviderError } from "./errors";
import type { CallOpts, OpsOf, Port, PortImpl } from "./ports";
import { asPlatform, runProviderJob, type Bill, type CallCtx } from "./runtime";

/**
 * The one call path for every contract. It reads which providers the business's route names for the work, tries each
 * live one that offers the operation as a job (rate limit, timeout, retries with backoff, breaker — see runtime.ts),
 * moves to the next when one fails or is paused, then to the caller's fallback (stored data), and only then gives up.
 * With no live provider on the route, the demo adapter answers, so the app runs with no keys.
 */

type Fn<P extends Port, O extends OpsOf<P>> = PortImpl<P>[O] extends (...a: infer A) => infer R ? { args: A; ret: Awaited<R> } : never;
/** The operation's arguments without the trailing CallOpts. */
export type Args<P extends Port, O extends OpsOf<P>> = Fn<P, O>["args"] extends [...infer Head, CallOpts] ? Head : never;
export type Result<P extends Port, O extends OpsOf<P>> = Fn<P, O>["ret"];
export type ServedFrom = "provider" | "store" | "mock";
export type Invoked<T> = { value: T; providerKey: string; servedFrom: ServedFrom };

export type InvokeOpts<T> = {
  /** Stored data to use when every provider failed. Return null when there is none. */
  fallback?: () => Promise<T | null>;
  /** What the call costs: the provider's own credits used → our cost, and the credits charged to the business. */
  bill?: (r: T, creditCents: number) => Bill;
  /** What to record on the job row. Never personal data. */
  payload?: Record<string, unknown>;
  /** Use only this provider (the one that holds the record, e.g. the prospect we pushed). "mock" = the demo adapter. */
  only?: string;
};

/** Which routing choice serves each contract (and data operation). */
export function capabilityFor(port: Port, op: string): string {
  if (port === "data") return op === "getSignals" ? "sig" : "con";
  return port === "outreach" ? "out" : port === "calling" ? "voice" : "cal";
}

/** "Apollo → Lusha", "TheirStack + Trigify", "Apollo only", "Customer RingCentral" → registry keys in order. */
export function parseRoute(choice: string | null): string[] {
  return (choice ?? "").split(/→|\+/).map((s) => s.replace(/ only$/i, "").replace(/^Customer /i, "").trim()).filter((s) => s && s !== "Off");
}

export async function routeFor(q: Queryable, port: Port, op: string): Promise<string[]> {
  return parseRoute((await q.query<{ c: string | null }>("select integrations.route_for($1) c", [capabilityFor(port, op)])).rows[0]?.c ?? null);
}

export async function callerOf(q: Queryable): Promise<CallCtx & { tenantId: string }> {
  const r = (await q.query<{ t: string | null; u: string | null }>("select app.current_tenant() t, app.current_user_id() u")).rows[0];
  if (!r?.t) throw new Error("Provider calls need a business context");
  return { tenantId: r.t, userId: r.u };
}

export async function invoke<P extends Port, O extends OpsOf<P>>(q: Queryable, port: P, op: O, args: Args<P, O>,
  opts: InvokeOpts<Result<P, O>> = {}): Promise<Invoked<Result<P, O>>> {
  type T = Result<P, O>;
  const call = (impl: PortImpl<P>, o: CallOpts) => (impl[op] as unknown as (...a: unknown[]) => Promise<T>)(...(args as unknown[]), o);
  const route = opts.only ? [opts.only] : await routeFor(q, port, op);
  let keys = route.filter((k) => k !== "mock" && supports(k, port, op) && resolve(port, k));
  // Some providers may serve only named businesses (catalog tenantsEnv); the rest get the next provider or the demo data.
  if (keys.some((k) => getAdapter(k)?.tenantsEnv)) {
    const t = (await q.query<{ t: string | null }>("select app.current_tenant() t")).rows[0]?.t ?? null;
    keys = keys.filter((k) => servesTenant(k, t));
  }
  if (!keys.length) return { value: await call(mockFor(port), { signal: new AbortController().signal }), providerKey: "mock", servedFrom: "mock" };

  const ctx = await callerOf(q);
  for (const key of keys) {
    const def = getAdapter(key)!;
    const impl = resolve(port, key)!;
    let token: string | undefined;
    if (def.ownership === "tenant") {
      try { token = await accessToken(q, key); } catch (e) { if (e instanceof ProviderError) continue; throw e; }
    }
    try {
      const value = await runProviderJob(key, ctx, op, opts.payload ?? {}, (signal) => call(impl, { signal, token }),
        (r) => opts.bill?.(r, def.creditCents) ?? { credits: 0, costCents: 0 });
      return { value, providerKey: key, servedFrom: "provider" };
    } catch (e) {
      if (!(e instanceof ProviderError)) throw e;
    }
  }
  const stored = opts.fallback ? await opts.fallback() : null;
  if (stored !== null && stored !== undefined) return { value: stored, providerKey: keys[0], servedFrom: "store" };
  throw new ProviderUnavailable(op);
}

/** Work nobody waits on (activity sync, fetching a recording): queued as a job, run by the scheduler, retried later. */
export async function queueWork(q: Queryable, j: { port: Port; op: string; providerKey: string; payload: Record<string, unknown> }): Promise<void> {
  const ctx = await callerOf(q);
  await asPlatform((pq) => pq.query(`insert into integrations.jobs(tenant_id, user_id, provider_key, operation, payload) values ($1,$2,$3,$4,$5)`,
    [ctx.tenantId, ctx.userId, j.providerKey, `${j.port}.${j.op}`.slice(0, 40), JSON.stringify({ ...j.payload, tenantId: ctx.tenantId })]));
}
