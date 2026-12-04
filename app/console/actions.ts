"use server";
import { revalidatePath } from "next/cache";
import * as C from "@/modules/admin/commands";
import type { Permission } from "@/modules/identity/permissions";
import { requireActor, requestMeta } from "@/shared/security/request-context";
import { withPlatform } from "@/shared/db/tenant";
import * as I from "@/modules/integrations";

/**
 * Server actions for the console. Each one checks the permission on the server (requireActor) before
 * the command runs; the command checks again and writes the audit entry in the same transaction.
 */
type Cmd<I> = (actor: Awaited<ReturnType<typeof requireActor>>, meta: C.Meta, input: I) => Promise<C.Result>;
function action<I>(perm: Permission, cmd: Cmd<I>) {
  return async (input: I): Promise<C.Result> => {
    const actor = await requireActor(perm);
    const r = await cmd(actor, await requestMeta(), input);
    revalidatePath("/console", "layout");
    return r;
  };
}

export async function setProduct(i: Parameters<typeof C.setProduct>[2]) { return action("business.manage_all", C.setProduct)(i); }
export async function setSuspended(i: Parameters<typeof C.setSuspended>[2]) { return action("business.manage_all", C.setSuspended)(i); }
export async function startDeletion(i: Parameters<typeof C.startDeletion>[2]) { return action("business.manage_all", C.startDeletion)(i); }
export async function restoreBusiness(i: Parameters<typeof C.restoreBusiness>[2]) { return action("business.manage_all", C.restoreBusiness)(i); }
export async function changePlan(i: Parameters<typeof C.changePlan>[2]) { return action("business.manage_all", C.changePlan)(i); }
export async function setSeats(i: Parameters<typeof C.setSeats>[2]) { return action("business.manage_all", C.setSeats)(i); }
export async function adjustCredits(i: Parameters<typeof C.adjustCredits>[2]) { return action("business.manage_all", C.adjustCredits)(i); }
export async function reverseCredits(i: Parameters<typeof C.reverseCredits>[2]) { return action("business.manage_all", C.reverseCredits)(i); }
export async function changeOwner(i: Parameters<typeof C.changeOwner>[2]) { return action("business.manage_all", C.changeOwner)(i); }
export async function createBusiness(i: Parameters<typeof C.createBusiness>[2]) { return action("business.manage_all", C.createBusiness)(i); }
export async function publishPrices(i: Parameters<typeof C.publishPrices>[2]) { return action("plans.manage", C.publishPrices)(i); }
export async function setProviderPaused(i: Parameters<typeof C.setProviderPaused>[2]) { return action("integrations.manage", C.setProviderPaused)(i); }
export async function rotateKey(i: Parameters<typeof C.rotateKey>[2]) { return action("integrations.manage", C.rotateKey)(i); }
export async function setKeyRevoked(i: Parameters<typeof C.setKeyRevoked>[2]) { return action("integrations.manage", C.setKeyRevoked)(i); }
export async function setProviderKey(i: Parameters<typeof C.setProviderKey>[2]) { return action("integrations.manage", C.setProviderKey)(i); }
export async function syncProviderNow(i: Parameters<typeof C.syncProviderNow>[2]) { return action("integrations.manage", C.syncProviderNow)(i); }
export async function setSpendCap(i: Parameters<typeof C.setSpendCap>[2]) { return action("integrations.manage", C.setSpendCap)(i); }
export async function resendDeliveries(i: Parameters<typeof C.resendDeliveries>[2]) { return action("integrations.manage", C.resendDeliveries)(i); }
export async function retryJobs(i: Parameters<typeof C.retryJobs>[2]) { return action("integrations.manage", C.retryJobs)(i); }
export async function setQueuePaused(i: Parameters<typeof C.setQueuePaused>[2]) { return action("integrations.manage", C.setQueuePaused)(i); }
export async function changeRouting(i: Parameters<typeof C.changeRouting>[2]) { return action("integrations.manage", C.changeRouting)(i); }
export async function applyDefaultRouting(i: Parameters<typeof C.applyDefaultRouting>[2]) { return action("integrations.manage", C.applyDefaultRouting)(i); }
export async function setRoutingRule(i: Parameters<typeof C.setRoutingRule>[2]) { return action("integrations.manage", C.setRoutingRule)(i); }
export async function requestAccess(i: Parameters<typeof C.requestAccess>[2]) { return action("business.manage_all", C.requestAccess)(i); }
export async function updateAccess(i: Parameters<typeof C.updateAccess>[2]) { return action("business.manage_all", C.updateAccess)(i); }
export async function setAlertStatus(i: Parameters<typeof C.setAlertStatus>[2]) { return action("platform.console", C.setAlertStatus)(i); }
export async function signOutPerson(i: Parameters<typeof C.signOutPerson>[2]) { return action("platform.console", C.signOutPerson)(i); }
export async function postIncidentUpdate(i: Parameters<typeof C.postIncidentUpdate>[2]) { return action("platform.console", C.postIncidentUpdate)(i); }
export async function setIncidentNotify(i: Parameters<typeof C.setIncidentNotify>[2]) { return action("platform.console", C.setIncidentNotify)(i); }
export async function advanceIncident(i: Parameters<typeof C.advanceIncident>[2]) { return action("platform.console", C.advanceIncident)(i); }
export async function exportAudit(i: Parameters<typeof C.exportAudit>[2]) { return action("audit.read_all", C.exportAudit)(i); }

/** Lends (or withdraws) the platform's email sequence account to one business, optionally limited to one of its clients. Audited. */
export async function setPlatformSequences(i: { tenantId: string; providerKey: string; on: boolean; clientId?: string }): Promise<C.Result> {
  const actor = await requireActor("integrations.manage");
  if (typeof i?.tenantId !== "string" || !/^[0-9a-f-]{36}$/i.test(i.tenantId)) return { ok: false, error: "That business no longer exists." };
  try {
    await withPlatform({ userId: actor.userId }, (q) => i.on
      ? I.outreach.lendPlatformAccount(q, actor, { tenantId: i.tenantId, providerKey: String(i.providerKey ?? ""), clientId: i.clientId ?? null })
      : I.outreach.withdrawPlatformAccount(q, actor, { tenantId: i.tenantId }));
  } catch (e) {
    const m = e instanceof Error ? e.message : "";
    return { ok: false, error: /client id|platform account/.test(m) ? m : "That didn’t go through. Nothing was changed. Try again." };
  }
  revalidatePath("/console", "layout");
  return { ok: true, message: i.on ? "The business can use the platform’s sequence account now." : "The platform’s sequence account is no longer lent to this business." };
}
