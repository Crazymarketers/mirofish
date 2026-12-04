import "server-only";
import type { Queryable } from "@/shared/db/client";
import { isOptedOut, isOptedOutHashed } from "@/modules/privacy";
import { invoke } from "./call";
import { findStored, storeRecord } from "./store";
import { termsFor } from "./terms";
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

/** Company details with their dates, never their source's name. */
export type DatedCompany = CompanyHit & { retrievedAt: string; lastVerifiedAt: string | null };
const dated = (c: Company): DatedCompany => ({ ...hitOf(c), retrievedAt: c.retrievedAt, lastVerifiedAt: c.lastVerifiedAt });

/** The provider and id that hold one of our records, from the links written when it was pushed. */
async function refFor(q: Queryable, entity: "lead" | "call", ourId: string | null, externalId?: string) {
  const r = (await q.query<{ provider_key: string; external_id: string; subject_hashes: string[] }>(`select provider_key, external_id, subject_hashes from integrations.external_refs
    where entity = $1 and ($2::uuid is null or our_id = $2) and ($3::text is null or external_id = $3) order by created_at desc limit 1`, [entity, ourId, externalId ?? null])).rows[0];
  if (!r) throw new Error(entity === "lead" ? "That lead hasn't been added to a sequence yet" : "Unknown call");
  return r;
}

export const data = {
  findCompanies: Prospects.findCompanies,
  findContacts: Prospects.findContacts,
  enrichContact: Prospects.enrichContact,
  revealPhone: Prospects.revealPhone,
  phoneStatus: Prospects.phoneStatus,

  /**
   * Full company details, with when they were retrieved and last verified. Our store first (within the source's terms);
   * a provider when it's missing or old; the stored copy of any age, with its real dates, if providers are down.
   */
  async enrichCompany(q: Queryable, companyRef: string): Promise<DatedCompany | null> {
    const stored = (await findStored(q, "company", companyRef, null)) as Company | null;
    // A record saved from a search may lack the details a company lookup adds (head count, city): only a full one is reused.
    const full = !!stored && (stored.staff > 0 || !!stored.city);
    if (stored && full && +new Date(stored.retrievedAt) > Date.now() - termsFor(stored.source).companyReuseDays * 86400000) return dated(stored);
    // Details the first provider left out (head count, city, founded year) are filled by another provider on the route
    // that offers it, found by the company's website or name. The record keeps its own source and dates.
    const withExtras = async (c: Company): Promise<Company> => {
      if (!Prospects.thinCompany(c)) return c;
      const merged = { ...c, ...(await Prospects.fillCompany(q, hitOf(c), { name: c.name, domain: c.website ?? stored?.website ?? null })) };
      if (merged.staff !== c.staff || merged.city !== c.city || merged.founded !== c.founded || merged.website !== c.website) await storeRecord(q, "company", merged);
      return merged;
    };
    const r = await invoke(q, "data", "enrichCompany", [companyRef], {
      payload: { companyRef }, bill: (x, cents) => ({ credits: 0, costCents: x.units * cents }),
      fallback: async () => (stored ? { value: dated(stored), units: 0 } : null),
    });
    const cost = r.value.units * (getAdapter(r.providerKey)?.creditCents ?? 0);
    if (r.servedFrom === "provider" && cost > 0) await recordLookup(q, { operation: "enrichCompany", subjectRef: companyRef, providerKey: r.providerKey, servedFrom: "provider", costCents: cost, creditsCharged: 0 });
    if (r.servedFrom === "provider" && r.value.value) {
      const c = normaliseCompanies([r.value.value], r.providerKey.toLowerCase())[0];
      if (c) { await storeRecord(q, "company", c); return dated(await withExtras(c)); }
      return null;
    }
    const v = r.value.value;
    if (!v) return null;
    if (r.servedFrom === "store") return stored ? dated(await withExtras(stored)) : (v as DatedCompany);
    const now = new Date().toISOString();
    return { ...v, retrievedAt: now, lastVerifiedAt: now };
  },

  /** News, social posts or search trends for a later research workspace. Never names the source; costs the business nothing. */
  research: Prospects.research,

  /** A company's buying signals. Every provider call that costs us credits goes in the lookup ledger (no business credits). */
  async getSignals(q: Queryable, companyRef: string): Promise<Signal[]> {
    const r = await invoke(q, "data", "getSignals", [companyRef], { payload: { companyRef }, bill: (x, cents) => ({ credits: 0, costCents: x.units * cents }),
      fallback: async () => ({ value: [], units: 0 }) });
    const cost = r.value.units * (getAdapter(r.providerKey)?.creditCents ?? 0);
    if (r.servedFrom === "provider" && cost > 0) await recordLookup(q, { operation: "signals", subjectRef: companyRef, providerKey: r.providerKey, servedFrom: "provider", costCents: cost, creditsCharged: 0 });
    return r.value.value;
  },
};

export const outreach = {
  /** Adds the person to the business's email sequencer and links them to the lead. Refuses anyone on the opt-out list. */
  async upsertProspect(q: Queryable, p: { leadId: string; prospect: ProspectInput }): Promise<void> {
    if (await isOptedOut(q, { email: p.prospect.email })) throw new OptedOut();
    const r = await invoke(q, "outreach", "upsertProspect", [p.prospect], { payload: { leadId: p.leadId } });
    await linkExternal(q, { providerKey: r.providerKey, externalId: r.value.externalId, entity: "lead", ourId: p.leadId, subject: { email: p.prospect.email } });
  },
  /** Starts the emails. Checks the opt-out list again: the person may have opted out since they were pushed. */
  async addToSequence(q: Queryable, p: { leadId: string; sequenceId: string }): Promise<void> {
    const ref = await refFor(q, "lead", p.leadId);
    if (await isOptedOutHashed(q, ref.subject_hashes)) throw new OptedOut();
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
    await linkExternal(q, { providerKey: r.providerKey, externalId: r.value.callId, entity: "call", ourId: p.leadId, subject: { phone: p.to } });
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
