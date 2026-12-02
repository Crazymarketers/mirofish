import type { CompanyFilters, CompanyHit, ContactHit } from "./contract";

/**
 * What a live provider adapter implements: the prospect contract plus a sync, each taking the job's abort signal
 * and saying how many of the provider's own credits it used (for cost tracking).
 */
export type LiveEnriched = { ref: string; email: string | null; phone: string | null; verified: boolean; name: string | null };
export type Sync = { balance: number | null; balanceLabel: string; rateLimitPct: number | null };
export interface LiveAdapter {
  source: string;
  findCompanies(f: CompanyFilters, signal: AbortSignal): Promise<{ hits: CompanyHit[]; units: number }>;
  findContacts(companyRef: string, signal: AbortSignal): Promise<{ hits: ContactHit[]; units: number }>;
  enrichContact(contactRef: string, signal: AbortSignal): Promise<{ hit: LiveEnriched | null; units: number }>;
  sync(signal: AbortSignal): Promise<Sync>;
}
