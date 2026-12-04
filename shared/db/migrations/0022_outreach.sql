-- Email sequences (outreach) on a business's own sequencer account, or the platform's when the super admin allows it.
-- Numbered 0022 so it sits after the data-provider threads' 0019–0021 whatever order they merge in.

-- ---------- The provider row (super admin console only; businesses never see the name) ----------
alter table integrations.providers drop constraint providers_category_check;
alter table integrations.providers add constraint providers_category_check
  check (category in ('signals','contacts','verification','voice','ai','payments','ads','research','outreach'));
insert into integrations.providers(key, display_name, category, status, pillar, business_label, key_type, used_for, backup, sort)
values ('saleshandy', 'Saleshandy', 'outreach', 'connected', 'Sales data', 'Email sequences', 'Customer sign-in', 'Email sequences: push prospects, enrol, pause, activity', 'None', 50)
on conflict (key) do nothing;

-- ---------- Webhook health per connected account ----------
-- The provider's id for the webhook we registered, whether its last check found it delivering, and when an event last
-- arrived. When it isn't healthy the scheduler polls activity instead (polling fallback).
alter table integrations.tenant_connections
  add column webhook_external_id text check (length(webhook_external_id) <= 200),
  add column webhook_ok boolean not null default false,
  add column webhook_checked_at timestamptz,
  add column webhook_last_event_at timestamptz;

-- ---------- The platform's own sequencer account, lent to a business by the super admin ----------
-- Platform writes; a business may read only its own row (so the server knows which account serves it).
create table integrations.outreach_platform_access (
  tenant_id uuid primary key references identity.tenants(id),
  provider_key text not null check (length(provider_key) <= 60),
  client_id text check (length(client_id) <= 100),     -- the provider's sub-account ("client") that holds this business's sequences
  enabled_by uuid not null,
  enabled_at timestamptz not null default now()
);
alter table integrations.outreach_platform_access enable row level security;
alter table integrations.outreach_platform_access force row level security;
create policy read_own on integrations.outreach_platform_access for select using (app.is_platform() or tenant_id = app.current_tenant());
create policy platform_write on integrations.outreach_platform_access for all using (app.is_platform()) with check (app.is_platform());
grant select, insert, update, delete on integrations.outreach_platform_access to proveandlaunch_app;

-- ---------- Which leads are in which sequence, and where they stand ----------
create table integrations.outreach_enrolments (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references identity.tenants(id),
  lead_id uuid not null,                                     -- sales.leads(id); no cross-module foreign key
  provider_key text not null check (length(provider_key) <= 60),
  external_id text not null check (length(external_id) <= 200),   -- the provider's prospect id
  sequence_id text not null check (length(sequence_id) <= 200),
  sequence_name text not null default '' check (length(sequence_name) <= 200),
  subject_hash text not null check (length(subject_hash) = 64),   -- privacy fingerprint of the address (hashSubject), never the address
  status text not null default 'active' check (status in ('active','paused','removed','finished','replied','bounced','unsubscribed')),
  last_event_at timestamptz,
  polled_at timestamptz,
  created_by uuid not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, lead_id, provider_key, sequence_id)
);
create index on integrations.outreach_enrolments(tenant_id, subject_hash);
create index on integrations.outreach_enrolments(tenant_id, provider_key, status, polled_at);
alter table integrations.outreach_enrolments enable row level security;
alter table integrations.outreach_enrolments force row level security;
create policy tenant_isolation on integrations.outreach_enrolments
  using (app.is_platform() or tenant_id = app.current_tenant()) with check (app.is_platform() or tenant_id = app.current_tenant());
grant select, insert, update, delete on integrations.outreach_enrolments to proveandlaunch_app;

-- ---------- Sales timeline: provider events have no person behind them ----------
alter table sales.activities drop constraint activities_kind_check;
alter table sales.activities add constraint activities_kind_check check (kind in ('call','email','meeting','text','note','stage','sequence'));
alter table sales.activities alter column user_id drop not null;   -- null = recorded by the system (a sequence event)
alter table sales.activities add constraint activities_person_or_sequence check (user_id is not null or kind = 'sequence');

-- Each internal event a sales consumer has applied, so a redelivered event changes nothing (exactly-once effect).
create table sales.event_receipts (
  tenant_id uuid not null references identity.tenants(id),
  event_id bigint not null,
  consumer text not null check (length(consumer) <= 60),
  applied_at timestamptz not null default now(),
  primary key (tenant_id, event_id, consumer)
);
alter table sales.event_receipts enable row level security;
alter table sales.event_receipts force row level security;
create policy tenant_isolation on sales.event_receipts
  using (app.is_platform() or tenant_id = app.current_tenant()) with check (app.is_platform() or tenant_id = app.current_tenant());
grant select, insert on sales.event_receipts to proveandlaunch_app;

-- ---------- Event consumers: how far each has read the outbox (platform only) ----------
-- published_at stays for the future queue worker; consumers keep their own cursor and never mark events published.
create table platform.event_cursors (
  consumer text primary key check (length(consumer) <= 60),
  last_id bigint not null default 0,
  failures int not null default 0,          -- consecutive failures on the event after last_id
  last_error text check (length(last_error) <= 300),
  updated_at timestamptz not null default now()
);
alter table platform.event_cursors enable row level security;
alter table platform.event_cursors force row level security;
create policy platform_only on platform.event_cursors using (app.is_platform()) with check (app.is_platform());
grant select, insert, update on platform.event_cursors to proveandlaunch_app;
-- The sales timeline consumer starts from now: events from before this release aren't replayed onto timelines.
-- (Read from the id sequence: the outbox itself is hidden from a migration by row-level security.)
insert into platform.event_cursors(consumer, last_id) select 'sales.sequence-events', case when is_called then last_value else 0 end from platform.events_outbox_id_seq on conflict do nothing;
