import { createHash } from "node:crypto";
import type { OutreachActivity, OutreachProvider } from "../ports";
import { z } from "zod";
import { hmacSha256Verify } from "@/shared/security/webhook-signature";
import type { NormalizedWebhook, WebhookSpec } from "../catalog";

/** Email sequences on fictional in-memory state. Ids are stable per email so tests and demos are repeatable. */
const prospects = new Map<string, { sequences: Set<string>; paused: boolean; activity: OutreachActivity[] }>();
const idFor = (email: string) => "mo-" + createHash("sha256").update(email.trim().toLowerCase()).digest("hex").slice(0, 16);

export const mockOutreach: OutreachProvider = {
  async upsertProspect(p) {
    const externalId = idFor(p.email);
    if (!prospects.has(externalId)) prospects.set(externalId, { sequences: new Set(), paused: false, activity: [] });
    return { externalId };
  },
  async addToSequence(externalId, sequenceId) {
    const p = prospects.get(externalId);
    if (!p) throw new Error("Unknown prospect");
    p.sequences.add(sequenceId);
    p.activity.push({ at: new Date().toISOString(), kind: "sent" });
  },
  async pauseProspect(externalId) {
    const p = prospects.get(externalId);
    if (p) p.paused = true;
  },
  async getActivity(externalId, since) {
    return (prospects.get(externalId)?.activity ?? []).filter((a) => a.at >= since);
  },
};

// ---------- Webhooks (the mock providers' format; used by tests and demos) ----------

const MockEvent = z.object({
  id: z.string().min(1).max(200), type: z.string().max(40), externalId: z.string().min(1).max(200), at: z.string().max(40),
  threadId: z.string().max(200).optional(), email: z.string().max(320).optional(), phone: z.string().max(40).optional(), channel: z.enum(["email", "sms", "call"]).optional(),
  durationSec: z.number().int().min(0).max(86_400).optional(), outcome: z.string().max(40).optional(),
});
const KINDS = ["call.completed", "email.replied", "prospect.unsubscribed"] as const;

/** Signed as hex HMAC-SHA256 of "<x-mock-timestamp>.<body>" in x-mock-signature. */
export const mockWebhook: WebhookSpec = {
  verify: (raw, headers, secret) => hmacSha256Verify(raw, headers.get("x-mock-signature"), secret, headers.get("x-mock-timestamp")),
  parse(raw): NormalizedWebhook[] {
    const body = z.object({ events: z.array(MockEvent).min(1).max(100) }).parse(JSON.parse(raw));
    return body.events.map((e) => ({
      eventId: e.id, externalId: e.externalId, at: e.at,
      kind: (KINDS as readonly string[]).includes(e.type) ? (e.type as NormalizedWebhook["kind"]) : "other",
      detail: { threadId: e.threadId, email: e.email, phone: e.phone, channel: e.channel, durationSec: e.durationSec, outcome: e.outcome },
    }));
  },
};
