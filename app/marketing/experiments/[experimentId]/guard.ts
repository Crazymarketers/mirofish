import "server-only";
import { can, type Actor, type Permission } from "@/modules/identity/permissions";
import { requireActor } from "@/shared/security/request-context";

/**
 * STAND-IN for the Marketing department's marketingPage() guard (its branch owns app/marketing/layout and the guard).
 * Swap the body for `marketingPage()` when it lands. A signed-in member of a business (else sign-in), then the page's
 * own permission; anyone without it gets null and the page shows the permission-denied state.
 */
export async function experimentPage(perm: Permission = "research.results.view"): Promise<Actor | null> {
  const actor = await requireActor("business.read_own", { signIn: "/sign-in" });
  return can(actor, perm, { tenantId: actor.tenantId }) ? actor : null;
}
