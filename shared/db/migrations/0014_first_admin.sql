-- One-time creation of the first super admin on a fresh install (the /setup page).
-- Both functions run as the owner, so the app never needs a platform context to call them.

create or replace function identity.platform_has_admin() returns boolean
language sql stable security definer set search_path = pg_catalog, public, extensions as $$
  select exists (select 1 from identity.users where role = 'super_admin');
$$;

-- Returns the new user's id, or null when a super admin already exists. The advisory lock
-- makes two simultaneous requests queue, so only one can ever succeed.
create or replace function identity.create_first_admin(p_email text, p_name text, p_hash text)
returns uuid language plpgsql volatile security definer set search_path = pg_catalog, public, extensions as $$
declare v_id uuid;
begin
  perform pg_advisory_xact_lock(hashtext('identity.create_first_admin'));
  if exists (select 1 from identity.users where role = 'super_admin') then
    return null;
  end if;
  insert into identity.users(tenant_id, email, name, role, password_hash, status)
  values (null, lower(trim(p_email))::citext, p_name, 'super_admin', p_hash, 'active')
  returning id into v_id;
  return v_id;
end $$;

revoke execute on function identity.platform_has_admin(), identity.create_first_admin(text, text, text) from public;
grant execute on function identity.platform_has_admin(), identity.create_first_admin(text, text, text) to proveandlaunch_app;
