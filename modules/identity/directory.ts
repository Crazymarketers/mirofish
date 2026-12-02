import "server-only";
import type { Queryable } from "@/shared/db/client";

/**
 * The identity module's tables (tenants, users, invitations) as functions other modules may call.
 * Each takes the caller's transaction, so a change and its audit entry still commit together.
 * Callers have already passed their own permission check.
 */

export type TenantStatus = "active" | "suspended" | "deleting" | "deleted";
export type TenantRecord = {
  id: string; slug: string; name: string; city: string; country: string; planKey: string | null; seats: number; status: TenantStatus;
  products: { ideas?: boolean; sales?: boolean } | null; renewsOn: Date | null; deleteAfter: Date | null; createdAt: Date;
};
export type TenantSummary = TenantRecord & { users: number; owner: { id: string; name: string; status: string } | null };

const TENANT_COLS = "id, slug, name, coalesce(city,'') city, coalesce(country,'') country, plan_key, seats, status, products, renews_on, delete_after, created_at";
type TenantRow = { id: string; slug: string; name: string; city: string; country: string; plan_key: string | null; seats: number; status: TenantStatus;
  products: TenantRecord["products"]; renews_on: Date | null; delete_after: Date | null; created_at: Date };
const toTenant = (r: TenantRow): TenantRecord => ({ id: r.id, slug: r.slug, name: r.name, city: r.city, country: r.country, planKey: r.plan_key, seats: r.seats,
  status: r.status, products: r.products, renewsOn: r.renews_on, deleteAfter: r.delete_after, createdAt: r.created_at });

/** Every business that isn't deleted, oldest first, with its seat count in use and its first owner. */
export async function listTenants(q: Queryable): Promise<TenantSummary[]> {
  const r = await q.query<TenantRow & { users: number; owner_id: string | null; owner_name: string | null; owner_status: string | null }>(`
    select t.id, t.slug, t.name, coalesce(t.city,'') city, coalesce(t.country,'') country, t.plan_key, t.seats, t.status, t.products, t.renews_on, t.delete_after, t.created_at,
      (select count(*)::int from identity.users u where u.tenant_id = t.id and u.status <> 'disabled') users,
      o.id owner_id, o.name owner_name, o.status owner_status
    from identity.tenants t
    left join lateral (select id, name, status from identity.users u where u.tenant_id = t.id and u.role = 'owner' order by u.created_at limit 1) o on true
    where t.status <> 'deleted' order by t.created_at`);
  return r.rows.map((x) => ({ ...toTenant(x), users: x.users, owner: x.owner_id ? { id: x.owner_id, name: x.owner_name!, status: x.owner_status! } : null }));
}

export async function getTenant(q: Queryable, id: string): Promise<TenantRecord | null> {
  const r = await q.query<TenantRow>(`select ${TENANT_COLS} from identity.tenants where id = $1`, [id]);
  return r.rows[0] ? toTenant(r.rows[0]) : null;
}

/** Names for display, including deleted businesses (old audit and ledger lines still name them). */
export async function tenantNames(q: Queryable, ids: (string | null | undefined)[]): Promise<Map<string, string>> {
  const list = [...new Set(ids.filter((x): x is string => !!x))];
  if (!list.length) return new Map();
  const r = await q.query<{ id: string; name: string }>("select id, name from identity.tenants where id = any($1::uuid[])", [list]);
  return new Map(r.rows.map((x) => [x.id, x.name]));
}

export type TenantPatch = Partial<{ products: { ideas: boolean; sales: boolean }; status: TenantStatus; suspendedAt: Date | null; deleteAfter: Date | null; planKey: string; planId: string; seats: number }>;
const PATCH_COLS: Record<keyof TenantPatch, string> = { products: "products", status: "status", suspendedAt: "suspended_at", deleteAfter: "delete_after", planKey: "plan_key", planId: "plan_id", seats: "seats" };
export async function updateTenant(q: Queryable, id: string, patch: TenantPatch): Promise<void> {
  const keys = (Object.keys(patch) as (keyof TenantPatch)[]).filter((k) => patch[k] !== undefined);
  if (!keys.length) return;
  // Column names come from the fixed map above, never from input.
  await q.query(`update identity.tenants set ${keys.map((k, i) => `${PATCH_COLS[k]} = $${i + 2}`).join(", ")} where id = $1`, [id, ...keys.map((k) => patch[k])]);
}

export async function tenantNameTaken(q: Queryable, name: string): Promise<boolean> {
  return !!(await q.query("select 1 from identity.tenants where lower(name) = lower($1) and status <> 'deleted'", [name])).rowCount;
}
export async function emailTaken(q: Queryable, email: string): Promise<boolean> {
  return !!(await q.query("select 1 from identity.users where email = $1", [email])).rowCount;
}

/** A new business with its owner invited (they set their own password and MFA when they accept). Returns the business id. */
export async function createTenantWithOwner(q: Queryable, t: { name: string; slug: string; website: string | null; country: string; industry: string | null;
  planKey: string; planId: string; seats: number; products: { ideas: boolean; sales: boolean }; owner: { name: string; email: string }; inviteTokenHash: string; invitedBy: string }): Promise<string> {
  const id = (await q.query<{ id: string }>(`insert into identity.tenants(name, slug, website, country, industry, plan_key, plan_id, seats, products)
    values ($1,$2,$3,$4,$5,$6,$7,$8,$9) returning id`, [t.name, t.slug, t.website, t.country, t.industry, t.planKey, t.planId, t.seats, t.products])).rows[0].id;
  await q.query("insert into identity.users(tenant_id, email, name, role, password_hash, status) values ($1,$2,$3,'owner','!invited','invited')", [id, t.owner.email, t.owner.name]);
  await q.query("insert into identity.invitations(tenant_id, email, role, token_hash, invited_by, expires_at) values ($1,$2,'owner',$3,$4, now() + interval '7 days')",
    [id, t.owner.email, t.inviteTokenHash, t.invitedBy]);
  return id;
}

export async function seatsInUse(q: Queryable, tenantId: string): Promise<number> {
  return (await q.query<{ n: number }>("select count(*)::int n from identity.users where tenant_id = $1 and status <> 'disabled'", [tenantId])).rows[0].n;
}

export type UserRecord = { id: string; name: string; role: string; tenantId: string | null; status: string; mfa: boolean; lastLoginAt: Date | null };
type UserRow = { id: string; name: string; role: string; tenant_id: string | null; status: string; mfa_enabled: boolean; last_login_at: Date | null };
const toUser = (u: UserRow): UserRecord => ({ id: u.id, name: u.name, role: u.role, tenantId: u.tenant_id, status: u.status, mfa: u.mfa_enabled, lastLoginAt: u.last_login_at });
const USER_COLS = "id, name, role, tenant_id, status, mfa_enabled, last_login_at";

/** A business's people, owners first. */
export async function listPeople(q: Queryable, tenantId: string): Promise<UserRecord[]> {
  return (await q.query<UserRow>(`select ${USER_COLS} from identity.users where tenant_id = $1 order by (role = 'owner') desc, status, name`, [tenantId])).rows.map(toUser);
}
export async function getUser(q: Queryable, id: string): Promise<UserRecord | null> {
  const r = await q.query<UserRow>(`select ${USER_COLS} from identity.users where id = $1`, [id]);
  return r.rows[0] ? toUser(r.rows[0]) : null;
}
export async function listOwners(q: Queryable, tenantId: string): Promise<{ id: string; name: string }[]> {
  return (await q.query<{ id: string; name: string }>("select id, name from identity.users where tenant_id = $1 and role = 'owner' order by created_at", [tenantId])).rows;
}
/** First owner's name per business. */
export async function ownerNames(q: Queryable, tenantIds: string[]): Promise<Map<string, string>> {
  const list = [...new Set(tenantIds)];
  if (!list.length) return new Map();
  const r = await q.query<{ tenant_id: string; name: string }>(
    "select distinct on (tenant_id) tenant_id, name from identity.users where tenant_id = any($1::uuid[]) and role = 'owner' order by tenant_id, created_at", [list]);
  return new Map(r.rows.map((x) => [x.tenant_id, x.name]));
}
export async function userNames(q: Queryable, ids: (string | null | undefined)[]): Promise<Map<string, string>> {
  const list = [...new Set(ids.filter((x): x is string => !!x))];
  if (!list.length) return new Map();
  const r = await q.query<{ id: string; name: string }>("select id, name from identity.users where id = any($1::uuid[])", [list]);
  return new Map(r.rows.map((x) => [x.id, x.name]));
}
/** Callers must check canAssignRole first. */
export async function setRole(q: Queryable, userId: string, role: "owner" | "cmo" | "sales"): Promise<void> {
  await q.query("update identity.users set role = $2 where id = $1", [userId, role]);
}
