"use server";
import { revalidatePath } from "next/cache";
import * as C from "@/modules/business/commands";
import { can, type Actor, type Permission } from "@/modules/identity/permissions";
import { requireActor, requestMeta } from "@/shared/security/request-context";
import * as I from "@/modules/integrations";
import { asOwner } from "./owner";

/**
 * Server actions for the owner screens. Each one checks the permission on the server for the actor's own
 * business before the command runs; the command checks again and audits in the same transaction.
 */
type Cmd<I> = (actor: Actor, meta: C.Meta, input: I) => Promise<C.Result>;
async function action<I>(perm: Permission, cmd: Cmd<I>, input: I): Promise<C.Result> {
  const actor = await requireActor("business.read_own", { signIn: "/sign-in" });
  if (!can(actor, perm, { tenantId: actor.tenantId })) return { ok: false, error: "Only the owner can do this." };
  const r = await cmd(actor, await requestMeta(), input);
  revalidatePath("/app", "layout");
  return r;
}

export async function inviteMember(i: Parameters<typeof C.inviteMember>[2]) { return action("team.manage", C.inviteMember, i); }
export async function resendInvite(i: Parameters<typeof C.resendInvite>[2]) { return action("team.manage", C.resendInvite, i); }
export async function withdrawInvite(i: Parameters<typeof C.withdrawInvite>[2]) { return action("team.manage", C.withdrawInvite, i); }
export async function removeMember(i: Parameters<typeof C.removeMember>[2]) { return action("team.manage", C.removeMember, i); }
export async function restoreMember(i: Parameters<typeof C.restoreMember>[2]) { return action("team.manage", C.restoreMember, i); }
export async function resetAccess(i: Parameters<typeof C.resetAccess>[2]) { return action("team.manage", C.resetAccess, i); }
export async function saveSettings(i: Parameters<typeof C.saveSettings>[2]) { return action("business.settings", C.saveSettings, i); }
export async function setRequireMfa(i: Parameters<typeof C.setRequireMfa>[2]) { return action("business.settings", C.setRequireMfa, i); }
export async function exportData(i: Parameters<typeof C.exportData>[2]) { return action("business.settings", C.exportData, i); }
export async function requestClosing(i: Parameters<typeof C.requestClosing>[2]) { return action("business.settings", C.requestClosing, i); }
export async function changePlan(i: Parameters<typeof C.changePlan>[2]) { return action("billing.manage", C.changePlan, i); }
export async function startCheckout(i: Parameters<typeof C.startCheckout>[2]) { return action("billing.manage", C.startCheckout, i); }
export async function confirmCheckout(i: Parameters<typeof C.confirmCheckout>[2]) { return action("billing.manage", C.confirmCheckout, i); }

// Company settings → Connections: the business's own email sequence account. The key goes straight to the server,
// is checked with the service, stored encrypted for this business only, and is never sent back to the browser.
export async function connectSequencer(i: { providerKey: string; apiKey: string }): Promise<C.Result> {
  const actor = await requireActor("business.read_own", { signIn: "/sign-in" });
  if (!can(actor, "integrations.connect", { tenantId: actor.tenantId })) return { ok: false, error: "Only the owner can do this." };
  if (typeof i?.providerKey !== "string" || typeof i?.apiKey !== "string") return { ok: false, error: "Paste the API key first.", field: "apiKey" };
  const r = await I.outreach.connectSequencer(actor, { providerKey: i.providerKey, apiKey: i.apiKey });
  revalidatePath("/app", "layout");
  return r.ok ? { ok: true, message: r.message } : r;
}
export async function disconnectSequencer(i: { providerKey: string }): Promise<C.Result> {
  const actor = await requireActor("business.read_own", { signIn: "/sign-in" });
  if (!can(actor, "integrations.connect", { tenantId: actor.tenantId })) return { ok: false, error: "Only the owner can do this." };
  try { await asOwner(actor, (q) => I.outreach.disconnectSequencer(q, actor, String(i?.providerKey ?? ""))); }
  catch (e) { return { ok: false, error: e instanceof Error && /isn’t an email sequence/.test(e.message) ? e.message : "That didn’t go through. Nothing was changed. Try again." }; }
  revalidatePath("/app", "layout");
  return { ok: true, message: "Disconnected. The key was deleted here. Delete the webhook in your sequence account too." };
}
