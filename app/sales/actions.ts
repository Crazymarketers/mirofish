"use server";
import { revalidatePath } from "next/cache";
import * as S from "@/modules/sales";
import * as AI from "@/modules/ai";
import { can } from "@/modules/identity/permissions";
import { requireActor, requestMeta } from "@/shared/security/request-context";

/**
 * Server actions for the sales app. Each checks the sales workspace permission for the actor's own business;
 * the module checks again, keeps salespeople to their own leads and audits in the same transaction.
 */
type Out = { ok: true; message: string; data?: Record<string, unknown> } | { ok: false; error: string; field?: string };
const flat = (r: S.Result<unknown>): Out => (r.ok ? { ok: true, message: r.message, data: (r.data && typeof r.data === "object" ? r.data : {}) as Record<string, unknown> } : r);

async function actor() {
  const a = await requireActor("business.read_own", { signIn: "/sign-in" });
  return can(a, "sales.workspace", { tenantId: a.tenantId }) ? a : null;
}
async function act(fn: (a: NonNullable<Awaited<ReturnType<typeof actor>>>, m: S.Meta) => Promise<S.Result<unknown>>): Promise<Out> {
  const a = await actor();
  if (!a) return { ok: false, error: "Only salespeople and the owner can do this." };
  const r = flat(await fn(a, await requestMeta()));
  revalidatePath("/sales", "layout");
  return r;
}

// AI sales assistant. Generating only stores a suggestion; approving logs it on the lead. Nothing is sent from here.
const lean = (r: AI.Result<AI.Suggestion>): S.Result<unknown> => (r.ok ? { ok: true, message: r.message, data: { id: r.data.id } } : r);
export async function prepareCall(i: { leadId: string }) { return act(async (a, m) => lean(await AI.prepareCall(a, m, i))); }
export async function draftFollowUp(i: { leadId: string }) { return act(async (a, m) => lean(await AI.draftFollowUp(a, m, i))); }
export async function summarizeMeeting(i: { leadId: string; notes: string }) { return act(async (a, m) => lean(await AI.summarizeMeeting(a, m, i))); }
export async function approveFollowUp(i: { suggestionId: string; subject: string; body: string }) { return act((a, m) => AI.approveFollowUp(a, m, i)); }
export async function approveSummary(i: Parameters<typeof AI.approveSummary>[2]) { return act((a, m) => AI.approveSummary(a, m, i)); }
export async function rejectSuggestion(i: { suggestionId: string }) { return act((a, m) => AI.rejectSuggestion(a, m, i)); }

export async function revealContact(i: { contactId: string }) { return act((a, m) => S.revealContact(a, m, i)); }
export async function revealPhone(i: { contactId: string }) { return act((a, m) => S.revealPhone(a, m, i)); }
/** Asks whether a phone number that is still being found has come back. Charges only when a number is found. */
export async function checkPhone(i: { contactId: string }) { return act((a, m) => S.checkPhone(a, m, i)); }
export async function addToList(i: Parameters<typeof S.addToList>[2]) { return act((a, m) => S.addToList(a, m, i)); }
export async function createLead(i: { contactId: string }) { return act((a, m) => S.createLead(a, m, i)); }
export async function markOptedOut(i: { leadId: string }) { return act((a, m) => S.markOptedOut(a, m, i)); }
export async function logActivity(i: Parameters<typeof S.logActivity>[2]) { return act((a, m) => S.logActivity(a, m, i)); }
export async function moveStage(i: Parameters<typeof S.moveStage>[2]) { return act((a, m) => S.moveStage(a, m, i)); }
export async function reassignLead(i: { leadId: string; to: string }) { return act((a, m) => S.reassignLead(a, m, i)); }
export async function searchCompanies(i: Parameters<typeof S.searchCompanies>[1]) {
  const a = await actor();
  if (!a) return { ok: false as const, error: "Only salespeople and the owner can do this." };
  const r = await S.searchCompanies(a, i);
  return r.ok ? { ok: true as const, rows: r.data.map((c) => ({ id: c.id, name: c.name, industry: c.industry, city: c.city, staff: c.staff, why: c.signals[0]?.text ?? `${c.industry} in ${c.city}`,
    people: c.peopleFound, inList: c.inList || c.isLead })) } : r;
}
export async function findMorePeople(i: { companyId: string }) {
  return act(async (a) => { const r = await S.companyDetail(a, i.companyId, { refresh: true }); return r.ok ? { ok: true, message: r.data ? `${r.data.people.length} people found` : "That company no longer exists.", data: undefined } : r; });
}

// Saved signal searches. Private to the salesperson who saved them; the module checks ownership and audits.
export async function saveSignalSearch(i: { name: string; filters: unknown; cadence: "daily" | "weekly"; companyIds: string[] }) { return act((a, m) => S.saveSignalSearch(a, m, i)); }
export async function addMatchesToList(i: { searchId: string }) { return act((a, m) => S.addMatchesToList(a, m, i)); }
export async function setSignalSearchPaused(i: { searchId: string; paused: boolean }) { return act((a, m) => S.setSignalSearchPaused(a, m, i)); }
export async function deleteSignalSearch(i: { searchId: string }) { return act((a, m) => S.deleteSignalSearch(a, m, i)); }
/** A saved search's matches, newest first. Opening them marks them seen. */
export async function openSignalSearch(i: { searchId: string }) {
  const a = await actor();
  if (!a) return { ok: false as const, error: "Only salespeople and the owner can do this." };
  const r = await S.searchMatches(a, i.searchId);
  revalidatePath("/sales", "layout");
  if (!r.ok) return r;
  if (!r.data) return { ok: false as const, error: "That saved search no longer exists." };
  return { ok: true as const, name: r.data.search.name, why: r.data.search.why, rows: r.data.matches.map((c) => ({ id: c.id, name: c.name, industry: c.industry, city: c.city, staff: c.staff,
    why: c.why, people: c.peopleFound, inList: c.inList || c.isLead, isNew: c.isNew })) };
}
