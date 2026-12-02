-- One-time use of TOTP codes: remember the last accepted 30-second step.
alter table identity.users add column mfa_last_step bigint not null default 0;

create or replace function identity.revoke_all_sessions(p_user_id uuid) returns void
language sql volatile security definer set search_path = pg_catalog, public, extensions as $$
  update identity.sessions set revoked_at = now() where user_id = p_user_id and revoked_at is null;
$$;

create or replace function identity.mfa_state(p_user_id uuid)
returns table (mfa_secret_enc text, mfa_enabled boolean, mfa_last_step bigint)
language sql stable security definer set search_path = pg_catalog, public, extensions as $$
  select mfa_secret_enc, mfa_enabled, mfa_last_step from identity.users where id = p_user_id
$$;

-- Only while MFA is still off: an enrolled secret can't be swapped from a half-signed-in session.
create or replace function identity.set_mfa_secret(p_user_id uuid, p_enc text) returns boolean
language plpgsql volatile security definer set search_path = pg_catalog, public, extensions as $$
begin
  update identity.users set mfa_secret_enc = p_enc where id = p_user_id and not mfa_enabled;
  return found;
end $$;

-- Accepts a step only if it is newer than the last one used. Turns MFA on at first use.
create or replace function identity.use_mfa_step(p_user_id uuid, p_step bigint) returns boolean
language plpgsql volatile security definer set search_path = pg_catalog, public, extensions as $$
begin
  update identity.users set mfa_last_step = p_step, mfa_enabled = true
   where id = p_user_id and mfa_secret_enc is not null and mfa_last_step < p_step;
  return found;
end $$;

revoke execute on function identity.revoke_all_sessions(uuid), identity.mfa_state(uuid), identity.set_mfa_secret(uuid,text),
  identity.use_mfa_step(uuid,bigint) from public;
grant execute on function identity.revoke_all_sessions(uuid), identity.mfa_state(uuid), identity.set_mfa_secret(uuid,text),
  identity.use_mfa_step(uuid,bigint) to proveandlaunch_app;
