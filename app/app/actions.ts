"use server";
import { revalidatePath } from "next/cache";
import * as C from "@/modules/business/commands";
import { can, type Actor, type Permission } from "@/modules/identity/permissions";
import { requireActor, requestMeta } from "@/shared/security/request-context";
import { asActor } from "@/shared/security/guard";
import { phoneLine } from "@/modules/integrations";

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

// The business's own RingCentral (only shown to owners when RingCentral calling is available). Checked and audited in the module.
async function phoneSetting(fn: (q: import("@/shared/db/client").Queryable, a: Actor) => Promise<void>, message: string): Promise<C.Result> {
  const actor = await requireActor("business.read_own", { signIn: "/sign-in" });
  if (!can(actor, "business.settings", { tenantId: actor.tenantId })) return { ok: false, error: "Only the owner can do this." };
  try { await asActor(actor, (q) => fn(q, actor)); }
  catch (e) { return { ok: false, error: e instanceof Error && /isn’t available/.test(e.message) ? e.message + "." : "That wasn’t saved. Try again." }; }
  revalidatePath("/app/settings");
  return { ok: true, message };
}
export async function setUsesRingCentral(i: { on: boolean }) {
  return phoneSetting((q, a) => phoneLine.setBusinessUses(q, a, !!i.on), i.on ? "Your team can now connect their own RingCentral in Your settings." : "RingCentral calling is off. Your team can’t call from ProveAndLaunch.");
}
export async function setRecordingAnnouncement(i: { on: boolean }) {
  return phoneSetting((q, a) => phoneLine.setAnnouncementConfirmed(q, a, !!i.on), i.on ? "Thanks. Recordings and transcripts from RingCentral will now show on your leads." : "We’ll stop bringing in RingCentral recordings and transcripts.");
}
