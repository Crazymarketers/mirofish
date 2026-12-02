/**
 * The one contract every provider adapter implements. The rest of MiroFish calls these functions and never
 * a provider SDK directly, so providers can be swapped by routing without touching features.
 * Phase 1 uses health(); Phase 3 adds the prospect functions (findCompanies, findContacts, enrichContact).
 */
export type ProviderHealth = {
  key: string;
  calls: string;            // "41,200" or "6,400 min", for the period
  errorRatePct: number;     // share of calls that failed
  latencyMs: number;
  rateLimitPct: number;     // share of the rate limit in use
  balance: { label: string; amount: number | null; lowBelow: number | null };
  lastSync: string;         // human, e.g. "2 min ago"
  errors24h: number;
  recentErrors: { at: string; error: string; business: string; count: number; action: string }[];
};

export interface ProviderAdapter {
  key: string;
  health(): Promise<ProviderHealth>;
}

/** Marks data that is mocked until a real integration is live (design rule: label it "demo"). */
export const DEMO = true;
