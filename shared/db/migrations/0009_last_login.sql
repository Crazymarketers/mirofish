-- "Last sign-in: …" on the sign-in success step, read before this sign-in is recorded.
create or replace function identity.last_login(p_user_id uuid) returns timestamptz
language sql stable security definer set search_path = pg_catalog, public, extensions as $$
  select last_login_at from identity.users where id = p_user_id
$$;
revoke execute on function identity.last_login(uuid) from public;
grant execute on function identity.last_login(uuid) to proveandlaunch_app;
