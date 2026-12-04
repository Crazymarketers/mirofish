-- RingCentral for businesses that already use it. Each rep connects their own RingCentral user
-- (integrations.user_connections, 0025). This adds what RingCentral needs on top: the rep's line (which of their
-- numbers rings for click-to-call, and the webhook subscription that reports their calls), click-to-calls waiting for
-- RingCentral's first call event, and the business owner's confirmation that automatic recording plays an announcement.

-- The provider row the job runtime keys on (the demo seed also creates it).
insert into integrations.providers(key, display_name, category, status, pillar, business_label, key_type, used_for, backup)
values ('RingCentral', 'RingCentral', 'voice', 'connected', 'Voice', 'Their own phone system', 'Customer sign-in', 'Customer-owned calling', 'Telnyx')
on conflict (key) do nothing;

create table integrations.ringcentral_lines (
  connection_id uuid primary key references integrations.user_connections(id),
  tenant_id uuid not null references identity.tenants(id),
  user_id uuid not null references identity.users(id),
  ring_from text check (ring_from ~ '^\+[1-9][0-9]{7,14}$'),
  own_numbers text[] not null default '{}' check (cardinality(own_numbers) <= 10),
  subscription_id text check (length(subscription_id) <= 100),
  subscription_expires_at timestamptz,
  last_event_at timestamptz,
  setup_error text check (length(setup_error) <= 200),
  updated_at timestamptz not null default now()
);
create index on integrations.ringcentral_lines(subscription_expires_at);
alter table integrations.ringcentral_lines enable row level security;
alter table integrations.ringcentral_lines force row level security;
create policy own_line on integrations.ringcentral_lines
  using (app.is_platform() or (tenant_id = app.current_tenant() and user_id = app.current_user_id()))
  with check (app.is_platform() or (tenant_id = app.current_tenant() and user_id = app.current_user_id()));
grant select, insert, update on integrations.ringcentral_lines to proveandlaunch_app;

-- A click-to-call RingCentral hasn't reported yet: the first call event to the same number from the same rep within a
-- few minutes is that call. Kept 15 minutes, then purged. The number is stored as a privacy fingerprint only.
create table integrations.ringcentral_dials (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references identity.tenants(id),
  user_id uuid not null references identity.users(id),
  lead_id uuid not null,
  call_id uuid,                      -- our call record, when the shared call ledger made one
  ringout_id text not null check (length(ringout_id) <= 100),
  to_hash text not null check (length(to_hash) = 64),
  created_at timestamptz not null default now(),
  claimed_at timestamptz
);
create index on integrations.ringcentral_dials(tenant_id, user_id, to_hash, created_at desc);
alter table integrations.ringcentral_dials enable row level security;
alter table integrations.ringcentral_dials force row level security;
create policy tenant_isolation on integrations.ringcentral_dials
  using (app.is_platform() or tenant_id = app.current_tenant()) with check (app.is_platform() or tenant_id = app.current_tenant());
grant select, insert, update, delete on integrations.ringcentral_dials to proveandlaunch_app;

-- Rulebook 3 (calls): every recorded or transcribed call starts with a recording disclosure. RingCentral plays its own
-- announcement when automatic recording is on, which only the business's RingCentral admin can switch on, so the owner
-- confirms it here. Until then RingCentral recordings and transcripts are not brought into ProveAndLaunch.
create table integrations.ringcentral_settings (
  tenant_id uuid primary key references identity.tenants(id),
  -- The owner says the business uses RingCentral; only then can reps connect their own accounts and call from here.
  enabled_at timestamptz,
  enabled_by uuid,
  announcement_confirmed_at timestamptz,
  announcement_confirmed_by uuid,
  updated_at timestamptz not null default now()
);
alter table integrations.ringcentral_settings enable row level security;
alter table integrations.ringcentral_settings force row level security;
create policy tenant_isolation on integrations.ringcentral_settings
  using (app.is_platform() or tenant_id = app.current_tenant()) with check (app.is_platform() or tenant_id = app.current_tenant());
grant select, insert, update on integrations.ringcentral_settings to proveandlaunch_app;
