import "server-only";
import { SYSTEM_USER_ID, withPlatform } from "@/shared/db/tenant";
import { decryptVault } from "@/shared/security/crypto";
import { ProviderError } from "./errors";
import type { Limits, Port, PortImpl } from "./ports";
import { workingCiphertext } from "./registry";
import { APOLLO_CREDIT_CENTS, apolloAdapter, type Http } from "./adapters/apollo";
import { LUSHA_CREDIT_CENTS, lushaAdapter } from "./adapters/lusha";
import { TREG_CREDIT_CENTS, tregAdapter } from "./adapters/treg";
import { THEIRSTACK_CREDIT_CENTS, theirstackAdapter } from "./adapters/theirstack";
import { mockData } from "./adapters/mock-data";
import { mockOutreach, mockWebhook } from "./adapters/mock-outreach";
import { mockCalling } from "./adapters/mock-calling";
import { mockCalendar } from "./adapters/mock-calendar";

/**
 * The adapter registry. Each provider is one adapter that implements one or more contracts (ports). The rest of
 * the app never sees this file: it calls the integrations facade, which asks here which adapter serves a call.
 * Adding a provider = write its adapter and register it here. Nothing else changes.
 */

export type Deps = { apiKey: () => Promise<string>; http?: Http };

/** A provider event in our own terms. `externalId` is the provider's id for the prospect or call. */
export type NormalizedWebhook = {
  eventId: string; kind: "call.completed" | "email.replied" | "prospect.unsubscribed" | "other"; externalId: string; at: string;
  detail: { threadId?: string; durationSec?: number; outcome?: string; email?: string; phone?: string; channel?: "email" | "sms" | "call" };
};
/** How a provider signs its webhooks and what its events mean. verify() runs on the raw body before anything is parsed. */
export type WebhookSpec = { verify(raw: string, headers: Headers, secret: string): boolean; parse(raw: string): NormalizedWebhook[] };
export type AdapterDef = {
  key: string;                       // matches integrations.providers.key
  version: string;
  /** Env flag that switches the live adapter on ("live"). null = always on (still needs a key or a connection). */
  flag: string | null;
  /** platform: our key in the vault. tenant: each business connects its own account (OAuth token per business). */
  ownership: "platform" | "tenant";
  ports: { [P in Port]?: (d: Deps) => PortImpl<P> };
  /** Operations the provider doesn't offer; routing skips this adapter for them. */
  unsupported?: string[];
  limits: Limits;
  /** What one of the provider's own credits costs us, in cents. */
  creditCents: number;
  /** Business-owned accounts: how to swap a refresh token for a new access token. */
  webhook?: WebhookSpec;
  /**
   * Env var listing the only businesses (tenant ids, comma-separated) this provider may serve, for providers whose
   * terms or our own decision limit them to some businesses. Unset or empty = it serves no business at all.
   * Leave out for providers that may serve every business.
   */
  tenantsEnv?: string;
  oauth?: { refresh(refreshToken: string, signal: AbortSignal): Promise<{ accessToken: string; refreshToken?: string; expiresAt: Date }> };
};

export const DEFAULT_LIMITS: Limits = { perMinute: 60, timeoutMs: 8000, maxAttempts: 3, breakerAfter: 5, coolDownMs: 60_000, budgetMs: 15_000 };

const defs = new Map<string, AdapterDef>();
export function registerAdapter(def: AdapterDef): void {
  if (defs.has(def.key)) throw new Error(`Adapter ${def.key} is already registered`);
  defs.set(def.key, def);
}
export const getAdapter = (key: string) => defs.get(key) ?? null;
export const listAdapters = () => [...defs.values()];
/** For tests: drop an adapter registered by the test. */
export function unregisterAdapter(key: string) { defs.delete(key); instances.clear(); }

let http: Http | undefined;
const instances = new Map<string, unknown>();
/** Tests and recorded fixtures replace the network here. */
export function setCatalogHttp(h?: Http) { http = h; instances.clear(); }

/** The platform key, read from the vault per call and decrypted only in memory. */
const vaultKey = (key: string) => async () => {
  const c = await withPlatform({ userId: SYSTEM_USER_ID }, (q) => workingCiphertext(q, key));
  if (!c) throw new ProviderError("auth", "No key in the vault");
  return decryptVault(c);
};

export const isSwitchedOn = (def: AdapterDef) => def.flag === null || process.env[def.flag] === "live";

/** The live adapter for a provider and contract, or null when it isn't registered, doesn't offer the contract, or is switched off. */
export function resolve<P extends Port>(port: P, key: string): PortImpl<P> | null {
  const def = defs.get(key);
  const make = def?.ports[port];
  if (!def || !make || !isSwitchedOn(def)) return null;
  const id = `${key}:${port}`;
  if (!instances.has(id)) instances.set(id, make({ apiKey: vaultKey(key), http }));
  return instances.get(id) as PortImpl<P>;
}

/** Whether this provider may serve this business (see AdapterDef.tenantsEnv). */
export function servesTenant(key: string, tenantId: string | null): boolean {
  const def = defs.get(key);
  if (!def?.tenantsEnv) return true;
  if (!tenantId) return false;
  return (process.env[def.tenantsEnv] ?? "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean).includes(tenantId.toLowerCase());
}

export function supports(key: string, port: Port, op: string): boolean {
  const def = defs.get(key);
  return !!def?.ports[port] && !(def.unsupported ?? []).includes(op);
}

const MOCKS: { [P in Port]: PortImpl<P> } = { data: mockData, outreach: mockOutreach, calling: mockCalling, calendar: mockCalendar };
export const mockFor = <P extends Port>(port: P): PortImpl<P> => MOCKS[port];

// ---------- Registered providers ----------

/**
 * Apollo's caps (docs.apollo.io/reference/rate-limits, 2026-12-03) are per endpoint: search 200 a minute and 6,000 an hour,
 * enrichment 1,000 a minute. 90 a minute stays under the hourly search cap even when sustained (5,400 an hour); Apollo's
 * 429s with retry-after cover the rest.
 */
registerAdapter({
  key: "Apollo", version: "1.2.0", flag: "APOLLO_ADAPTER", ownership: "platform",
  ports: { data: (d) => apolloAdapter(d) }, unsupported: ["getSignals"],
  limits: { perMinute: 90, timeoutMs: 8000, maxAttempts: 3, breakerAfter: 5, coolDownMs: 60_000, budgetMs: 15_000 },
  creditCents: APOLLO_CREDIT_CENTS,
});
/**
 * Lusha: the backup for people's emails and phones (route "Apollo → Lusha"). Lusha's per-minute cap depends on the plan
 * and is reported in its headers; 40 a minute stays under the lowest plan we have seen. Off until LUSHA_ADAPTER=live.
 */
registerAdapter({
  key: "Lusha", version: "1.0.0", flag: "LUSHA_ADAPTER", ownership: "platform",
  ports: { data: (d) => lushaAdapter(d) }, unsupported: ["findCompanies", "findContacts", "enrichCompany", "getSignals"],
  limits: { perMinute: 40, timeoutMs: 8000, maxAttempts: 3, breakerAfter: 5, coolDownMs: 60_000, budgetMs: 15_000 },
  creditCents: LUSHA_CREDIT_CENTS,
});
/**
 * Treg: a marketplace that routes each question to the cheapest of many vendors. The last contact source (route
 * "Apollo → Lusha → treg"), the filler for company details Apollo leaves out, and research (news, social, trends).
 * A routed call can walk several vendors and async ones are polled by Treg for up to 60 s, so the timeout is longer;
 * an idempotency key makes the runtime's retry free. Off until TREG_ADAPTER=live. Key = a Treg team API key, on the console.
 */
registerAdapter({
  key: "treg", version: "1.0.0", flag: "TREG_ADAPTER", ownership: "platform",
  ports: { data: (d) => tregAdapter(d) }, unsupported: ["findCompanies", "findContacts", "enrichCompany", "getSignals"],
  limits: { perMinute: 60, timeoutMs: 20_000, maxAttempts: 2, breakerAfter: 5, coolDownMs: 60_000, budgetMs: 30_000 },
  creditCents: TREG_CREDIT_CENTS,
});
/**
 * TheirStack: buying signals (hiring for a role, technologies in use, new job postings) and signal searches (route "sig").
 * Paid accounts may make 4 calls a second; 120 a minute keeps well under that. Company searches can take several
 * seconds, so the timeout is longer than for contact data. Off until THEIRSTACK_ADAPTER=live, and then it serves only the
 * businesses in THEIRSTACK_TENANTS (decision 2026-12-03: the owner's own business until TheirStack waives its
 * "Data from TheirStack" credit line in writing; see terms.ts).
 */
registerAdapter({
  key: "TheirStack", version: "1.0.0", flag: "THEIRSTACK_ADAPTER", ownership: "platform", tenantsEnv: "THEIRSTACK_TENANTS",
  ports: { data: (d) => theirstackAdapter(d) }, unsupported: ["findContacts", "enrichContact", "revealPhone", "pollPhone"],
  limits: { perMinute: 120, timeoutMs: 12_000, maxAttempts: 3, breakerAfter: 5, coolDownMs: 60_000, budgetMs: 25_000 },
  creditCents: THEIRSTACK_CREDIT_CENTS,
});
registerAdapter({
  key: "mock", version: "1.0.0", flag: null, ownership: "platform",
  ports: { data: () => mockData, outreach: () => mockOutreach, calling: () => mockCalling, calendar: () => mockCalendar },
  limits: DEFAULT_LIMITS, creditCents: 0, webhook: mockWebhook,
});
