-- Privacy (Integration Rulebook 2): one opt-out list shared by every business, and deletion on request within 30 days.
-- The opt-out list keeps a one-way fingerprint (SHA-256 of "email:<address>" or "phone:<digits>") and a masked
-- label, never the address itself, so it can block someone without storing who they are.

create schema if not exists privacy;
grant usage on schema privacy to proveandlaunch_app;

-- ---------- The shared opt-out list. Platform-only: businesses can only ask "is this person opted out?" ----------
create table privacy.opt_outs (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid references identity.tenants(id),   -- the business that recorded it; null when the person or platform staff did
  kind text not null check (kind in ('email','phone')),
  hash text not null unique check (hash ~ '^[0-9a-f]{64}$'),
  masked text not null check (length(masked) between 1 and 80),
  source text not null check (source in ('person','business','console','deletion')),
  note text not null default '' check (length(note) <= 300),
  created_by uuid,
  created_at timestamptz not null default now()
);

alter table privacy.opt_outs enable row level security;
alter table privacy.opt_outs force row level security;
create policy platform_only on privacy.opt_outs using (app.is_platform()) with check (app.is_platform());
grant select, insert, delete on privacy.opt_outs to proveandlaunch_app;

-- ---------- Deletion requests: due 30 days after they arrive ----------
create table privacy.deletion_requests (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid references identity.tenants(id),   -- the business that passed it on; null when the person or platform staff did
  hashes text[] not null check (cardinality(hashes) between 1 and 2),
  masked text not null check (length(masked) between 1 and 160),
  email citext check (length(email) <= 320),         -- kept only while the request is open, to reach the person; cleared on close
  phone text check (length(phone) <= 40),
  channel text not null check (channel in ('web','email','phone','business','other')),
  note text not null default '' check (length(note) <= 500),
  status text not null default 'open' check (status in ('open','done','cancelled')),
  received_at timestamptz not null default now(),
  due_at timestamptz not null default now() + interval '30 days',
  closed_at timestamptz,
  closed_by uuid,
  close_reason text check (length(close_reason) <= 500),
  result jsonb not null default '{}',
  created_by uuid,
  check (status = 'open' or (email is null and phone is null))
);
create index on privacy.deletion_requests(status, due_at);
create index on privacy.deletion_requests(tenant_id, received_at desc);

alter table privacy.deletion_requests enable row level security;
alter table privacy.deletion_requests force row level security;
-- An owner sees the requests their business passed on; only platform staff see the rest or close them.
create policy read_own on privacy.deletion_requests for select using (app.is_platform() or tenant_id = app.current_tenant());
create policy add_own on privacy.deletion_requests for insert with check (app.is_platform() or (tenant_id = app.current_tenant() and status = 'open'));
create policy platform_close on privacy.deletion_requests for update using (app.is_platform()) with check (app.is_platform());
grant select, insert on privacy.deletion_requests to proveandlaunch_app;
grant update (status, closed_at, closed_by, close_reason, result, email, phone) on privacy.deletion_requests to proveandlaunch_app;

-- ---------- Rate limit for the public opt-out page (no grants: only privacy.public_request touches it) ----------
create table privacy.public_hits (
  ip_hash text not null check (ip_hash ~ '^[0-9a-f]{64}$'),
  at timestamptz not null default now()
);
create index on privacy.public_hits(ip_hash, at);
alter table privacy.public_hits enable row level security;
alter table privacy.public_hits force row level security;
revoke all on privacy.public_hits from public;

-- Which of these fingerprints are opted out. Any signed-in business may ask, about people it already knows.
create or replace function privacy.opted_out(p_hashes text[])
returns setof text language sql stable security definer set search_path = pg_catalog, public, extensions as $$
  select o.hash from privacy.opt_outs o
  where o.hash = any(p_hashes[1:500]) and (app.current_tenant() is not null or app.is_platform())
$$;

-- A business records that someone asked not to be contacted. Only ever adds; lifting an opt-out is platform-only.
create or replace function privacy.record_opt_out(p_kind text, p_hash text, p_masked text, p_note text)
returns boolean language plpgsql volatile security definer set search_path = pg_catalog, public, extensions as $$
declare n int;
begin
  if app.current_tenant() is null then raise exception 'record_opt_out needs a business context'; end if;
  insert into privacy.opt_outs(tenant_id, kind, hash, masked, source, note, created_by)
  values (app.current_tenant(), p_kind, p_hash, left(p_masked, 80), 'business', left(coalesce(p_note, ''), 300), app.current_user_id())
  on conflict (hash) do nothing;
  get diagnostics n = row_count;
  return n > 0;
end $$;

-- The public opt-out page: no sign-in. At most 10 requests per network address per hour.
create or replace function privacy.public_request(p_ip_hash text, p_hash text, p_masked text, p_email text, p_delete boolean)
returns text language plpgsql volatile security definer set search_path = pg_catalog, public, extensions as $$
begin
  if (select count(*) from privacy.public_hits where ip_hash = p_ip_hash and at > now() - interval '1 hour') >= 10 then return 'limited'; end if;
  delete from privacy.public_hits where at < now() - interval '1 day';
  insert into privacy.public_hits(ip_hash) values (p_ip_hash);
  insert into privacy.opt_outs(kind, hash, masked, source) values ('email', p_hash, left(p_masked, 80), 'person') on conflict (hash) do nothing;
  if p_delete and not exists (select 1 from privacy.deletion_requests where status = 'open' and p_hash = any(hashes)) then
    insert into privacy.deletion_requests(hashes, masked, email, channel, note)
    values (array[p_hash], left(p_masked, 160), p_email, 'web', 'Sent from the public opt-out page. Check it really is them before deleting.');
  end if;
  return 'ok';
end $$;

revoke all on function privacy.opted_out(text[]), privacy.record_opt_out(text, text, text, text), privacy.public_request(text, text, text, text, boolean) from public;
grant execute on function privacy.opted_out(text[]), privacy.record_opt_out(text, text, text, text), privacy.public_request(text, text, text, text, boolean) to proveandlaunch_app;

-- ---------- sales: erase one person from every business (platform staff only) ----------
-- Deletes their contact record, leads (with activity, AI drafts and list entries, by cascade) and do-not-contact
-- entries that name them, in every business. Matched by the same fingerprints as the opt-out list.
create or replace function sales.erase_people(p_hashes text[])
returns table(o_tenant uuid, o_people int, o_leads int)
language plpgsql volatile security definer set search_path = pg_catalog, public, extensions as $$
declare v_ids uuid[];
begin
  if not app.is_platform() then raise exception 'erase_people is for platform staff only'; end if;
  if cardinality(p_hashes) not between 1 and 10 then raise exception 'erase_people takes 1 to 10 fingerprints'; end if;
  select coalesce(array_agg(c.id), '{}') into v_ids from sales.contacts c
  where (c.email is not null and encode(digest('email:' || lower(trim(c.email)), 'sha256'), 'hex') = any(p_hashes))
     or (c.phone is not null and length(regexp_replace(c.phone, '\D', '', 'g')) >= 7
         and encode(digest('phone:' || right(regexp_replace(c.phone, '\D', '', 'g'), 10), 'sha256'), 'hex') = any(p_hashes));
  return query
    with ppl as (select c.tenant_id, count(*)::int n from sales.contacts c where c.id = any(v_ids) group by c.tenant_id),
         gl as (delete from sales.leads l where l.contact_id = any(v_ids) returning l.tenant_id),
         lds as (select gl.tenant_id, count(*)::int n from gl group by gl.tenant_id),
         gs as (delete from sales.suppressions s where encode(digest('email:' || lower(trim(s.value::text)), 'sha256'), 'hex') = any(p_hashes) returning s.tenant_id),
         t as (select ppl.tenant_id from ppl union select lds.tenant_id from lds union select gs.tenant_id from gs)
    select t.tenant_id, coalesce(ppl.n, 0), coalesce(lds.n, 0) from t left join ppl on ppl.tenant_id = t.tenant_id left join lds on lds.tenant_id = t.tenant_id;
  delete from sales.contacts c where c.id = any(v_ids);
end $$;

-- How many businesses and people a request would touch, before anyone confirms it. Counts only.
create or replace function sales.count_people(p_hashes text[])
returns table(o_businesses int, o_people int)
language sql stable security definer set search_path = pg_catalog, public, extensions as $$
  select count(distinct c.tenant_id)::int, count(*)::int from sales.contacts c
  where app.is_platform() and cardinality(p_hashes) between 1 and 10 and (
     (c.email is not null and encode(digest('email:' || lower(trim(c.email)), 'sha256'), 'hex') = any(p_hashes))
     or (c.phone is not null and length(regexp_replace(c.phone, '\D', '', 'g')) >= 7
         and encode(digest('phone:' || right(regexp_replace(c.phone, '\D', '', 'g'), 10), 'sha256'), 'hex') = any(p_hashes)))
$$;

revoke all on function sales.erase_people(text[]), sales.count_people(text[]) from public;
grant execute on function sales.erase_people(text[]), sales.count_people(text[]) to proveandlaunch_app;

-- ---------- admin: an alert kind for deletion deadlines ----------
alter table admin.security_alerts drop constraint if exists security_alerts_kind_check;
alter table admin.security_alerts add constraint security_alerts_kind_check
  check (kind in ('unusual_login','mass_export','failed_permission_check','key_leak','brute_force','privacy_deadline'));
