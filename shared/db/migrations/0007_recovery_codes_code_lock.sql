-- Recovery codes: 8 per user, each works once. Only hashes are stored.
create table identity.recovery_codes (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid references identity.tenants(id),
  user_id uuid not null references identity.users(id) on delete cascade,
  code_hash text not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);
create index on identity.recovery_codes(user_id);
alter table identity.recovery_codes enable row level security;
alter table identity.recovery_codes force row level security;
create policy tenant_isolation on identity.recovery_codes
  using (app.is_platform() or (tenant_id is not null and tenant_id = app.current_tenant()))
  with check (app.is_platform() or (tenant_id is not null and tenant_id = app.current_tenant()));
grant select, insert, update, delete on identity.recovery_codes to proveandlaunch_app;

-- Wrong codes are counted per half-signed-in session. Three wrong codes pause sign-in for 15 minutes.
alter table identity.sessions add column code_failures int not null default 0;

create or replace function identity.replace_recovery_codes(p_user_id uuid, p_hashes text[]) returns void
language sql volatile security definer set search_path = pg_catalog, public, extensions as $$
  delete from identity.recovery_codes where user_id = p_user_id;
  insert into identity.recovery_codes(tenant_id, user_id, code_hash)
  select (select tenant_id from identity.users where id = p_user_id), p_user_id, h from unnest(p_hashes) h;
$$;

create or replace function identity.use_recovery_code(p_user_id uuid, p_hash text) returns boolean
language plpgsql volatile security definer set search_path = pg_catalog, public, extensions as $$
begin
  update identity.recovery_codes set used_at = now()
   where id = (select id from identity.recovery_codes where user_id = p_user_id and code_hash = p_hash and used_at is null limit 1);
  return found;
end $$;

create or replace function identity.code_failed(p_session_id uuid, p_max int, p_lock_minutes int) returns table (failures int, locked_until timestamptz)
language plpgsql volatile security definer set search_path = pg_catalog, public, extensions as $$
declare v_user uuid; v_n int; v_until timestamptz;
begin
  update identity.sessions set code_failures = code_failures + 1 where id = p_session_id returning user_id, code_failures into v_user, v_n;
  if v_n >= p_max then
    v_until := now() + make_interval(mins => p_lock_minutes);
    update identity.users set locked_until = v_until where id = v_user;
    update identity.sessions set revoked_at = now() where id = p_session_id;
  end if;
  return query select v_n, v_until;
end $$;

revoke execute on function identity.replace_recovery_codes(uuid,text[]), identity.use_recovery_code(uuid,text),
  identity.code_failed(uuid,int,int) from public;
grant execute on function identity.replace_recovery_codes(uuid,text[]), identity.use_recovery_code(uuid,text),
  identity.code_failed(uuid,int,int) to proveandlaunch_app;
