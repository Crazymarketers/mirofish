import "server-only";
import { SYSTEM_USER_ID, withPlatform } from "@/shared/db/tenant";
import { decryptVault } from "@/shared/security/crypto";
import { ProviderError } from "./errors";
import type { LegState, Limits, Port, PortImpl } from "./ports";
import { workingCiphertext } from "./registry";
import { APOLLO_CREDIT_CENTS, apolloAdapter, type Http } from "./adapters/apollo";
import { mockData } from "./adapters/mock-data";
import { mockOutreach, mockWebhook } from "./adapters/mock-outreach";
import { mockCalling } from "./adapters/mock-calling";
import { mockCalendar } from "./adapters/mock-calendar";
import { SALESHANDY_KEY, saleshandyAdapter, saleshandyWebhook } from "./adapters/saleshandy";
import { TELNYX_KEY, telnyxAdapter, telnyxWebhook } from "./adapters/telnyx";
import { RESEND_KEY, resendMailer, resendWebhook, type PlatformMailer } from "./adapters/resend";
import { MAIL_FLAG } from "@/shared/mail/mailer";

/**
 * The adapter registry. Each provider is one adapter that implements one or more contracts (ports). The rest of
 * the app never sees this file: it calls the integrations facade, which asks here which adapter serves a call.
 * Adding a provider = write its adapter and register it here. Nothing else changes.
 */

export type Deps = { apiKey: () => Promise<string>; http?: Http; sleep?: (ms: number) => Promise<void> };

export type WebhookKind = "call.completed" | "email.replied" | "prospect.unsubscribed" | "email.sent" | "email.opened" | "email.clicked" | "email.bounced"
  | "sequence.outcome_changed" | "sequence.finished"
  // Call control and texts on the platform's voice account (handled by telephony.ts, not published as they come).
  | "call.initiated" | "call.answered" | "call.hangup" | "call.speak_ended" | "call.recording_saved" | "call.transcribed" | "text.received" | "text.finalized"
  | "other";
/** A provider event in our own terms. `externalId` is the provider's id for the prospect or call. */
export type NormalizedWebhook = {
  eventId: string; kind: WebhookKind; externalId: string; at: string;
  detail: { threadId?: string; durationSec?: number; outcome?: string; email?: string; phone?: string; channel?: "email" | "sms" | "call"; step?: number;
    legId?: string; state?: LegState | null; hangupCause?: string; startedAt?: string; recordingId?: string; recordingUrl?: string; transcript?: string;
    from?: string; to?: string; text?: string; status?: string; direction?: "inbound" | "outbound" };
};
/** How a provider signs its webhooks and what its events mean. verify() runs on the raw body before anything is parsed. */
export type WebhookSpec = { verify(raw: string, headers: Headers, secret: string): boolean; parse(raw: string): NormalizedWebhook[] };
export type AdapterDef = {
  key: string;                       // matches integrations.providers.key
  /** The provider's name, shown only where a business connects its own account (Company settings) and in the console. */
  displayName?: string;
  version: string;
  /** Env flag that switches the live adapter on ("live"). null = always on (still needs a key or a connection). */
  flag: string | null;
  /** platform: our key in the vault. tenant: each business connects its own account (OAuth token per business). */
  ownership: "platform" | "tenant";
  /** A business-owned adapter whose provider also lets the super admin lend the platform's own account (key in the vault). */
  platformAccount?: boolean;
  ports: { [P in Port]?: (d: Deps) => PortImpl<P> };
  /** Operations the provider doesn't offer; routing skips this adapter for them. */
  unsupported?: string[];
  limits: Limits;
  /** What one of the provider's own credits costs us, in cents. */
  creditCents: number;
  /** Business-owned accounts: how to swap a refresh token for a new access token. */
  webhook?: WebhookSpec;
  oauth?: { refresh(refreshToken: string, signal: AbortSignal): Promise<{ accessToken: string; refreshToken?: string; expiresAt: Date }> };
  /**
   * Platform email (account, security and billing messages only). Deliberately not a port: routing only ever picks
   * adapters by port, so an adapter that only sends platform email can never be chosen for sales outreach.
   */
  mail?: (d: Deps) => PlatformMailer;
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

/** The platform email sender for a provider, or null when it isn't registered, doesn't send platform email, or is switched off. */
export function resolveMail(key: string): PlatformMailer | null {
  const def = defs.get(key);
  if (!def?.mail || !isSwitchedOn(def)) return null;
  const id = `${key}:mail`;
  if (!instances.has(id)) instances.set(id, def.mail({ apiKey: vaultKey(key), http }));
  return instances.get(id) as PlatformMailer;
}

/** An instance with no platform key, for calls that carry a business's own key (checking it before it's saved). */
export function unbound<P extends Port>(port: P, key: string): PortImpl<P> | null {
  const make = defs.get(key)?.ports[port];
  return make ? make({ apiKey: async () => { throw new ProviderError("auth", "No platform key here"); }, http }) : null;
}

export function supports(key: string, port: Port, op: string): boolean {
  const def = defs.get(key);
  return !!def?.ports[port] && !(def.unsupported ?? []).includes(op);
}

const MOCKS: { [P in Port]: PortImpl<P> } = { data: mockData, outreach: mockOutreach, calling: mockCalling, calendar: mockCalendar };
export const mockFor = <P extends Port>(port: P): PortImpl<P> => MOCKS[port];

// ---------- Registered providers ----------

/** Apollo's caps are 200/min for search and 1,000/min for enrichment; we stay well below the lower one. */
registerAdapter({
  key: "Apollo", version: "1.1.0", flag: "APOLLO_ADAPTER", ownership: "platform",
  ports: { data: (d) => apolloAdapter(d) }, unsupported: ["getSignals"],
  limits: { perMinute: 150, timeoutMs: 8000, maxAttempts: 3, breakerAfter: 5, coolDownMs: 60_000, budgetMs: 15_000 },
  creditCents: APOLLO_CREDIT_CENTS,
});
/**
 * Each business connects its own Saleshandy key (Company settings); the super admin may lend the platform account instead.
 * Saleshandy publishes no general rate limit (its enrichment API allows 30 a minute), so we stay well under a cautious cap
 * shared by every business. Imports are asynchronous, so a push gets a longer deadline.
 */
registerAdapter({
  key: SALESHANDY_KEY, displayName: "Saleshandy", version: "1.0.0", flag: "SALESHANDY_ADAPTER", ownership: "tenant", platformAccount: true,
  ports: { outreach: (d) => saleshandyAdapter(d) },
  limits: { perMinute: 120, timeoutMs: 12_000, maxAttempts: 3, breakerAfter: 5, coolDownMs: 60_000, budgetMs: 30_000 },
  creditCents: 0, webhook: saleshandyWebhook,
});
/**
 * Calling and texting on the platform's own voice account. Each business gets its own numbers, messaging profile and
 * browser phone logins on it; the business never sees the provider's name. Call control commands are small and
 * idempotent (each carries a command id), so a retry never dials twice.
 */
registerAdapter({
  key: TELNYX_KEY, version: "1.0.0", flag: "TELNYX_ADAPTER", ownership: "platform",
  ports: { calling: (d) => telnyxAdapter(d) }, unsupported: ["startCall", "endCall", "getRecording", "getTranscript"],
  limits: { perMinute: 600, timeoutMs: 10_000, maxAttempts: 3, breakerAfter: 8, coolDownMs: 60_000, budgetMs: 20_000 },
  creditCents: 0, webhook: telnyxWebhook,
});
/**
 * Platform email (invites, codes, resets, security notices, receipts) on the platform's own account. No ports: it
 * can't serve sales outreach. Resend's default cap is 2 requests a second; we stay under it.
 */
registerAdapter({
  key: RESEND_KEY, version: "1.0.0", flag: MAIL_FLAG, ownership: "platform",
  ports: {}, mail: (d) => resendMailer(d),
  limits: { perMinute: 100, timeoutMs: 10_000, maxAttempts: 3, breakerAfter: 5, coolDownMs: 60_000, budgetMs: 20_000 },
  creditCents: 0, webhook: resendWebhook,
});
registerAdapter({
  key: "mock", version: "1.0.0", flag: null, ownership: "platform",
  ports: { data: () => mockData, outreach: () => mockOutreach, calling: () => mockCalling, calendar: () => mockCalendar },
  limits: DEFAULT_LIMITS, creditCents: 0, webhook: mockWebhook,
});
