import "server-only";
import type { Queryable } from "@/shared/db/client";
import { withSystem } from "@/shared/db/tenant";
import { audit } from "@/shared/security/audit";
import { decryptConnection, decryptVault, encryptConnection, encryptVault, hashToken, newToken } from "@/shared/security/crypto";
import { publish } from "@/shared/events/outbox";
import { assertCan, type Actor } from "@/modules/identity/permissions";
import { hashSubject, recordOptOut } from "@/modules/privacy";
import { getAdapter, type NormalizedWebhook } from "./catalog";
import { asPlatform } from "./runtime";
import { userWebhookTarget } from "./user-connections";
import { userWebhookHandler } from "./user-webhooks";

/**
 * Provider webhooks. One endpoint per provider: /api/webhooks/<provider> for our own (platform) accounts and
 * /api/webhooks/<provider>/<address> for an account a business connected. The signature is checked on the raw body
 * before anything is parsed; each provider event is claimed once (a repeat gets 200 "duplicate"); events are matched to
 * our records through external_refs inside the business's own context and published internally. Nothing from the
 * body is echoed back or logged.
 */

export const MAX_BODY = 1_000_000;
export type WebhookResult = { status: 200 | 400 | 401 | 404 | 413; outcome?: "published" | "ignored" | "duplicate" | "processed" | "validated";
  /** Headers to send back (a provider's address check, e.g. RingCentral's Validation-Token). Never anything from the body. */
  headers?: Record<string, string> };


const platformRef = (providerKey: string) => `vault://webhook/${providerKey}`;
const webhookAad = (tenantId: string, providerKey: string) => `${tenantId}:${providerKey}:webhook`;

/** Super admin: the signing secret for a provider's platform-level webhooks. Stored only encrypted; audited. */
export async function setWebhookSecret(q: Queryable, actor: Actor, providerKey: string, secret: string): Promise<void> {
  assertCan(actor, "integrations.manage");
  if (!getAdapter(providerKey)?.webhook) throw new Error("That provider has no webhooks");
  if (secret.length < 16 || secret.length > 500) throw new Error("A signing secret is 16 to 500 characters");
  await q.query("delete from integrations.vault_secrets where ref = $1", [platformRef(providerKey)]);
  await q.query("insert into integrations.vault_secrets(ref, ciphertext) values ($1, $2)", [platformRef(providerKey), encryptVault(secret)]);
  await audit(q, { action: "integration.webhook_secret_set", targetType: "provider", targetId: providerKey, metadata: { last4: secret.slice(-4) } });
}

/**
 * Owner: gives the business's connected account its own webhook address and signing secret, to register with the
 * provider. Both are shown once; only a hash of the address and the encrypted secret are kept.
 */
export async function setupWebhook(q: Queryable, actor: Actor, providerKey: string, providedSecret?: string): Promise<{ path: string; secret: string }> {
  assertCan(actor, "integrations.connect", { tenantId: actor.tenantId });
  const def = getAdapter(providerKey);
  if (!def?.webhook || def.ownership !== "tenant") throw new Error("That provider has no webhooks for a business's own account");
  const token = newToken();
  const secret = providedSecret ?? newToken();
  const r = await q.query<{ id: string }>(`update integrations.tenant_connections set webhook_token_hash = $2, webhook_secret_ct = $3
    where provider_key = $1 and status = 'active' returning id`, [providerKey, hashToken(token), encryptConnection(secret, webhookAad(actor.tenantId!, providerKey))]);
  if (!r.rows[0]) throw new Error("Connect the account first");
  await audit(q, { action: "integration.webhook_set_up", targetType: "connection", targetId: r.rows[0].id, metadata: { providerKey } });
  return { path: `/api/webhooks/${providerKey}/${token}`, secret };
}

/**
 * Records which of our records a provider id stands for, so its webhooks can find it. In the business's transaction.
 * `subject` is the person it's about: only their privacy fingerprints are kept, so erasure removes the link and later
 * sends can check the opt-out list.
 */
export async function linkExternal(q: Queryable, r: { providerKey: string; externalId: string; entity: "lead" | "call" | "event"; ourId: string;
  subject?: { email?: string | null; phone?: string | null } }): Promise<void> {
  const hashes = [r.subject?.email ? hashSubject("email", r.subject.email) : null, r.subject?.phone ? hashSubject("phone", r.subject.phone) : null].filter((h): h is string => !!h);
  await q.query(`insert into integrations.external_refs(tenant_id, provider_key, external_id, entity, our_id, subject_hashes) values (app.current_tenant(), $1, $2, $3, $4, $5)
    on conflict (tenant_id, provider_key, external_id) do update set entity = excluded.entity, our_id = excluded.our_id, subject_hashes = excluded.subject_hashes`,
    [r.providerKey, r.externalId.slice(0, 200), r.entity, r.ourId, hashes]);
}

const refused = (providerKey: string, why: string): WebhookResult => {
  console.warn(JSON.stringify({ level: "warn", msg: "webhook refused", provider: providerKey.slice(0, 60), why }));
  return { status: 401 };
};

/**
 * Runs as the business: looks the event up in that business's links only, claims it once, then publishes. `shared` is set
 * when several businesses hold the same provider record on our own account: a reply or call result can't be told apart
 * then, so it is only recorded, while an unsubscribe still reaches every one of them.
 */
async function processEvent(q: Queryable, providerKey: string, tenantId: string, e: NormalizedWebhook, claimKey = e.eventId, shared = false): Promise<"published" | "ignored" | "duplicate"> {
  const ref = (await q.query<{ entity: string; our_id: string }>("select entity, our_id from integrations.external_refs where provider_key = $1 and external_id = $2",
    [providerKey, e.externalId])).rows[0];
  const leadId = ref?.entity === "lead" ? ref.our_id : null;
  const callId = ref?.entity === "call" ? ref.our_id : null;
  // An unsubscribe is honoured even for someone we can't match: the opt-out list is what keeps them from being contacted.
  const publishable = e.kind === "prospect.unsubscribed" || (!shared && ((e.kind === "email.replied" && leadId) || (e.kind === "call.completed" && callId)));
  const outcome = publishable ? "published" : "ignored";
  const claimed = (await q.query<{ ok: boolean }>("select integrations.claim_webhook($1, $2, $3, $4, $5) ok", [providerKey, claimKey, tenantId, e.kind, outcome])).rows[0].ok;
  if (!claimed) return "duplicate";
  if (!publishable) return "ignored";
  if (e.kind === "email.replied") await publish(q, { type: "email.replied", payload: { leadId: leadId!, threadId: (e.detail.threadId ?? e.eventId).slice(0, 200) } });
  if (e.kind === "call.completed")
    await publish(q, { type: "call.completed", payload: { leadId: callId!, callId: e.externalId, durationSec: e.detail.durationSec ?? 0, outcome: (e.detail.outcome ?? "unknown").slice(0, 40) } });
  if (e.kind === "prospect.unsubscribed") {
    if (e.detail.email || e.detail.phone)
      await recordOptOut(q, { email: e.detail.email, phone: e.detail.phone, note: e.detail.channel === "email" || !e.detail.channel ? "Unsubscribed via an email sequence" : `Opted out by ${e.detail.channel}` });
    await publish(q, { type: "prospect.unsubscribed", payload: { leadId, channel: e.detail.channel ?? "email" } });
  }
  return "published";
}

export async function receiveWebhook(input: { providerKey: string; connectionToken?: string; raw: string; headers: Headers }): Promise<WebhookResult> {
  const { providerKey, raw, headers } = input;
  const def = getAdapter(providerKey);
  if (!def?.webhook) return { status: 404 };
  if (raw.length > MAX_BODY) return { status: 413 };
  const spec = def.webhook;

  // A person's own account: the address names the connection; the provider's own handler takes the verified events.
  if (input.connectionToken && def.ownership === "user") {
    const t = await userWebhookTarget(providerKey, input.connectionToken);
    if (!t) return { status: 404 };
    const echo = spec.handshake?.(headers);
    if (echo) return { status: 200, outcome: "validated", headers: echo };
    if (!spec.verify(raw, headers, t.secret)) return refused(providerKey, "bad verification token");
    const h = userWebhookHandler(providerKey);
    if (!h) return { status: 404 };
    try { return { status: 200, outcome: await h(t, raw) }; }
    catch (e) { if (e instanceof SyntaxError || (e as Error).name === "ZodError" || /Not a telephony event/.test((e as Error).message)) return { status: 400 }; throw e; }
  }

  // Whose secret signs this address.
  let tenantId: string | null = null;
  let secret: string | null;
  if (input.connectionToken) {
    if (def.ownership !== "tenant") return { status: 404 };
    const c = await asPlatform(async (q) => (await q.query<{ tenant_id: string; webhook_secret_ct: string | null; status: string }>(
      "select tenant_id, webhook_secret_ct, status from integrations.tenant_connections where webhook_token_hash = $1 and provider_key = $2",
      [hashToken(input.connectionToken!), providerKey])).rows[0]);
    if (!c || c.status !== "active" || !c.webhook_secret_ct) return { status: 404 };
    tenantId = c.tenant_id;
    secret = decryptConnection(c.webhook_secret_ct, webhookAad(c.tenant_id, providerKey));
  } else {
    const ct = await asPlatform(async (q) => (await q.query<{ ciphertext: string }>("select ciphertext from integrations.vault_secrets where ref = $1", [platformRef(providerKey)])).rows[0]?.ciphertext);
    if (!ct) return refused(providerKey, "no signing secret set");
    secret = decryptVault(ct);
  }
  if (!spec.verify(raw, headers, secret)) return refused(providerKey, "bad signature");

  let events: NormalizedWebhook[];
  try { events = spec.parse(raw); } catch { return { status: 400 }; }

  const outcomes: string[] = [];
  for (const e of events) {
    if (tenantId) { outcomes.push(await withSystem(tenantId, (q) => processEvent(q, providerKey, tenantId!, e))); continue; }
    // Our own account serves many businesses, and several may hold the same provider record: each is told separately,
    // with its own claim, so one business's event never lands in another's records.
    const tenants = await asPlatform(async (q) => (await q.query<{ tenant_id: string }>("select distinct tenant_id from integrations.external_refs where provider_key = $1 and external_id = $2",
      [providerKey, e.externalId])).rows.map((r) => r.tenant_id));
    if (!tenants.length) {
      const ok = await asPlatform(async (q) => (await q.query<{ ok: boolean }>("select integrations.claim_webhook($1, $2, null, $3, 'ignored') ok", [providerKey, e.eventId, e.kind])).rows[0].ok);
      outcomes.push(ok ? "ignored" : "duplicate");
      continue;
    }
    const each: string[] = [];
    for (const t of tenants) each.push(await withSystem(t, (q) => processEvent(q, providerKey, t, e, tenants.length > 1 ? `${e.eventId.slice(0, 160)}:${t}` : e.eventId, tenants.length > 1)));
    outcomes.push(each.includes("published") ? "published" : each.every((o) => o === "duplicate") ? "duplicate" : "ignored");
  }
  return { status: 200, outcome: (outcomes.length === 1 ? outcomes[0] : "processed") as WebhookResult["outcome"] };
}
