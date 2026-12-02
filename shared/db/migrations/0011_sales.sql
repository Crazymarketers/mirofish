-- Phase 3: the sales workspace. Prospects found through the integrations contract are cached per business,
-- then worked as lists, leads and logged activity with outcome tags.

create schema if not exists sales;
grant usage on schema sales to proveandlaunch_app;

-- ---------- Cache of prospect data, per business (cache-first: searches and reveals reuse these rows) ----------
create table sales.companies (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references identity.tenants(id),
  ref text not null check (length(ref) between 1 and 200),
  name text not null check (length(name) between 1 and 300),
  industry text not null,
  city text not null default '',
  staff int not null default 0,
  size_band text not null default '',
  website text,
  founded int,
  revenue_band text,
  locations text,
  signals jsonb not null default '[]',
  people_found int not null default 0,
  people_checked_at timestamptz,  -- when the people at this company were last fetched
  refreshed_at timestamptz not null default now(),
  unique (tenant_id, ref)
);

create table sales.contacts (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references identity.tenants(id),
  company_id uuid not null references sales.companies(id) on delete cascade,
  ref text not null check (length(ref) between 1 and 200),
  name text not null check (length(name) between 1 and 300),
  title text not null default '',
  email_masked text,
  phone_masked text,
  email text,                     -- only after a reveal
  phone text,
  verified boolean,               -- null until revealed; false means nothing verified was found
  revealed_at timestamptz,
  revealed_by uuid references identity.users(id),
  refreshed_at timestamptz not null default now(),
  unique (tenant_id, ref)
);
create index on sales.contacts(company_id);

-- People and domains a business must never contact (Compliance & opt-outs).
create table sales.suppressions (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references identity.tenants(id),
  value citext not null check (length(value) between 3 and 320),   -- an email or a domain
  reason text not null default 'Opted out',
  added_by uuid references identity.users(id),
  created_at timestamptz not null default now(),
  unique (tenant_id, value)
);

-- ---------- Lists ----------
create table sales.lists (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references identity.tenants(id),
  name text not null check (length(trim(name)) between 1 and 120),
  why text not null default '' check (length(why) <= 300),
  source text not null default 'search' check (source in ('search','owner','ads','idea')),
  created_by uuid references identity.users(id),
  created_at timestamptz not null default now()
);
create unique index on sales.lists(tenant_id, lower(name));

create table sales.list_members (
  id bigserial primary key,
  tenant_id uuid not null references identity.tenants(id),
  list_id uuid not null references sales.lists(id) on delete cascade,
  company_id uuid not null references sales.companies(id) on delete cascade,
  contact_id uuid references sales.contacts(id) on delete cascade,
  added_by uuid references identity.users(id),
  added_at timestamptz not null default now()
);
create unique index on sales.list_members(list_id, company_id, coalesce(contact_id, '00000000-0000-0000-0000-000000000000'::uuid));

-- ---------- Leads and activity ----------
create table sales.leads (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references identity.tenants(id),
  contact_id uuid not null references sales.contacts(id),
  company_id uuid not null references sales.companies(id),
  owner_id uuid not null references identity.users(id),
  stage text not null default 'new' check (stage in ('new','contacted','meeting','proposal','won','lost')),
  value_cents bigint not null default 0 check (value_cents >= 0 and value_cents <= 100000000000),
  next_step text not null default '' check (length(next_step) <= 200),
  next_at timestamptz,
  last_outcome text check (last_outcome in ('interested','too_expensive','not_now','wrong_fit')),
  lost_reason text check (length(lost_reason) <= 200),
  source text not null default 'search',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, contact_id)
);
create index on sales.leads(tenant_id, owner_id, stage);

create table sales.activities (
  id bigserial primary key,
  tenant_id uuid not null references identity.tenants(id),
  lead_id uuid not null references sales.leads(id) on delete cascade,
  user_id uuid not null references identity.users(id),
  kind text not null check (kind in ('call','email','meeting','text','note','stage')),
  outcome text check (outcome in ('interested','too_expensive','not_now','wrong_fit')),
  notes text not null default '' check (length(notes) <= 2000),
  at timestamptz not null default now()
);
create index on sales.activities(tenant_id, lead_id, at desc);
create index on sales.activities(tenant_id, user_id, at desc);

-- ---------- The owner's sales setup (outcomes, campaigns, listening, enrichment, email, compliance, review, reports, continuity) ----------
create table sales.setup (
  tenant_id uuid primary key references identity.tenants(id),
  data jsonb not null default '{}',
  updated_at timestamptz not null default now(),
  updated_by uuid references identity.users(id)
);

do $$
declare t text;
begin
  foreach t in array array['sales.companies','sales.contacts','sales.suppressions','sales.lists','sales.list_members','sales.leads','sales.activities','sales.setup'] loop
    execute format('alter table %s enable row level security', t);
    execute format('alter table %s force row level security', t);
    execute format('create policy tenant_isolation on %s using (app.is_platform() or tenant_id = app.current_tenant()) with check (app.is_platform() or tenant_id = app.current_tenant())', t);
  end loop;
end $$;

grant select, insert, update on sales.companies, sales.contacts, sales.lists, sales.leads, sales.setup to proveandlaunch_app;
grant select, insert, delete on sales.list_members, sales.suppressions to proveandlaunch_app;
grant select, insert on sales.activities to proveandlaunch_app;    -- activity is a record: never edited or deleted
grant usage on sequence sales.list_members_id_seq, sales.activities_id_seq to proveandlaunch_app;

-- ---------- integrations: provider routing and the call log, for a business's own requests ----------
-- Businesses can't read routing or the call log. These two functions give the server what it needs
-- for the current business only, and the provider name never leaves the server.

-- The routing choice for one capability of the current business, e.g. 'Apollo → Lusha'.
create or replace function integrations.route_for(p_cap text)
returns text language sql stable security definer set search_path = pg_catalog, public, extensions as $$
  select coalesce((select choices ->> p_cap from integrations.routing where tenant_id = app.current_tenant()),
                  case p_cap when 'sig' then 'TheirStack' when 'con' then 'Apollo → Lusha' when 'ver' then 'treg' else null end)
  where app.current_tenant() is not null
$$;

-- Records one provider call for the current business and person. The provider is the first in the route.
create or replace function integrations.record_call(p_cap text, p_operation text, p_credits int, p_cost_cents int, p_result text)
returns void language plpgsql volatile security definer set search_path = pg_catalog, public, extensions as $$
declare v_choice text; v_key text; v_provider uuid;
begin
  if app.current_tenant() is null then raise exception 'record_call needs a business context'; end if;
  if p_credits < 0 or p_credits > 1000 or p_cost_cents < 0 or p_cost_cents > 100000 then raise exception 'record_call: out of range'; end if;
  v_choice := integrations.route_for(p_cap);
  v_key := trim(split_part(split_part(split_part(coalesce(v_choice, ''), '→', 1), '+', 1), ' only', 1));
  select id into v_provider from integrations.providers where key = v_key;
  if v_provider is null then return; end if;
  insert into integrations.provider_calls(tenant_id, user_id, provider_id, operation, credits, cost_cents, result)
  values (app.current_tenant(), app.current_user_id(), v_provider, left(p_operation, 40), p_credits, p_cost_cents, p_result);
end $$;

revoke all on function integrations.route_for(text), integrations.record_call(text, text, int, int, text) from public;
grant execute on function integrations.route_for(text), integrations.record_call(text, text, int, int, text) to proveandlaunch_app;
