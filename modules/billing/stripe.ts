import "server-only";
import Stripe from "stripe";
import type { Queryable } from "@/shared/db/client";
import { withAnonymous, withSystem } from "@/shared/db/tenant";
import { getTenant } from "@/modules/identity/directory";
import { priceBook } from "@/modules/admin/console";
import { audit } from "@/shared/security/audit";
import { publish } from "@/shared/events/outbox";
import { appUrl } from "@/shared/config";
import * as A from "./accounts";
import * as Ledger from "./ledger";

/**
 * The one adapter for Stripe (test mode until go-live). The key comes from STRIPE_SECRET_KEY on the server
 * and never reaches a browser. With no key, billing says "not connected" and nothing is charged or faked.
 */

/** The parts of the Stripe client ProveAndLaunch uses, so tests can pass a stand-in. */
export type StripeLike = {
  customers: { create(p: Stripe.CustomerCreateParams): Promise<{ id: string }>; update(id: string, p: Stripe.CustomerUpdateParams): Promise<unknown> };
  checkout: { sessions: {
    create(p: Stripe.Checkout.SessionCreateParams): Promise<{ id: string; url: string | null }>;
    retrieve(id: string, p?: Stripe.Checkout.SessionRetrieveParams): Promise<Stripe.Checkout.Session>;
  } };
  setupIntents: { retrieve(id: string, p?: Stripe.SetupIntentRetrieveParams): Promise<Stripe.SetupIntent> };
  prices: { list(p: Stripe.PriceListParams): Promise<{ data: { id: string }[] }>; create(p: Stripe.PriceCreateParams): Promise<{ id: string }> };
  subscriptions: {
    create(p: Stripe.SubscriptionCreateParams): Promise<{ id: string }>;
    retrieve(id: string): Promise<Stripe.Subscription>;
    update(id: string, p: Stripe.SubscriptionUpdateParams): Promise<unknown>;
  };
};

let override: StripeLike | null | undefined;
let real: Stripe | null = null;
/** Tests only: use a stand-in client (or null for "not connected"). Pass undefined to go back to the real one. */
export function setStripeClient(c: StripeLike | null | undefined) { override = c; }

export function stripe(): StripeLike | null {
  if (override !== undefined) return override;
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) return null;
  // Live keys are refused until go-live (docs/integration-rulebook.md); this build is test mode only.
  if (!key.startsWith("sk_test_") && !key.startsWith("rk_test_")) throw new Error("STRIPE_SECRET_KEY must be a test-mode key (sk_test_…)");
  return (real ??= new Stripe(key, { maxNetworkRetries: 2, timeout: 15_000, appInfo: { name: "ProveAndLaunch" } })) as unknown as StripeLike;
}
export const stripeConnected = () => !!stripe();

async function customerFor(q: Queryable, s: StripeLike, tenantId: string, who: { business: string; email: string }): Promise<string> {
  const acct = await A.getAccount(q, tenantId);
  if (acct.stripeCustomerId) return acct.stripeCustomerId;
  const c = await s.customers.create({ name: who.business, email: who.email, metadata: { tenant_id: tenantId } });
  await A.updateAccount(q, tenantId, { stripeCustomerId: c.id });
  return c.id;
}

/** Card form on Stripe's page (setup mode): ProveAndLaunch never sees the number. */
export async function startCardCheckout(q: Queryable, tenantId: string, userId: string, who: { business: string; email: string }): Promise<string> {
  const s = stripe();
  if (!s) throw new NotConnected();
  const customer = await customerFor(q, s, tenantId, who);
  const session = await s.checkout.sessions.create({
    mode: "setup", customer, currency: "usd",
    success_url: `${appUrl()}/app/billing?checkout={CHECKOUT_SESSION_ID}`, cancel_url: `${appUrl()}/app/billing`,
    metadata: { tenant_id: tenantId, kind: "card" },
  });
  await A.recordCheckout(q, { id: session.id, tenantId, kind: "card", credits: null, amountCents: null, createdBy: userId });
  return session.url!;
}

export async function startCreditCheckout(q: Queryable, tenantId: string, userId: string, who: { business: string; email: string }, credits: number, amountCents: number): Promise<string> {
  const s = stripe();
  if (!s) throw new NotConnected();
  const customer = await customerFor(q, s, tenantId, who);
  const session = await s.checkout.sessions.create({
    mode: "payment", customer,
    line_items: [{ quantity: 1, price_data: { currency: "usd", unit_amount: amountCents, product_data: { name: `${credits.toLocaleString("en-US")} ProveAndLaunch credits` } } }],
    success_url: `${appUrl()}/app/billing/credits?checkout={CHECKOUT_SESSION_ID}`, cancel_url: `${appUrl()}/app/billing/credits`,
    metadata: { tenant_id: tenantId, kind: "credits", credits: String(credits) },
    payment_intent_data: { metadata: { tenant_id: tenantId, kind: "credits" } },
  });
  await A.recordCheckout(q, { id: session.id, tenantId, kind: "credits", credits, amountCents, createdBy: userId });
  return session.url!;
}

export class NotConnected extends Error { constructor() { super("Payments aren’t connected yet"); } }

export type Fulfilled = { kind: "credits"; credits: number; fresh: boolean } | { kind: "card"; last4: string; fresh: boolean } | null;

/**
 * Applies a finished Checkout Session once, whether the return page or the webhook reports it first.
 * Trusts only what Stripe returns for the session id, and only for the business that started it.
 */
export async function fulfillCheckout(q: Queryable, tenantId: string, sessionId: string): Promise<Fulfilled> {
  const s = stripe();
  if (!s) throw new NotConnected();
  const local = await A.getCheckout(q, sessionId);
  if (!local || local.tenant_id !== tenantId) return null;
  const cs = await s.checkout.sessions.retrieve(sessionId);
  if (cs.metadata?.tenant_id !== tenantId) return null;

  if (local.kind === "credits") {
    if (cs.payment_status !== "paid" || cs.amount_total !== local.amount_cents) return null;
    const fresh = await A.markCheckoutFulfilled(q, sessionId);
    if (fresh) {
      await Ledger.addPurchase(q, { tenantId, credits: local.credits!, ref: sessionId, reason: "Credits bought", actorUserId: null });
      await audit(q, { action: "credits.purchased", targetType: "checkout", targetId: sessionId,
        metadata: { field: "Credits", before: "—", after: `+${local.credits}`, label: `Bought ${local.credits!.toLocaleString("en-US")} credits` } });
      await publish(q, { type: "credits.purchased", tenantId, payload: { businessId: tenantId, credits: local.credits!, amountCents: local.amount_cents ?? 0 } });
    }
    return { kind: "credits", credits: local.credits!, fresh };
  }

  if (cs.status !== "complete" || !cs.setup_intent) return null;
  const si = await s.setupIntents.retrieve(typeof cs.setup_intent === "string" ? cs.setup_intent : cs.setup_intent.id, { expand: ["payment_method"] });
  const pm = si.payment_method && typeof si.payment_method !== "string" ? si.payment_method : null;
  if (!pm?.card) return null;
  const fresh = await A.markCheckoutFulfilled(q, sessionId);
  if (fresh) {
    const customer = typeof cs.customer === "string" ? cs.customer : cs.customer?.id;
    if (customer) await s.customers.update(customer, { invoice_settings: { default_payment_method: pm.id } });
    await A.updateAccount(q, tenantId, { cardBrand: pm.card.brand, cardLast4: pm.card.last4 });
    await audit(q, { action: "billing.card_updated", targetType: "checkout", targetId: sessionId,
      metadata: { field: "Card", before: "—", after: `Ending ${pm.card.last4}`, label: "Card updated" } });
    await publish(q, { type: "billing.card_updated", tenantId, payload: { businessId: tenantId, last4: pm.card.last4 } });
    await syncSubscription(q, tenantId);
  }
  return { kind: "card", last4: pm.card.last4, fresh };
}

async function currentPlan(q: Queryable, tenantId: string) {
  const key = (await getTenant(q, tenantId))?.planKey;
  const p = (await priceBook(q)).plans.find((x) => x.key === key);
  return p ? { key: p.key, name: p.name, version: p.version, cents: Math.round(p.fee * 100) } : null;
}

/**
 * Keeps the monthly subscription on the business's current plan, once there's a card to charge.
 * A plan change starts with the next invoice (no proration), as the design says.
 */
export async function syncSubscription(q: Queryable, tenantId: string): Promise<void> {
  const s = stripe();
  if (!s) return;
  const acct = await A.getAccount(q, tenantId);
  const plan = await currentPlan(q, tenantId);
  if (!acct.stripeCustomerId || !acct.cardLast4 || !plan) return;
  const lookup = `proveandlaunch_${plan.key}_v${plan.version}_${plan.cents}`;
  const price = (await s.prices.list({ lookup_keys: [lookup], limit: 1 })).data[0]?.id
    ?? (await s.prices.create({ currency: "usd", unit_amount: plan.cents, recurring: { interval: "month" }, lookup_key: lookup, product_data: { name: `ProveAndLaunch ${plan.name}` } })).id;
  if (acct.subscriptionId) {
    const sub = await s.subscriptions.retrieve(acct.subscriptionId);
    const item = sub.items.data[0];
    if (item?.price.id === price) return;
    await s.subscriptions.update(acct.subscriptionId, { items: [{ id: item?.id, price }], proration_behavior: "none", metadata: { tenant_id: tenantId } });
    return;
  }
  const trialEnd = acct.trialEndsAt && acct.trialEndsAt.getTime() > Date.now() + 60_000 ? Math.floor(acct.trialEndsAt.getTime() / 1000) : undefined;
  const sub = await s.subscriptions.create({ customer: acct.stripeCustomerId, items: [{ price }], trial_end: trialEnd, metadata: { tenant_id: tenantId } });
  await A.updateAccount(q, tenantId, { subscriptionId: sub.id });
}

// ---------- Webhook ----------

/** Verifies the signature against STRIPE_WEBHOOK_SECRET. Throws on anything that isn't from Stripe. */
export async function verifyWebhook(body: string, signature: string | null): Promise<Stripe.Event> {
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!secret || !signature) throw new Error("Webhook signature missing or not configured");
  // The async check uses Web Crypto, which works on Node and on Cloudflare Workers.
  return Stripe.webhooks.constructEventAsync(body, signature, secret);
}

async function tenantOf(q: Queryable, obj: { metadata?: Stripe.Metadata | null; customer?: string | Stripe.Customer | Stripe.DeletedCustomer | null }): Promise<string | null> {
  const fromMeta = obj.metadata?.tenant_id;
  const customer = typeof obj.customer === "string" ? obj.customer : obj.customer?.id;
  const fromCustomer = customer ? (await q.query<{ t: string | null }>("select billing.tenant_for_customer($1) t", [customer])).rows[0].t : null;
  // When both are present they must agree; a session can't credit another business.
  if (fromMeta && fromCustomer && fromMeta !== fromCustomer) return null;
  return fromCustomer ?? (fromMeta && /^[0-9a-f-]{36}$/.test(fromMeta) ? fromMeta : null);
}

const INVOICE_STATUS: Record<string, string> = { draft: "draft", open: "open", paid: "paid", void: "void", uncollectible: "uncollectible" };

/** Handles one verified Stripe event, once. Returns what happened, for the route's log line. */
export async function handleStripeEvent(e: Stripe.Event): Promise<string> {
  const obj = e.data.object as unknown as { metadata?: Stripe.Metadata | null; customer?: string | null };
  const tenantId = await withAnonymous((q) => tenantOf(q, obj));
  if (!tenantId) return "ignored: no business";
  return withSystem(tenantId, async (q) => {
    if (!(await A.claimEvent(q, { id: e.id, tenantId, type: e.type }))) return "duplicate";
    switch (e.type) {
      case "checkout.session.completed":
      case "checkout.session.async_payment_succeeded": {
        const r = await fulfillCheckout(q, tenantId, e.data.object.id);
        return r ? `fulfilled ${r.kind}` : "not fulfilled";
      }
      case "invoice.finalized":
      case "invoice.paid":
      case "invoice.payment_failed":
      case "invoice.updated":
      case "invoice.voided": {
        const inv = e.data.object;
        const failed = e.type === "invoice.payment_failed";
        await A.upsertInvoice(q, {
          id: inv.id!, tenantId, number: inv.number ?? null, amountCents: inv.amount_due, currency: inv.currency,
          status: failed ? "declined" : INVOICE_STATUS[inv.status ?? "open"] ?? "open", issuedAt: new Date((inv.status_transitions?.finalized_at ?? inv.created) * 1000),
          hostedUrl: inv.hosted_invoice_url ?? null, pdfUrl: inv.invoice_pdf ?? null,
        });
        if (failed) {
          await A.updateAccount(q, tenantId, { paymentFailedAt: new Date(), failedAmountCents: inv.amount_due });
          await audit(q, { action: "billing.payment_failed", targetType: "invoice", targetId: inv.id!,
            metadata: { field: "Payment", before: "—", after: "Declined", label: `Payment of $${(inv.amount_due / 100).toFixed(2)} declined` } });
          await publish(q, { type: "billing.payment_failed", tenantId, payload: { businessId: tenantId, amountCents: inv.amount_due } });
        }
        if (e.type === "invoice.paid") await A.updateAccount(q, tenantId, { paymentFailedAt: null, failedAmountCents: null });
        return `invoice ${e.type.split(".")[1]}`;
      }
      case "customer.subscription.deleted":
        await A.updateAccount(q, tenantId, { subscriptionId: null });
        return "subscription ended";
      default:
        return "ignored: type";
    }
  });
}
