import "server-only";
import { can, type Actor } from "@/modules/identity/permissions";
import { requireActor } from "@/shared/security/request-context";

/**
 * Every marketing page starts here: a signed-in member of a business, then the marketing workspace permission
 * (owner, marketing lead or marketing member). Salespeople get null and the page shows the restricted state.
 * Pages still check their own permission on the server (for example marketing.approve or marketing.insight).
 */
export async function marketingPage(): Promise<Actor | null> {
  const actor = await requireActor("business.read_own", { signIn: "/sign-in" });
  return can(actor, "marketing.workspace", { tenantId: actor.tenantId }) ? actor : null;
}

/** Unwraps a marketing read; a refused read is a server error the error boundary shows. */
export function data<T>(r: { ok: true; data: T } | { ok: false; error: string }): T {
  if (!r.ok) throw new Error(r.error);
  return r.data;
}
