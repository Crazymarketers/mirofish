import { describe, it, expect } from "vitest";
import { can, assertCan, canAssignRole, ForbiddenError, PERMISSIONS, type Actor, type Permission } from "@/modules/identity/permissions";

const T1 = "11111111-1111-1111-1111-111111111111";
const T2 = "22222222-2222-2222-2222-222222222222";
const admin: Actor = { userId: "a", tenantId: null, role: "super_admin" };
const owner: Actor = { userId: "o", tenantId: T1, role: "owner" };
const cmo: Actor = { userId: "c", tenantId: T1, role: "cmo" };
const sales: Actor = { userId: "s", tenantId: T1, role: "sales" };

// Expected matrix, straight from docs/build-plan.md (Permissions).
const MATRIX: Record<Permission, Array<Actor["role"]>> = {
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
  "research.results.view": ["owner", "cmo"],
  "research.outcome.run": ["cmo"],
  "research.outcome.approve_round": ["cmo"],
  "research.chat": ["cmo"],
  "research.ad_copy.approve": ["cmo"],
  "marketing.approve": ["owner", "cmo"],
  "marketing.insight": ["owner", "cmo"],
  "playbooks.read": ["owner", "cmo", "sales"],
  "research.owner_summary": ["owner"],
};

describe("permission matrix", () => {
  it("covers every permission", () => {
    expect([...PERMISSIONS].sort()).toEqual(Object.keys(MATRIX).sort());
  });
  for (const actor of [admin, owner, cmo, sales]) {
    for (const [perm, roles] of Object.entries(MATRIX) as [Permission, Actor["role"][]][]) {
      const allowed = roles.includes(actor.role);
      it(`${actor.role} ${allowed ? "can" : "cannot"} ${perm}`, () => {
        expect(can(actor, perm, actor.tenantId ? { tenantId: actor.tenantId } : undefined)).toBe(allowed);
      });
    }
  }
});

describe("cross-tenant targets", () => {
  it("an owner can never act on another business", () => {
    expect(can(owner, "team.manage", { tenantId: T2 })).toBe(false);
    expect(can(sales, "sales.workspace", { tenantId: T2 })).toBe(false);
  });
  it("a tenant permission with no target tenant is refused", () => {
    expect(can(owner, "team.manage")).toBe(false);
  });
  it("assertCan throws ForbiddenError with the permission name", () => {
    expect(() => assertCan(sales, "platform.console")).toThrow(ForbiddenError);
    try {
      assertCan(sales, "platform.console");
    } catch (e) {
      expect((e as ForbiddenError).permission).toBe("platform.console");
    }
  });
});

describe("role assignment rules", () => {
  const member = (role: Actor["role"], tenantId: string | null = T1, userId = "m") => ({ userId, tenantId, currentRole: role });

  it("an owner can make someone in their business CMO or Sales", () => {
    expect(canAssignRole(owner, member("sales"), "cmo", 1)).toEqual({ ok: true });
    expect(canAssignRole(owner, member("cmo"), "sales", 1)).toEqual({ ok: true });
  });
  it("an owner cannot make anyone an owner", () => {
    expect(canAssignRole(owner, member("sales"), "owner", 1)).toEqual({ ok: false, reason: "Only platform staff can assign owners" });
  });
  it("only the super admin assigns owners", () => {
    expect(canAssignRole(admin, member("sales"), "owner", 1)).toEqual({ ok: true });
  });
  it("nobody changes their own role", () => {
    expect(canAssignRole(owner, member("owner", T1, owner.userId), "sales", 2)).toEqual({ ok: false, reason: "You can't change your own role" });
    expect(canAssignRole(admin, member("super_admin", null, admin.userId), "owner", 0)).toEqual({ ok: false, reason: "You can't change your own role" });
  });
  it("a business always keeps one owner", () => {
    expect(canAssignRole(admin, member("owner"), "sales", 1)).toEqual({ ok: false, reason: "A business needs at least one owner" });
    expect(canAssignRole(admin, member("owner"), "sales", 2)).toEqual({ ok: true });
  });
  it("an owner cannot change roles in another business", () => {
    expect(canAssignRole(owner, member("sales", T2), "cmo", 1)).toEqual({ ok: false, reason: "That person isn't in your business" });
  });
  it("CMO and Sales cannot assign roles", () => {
    expect(canAssignRole(cmo, member("sales"), "cmo", 1).ok).toBe(false);
    expect(canAssignRole(sales, member("sales"), "cmo", 1).ok).toBe(false);
  });
  it("nobody can be made a super admin through role assignment", () => {
    expect(canAssignRole(admin, member("owner"), "super_admin", 2)).toEqual({ ok: false, reason: "Platform staff are created separately" });
  });
});
