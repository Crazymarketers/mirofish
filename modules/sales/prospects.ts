import "server-only";
import { z } from "zod";
import type { Actor } from "@/modules/identity/permissions";
import * as Data from "@/modules/integrations/prospects";
import type { CompanyFilters, CompanyHit } from "@/modules/integrations/prospects";
import * as Ledger from "@/modules/billing/ledger";
import { getAccount } from "@/modules/billing/accounts";
import { priceBook } from "@/modules/admin/console";
import { PAYMENT_GRACE_DAYS } from "@/modules/business/options";
import { publish } from "@/shared/events/outbox";
import { isOptedOut } from "@/modules/privacy/optouts";
import { Id, log, ok, read, refuse, run, type Ctx, type Meta, type Result } from "./common";
import * as R from "./repo";

/** Prospect contact details are re-checked after this long (cache-first). */
export const REFRESH_DAYS = 90;

export type CompanyRow = R.CompanyRow & { inList: boolean; isLead: boolean };

/** Search through the integrations contract, cache the companies for this business, and leave out opt-outs. */
export function searchCompanies(actor: Actor, filters: CompanyFilters): Promise<Result<CompanyRow[]>> {
  return run(actor, "sales.workspace", async (c) => {
    const hits = await Data.findCompanies(c.q, filters);
    const blocked = await R.suppressedValues(c.q, c.tenantId);
    const keep = hits.filter((h) => !h.website || !blocked.has(h.website.toLowerCase()));
    const rows = await R.upsertCompanies(c.q, c.tenantId, keep);
    const flags = await R.companyFlags(c.q, c.tenantId, rows.map((r) => r.id));
    return ok(rows.map((r) => ({ ...r, inList: flags.listed.has(r.id), isLead: flags.leads.has(r.id) })));
  });
}

export type CompanyDetail = { company: R.CompanyRow; people: R.ContactRow[] };

/** One company and its people. People are fetched once and reused until they're older than REFRESH_DAYS. */
export function companyDetail(actor: Actor, companyId: string, opts: { refresh?: boolean } = {}): Promise<Result<CompanyDetail | null>> {
  return run(actor, "sales.workspace", async (c) => {
    const id = Id("That company no longer exists.").safeParse(companyId);
    if (!id.success) return ok(null);
    const company = await R.getCompany(c.q, c.tenantId, id.data);
    if (!company) return ok(null);
    let people = await R.contactsFor(c.q, c.tenantId, company.id);
    const days = Math.min(REFRESH_DAYS, Data.contactReuseDays(company.source));
    const stale = opts.refresh || !company.peopleCheckedAt || company.peopleCheckedAt < new Date(Date.now() - days * 86400000);
    if (stale) {
      const hits = await Data.findContacts(c.q, company.ref);
      for (const h of hits) await R.upsertContact(c.q, c.tenantId, company.id, h);
      await R.markPeopleChecked(c.q, c.tenantId, company.id);
      people = await R.contactsFor(c.q, c.tenantId, company.id);
    }
    return ok({ company: R.publicCompany(company), people });
  });
}

/** Why spending is paused, or null: out of credits, or a payment overdue past the grace period. */
async function spendBlocked(c: Ctx, credits: number): Promise<string | null> {
  const acct = await getAccount(c.q, c.tenantId);
  if (acct.paymentFailedAt && acct.paymentFailedAt < new Date(Date.now() - PAYMENT_GRACE_DAYS * 86400000))
    return "A payment is overdue, so new lookups are paused. Ask your owner to update the card.";
  if ((await Ledger.balance(c.q, c.tenantId)) < credits) return "Your business is out of credits. Ask your owner to top up.";
  return null;
}
async function assertCanSpend(c: Ctx, credits: number) {
  const why = await spendBlocked(c, credits);
  if (why) refuse(why);
}
const lookupPrice = async (c: Ctx) => (await priceBook(c.q)).ops.find((o) => o.key === "lookup")?.credits ?? 1;

/**
 * What one reveal costs in credits, shown before the salesperson clicks, and why reveals are paused if they are.
 * The balance itself stays with the owner: salespeople don't see the wallet.
 */
export const revealCost = (actor: Actor) => read(actor, async (c) => {
  const credits = await lookupPrice(c);
  return { credits, blocked: await spendBlocked(c, credits) };
});

export type Revealed = { id: string; email: string | null; phone: string | null; verified: boolean; charged: number };

/** Reveals one person's email and phone. Charged one lookup, and only when something verified came back. */
export function revealContact(actor: Actor, meta: Meta, input: { contactId: string }): Promise<Result<Revealed>> {
  return run(actor, "sales.workspace", async (c) => {
    const id = Id("That person isn’t in your prospects.").parse(input.contactId);
    const p = await R.getContact(c.q, c.tenantId, id);
    if (!p) return refuse("That person isn’t in your prospects.");
    // Cache-first: details this business already has are reused until the source's terms say to check them again.
    const fresh = p.verified !== null && (!p.verifiedAt || p.verifiedAt > new Date(Date.now() - Data.contactReuseDays(p.source) * 86400000));
    if (fresh) return ok({ id: p.id, email: p.email, phone: p.phone, verified: p.verified!, charged: 0 }, "Already revealed");
    const price = await lookupPrice(c);
    await assertCanSpend(c, price);
    // What the business may see of a result: suppressed addresses are hidden, and someone on the shared opt-out list
    // (Rulebook 2) stays hidden from every business and costs nothing. The lookup ledger is told the same final charge.
    const blocked = await R.suppressedValues(c.q, c.tenantId);
    const screen = async (x: Data.Enriched) => {
      let email = x.email ?? null, verified = !!x.verified;
      if (email && (blocked.has(email.toLowerCase()) || blocked.has(email.split("@")[1]?.toLowerCase() ?? ""))) { email = null; verified = false; }
      const optedOut = await isOptedOut(c.q, { email: x.email, phone: x.phone });
      if (optedOut) { email = null; verified = false; }
      return { email, verified, optedOut };
    };
    const memo: { seen?: Awaited<ReturnType<typeof screen>> } = {};
    // Who the person is, from this business's own rows, so a backup source that can't read the first one's id can find them.
    const co = await R.getCompany(c.q, c.tenantId, p.companyId);
    const who = { name: p.name, companyName: co?.name ?? null, companyDomain: co?.website ?? null, email: p.email };
    const r = await Data.enrichContact(c.q, p.ref, { credits: price, who, charge: async (x) => { memo.seen = await screen(x); return memo.seen.verified ? price : 0; } });
    const s = r ? (memo.seen ?? await screen(r)) : { email: null, verified: false, optedOut: false };
    const verified = s.verified;
    const email = s.email;
    const optedOut = s.optedOut;
    const charged = verified ? price : 0;
    await R.saveReveal(c.q, c.tenantId, p.id, { email, phone: verified ? r?.phone ?? null : null, verified, by: c.userId,
      name: r?.name ?? null, source: r?.source, retrievedAt: r?.retrievedAt, verifiedAt: verified ? r?.verifiedAt ?? new Date().toISOString() : null });
    if (charged) await Ledger.addEntry(c.q, { tenantId: c.tenantId, delta: -charged, reason: `Contact lookup: ${p.name}`, kind: "usage", actorUserId: c.userId });
    await log(c, meta, { action: "prospect.revealed", targetType: "contact", targetId: p.id, label: `Revealed contact details for ${p.name}`, field: "Credits", after: String(charged) });
    if (optedOut) return ok({ id: p.id, email: null, phone: null, verified: false, charged: 0 }, `${p.name} has asked not to be contacted, so their details stay hidden. Nothing was charged.`);
    return ok({ id: p.id, email, phone: verified ? r?.phone ?? null : null, verified, charged }, verified ? `Contact details revealed for ${p.name}` : `No verified email for ${p.name}. Nothing was charged.`);
  });
}

// ---------- Lists ----------

const AddInput = z.object({
  listId: z.string().uuid("Pick a list.").optional(),
  newList: z.string().trim().min(1, "Name the list.").max(120, "Keep the name under 120 characters.").optional(),
  why: z.string().trim().max(300).optional(),
  contactIds: z.array(z.string().uuid()).max(200).default([]),
  companyIds: z.array(z.string().uuid()).max(200).default([]),
});

/** Adds people (or whole companies) to an existing list or a new one. Adding someone twice does nothing. */
export function addToList(actor: Actor, meta: Meta, input: z.input<typeof AddInput>): Promise<Result<{ listId: string; added: number }>> {
  return run(actor, "sales.workspace", async (c) => {
    const i = AddInput.parse(input);
    if (!i.listId && !i.newList) refuse("Pick a list or name a new one.", "newList");
    if (!i.contactIds.length && !i.companyIds.length) refuse("Pick at least one person or company.");
    let listId = i.listId ?? null;
    let created = false;
    if (listId) {
      if (!(await R.getList(c.q, c.tenantId, listId))) refuse("That list no longer exists.");
    } else {
      if (await R.listNameTaken(c.q, c.tenantId, i.newList!)) refuse("You already have a list with that name.", "newList");
      listId = await R.createList(c.q, c.tenantId, { name: i.newList!, why: i.why ?? "", source: "search", by: c.userId });
      created = true;
    }
    let added = 0;
    for (const cid of i.contactIds) {
      const p = await R.getContact(c.q, c.tenantId, cid);
      if (p && await R.addMember(c.q, c.tenantId, listId!, p.companyId, p.id, c.userId)) added++;
    }
    for (const coId of i.companyIds) {
      const co = await R.getCompany(c.q, c.tenantId, coId);
      if (co && await R.addMember(c.q, c.tenantId, listId!, co.id, null, c.userId)) added++;
    }
    const name = created ? i.newList! : (await R.getList(c.q, c.tenantId, listId!))!.name;
    if (created) {
      await publish(c.q, { type: "prospect_list.created", payload: { listId: listId!, size: added } });
      await log(c, meta, { action: "prospect_list.created", targetType: "list", targetId: listId!, label: `Created the list “${name}”`, after: `${added} added` });
    } else if (added) {
      await log(c, meta, { action: "prospect_list.added", targetType: "list", targetId: listId!, label: `Added ${added} to “${name}”` });
    }
    return ok({ listId: listId!, added }, added ? `${added} added to “${name}”` : `Already in “${name}”`);
  });
}

export const lists = (actor: Actor) => read(actor, (c) => R.listsWithCounts(c.q, c.tenantId));

export function listMembers(actor: Actor, listId: string) {
  return read(actor, async (c) => {
    const id = Id("x").safeParse(listId);
    if (!id.success) return null;
    const list = await R.getList(c.q, c.tenantId, id.data);
    return list ? { list, members: await R.members(c.q, c.tenantId, list.id) } : null;
  });
}

export type { CompanyHit };
