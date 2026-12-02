import "server-only";
import { z } from "zod";
import type { Queryable } from "@/shared/db/client";
import { INDUSTRIES, SIGNALS, SIZE_BANDS, ProviderUnavailable, type CompanyFilters, type CompanyHit, type ContactHit, type EnrichedContact, type ProspectAdapter } from "./contract";
import { mockProspects } from "./adapters/mock-prospects";
import { COST } from "./routing";

export { ProviderUnavailable } from "./contract";
export type { CompanyFilters, CompanyHit, ContactHit, EnrichedContact } from "./contract";

/**
 * The prospect functions other modules call: findCompanies, findContacts and enrichContact. They run inside the
 * caller's business transaction, pick the data source from the business's routing, and log every call.
 * What comes back never names the data source.
 */

let adapter: ProspectAdapter = mockProspects;
/** For tests and go-live: swap the adapter behind the contract. */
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

type Cap = "sig" | "con";
async function costCents(q: Queryable, cap: Cap): Promise<number> {
  const choice = (await q.query<{ c: string | null }>("select integrations.route_for($1) c", [cap])).rows[0]?.c ?? "";
  return Math.round((COST[choice] ?? 0) * 100);
}
const record = (q: Queryable, cap: Cap, operation: string, credits: number, cents: number, result: "ok" | "error") =>
  q.query("select integrations.record_call($1, $2, $3, $4, $5)", [cap, operation, credits, cents, result]);

async function call<T>(q: Queryable, cap: Cap, operation: string, fn: () => Promise<T>, credits: (r: T) => number): Promise<T> {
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

export async function findCompanies(q: Queryable, filters: CompanyFilters): Promise<CompanyHit[]> {
  const f = Filters.parse(filters);
  return call(q, "sig", "search", () => adapter.findCompanies(f), () => 0);
}

export async function findContacts(q: Queryable, companyRef: string): Promise<ContactHit[]> {
  const ref = Ref.parse(companyRef);
  return call(q, "con", "people", () => adapter.findContacts(ref), () => 0);
}

/** Reveals one person's contact details. `credits` is the price of a lookup, charged only when something verified came back. */
export async function enrichContact(q: Queryable, contactRef: string, opts: { credits: number }): Promise<EnrichedContact | null> {
  const ref = Ref.parse(contactRef);
  return call(q, "con", "lookup", () => adapter.enrichContact(ref), (r) => (r?.verified ? opts.credits : 0));
}
