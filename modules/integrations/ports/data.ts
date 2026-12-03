import type { CompanyFilters, CompanyHit, ContactHit, SignalKind } from "../contract";
import type { CallOpts, Metered } from "./common";

export type { CompanyFilters, CompanyHit, ContactHit, SignalKind } from "../contract";

export type Signal = { kind: SignalKind; text: string; when: string };
export type LiveEnriched = {
  ref: string; email: string | null; phone: string | null; verified: boolean; name: string | null;
  /** Lookup hints for the next provider when this one has no email or phone. Never shown to anyone. */
  companyDomain?: string | null; linkedinUrl?: string | null;
};
/**
 * Who a person is, for providers that can't use another provider's id (the backup source looks people up by these).
 * Server-side only: built from the business's own contact and company rows, never from a page.
 */
export type ContactWho = { name?: string | null; companyName?: string | null; companyDomain?: string | null; linkedinUrl?: string | null; email?: string | null };
/** A phone reveal: the number now (dnc = on a do-not-call list), still on its way (finished by a queued poll), or nothing found. */
export type PhoneReveal = { phone: string; dnc: boolean } | { pending: string } | null;
/** A check on a pending phone reveal: still looking (ask again after retryAfterMs), the number, or nothing found. */
export type PhonePoll = { pending: true; retryAfterMs: number } | { phone: string; dnc: boolean } | null;
export type Sync = { balance: number | null; balanceLabel: string; rateLimitPct: number | null };

/** Company and contact data: search, people at a company, reveals, and buying signals. */
export interface DataProvider {
  findCompanies(f: CompanyFilters, o: CallOpts): Promise<Metered<CompanyHit[]>>;
  findContacts(companyRef: string, o: CallOpts): Promise<Metered<ContactHit[]>>;
  enrichContact(contactRef: string, o: CallOpts, who?: ContactWho): Promise<Metered<LiveEnriched | null>>;
  /** Phone numbers have their own price; providers without a separate phone reveal leave this out. */
  revealPhone?(contactRef: string, o: CallOpts, who?: ContactWho): Promise<Metered<PhoneReveal>>;
  /** Checks a pending phone reveal by the request id revealPhone gave. Units are the provider credits used when the number arrives. */
  pollPhone?(requestId: string, o: CallOpts): Promise<Metered<PhonePoll>>;
  enrichCompany(companyRef: string, o: CallOpts): Promise<Metered<CompanyHit | null>>;
  getSignals(companyRef: string, o: CallOpts): Promise<Metered<Signal[]>>;
  /** Checks the key and reads the credit balance and rate-limit use. */
  sync(o: CallOpts): Promise<Sync>;
}
