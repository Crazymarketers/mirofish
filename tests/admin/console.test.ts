import { describe, it, expect, beforeAll } from "vitest";
import { businessDetail, auditRows } from "@/modules/admin/console";
import { withPlatform } from "@/shared/db/tenant";
import { makeTenant, makeUser, PLATFORM_ACTOR } from "../helpers/fixtures";

let a: string, b: string, ownerA: string;

beforeAll(async () => {
  a = await makeTenant("Detail A");
  b = await makeTenant("Detail B");
  ownerA = await makeUser(a, "owner");
  await makeUser(a, "sales");
  await makeUser(b, "sales");
  await withPlatform(PLATFORM_ACTOR, async (q) => {
    await q.query("insert into platform.audit_log(tenant_id, actor_role, action, reason) values ($1,'system','business.suspended','for A'),($2,'system','business.suspended','for B')", [a, b]);
    await q.query("insert into platform.failed_jobs(id, tenant_id, provider_key, error) values ('JOB-DA1',$1,'apollo','timeout')", [a]);
  });
});

describe("business detail read model", () => {
  it("lists only that business's people, owner first", async () => {
    const d = await withPlatform(PLATFORM_ACTOR, (q) => businessDetail(q, a));
    expect(d).not.toBeNull();
    expect(d!.people.length).toBe(2);
    expect(d!.people[0]).toMatchObject({ id: ownerA, role: "Owner" });
    expect(d!.people.every((p) => p.role !== "Platform")).toBe(true);
  });

  it("shows only that business's activity and failed jobs", async () => {
    const d = await withPlatform(PLATFORM_ACTOR, (q) => businessDetail(q, a));
    expect(d!.activity.map((x) => x.reason)).toContain("for A");
    expect(d!.activity.map((x) => x.reason)).not.toContain("for B");
    expect(d!.failedJobs).toBe(1);
  });

  it("returns null for an unknown id instead of throwing", async () => {
    expect(await withPlatform(PLATFORM_ACTOR, (q) => businessDetail(q, "00000000-0000-0000-0000-000000000000"))).toBeNull();
  });

  it("filters the audit log to one business when asked", async () => {
    const rows = await withPlatform(PLATFORM_ACTOR, (q) => auditRows(q, 50, { tenantId: b }));
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((r) => r.tenantId === b)).toBe(true);
  });
});

describe("credit ledger read models", () => {
  it("balances: opening + added − used = closing for the month", async () => {
    const t = await makeTenant("Ledger Co");
    await withPlatform(PLATFORM_ACTOR, async (q) => {
      await q.query("insert into billing.credit_ledger(tenant_id, delta, reason, kind, created_at) values ($1, 1000, 'old', 'opening', now() - interval '60 days')", [t]);
      await q.query("insert into billing.credit_ledger(tenant_id, delta, reason, kind) values ($1, 500, 'Credits added · goodwill', 'purchase'), ($1, -200, 'usage', 'usage')", [t]);
    });
    const { creditCheck, creditMovements } = await import("@/modules/admin/console");
    const c = await withPlatform(PLATFORM_ACTOR, (q) => creditCheck(q));
    expect(c.opening + c.added - c.used).toBe(c.closing);
    const mv = await withPlatform(PLATFORM_ACTOR, (q) => creditMovements(q, 50));
    expect(mv.some((m) => m.business === "Ledger Co" && m.credits === 500 && m.reason === "goodwill")).toBe(true);
    expect(mv.some((m) => m.what === "Used")).toBe(false);
  });
});
