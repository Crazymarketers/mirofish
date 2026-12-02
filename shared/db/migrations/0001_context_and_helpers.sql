-- Module schemas. Each module owns its schema; modules never read each other's tables.
create schema if not exists app;
create schema if not exists identity;
create schema if not exists platform;
create schema if not exists admin;
create schema if not exists billing;
create schema if not exists integrations;

-- The request context is set per transaction by shared/db/tenant.ts as
-- set_config('app.ctx', '<base64 json>.<hmac>', true). It is signed with a key
-- that only the owner role can read, so SQL running as proveandlaunch_app (including
-- an injected statement) cannot forge a platform or cross-tenant context.
create table if not exists app.context_key (id int primary key default 1 check (id = 1), key bytea not null);
revoke all on app.context_key from public;

create or replace function app.ctx() returns jsonb
language plpgsql stable security definer set search_path = pg_catalog, public, extensions
as $$
declare
  raw text := current_setting('app.ctx', true);
  payload text;
  sig text;
  k bytea;
begin
  if raw is null or raw = '' or position('.' in raw) = 0 then return null; end if;
  payload := split_part(raw, '.', 1);
  sig := split_part(raw, '.', 2);
  select key into k from app.context_key where id = 1;
  if k is null then return null; end if;
  if encode(hmac(payload::bytea, k, 'sha256'), 'hex') <> sig then return null; end if;
  return convert_from(decode(payload, 'base64'), 'UTF8')::jsonb;
exception when others then
  return null;
end $$;

create or replace function app.current_tenant() returns uuid
language sql stable as $$ select nullif(app.ctx()->>'t', '')::uuid $$;

create or replace function app.current_user_id() returns uuid
language sql stable as $$ select nullif(app.ctx()->>'u', '')::uuid $$;

create or replace function app.current_role() returns text
language sql stable as $$ select app.ctx()->>'r' $$;

create or replace function app.is_platform() returns boolean
language sql stable as $$ select coalesce(app.ctx()->>'r' = 'super_admin', false) $$;

create or replace function app.has_context() returns boolean
language sql stable as $$ select app.ctx() is not null $$;

grant usage on schema app, identity, platform, admin, billing, integrations to proveandlaunch_app;
grant execute on function app.ctx(), app.current_tenant(), app.current_user_id(), app.current_role(), app.is_platform(), app.has_context() to proveandlaunch_app;
