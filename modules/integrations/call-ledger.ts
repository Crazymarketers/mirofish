import "server-only";
import type { Queryable } from "@/shared/db/client";
import { publish } from "@/shared/events/outbox";
import { invoke } from "./call";
import { linkExternal } from "./webhooks";

/**
 * Where a provider's calls go once they're ours: the shared call record, lead timeline entry, AI summary and outcome tag.
 * These are provider-neutral and shared by every calling provider (Telnyx, RingCentral); the shared implementation is
 * calling.recordExternalCall / recordCallEvent / saveRecording / saveTranscript. A provider adapter only ever talks to
 * this interface, so it never writes call records of its own.
 *
 * Until the shared call record is merged, the default below keeps the lead link and publishes call.completed with the
 * duration, and holds back recordings and transcripts (nothing is stored that the shared ledger would need to own).
 */
export type CallLedger = {
  /** A click-to-call: places it on the route's provider and returns our call id (null before the shared ledger) and the provider's id. */
  startCall(q: Queryable, p: { leadId: string; to: string; from: string; providerKey: string }): Promise<{ callId: string | null; externalId: string }>;
  /** A call the provider told us about (dialled from their app, inbound, or our click-to-call's real session). Returns our reference, or null to skip it. */
  recordExternalCall(q: Queryable, p: { providerKey: string; externalId: string; direction: "inbound" | "outbound"; leadId: string | null; userId: string | null;
    startedAt: string; callId?: string; phone: string }): Promise<string | null>;
  recordCallEvent(q: Queryable, p: { providerKey: string; externalId: string; callRef: string; kind: "answered" | "completed"; at: string; durationSec?: number; hangupCause?: string }): Promise<void>;
  /** The recording stays with the provider; `providerRef` is fetched on playback with the rep's own token. */
  saveRecording(q: Queryable, p: { callRef: string; providerRef: string; consentSource: "played" | "provider_announcement" }): Promise<void>;
  saveTranscript(q: Queryable, p: { callRef: string; text: string; providerSummary?: string | null; nextSteps?: string[] }): Promise<void>;
};

const interim: CallLedger = {
  async startCall(q, p) {
    const r = await invoke(q, "calling", "startCall", [{ to: p.to, from: p.from, record: true }], { only: p.providerKey, payload: { leadId: p.leadId } });
    await linkExternal(q, { providerKey: r.providerKey, externalId: r.value.callId, entity: "call", ourId: p.leadId, subject: { phone: p.to } });
    return { callId: null, externalId: r.value.callId };
  },
  // Without the shared call record, a call is only kept when it belongs to a lead; its reference is the lead.
  async recordExternalCall(_q, p) { return p.leadId; },
  async recordCallEvent(q, p) {
    if (p.kind === "completed" && p.durationSec !== undefined)
      await publish(q, { type: "call.completed", payload: { leadId: p.callRef, callId: p.externalId.slice(0, 200), durationSec: p.durationSec, outcome: (p.hangupCause ?? "completed").slice(0, 40) } });
  },
  async saveRecording() { /* held until the shared call record stores recordings */ },
  async saveTranscript() { /* held until the shared call record stores transcripts */ },
};

let current: CallLedger = interim;
export const callLedger = (): CallLedger => current;
/** The shared call record plugs in here when merged; tests use it to watch what an adapter hands over. */
export function setCallLedger(l?: CallLedger) { current = l ?? interim; }
