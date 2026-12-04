import { ForbiddenError } from "./errors";
export { ForbiddenError } from "./errors";

export type Role = "super_admin" | "owner" | "cmo" | "sales";
export type Actor = { userId: string; tenantId: string | null; role: Role };

const RULES = {
  "platform.console": ["super_admin"],
  "business.manage_all": ["super_admin"],
  "integrations.manage": ["super_admin"],
  "plans.manage": ["super_admin"],
  "audit.read_all": ["super_admin"],
  "privacy.manage": ["super_admin"],
  "business.read_own": ["owner", "cmo", "sales"],
  "business.settings": ["owner"],
  "billing.manage": ["owner"],
  "team.manage": ["owner"],
  "audit.read_own": ["owner"],
  "integrations.connect": ["owner"],
  "sales.workspace": ["owner", "sales"],
  "research.workspace": ["owner", "cmo"],
  // Results, desired outcomes and persona chat. "cmo" stands for the marketing lead until the Marketing department
  // roles land (marketing_lead / marketing_member); owners can read results but don't run marketing work.
  "research.results.view": ["owner", "cmo"],
  "research.outcome.run": ["cmo"],
  "research.outcome.approve_round": ["cmo"],
  "research.chat": ["cmo"],
  "research.ad_copy.approve": ["cmo"],
  // Marketing department keys (the Marketing department change renames cmo to marketing_lead / marketing_member).
  /** Approve: send a buyer profile to sales, approve a research list and its playbook. */
  "marketing.approve": ["owner", "cmo"],
  /** Summarised sales insight and prediction accuracy. Aggregates only, never a single call, email or rep. */
  "marketing.insight": ["owner", "cmo"],
  /** Approved playbooks (objections, answers, messaging). Everyone in the business. */
  "playbooks.read": ["owner", "cmo", "sales"],
  /** Revenue influenced by research, credits spent and return. */
  "research.owner_summary": ["owner"],
} as const satisfies Record<string, readonly Role[]>;

export type Permission = keyof typeof RULES;
export const PERMISSIONS = Object.keys(RULES) as Permission[];

const PLATFORM_PERMS = new Set<Permission>(PERMISSIONS.filter((p) => p.startsWith("platform.") || p.endsWith("_all") || p === "integrations.manage" || p === "plans.manage" || p === "privacy.manage"));

/** Server-side permission check. Tenant permissions need a target in the actor's own business. */
export function can(actor: Actor, perm: Permission, target?: { tenantId?: string | null }): boolean {
  if (!(RULES[perm] as readonly Role[]).includes(actor.role)) return false;
  if (PLATFORM_PERMS.has(perm)) return actor.role === "super_admin";
  if (!actor.tenantId || !target?.tenantId) return false;
  return target.tenantId === actor.tenantId;
}

export function assertCan(actor: Actor, perm: Permission, target?: { tenantId?: string | null }): void {
  if (!can(actor, perm, target)) throw new ForbiddenError(perm);
}

type Assignable = Exclude<Role, never>;
export type AssignResult = { ok: true } | { ok: false; reason: string };

/**
 * Role rules from the brief: nobody changes their own role, only owners assign CMO or Sales
 * (in their own business), only the super admin assigns owners, and a business keeps one owner.
 * `ownersLeft` is the number of owners the business has now.
 */
export function canAssignRole(
  actor: Actor,
  target: { userId: string; tenantId: string | null; currentRole: Role },
  newRole: Assignable,
  ownersLeft: number,
): AssignResult {
  if (target.userId === actor.userId) return { ok: false, reason: "You can't change your own role" };
  if (newRole === "super_admin" || target.currentRole === "super_admin") return { ok: false, reason: "Platform staff are created separately" };
  if (actor.role === "owner") {
    if (target.tenantId !== actor.tenantId) return { ok: false, reason: "That person isn't in your business" };
    if (newRole === "owner" || target.currentRole === "owner") return { ok: false, reason: "Only platform staff can assign owners" };
  } else if (actor.role !== "super_admin") {
    return { ok: false, reason: "Only owners can change roles" };
  }
  if (target.currentRole === "owner" && newRole !== "owner" && ownersLeft <= 1) {
    return { ok: false, reason: "A business needs at least one owner" };
  }
  return { ok: true };
}
