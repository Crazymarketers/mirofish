"use server";
import { revalidatePath } from "next/cache";
import * as P from "@/modules/privacy";
import { requireActor, requestMeta } from "@/shared/security/request-context";

/**
 * Server actions for the console's opt-outs and deletion page. Each checks privacy.manage on the server
 * (requireActor); the module checks again and audits in the same transaction. Only ids go back to the browser.
 */
type Out = { ok: true; message: string; data?: Record<string, unknown> } | { ok: false; error: string; field?: string };
async function act<T>(fn: (a: Awaited<ReturnType<typeof requireActor>>, m: P.Meta) => Promise<P.Result<T>>): Promise<Out> {
  const actor = await requireActor("privacy.manage");
  const r = await fn(actor, await requestMeta());
  revalidatePath("/console", "layout");
  return r.ok ? { ok: true, message: r.message } : r;
}

export async function addOptOut(i: { value: string; note: string }) { return act((a, m) => P.addOptOut(a, m, i)); }
export async function removeOptOut(i: { id: string; reason: string }) { return act((a, m) => P.removeOptOut(a, m, i)); }
export async function logDeletionRequest(i: { email: string; phone: string; channel: string; note: string }) { return act((a, m) => P.logDeletionRequest(a, m, i)); }
export async function completeDeletion(i: { id: string; typed: string }) { return act((a, m) => P.completeDeletion(a, m, i)); }
export async function cancelDeletion(i: { id: string; reason: string }) { return act((a, m) => P.cancelDeletion(a, m, i)); }
