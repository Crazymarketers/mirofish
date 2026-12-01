import { randomUUID } from "node:crypto";
import { withPlatform } from "@/shared/db/tenant";

export const PLATFORM_ACTOR = { userId: "00000000-0000-0000-0000-000000000001" };

export async function makeTenant(name = "Tenant " + randomUUID().slice(0, 6)) {
  return withPlatform(PLATFORM_ACTOR, async (q) => {
    const r = await q.query<{ id: string }>(
      "insert into identity.tenants(name, slug) values ($1, $2) returning id",
      [name, name.toLowerCase().replace(/[^a-z0-9]+/g, "-") + "-" + randomUUID().slice(0, 6)],
    );
    return r.rows[0].id;
  });
}

export async function makeUser(tenantId: string | null, role: "super_admin" | "owner" | "cmo" | "sales", email?: string) {
  return withPlatform(PLATFORM_ACTOR, async (q) => {
    const r = await q.query<{ id: string }>(
      "insert into identity.users(tenant_id, email, name, role, password_hash, status) values ($1, $2, $3, $4, 'x', 'active') returning id",
      [tenantId, email ?? `${role}-${randomUUID().slice(0, 8)}@example.test`, `Test ${role}`, role],
    );
    return r.rows[0].id;
  });
}

/** Two businesses with an owner each, plus a row in every tenant table for each. */
export async function twoTenants() {
  const a = await makeTenant("Alpha Dental");
  const b = await makeTenant("Bravo Freight");
  const ownerA = await makeUser(a, "owner");
  const ownerB = await makeUser(b, "owner");
  await withPlatform(PLATFORM_ACTOR, async (q) => {
    for (const [t, u] of [[a, ownerA], [b, ownerB]]) {
      await q.query(
        "insert into identity.sessions(tenant_id, user_id, token_hash, expires_at) values ($1,$2,$3, now() + interval '1 hour')",
        [t, u, randomUUID()],
      );
      await q.query(
        "insert into identity.invitations(tenant_id, email, role, token_hash, invited_by, expires_at) values ($1,$2,'sales',$3,$4, now() + interval '7 days')",
        [t, `invite-${randomUUID().slice(0, 6)}@example.test`, randomUUID(), u],
      );
      await q.query("insert into platform.audit_log(tenant_id, actor_user_id, actor_role, action) values ($1,$2,'owner','test.seeded')", [t, u]);
      await q.query("insert into billing.credit_ledger(tenant_id, delta, reason, actor_user_id) values ($1, 100, 'seed', $2)", [t, u]);
      await q.query("insert into integrations.routing(tenant_id) values ($1)", [t]);
      await q.query("insert into admin.support_access(tenant_id, requested_by, reason, scope) values ($1,$2,'test','activity')", [t, PLATFORM_ACTOR.userId]);
    }
    await q.query("insert into admin.security_alerts(tenant_id, kind, severity, summary) values ($1,'unusual_login','high','test')", [a]);
    await q.query("insert into integrations.providers(key, display_name, category) values ($1,'Test provider','contacts')", ["p-" + randomUUID().slice(0, 6)]);
  });
  return { a, b, ownerA, ownerB };
}
