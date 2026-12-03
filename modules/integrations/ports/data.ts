import type { CompanyFilters, CompanyHit, ContactHit, SignalKind } from "../contract";
import type { CallOpts, Metered } from "./common";

export type { CompanyFilters, CompanyHit, ContactHit, SignalKind } from "../contract";

export type Signal = { kind: SignalKind; text: string; when: string };
export type LiveEnriched = { ref: string; email: string | null; phone: string | null; verified: boolean; name: string | null };
export type Sync = { balance: number | null; balanceLabel: string; rateLimitPct: number | null };

/** Company and contact data: search, people at a company, reveals, and buying signals. */
export interface DataProvider {
  findCompanies(f: CompanyFilters, o: CallOpts): Promise<Metered<CompanyHit[]>>;
  findContacts(companyRef: string, o: CallOpts): Promise<Metered<ContactHit[]>>;
  enrichContact(contactRef: string, o: CallOpts): Promise<Metered<LiveEnriched | null>>;
  enrichCompany(companyRef: string, o: CallOpts): Promise<Metered<CompanyHit | null>>;
  getSignals(companyRef: string, o: CallOpts): Promise<Metered<Signal[]>>;
  /** Checks the key and reads the credit balance and rate-limit use. */
  sync(o: CallOpts): Promise<Sync>;
}
