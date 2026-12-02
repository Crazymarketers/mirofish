-- Plans: everyone signed in can read; only the platform writes.
create table admin.plans (
  id uuid primary key default gen_random_uuid(),
  key text not null,
  name text not null,
  price_cents int not null check (price_cents >= 0),
  seats_included int not null check (seats_included > 0),
  credits_included int not null check (credits_included >= 0),
  version int not null default 1,
  published_at timestamptz,
  created_at timestamptz not null default now(),
  unique (key, version)
);
alter table admin.plans enable row level security;
alter table admin.plans force row level security;
create policy plans_read on admin.plans for select using (app.has_context());
create policy plans_write on admin.plans for all using (app.is_platform()) with check (app.is_platform());
alter table identity.tenants add constraint tenants_plan_fk foreign key (plan_id) references admin.plans(id);

create table admin.security_alerts (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid references identity.tenants(id),
  kind text not null check (kind in ('unusual_login','mass_export','failed_permission_check','key_leak','brute_force')),
  severity text not null check (severity in ('low','medium','high','critical')),
  summary text not null,
  detail jsonb not null default '{}'::jsonb,
  status text not null default 'open' check (status in ('open','escalated','resolved')),
  created_at timestamptz not null default now(),
  resolved_at timestamptz,
  resolved_by uuid
);

create table admin.incidents (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  severity text not null check (severity in ('minor','major','critical')),
  status text not null default 'investigating' check (status in ('investigating','identified','monitoring','resolved')),
  started_at timestamptz not null default now(),
  resolved_at timestamptz
);
create table admin.incident_updates (
  id uuid primary key default gen_random_uuid(),
  incident_id uuid not null references admin.incidents(id) on delete cascade,
  body text not null,
  author_id uuid,
  at timestamptz not null default now()
);

create table admin.support_access (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references identity.tenants(id),
  requested_by uuid not null,
  reason text not null,
  scope text not null check (scope in ('activity','settings','recordings_and_contacts')),
  status text not null default 'pending' check (status in ('pending','granted','ended','declined')),
  consent_by uuid,
  expires_at timestamptz,
  created_at timestamptz not null default now()
);

create table billing.credit_ledger (
  id bigserial primary key,
  tenant_id uuid not null references identity.tenants(id),
  delta int not null,
  reason text not null,
  actor_user_id uuid,
  created_at timestamptz not null default now()
);
create index on billing.credit_ledger(tenant_id, created_at desc);

create table integrations.providers (
  id uuid primary key default gen_random_uuid(),
  key text not null unique,
  display_name text not null,
  category text not null check (category in ('signals','contacts','verification','voice','ai','payments','ads')),
  status text not null default 'connected' check (status in ('connected','degraded','down','disconnected')),
  credit_balance int,
  last_sync_at timestamptz,
  last_error text,
  adapter_version text not null default '1.0.0'
);

create table integrations.provider_keys (
  id uuid primary key default gen_random_uuid(),
  provider_id uuid not null references integrations.providers(id),
  label text not null default 'Production',
  last4 text not null check (length(last4) = 4),
  vault_ref text not null,          -- pointer into the secrets vault; the key itself is never stored here
  created_at timestamptz not null default now(),
  rotate_by timestamptz not null default now() + interval '90 days',
  revoked_at timestamptz
);

create table integrations.routing (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null unique references identity.tenants(id),
  signals uuid references integrations.providers(id),
  contacts uuid references integrations.providers(id),
  verification uuid references integrations.providers(id),
  voice uuid references integrations.providers(id),
  ai uuid references integrations.providers(id),
  updated_at timestamptz not null default now()
);

create table integrations.provider_calls (
  id bigserial primary key,
  tenant_id uuid not null references identity.tenants(id),
  user_id uuid,
  provider_id uuid not null references integrations.providers(id),
  operation text not null,
  cost_cents int not null default 0,
  result text not null check (result in ('ok','cached','error','timeout','rate_limited')),
  at timestamptz not null default now()
);

-- RLS
do $$
declare t text;
begin
  -- Platform only: businesses never see provider names, keys, routing, alerts or incidents.
  foreach t in array array['admin.security_alerts','admin.incidents','admin.incident_updates','integrations.providers',
                           'integrations.provider_keys','integrations.routing','integrations.provider_calls'] loop
    execute format('alter table %s enable row level security', t);
    execute format('alter table %s force row level security', t);
    execute format('create policy platform_only on %s using (app.is_platform()) with check (app.is_platform())', t);
  end loop;
  -- Tenant-owned, visible to that tenant and the platform.
  foreach t in array array['admin.support_access','billing.credit_ledger'] loop
    execute format('alter table %s enable row level security', t);
    execute format('alter table %s force row level security', t);
    execute format('create policy tenant_isolation on %s using (app.is_platform() or tenant_id = app.current_tenant()) with check (app.is_platform() or tenant_id = app.current_tenant())', t);
  end loop;
end $$;

grant select, insert, update, delete on admin.plans, admin.security_alerts, admin.incidents, admin.incident_updates, admin.support_access,
  integrations.providers, integrations.provider_keys, integrations.routing to proveandlaunch_app;
grant select, insert on billing.credit_ledger, integrations.provider_calls to proveandlaunch_app;
grant usage on sequence billing.credit_ledger_id_seq, integrations.provider_calls_id_seq to proveandlaunch_app;
