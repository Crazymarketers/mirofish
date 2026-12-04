-- Security review (2026-12-04), OWASP ASVS L2. Defence in depth in the database, so one missed check in app code
-- can't expose or change data. Nothing here changes what anyone can do today when the app code is right.

-- ---------- M6: a salesperson's own work is kept from colleagues by the database too ----------
-- RLS already keeps businesses apart. These RESTRICTIVE policies add, only for the 'sales' role, that a salesperson
-- reads and writes only the leads they own and what hangs off them. Owners, the platform and system work are unaffected.
create or replace function app.is_sales() returns boolean
language sql stable as $$ select coalesce(app.ctx()->>'r' = 'sales', false) $$;
grant execute on function app.is_sales() to proveandlaunch_app;

create policy sales_own_leads on sales.leads as restrictive for all
  using (not app.is_sales() or owner_id = app.current_user_id())
  with check (not app.is_sales() or owner_id = app.current_user_id());

-- Through the lead: the subquery is itself limited by the policy above.
create policy sales_own_activities on sales.activities as restrictive for all
  using (not app.is_sales() or lead_id in (select id from sales.leads))
  with check (not app.is_sales() or lead_id in (select id from sales.leads));

create policy sales_own_suggestions on ai.suggestions as restrictive for all
  using (not app.is_sales() or lead_id in (select id from sales.leads))
  with check (not app.is_sales() or lead_id in (select id from sales.leads));

create policy sales_own_meetings on sales.meetings as restrictive for all
  using (not app.is_sales() or owner_id = app.current_user_id())
  with check (not app.is_sales() or owner_id = app.current_user_id());

create policy sales_own_calls on integrations.calls as restrictive for all
  using (not app.is_sales() or user_id = app.current_user_id())
  with check (not app.is_sales() or user_id = app.current_user_id());

create policy sales_own_recordings on integrations.call_recordings as restrictive for all
  using (not app.is_sales() or call_id in (select id from integrations.calls))
  with check (not app.is_sales() or call_id in (select id from integrations.calls));

create policy sales_own_texts on integrations.texts as restrictive for all
  using (not app.is_sales() or user_id = app.current_user_id())
  with check (not app.is_sales() or user_id = app.current_user_id());

create policy sales_own_phone_login on integrations.agent_credentials as restrictive for all
  using (not app.is_sales() or user_id = app.current_user_id())
  with check (not app.is_sales() or user_id = app.current_user_id());

create policy sales_own_notifications on sales.notifications as restrictive for all
  using (not app.is_sales() or user_id = app.current_user_id())
  with check (not app.is_sales() or user_id = app.current_user_id());

create policy sales_own_dials on integrations.ringcentral_dials as restrictive for all
  using (not app.is_sales() or user_id = app.current_user_id())
  with check (not app.is_sales() or user_id = app.current_user_id());

-- "This person is already a lead" must still be answered when a colleague holds the lead, without showing the lead.
create or replace function sales.contact_has_lead(p_contact_id uuid) returns boolean
language sql stable security definer set search_path = pg_catalog, public, extensions as $$
  select exists (select 1 from sales.leads where tenant_id = app.current_tenant() and contact_id = p_contact_id)
$$;
revoke execute on function sales.contact_has_lead(uuid) from public;
grant execute on function sales.contact_has_lead(uuid) to proveandlaunch_app;

-- ---------- A business can't change its own status, products or plan terms in the database ----------
-- The tenants row is updatable by its own members under RLS (profile settings). Only the platform (super admin) or
-- system work may change status, suspension, deletion, products or the slug; an owner may change plan only to a real
-- plan with that plan's own seat count; nobody but an owner changes the row at all.
create or replace function identity.guard_tenant_update() returns trigger
language plpgsql set search_path = pg_catalog, public, extensions as $$
declare r text := app.current_role();
begin
  if app.is_platform() or r = 'system' or r is null then return new; end if;
  if r <> 'owner' then raise exception 'Only an owner can change the business' using errcode = '42501'; end if;
  if new.id is distinct from old.id or new.slug is distinct from old.slug or new.status is distinct from old.status
     or new.suspended_at is distinct from old.suspended_at or new.delete_after is distinct from old.delete_after
     or new.deleted_at is distinct from old.deleted_at or new.products is distinct from old.products
     or new.created_at is distinct from old.created_at then
    raise exception 'Only ProveAndLaunch can change that' using errcode = '42501';
  end if;
  if (new.plan_id, new.plan_key, new.seats) is distinct from (old.plan_id, old.plan_key, old.seats)
     and not exists (select 1 from admin.plans p where p.id = new.plan_id and p.key = new.plan_key and p.seats_included = new.seats) then
    raise exception 'That plan isn''t available' using errcode = '42501';
  end if;
  return new;
end $$;
drop trigger if exists guard_tenant_update on identity.tenants;
create trigger guard_tenant_update before update on identity.tenants for each row execute function identity.guard_tenant_update();

-- ---------- M2: wrong passwords from one place can't lock the real person out ----------
-- Adds failures for this email from this address. The app locks an email for the address that failed (5), keeps the
-- per-address limit (20) and only locks the email everywhere after many failures from many places (50).
create or replace function identity.recent_failures_by_pair(p_email text, p_ip text, p_since timestamptz)
returns table (by_email int, by_ip int, by_pair int, last_failure timestamptz, last_pair_failure timestamptz)
language sql stable security definer set search_path = pg_catalog, public, extensions as $$
  with last_ok as (
    select coalesce((select max(at) from identity.login_attempts s where s.email = lower(trim(p_email))::citext and s.success), '-infinity') t
  )
  select
    (select count(*)::int from identity.login_attempts a, last_ok where a.email = lower(trim(p_email))::citext and not a.success and a.at > p_since and a.at > last_ok.t),
    (select count(*)::int from identity.login_attempts a where a.ip = p_ip and not a.success and a.at > p_since),
    (select count(*)::int from identity.login_attempts a, last_ok where a.email = lower(trim(p_email))::citext and a.ip = p_ip and not a.success and a.at > p_since and a.at > last_ok.t),
    (select max(at) from identity.login_attempts a where a.email = lower(trim(p_email))::citext and not a.success),
    (select max(at) from identity.login_attempts a where a.email = lower(trim(p_email))::citext and a.ip = p_ip and not a.success)
$$;
revoke execute on function identity.recent_failures_by_pair(text, text, timestamptz) from public;
grant execute on function identity.recent_failures_by_pair(text, text, timestamptz) to proveandlaunch_app;

-- ---------- M3: sign-up never reveals whether an email already has an account ----------
-- An address that already has an account gets a sign-up row like any other, so the page moves to "check your email"
-- either way; its code can never be verified, and the app emails the account holder "you already have an account"
-- instead of a code. The per-address limit is checked first so its answer doesn't depend on the email either.
alter table identity.signups add column if not exists existing boolean not null default false;

create or replace function identity.signup_start(p_email text, p_name text, p_hash text, p_code_hash text, p_token_hash text, p_ip text,
  p_code_minutes int, p_flow_hours int, p_max_per_ip int)
returns text language plpgsql volatile security definer set search_path = pg_catalog, public, extensions as $$
declare e boolean;
begin
  if (select count(*) from identity.signups where ip = p_ip and created_at > now() - interval '1 hour') >= p_max_per_ip then return 'limited'; end if;
  e := exists (select 1 from identity.users where email = lower(trim(p_email))::citext);
  insert into identity.signups(email, name, password_hash, token_hash, code_hash, code_expires_at, ip, expires_at, existing)
  values (lower(trim(p_email))::citext, trim(p_name), case when e then '' else p_hash end, p_token_hash, p_code_hash,
          now() + make_interval(mins => p_code_minutes), p_ip, now() + make_interval(hours => p_flow_hours), e);
  return case when e then 'exists' else 'ok' end;
end $$;

create or replace function identity.signup_verify(p_token_hash text, p_code_hash text, p_max int)
returns text language plpgsql volatile security definer set search_path = pg_catalog, public, extensions as $$
declare s identity.signups;
begin
  select * into s from identity.signups where token_hash = p_token_hash for update;
  if not found or s.expires_at <= now() or s.completed_at is not null then return 'gone'; end if;
  if s.verified_at is not null then return 'ok'; end if;
  if s.code_attempts >= p_max then return 'locked'; end if;
  if s.code_expires_at <= now() then return 'expired'; end if;
  -- An existing account's sign-up row never verifies: every code is wrong, exactly as a mistyped one.
  if s.existing or s.code_hash <> p_code_hash then
    update identity.signups set code_attempts = code_attempts + 1 where id = s.id;
    return case when s.code_attempts + 1 >= p_max then 'locked' else 'wrong' end;
  end if;
  update identity.signups set verified_at = now() where id = s.id;
  return 'ok';
end $$;

create or replace function identity.signup_is_existing(p_token_hash text) returns boolean
language sql stable security definer set search_path = pg_catalog, public, extensions as $$
  select coalesce((select existing from identity.signups where token_hash = p_token_hash), false)
$$;
revoke execute on function identity.signup_is_existing(text) from public;
grant execute on function identity.signup_is_existing(text) to proveandlaunch_app;
