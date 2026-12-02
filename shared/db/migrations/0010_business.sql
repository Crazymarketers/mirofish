-- Phase 2: businesses sign themselves up and run their own team, settings and billing.

-- ---------- identity: security settings a business controls ----------
alter table identity.tenants
  add column require_mfa boolean not null default false,
  add column allowed_domain text check (allowed_domain is null or allowed_domain ~ '^[a-z0-9-]+(\.[a-z0-9-]+)+$'),
  -- "Sign people out after": never longer than the 8-hour absolute session limit.
  add column session_hours int not null default 8 check (session_hours in (1, 8)),
  add column closing_requested_at timestamptz;

alter table identity.invitations
  add column name text check (name is null or length(name) <= 200),
  add column revoked_at timestamptz;

-- Self sign-up before the business exists. Only the functions below can touch these rows.
create table identity.signups (
  id uuid primary key default gen_random_uuid(),
  email citext not null,
  name text not null check (length(trim(name)) between 1 and 200),
  password_hash text not null,
  token_hash text not null unique,          -- the browser's sign-up cookie, hashed
  code_hash text not null,                  -- the 6-digit email code, hashed with the token
  code_expires_at timestamptz not null,
  code_attempts int not null default 0,
  sends int not null default 1,
  last_sent_at timestamptz not null default now(),
  ip text,
  verified_at timestamptz,
  completed_at timestamptz,
  expires_at timestamptz not null,          -- the whole sign-up must finish by then
  created_at timestamptz not null default now()
);
create index on identity.signups(ip, created_at);

create table identity.password_resets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references identity.users(id) on delete cascade,
  token_hash text not null unique,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);
create index on identity.password_resets(user_id, created_at);

alter table identity.signups enable row level security;
alter table identity.signups force row level security;
alter table identity.password_resets enable row level security;
alter table identity.password_resets force row level security;
-- No policies: the app role can't read or write these tables directly.

create or replace function identity.signup_start(p_email text, p_name text, p_hash text, p_code_hash text, p_token_hash text, p_ip text,
  p_code_minutes int, p_flow_hours int, p_max_per_ip int)
returns text language plpgsql volatile security definer set search_path = pg_catalog, public, extensions as $$
begin
  if exists (select 1 from identity.users where email = lower(trim(p_email))::citext) then return 'exists'; end if;
  if (select count(*) from identity.signups where ip = p_ip and created_at > now() - interval '1 hour') >= p_max_per_ip then return 'limited'; end if;
  insert into identity.signups(email, name, password_hash, token_hash, code_hash, code_expires_at, ip, expires_at)
  values (lower(trim(p_email))::citext, trim(p_name), p_hash, p_token_hash, p_code_hash,
          now() + make_interval(mins => p_code_minutes), p_ip, now() + make_interval(hours => p_flow_hours));
  return 'ok';
end $$;

create or replace function identity.signup_check(p_token_hash text)
returns table (id uuid, email text, name text, verified boolean, completed boolean, live boolean)
language sql stable security definer set search_path = pg_catalog, public, extensions as $$
  select id, email::text, name, verified_at is not null, completed_at is not null, expires_at > now()
  from identity.signups where token_hash = p_token_hash
$$;

create or replace function identity.signup_verify(p_token_hash text, p_code_hash text, p_max int)
returns text language plpgsql volatile security definer set search_path = pg_catalog, public, extensions as $$
declare s identity.signups;
begin
  select * into s from identity.signups where token_hash = p_token_hash for update;
  if not found or s.expires_at <= now() or s.completed_at is not null then return 'gone'; end if;
  if s.verified_at is not null then return 'ok'; end if;
  if s.code_attempts >= p_max then return 'locked'; end if;
  if s.code_expires_at <= now() then return 'expired'; end if;
  if s.code_hash <> p_code_hash then
    update identity.signups set code_attempts = code_attempts + 1 where id = s.id;
    return case when s.code_attempts + 1 >= p_max then 'locked' else 'wrong' end;
  end if;
  update identity.signups set verified_at = now() where id = s.id;
  return 'ok';
end $$;

create or replace function identity.signup_newcode(p_token_hash text, p_code_hash text, p_code_minutes int, p_max_sends int, p_cooldown_seconds int)
returns text language plpgsql volatile security definer set search_path = pg_catalog, public, extensions as $$
declare s identity.signups;
begin
  select * into s from identity.signups where token_hash = p_token_hash for update;
  if not found or s.expires_at <= now() or s.completed_at is not null then return 'gone'; end if;
  if s.verified_at is not null then return 'verified'; end if;
  if s.sends >= p_max_sends then return 'limit'; end if;
  if s.last_sent_at > now() - make_interval(secs => p_cooldown_seconds) then return 'wait'; end if;
  update identity.signups set code_hash = p_code_hash, code_attempts = 0, sends = sends + 1, last_sent_at = now(),
    code_expires_at = now() + make_interval(mins => p_code_minutes) where id = s.id;
  return 'ok';
end $$;

-- Creates the business and its owner from a verified sign-up, plus the first invitation if given.
create or replace function identity.signup_complete(p_token_hash text, p_business text, p_slug text, p_industry text, p_team_size text,
  p_plan_key text, p_plan_id uuid, p_seats int, p_invite_email text, p_invite_token_hash text)
returns table (status text, tenant_id uuid, user_id uuid, invitation_id uuid)
language plpgsql volatile security definer set search_path = pg_catalog, public, extensions as $$
declare s identity.signups; t uuid; u uuid; i uuid;
begin
  select * into s from identity.signups where token_hash = p_token_hash for update;
  if not found or s.expires_at <= now() or s.completed_at is not null or s.verified_at is null then
    return query select 'gone'::text, null::uuid, null::uuid, null::uuid; return;
  end if;
  if exists (select 1 from identity.tenants where lower(name) = lower(trim(p_business)) and identity.tenants.status <> 'deleted') then
    return query select 'name_taken'::text, null::uuid, null::uuid, null::uuid; return;
  end if;
  if exists (select 1 from identity.users where email = s.email) then
    return query select 'email_taken'::text, null::uuid, null::uuid, null::uuid; return;
  end if;
  insert into identity.tenants(name, slug, industry, team_size, plan_key, plan_id, seats)
    values (trim(p_business), p_slug, p_industry, p_team_size, p_plan_key, p_plan_id, p_seats) returning id into t;
  insert into identity.users(tenant_id, email, name, role, password_hash, status)
    values (t, s.email, s.name, 'owner', s.password_hash, 'active') returning id into u;
  if p_invite_email is not null then
    insert into identity.invitations(tenant_id, email, role, token_hash, invited_by, expires_at)
      values (t, lower(trim(p_invite_email))::citext, 'sales', p_invite_token_hash, u, now() + interval '7 days') returning id into i;
  end if;
  update identity.signups set completed_at = now(), password_hash = '!' where id = s.id;
  return query select 'ok'::text, t, u, i;
end $$;

-- Invitations: what the join page shows, and accepting one.
create or replace function identity.invitation_lookup(p_token_hash text)
returns table (id uuid, tenant_id uuid, business text, email text, name text, role text, state text)
language sql stable security definer set search_path = pg_catalog, public, extensions as $$
  select i.id, i.tenant_id, t.name, i.email::text, coalesce(i.name, u.name, ''), i.role,
    case when i.accepted_at is not null then 'accepted' when i.revoked_at is not null then 'revoked'
         when i.expires_at <= now() then 'expired' when t.status <> 'active' then 'closed' else 'open' end
  from identity.invitations i join identity.tenants t on t.id = i.tenant_id
  left join identity.users u on u.tenant_id = i.tenant_id and u.email = i.email
  where i.token_hash = p_token_hash
$$;

create or replace function identity.invitation_accept(p_token_hash text, p_name text, p_hash text)
returns table (status text, user_id uuid, tenant_id uuid, role text)
language plpgsql volatile security definer set search_path = pg_catalog, public, extensions as $$
declare i identity.invitations; u uuid; tstatus text;
begin
  select * into i from identity.invitations where token_hash = p_token_hash for update;
  if not found or i.accepted_at is not null or i.revoked_at is not null or i.expires_at <= now() then
    return query select 'gone'::text, null::uuid, null::uuid, null::text; return;
  end if;
  select t.status into tstatus from identity.tenants t where t.id = i.tenant_id;
  if tstatus <> 'active' then return query select 'gone'::text, null::uuid, null::uuid, null::text; return; end if;
  select id into u from identity.users where email = i.email;
  if u is not null then
    -- Only a placeholder made for this same invitation (an owner the console invited) can be claimed.
    update identity.users set name = trim(p_name), password_hash = p_hash, status = 'active'
      where id = u and identity.users.tenant_id = i.tenant_id and identity.users.status = 'invited' and identity.users.role = i.role;
    if not found then return query select 'email_taken'::text, null::uuid, null::uuid, null::text; return; end if;
  else
    insert into identity.users(tenant_id, email, name, role, password_hash, status)
      values (i.tenant_id, i.email, trim(p_name), i.role, p_hash, 'active') returning id into u;
  end if;
  update identity.invitations set accepted_at = now() where id = i.id;
  return query select 'ok'::text, u, i.tenant_id, i.role;
end $$;

-- Password resets. A request for an unknown email does nothing and looks the same to the caller.
create or replace function identity.reset_request(p_email text, p_token_hash text, p_minutes int, p_max_per_hour int)
returns table (user_id uuid, name text, email text)
language plpgsql volatile security definer set search_path = pg_catalog, public, extensions as $$
declare usr identity.users;
begin
  select * into usr from identity.users where identity.users.email = lower(trim(p_email))::citext
    and identity.users.status = 'active' and identity.users.role <> 'super_admin';
  if not found then return; end if;
  if (select count(*) from identity.password_resets r where r.user_id = usr.id and r.created_at > now() - interval '1 hour') >= p_max_per_hour then return; end if;
  insert into identity.password_resets(user_id, token_hash, expires_at) values (usr.id, p_token_hash, now() + make_interval(mins => p_minutes));
  return query select usr.id, usr.name, usr.email::text;
end $$;

create or replace function identity.reset_lookup(p_token_hash text)
returns table (email text, live boolean)
language sql stable security definer set search_path = pg_catalog, public, extensions as $$
  select u.email::text, (r.used_at is null and r.expires_at > now() and u.status = 'active')
  from identity.password_resets r join identity.users u on u.id = r.user_id where r.token_hash = p_token_hash
$$;

create or replace function identity.reset_complete(p_token_hash text, p_hash text)
returns table (user_id uuid, tenant_id uuid, role text)
language plpgsql volatile security definer set search_path = pg_catalog, public, extensions as $$
declare r identity.password_resets; usr identity.users;
begin
  select * into r from identity.password_resets where token_hash = p_token_hash for update;
  if not found or r.used_at is not null or r.expires_at <= now() then return; end if;
  update identity.users u set password_hash = p_hash, failed_attempts = 0, locked_until = null
    where u.id = r.user_id and u.status = 'active' returning * into usr;
  if not found then return; end if;
  update identity.password_resets pr set used_at = now() where pr.user_id = r.user_id and pr.used_at is null;
  update identity.sessions set revoked_at = now() where identity.sessions.user_id = r.user_id and revoked_at is null;
  return query select usr.id, usr.tenant_id, usr.role;
end $$;

-- Business names are unique across ProveAndLaunch, but a member can only see their own business.
create or replace function identity.tenant_name_taken(p_name text, p_except uuid)
returns boolean language sql stable security definer set search_path = pg_catalog, public, extensions as $$
  select exists (select 1 from identity.tenants where lower(name) = lower(trim(p_name)) and status <> 'deleted' and id is distinct from p_except)
$$;

-- Emails are unique across ProveAndLaunch; an owner inviting someone can't see other businesses' people.
create or replace function identity.email_in_use(p_email text)
returns boolean language sql stable security definer set search_path = pg_catalog, public, extensions as $$
  select exists (select 1 from identity.users where email = lower(trim(p_email))::citext)
$$;

-- Sign-in needs the business's two-step rule.
drop function identity.login_lookup(text);
create function identity.login_lookup(p_email text)
returns table (id uuid, tenant_id uuid, role text, name text, password_hash text, mfa_enabled boolean, mfa_secret_enc text,
               status text, locked_until timestamptz, tenant_status text, tenant_require_mfa boolean)
language sql stable security definer set search_path = pg_catalog, public, extensions as $$
  select u.id, u.tenant_id, u.role, u.name, u.password_hash, u.mfa_enabled, u.mfa_secret_enc, u.status, u.locked_until, t.status, coalesce(t.require_mfa, false)
  from identity.users u left join identity.tenants t on t.id = u.tenant_id
  where u.email = lower(trim(p_email))::citext
$$;

-- Sessions never outlive the business's "Sign people out after" setting.
create or replace function identity.create_session(p_user_id uuid, p_token_hash text, p_mfa_passed boolean, p_ip text, p_ua text, p_expires timestamptz)
returns uuid language sql volatile security definer set search_path = pg_catalog, public, extensions as $$
  insert into identity.sessions(tenant_id, user_id, token_hash, mfa_passed, ip, user_agent, expires_at)
  select u.tenant_id, u.id, p_token_hash, p_mfa_passed, p_ip, p_ua,
         least(p_expires, now() + make_interval(hours => coalesce(t.session_hours, 8)))
  from identity.users u left join identity.tenants t on t.id = u.tenant_id where u.id = p_user_id
  returning id;
$$;

revoke execute on all functions in schema identity from public;
grant execute on function identity.signup_start(text,text,text,text,text,text,int,int,int), identity.signup_check(text),
  identity.signup_verify(text,text,int), identity.signup_newcode(text,text,int,int,int),
  identity.signup_complete(text,text,text,text,text,text,uuid,int,text,text),
  identity.invitation_lookup(text), identity.invitation_accept(text,text,text),
  identity.reset_request(text,text,int,int), identity.reset_lookup(text), identity.reset_complete(text,text),
  identity.tenant_name_taken(text,uuid), identity.email_in_use(text), identity.login_lookup(text), identity.create_session(uuid,text,boolean,text,text,timestamptz),
  identity.session_lookup(text), identity.record_login_attempt(text,text,boolean), identity.recent_failures(text,text,timestamptz),
  identity.touch_session(uuid), identity.revoke_session_by_hash(text), identity.mark_login(uuid), identity.last_login(uuid),
  identity.revoke_all_sessions(uuid), identity.mfa_state(uuid), identity.set_mfa_secret(uuid,text), identity.use_mfa_step(uuid,bigint),
  identity.replace_recovery_codes(uuid,text[]), identity.use_recovery_code(uuid,text), identity.code_failed(uuid,int,int)
  to proveandlaunch_app;

-- ---------- business: how the business looks to its customers ----------
create schema if not exists business;
grant usage on schema business to proveandlaunch_app;

create table business.settings (
  tenant_id uuid primary key references identity.tenants(id),
  logo_text text not null default '' check (length(logo_text) <= 14),
  accent text not null default '#D5F500' check (accent ~ '^#[0-9A-Fa-f]{6}$'),
  keep_recordings text not null default '1 year' check (keep_recordings in ('90 days','1 year','2 years')),
  updated_at timestamptz not null default now()
);
alter table business.settings enable row level security;
alter table business.settings force row level security;
create policy tenant_isolation on business.settings using (app.is_platform() or tenant_id = app.current_tenant())
  with check (app.is_platform() or tenant_id = app.current_tenant());
grant select, insert, update on business.settings to proveandlaunch_app;

-- ---------- billing: Stripe customer, invoices, checkouts ----------
create table billing.accounts (
  tenant_id uuid primary key references identity.tenants(id),
  stripe_customer_id text unique,
  subscription_id text,
  card_brand text,
  card_last4 text check (card_last4 is null or card_last4 ~ '^[0-9]{4}$'),
  trial_ends_at timestamptz,
  plan_chosen_at timestamptz,
  payment_failed_at timestamptz,
  failed_amount_cents int,
  updated_at timestamptz not null default now()
);

create table billing.invoices (
  id text primary key,                       -- Stripe invoice id
  tenant_id uuid not null references identity.tenants(id),
  number text,
  amount_cents int not null,
  currency text not null default 'usd',
  status text not null check (status in ('draft','open','paid','void','uncollectible','declined')),
  issued_at timestamptz not null,
  hosted_url text,
  pdf_url text
);
create index on billing.invoices(tenant_id, issued_at desc);

create table billing.checkout_sessions (
  id text primary key,                       -- Stripe Checkout Session id
  tenant_id uuid not null references identity.tenants(id),
  kind text not null check (kind in ('card','credits')),
  credits int check (credits is null or credits > 0),
  amount_cents int,
  status text not null default 'open' check (status in ('open','complete','expired')),
  fulfilled_at timestamptz,
  created_by uuid,
  created_at timestamptz not null default now()
);

create table billing.stripe_events (
  id text primary key,                       -- Stripe event id: each one is handled once
  tenant_id uuid not null references identity.tenants(id),
  type text not null,
  received_at timestamptz not null default now()
);

-- Stripe tells us the customer; the webhook needs the business before it has a context.
create or replace function billing.tenant_for_customer(p_customer text)
returns uuid language sql stable security definer set search_path = pg_catalog, public, extensions as $$
  select tenant_id from billing.accounts where stripe_customer_id = p_customer
$$;
revoke execute on function billing.tenant_for_customer(text) from public;
grant execute on function billing.tenant_for_customer(text) to proveandlaunch_app;

-- A purchase is credited once, however many times Stripe or the return page reports it.
alter table billing.credit_ledger add column ref text;
create unique index credit_ledger_ref on billing.credit_ledger(tenant_id, ref) where ref is not null;

do $$
declare t text;
begin
  foreach t in array array['billing.accounts','billing.invoices','billing.checkout_sessions','billing.stripe_events'] loop
    execute format('alter table %s enable row level security', t);
    execute format('alter table %s force row level security', t);
    execute format('create policy tenant_isolation on %s using (app.is_platform() or tenant_id = app.current_tenant()) with check (app.is_platform() or tenant_id = app.current_tenant())', t);
  end loop;
end $$;
grant select, insert, update on billing.accounts, billing.invoices, billing.checkout_sessions to proveandlaunch_app;
grant select, insert on billing.stripe_events to proveandlaunch_app;
