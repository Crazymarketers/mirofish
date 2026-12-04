-- Calendar booking: each person's own Google or Microsoft calendar (their sign-in lives in integrations.user_connections),
-- the change notifications we ask their calendar to send, and the meetings booked from leads.

-- ---------- The two calendar providers, as the super admin console lists them ----------
alter table integrations.providers drop constraint providers_category_check;
alter table integrations.providers add constraint providers_category_check
  check (category in ('signals','contacts','verification','voice','ai','payments','ads','research','outreach','calendar'));
insert into integrations.providers(key, display_name, category, status, pillar, business_label, key_type, used_for, backup, sort)
values ('GoogleCalendar', 'Google Calendar', 'calendar', 'disconnected', 'Sales', 'Their own calendar', 'Customer sign-in', 'Free times, meetings with video links, invites', 'None', 40),
       ('Microsoft365', 'Microsoft 365', 'calendar', 'disconnected', 'Sales', 'Their own calendar', 'Customer sign-in', 'Free times, meetings with video links, invites', 'None', 41)
on conflict (key) do nothing;

-- ---------- Change notifications per person (Google channel / Microsoft subscription) ----------
-- notify_token_hash: sha256 of the secret part of the notification address. notify_secret_ct: the channel token / clientState,
-- AES-256-GCM with CONNECTIONS_ENCRYPTION_KEY, bound to tenant:user:provider:notify. Visible only to that person (and the platform).
create table integrations.calendar_channels (
  tenant_id uuid not null references identity.tenants(id),
  user_id uuid not null references identity.users(id),
  provider_key text not null check (length(provider_key) <= 60),
  notify_token_hash text not null unique,
  notify_secret_ct text not null,
  channel_id text check (length(channel_id) <= 200),
  resource_id text check (length(resource_id) <= 200),
  expires_at timestamptz,
  sync_requested_at timestamptz,
  last_synced_at timestamptz,
  created_at timestamptz not null default now(),
  primary key (tenant_id, user_id, provider_key)
);
create index on integrations.calendar_channels(expires_at);
alter table integrations.calendar_channels enable row level security;
alter table integrations.calendar_channels force row level security;
create policy own_calendar on integrations.calendar_channels
  using (app.is_platform() or (tenant_id = app.current_tenant() and user_id = app.current_user_id()))
  with check (app.is_platform() or (tenant_id = app.current_tenant() and user_id = app.current_user_id()));
grant select, insert, update, delete on integrations.calendar_channels to proveandlaunch_app;

-- ---------- Meetings booked from a lead (sales module) ----------
-- No contact address here: the invitee is the lead's contact. join_url is the calendar's own https video link.
create table sales.meetings (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references identity.tenants(id),
  lead_id uuid not null references sales.leads(id) on delete cascade,
  owner_id uuid not null references identity.users(id),
  title text not null check (length(title) between 1 and 200),
  starts_at timestamptz not null,
  ends_at timestamptz not null check (ends_at > starts_at),
  time_zone text not null check (length(time_zone) <= 64),
  join_url text check (join_url is null or (join_url like 'https://%' and length(join_url) <= 500)),
  status text not null default 'scheduled' check (status in ('scheduled','cancelled')),
  response text not null default 'needs_action' check (response in ('needs_action','accepted','declined','tentative')),
  demo boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  cancelled_at timestamptz
);
create index on sales.meetings(tenant_id, owner_id, starts_at);
create index on sales.meetings(tenant_id, lead_id, starts_at desc);
alter table sales.meetings enable row level security;
alter table sales.meetings force row level security;
create policy tenant_isolation on sales.meetings
  using (app.is_platform() or tenant_id = app.current_tenant()) with check (app.is_platform() or tenant_id = app.current_tenant());
grant select, insert, update on sales.meetings to proveandlaunch_app;   -- never deleted: a cancelled meeting stays on the record
