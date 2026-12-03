import "server-only";
import type { Queryable } from "@/shared/db/client";
import { isOptedOut } from "@/modules/privacy";
import { invoke } from "./call";
import { findStored, storeRecord } from "./store";
import { getAdapter } from "./catalog";
import { recordLookup } from "./ledger";
import type { CalendarEventInput, OutreachActivity, ProspectInput, Signal } from "./ports";
import type { Company } from "./models";
import { hitOf, normaliseCompanies } from "./models";
import { linkExternal } from "./webhooks";
import * as Prospects from "./prospects";
import type { CompanyHit } from "./contract";

/**
 * The integrations module's public face. Feature code imports from here only; it never touches an adapter, the
 * registry, tokens or the job runtime. Every function takes the caller's business transaction, routes by the
 * business's settings, and returns our own data: never a provider name, key or token.
 */

export { eraseSubjects } from "./store";
export { receiveWebhook, linkExternal, setupWebhook, setWebhookSecret, type WebhookResult } from "./webhooks";
export { ProviderUnavailable } from "./contract";
export { usageForTenant } from "./ledger";

/** The person asked not to be contacted (the shared opt-out list). Nothing was sent to any provider. */
export class OptedOut extends Error {
  constructor() { super("This person has asked not to be contacted."); this.name = "OptedOut"; }
}

/** The provider and id that hold one of our records, from the links written when it was pushed. */
async function refFor(q: Queryable, entity: "lead" | "call", ourId: string | null, externalId?: string) {
  const r = (await q.query<{ provider_key: string; external_id: string }>(`select provider_key, external_id from integrations.external_refs
    where entity = $1 and ($2::uuid is null or our_id = $2) and ($3::text is null or external_id = $3) order by created_at desc limit 1`, [entity, ourId, externalId ?? null])).rows[0];
  if (!r) throw new Error(entity === "lead" ? "That lead hasn't been added to a sequence yet" : "Unknown call");
  return r;
}

export const data = {
  findCompanies: Prospects.findCompanies,
  findContacts: Prospects.findContacts,
  enrichContact: Prospects.enrichContact,

  /** Full company details. Our store first; a provider when it's missing; the stored copy of any age if providers are down. */
  async enrichCompany(q: Queryable, companyRef: string): Promise<CompanyHit | null> {
    const fresh = (await findStored(q, "company", companyRef, 30)) as Company | null;
    if (fresh) return hitOf(fresh);
    const r = await invoke(q, "data", "enrichCompany", [companyRef], {
      payload: { companyRef }, bill: (x, cents) => ({ credits: 0, costCents: x.units * cents }),
      fallback: async () => { const s = (await findStored(q, "company", companyRef, null)) as Company | null; return s ? { value: hitOf(s), units: 0 } : null; },
    });
    const cost = r.value.units * (getAdapter(r.providerKey)?.creditCents ?? 0);
    if (r.servedFrom === "provider" && cost > 0) await recordLookup(q, { operation: "enrichCompany", subjectRef: companyRef, providerKey: r.providerKey, servedFrom: "provider", costCents: cost, creditsCharged: 0 });
    if (r.servedFrom === "provider" && r.value.value) {
      const c = normaliseCompanies([r.value.value], r.providerKey.toLowerCase())[0];
      if (c) { await storeRecord(q, "company", c); return hitOf(c); }
      return null;
    }
    return r.value.value;
  },

  async getSignals(q: Queryable, companyRef: string): Promise<Signal[]> {
    return (await invoke(q, "data", "getSignals", [companyRef], { payload: { companyRef }, fallback: async () => ({ value: [], units: 0 }) })).value.value;
  },
};

export const outreach = {
  /** Adds the person to the business's email sequencer and links them to the lead. Refuses anyone on the opt-out list. */
  async upsertProspect(q: Queryable, p: { leadId: string; prospect: ProspectInput }): Promise<void> {
    if (await isOptedOut(q, { email: p.prospect.email })) throw new OptedOut();
    const r = await invoke(q, "outreach", "upsertProspect", [p.prospect], { payload: { leadId: p.leadId } });
    await linkExternal(q, { providerKey: r.providerKey, externalId: r.value.externalId, entity: "lead", ourId: p.leadId });
  },
  async addToSequence(q: Queryable, p: { leadId: string; sequenceId: string }): Promise<void> {
    const ref = await refFor(q, "lead", p.leadId);
    await invoke(q, "outreach", "addToSequence", [ref.external_id, p.sequenceId], { only: ref.provider_key, payload: { leadId: p.leadId } });
  },
  async pauseProspect(q: Queryable, p: { leadId: string }): Promise<void> {
    const ref = await refFor(q, "lead", p.leadId);
    await invoke(q, "outreach", "pauseProspect", [ref.external_id], { only: ref.provider_key, payload: { leadId: p.leadId } });
  },
  async getActivity(q: Queryable, p: { leadId: string; since: string }): Promise<OutreachActivity[]> {
    const ref = await refFor(q, "lead", p.leadId);
    return (await invoke(q, "outreach", "getActivity", [ref.external_id, p.since], { only: ref.provider_key, payload: { leadId: p.leadId } })).value;
  },
};

export const calling = {
  /** Starts a call. Refuses numbers on the opt-out list. The call id is ours to keep; webhooks find the lead through it. */
  async startCall(q: Queryable, p: { leadId: string; to: string; from: string; record: boolean }): Promise<{ callId: string }> {
    if (await isOptedOut(q, { phone: p.to })) throw new OptedOut();
    const r = await invoke(q, "calling", "startCall", [{ to: p.to, from: p.from, record: p.record }], { payload: { leadId: p.leadId } });
    await linkExternal(q, { providerKey: r.providerKey, externalId: r.value.callId, entity: "call", ourId: p.leadId });
    return { callId: r.value.callId };
  },
  async endCall(q: Queryable, p: { callId: string }): Promise<void> {
    const ref = await refFor(q, "call", null, p.callId);
    await invoke(q, "calling", "endCall", [ref.external_id], { only: ref.provider_key });
  },
  async getRecording(q: Queryable, p: { callId: string }) {
    const ref = await refFor(q, "call", null, p.callId);
    return (await invoke(q, "calling", "getRecording", [ref.external_id], { only: ref.provider_key })).value;
  },
  async getTranscript(q: Queryable, p: { callId: string }) {
    const ref = await refFor(q, "call", null, p.callId);
    return (await invoke(q, "calling", "getTranscript", [ref.external_id], { only: ref.provider_key })).value;
  },
  async sendText(q: Queryable, p: { to: string; from: string; body: string }): Promise<{ messageId: string }> {
    if (await isOptedOut(q, { phone: p.to })) throw new OptedOut();
    return (await invoke(q, "calling", "sendText", [{ to: p.to, from: p.from, body: p.body.slice(0, 1600) }])).value;
  },
};

export const calendar = {
  async listAvailability(q: Queryable, p: { from: string; to: string; durationMin: number }) {
    return (await invoke(q, "calendar", "listAvailability", [p])).value;
  },
  async createEvent(q: Queryable, e: CalendarEventInput): Promise<{ eventId: string }> {
    return (await invoke(q, "calendar", "createEvent", [e])).value;
  },
  async updateEvent(q: Queryable, eventId: string, e: Partial<CalendarEventInput>): Promise<void> {
    await invoke(q, "calendar", "updateEvent", [eventId, e]);
  },
};

export { saveConnection, listConnections, disconnect, type ConnectionSummary } from "./connections";
