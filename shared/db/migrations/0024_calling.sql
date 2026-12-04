-- Calling and texting: business phone numbers on the platform's voice account, click-to-call from the browser with a
-- recording-consent message, encrypted recordings and transcripts per business, texts after carrier (A2P 10DLC)
-- registration, and the national Do Not Call list. Provider-neutral: a business's own phone system (RingCentral)
-- writes the same call rows through the integrations facade.
-- Numbered 0024 so it sits after the data, sequence and calendar threads' 0019–0023 whatever order they merge in.

-- ---------- The provider row (super admin console only; businesses never see the name) ----------
insert into integrations.providers(key, display_name, category, status, pillar, business_label, key_type, used_for, backup, sort)
values ('Telnyx', 'Telnyx', 'voice', 'connected', 'Voice', 'Calling and texting', 'Platform key', 'Business numbers, browser calls, recordings, transcripts and texts', 'Customer RingCentral', 60)
on conflict (key) do nothing;

-- Calls, numbers and texts link provider ids back to our rows.
alter table integrations.external_refs drop constraint external_refs_entity_check;
alter table integrations.external_refs add constraint external_refs_entity_check check (entity in ('lead','call','event','number','text'));

-- ---------- The business's sub-resources on the platform's voice account ----------
-- One messaging profile per business: carriers' STOP blocks apply per profile, and spend limits sit on it.
create table integrations.telephony_accounts (
  tenant_id uuid primary key references identity.tenants(id),
  provider_key text not null check (length(provider_key) <= 60),
  messaging_profile_id text check (length(messaging_profile_id) <= 200),
  record_calls boolean not null default true,                    -- the owner's choice; recorded calls always play the consent message first
  updated_by uuid,
  created_at timestamptz not null default now()
);

-- ---------- Phone numbers each business holds, billed monthly in credits ----------
create table integrations.phone_numbers (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references identity.tenants(id),
  provider_key text not null check (length(provider_key) <= 60),
  external_id text check (length(external_id) <= 200),          -- the provider's number or order id
  e164 text not null check (e164 ~ '^\+[1-9][0-9]{6,14}$'),
  locality text not null default '' check (length(locality) <= 120),
  status text not null default 'ordering' check (status in ('ordering','active','suspended','released','failed')),
  texting text not null default 'unregistered' check (texting in ('unregistered','pending','approved','failed')),
  monthly_credits int not null check (monthly_credits between 0 and 10000),
  next_charge_at timestamptz,
  ordered_by uuid not null,
  created_at timestamptz not null default now(),
  released_at timestamptz
);
-- One business at a time per number, while it is held.
create unique index on integrations.phone_numbers(e164) where status <> 'released' and status <> 'failed';
create index on integrations.phone_numbers(tenant_id, status);
create index on integrations.phone_numbers(next_charge_at) where status in ('active','suspended');

-- ---------- Each rep's browser phone (a per-person login on the voice account) ----------
create table integrations.agent_credentials (
  tenant_id uuid not null references identity.tenants(id),
  user_id uuid not null,
  provider_key text not null check (length(provider_key) <= 60),
  credential_id text not null check (length(credential_id) <= 200),
  sip_username text not null check (length(sip_username) <= 200),
  created_at timestamptz not null default now(),
  primary key (tenant_id, user_id, provider_key)
);

-- ---------- Calls: one row per call, whichever provider carried it ----------
create table integrations.calls (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references identity.tenants(id),
  lead_id uuid,                                             -- sales.leads(id); null when no lead matched; no cross-module key
  user_id uuid,                                             -- the rep; null for an unmatched inbound call
  provider_key text not null check (length(provider_key) <= 60),
  external_id text check (length(external_id) <= 200),      -- the provider's id for the call (Telnyx: the lead leg)
  agent_leg_id text check (length(agent_leg_id) <= 200),    -- Telnyx: the rep's browser leg
  direction text not null default 'outbound' check (direction in ('outbound','inbound')),
  number_id uuid references integrations.phone_numbers(id),
  peer_hash text check (length(peer_hash) = 64),            -- privacy fingerprint of the other party's number, never the number
  peer_masked text check (length(peer_masked) <= 40),
  peer_ct text check (length(peer_ct) <= 400),              -- AES-256-GCM: the number being dialled, only while the call is live
  status text not null default 'dialing' check (status in ('dialing','ringing','answered','completed','failed','blocked')),
  recorded boolean not null default false,
  consent_source text check (consent_source in ('played','provider_announcement')),
  consent_at timestamptz,
  started_at timestamptz not null default now(),
  answered_at timestamptz,
  ended_at timestamptz,
  duration_sec int check (duration_sec between 0 and 86400),
  end_reason text check (length(end_reason) <= 60),
  recording_status text not null default 'none' check (recording_status in ('none','pending','stored','provider','failed','deleted')),
  recording_ref text check (length(recording_ref) <= 300),  -- our storage key, or the provider's reference
  recording_bytes int check (recording_bytes between 0 and 50000000),
  transcript_ct text check (length(transcript_ct) <= 400000),   -- AES-256-GCM, bound to business and call
  transcript_at timestamptz,
  credits int not null default 0 check (credits between 0 and 100000),
  created_at timestamptz not null default now(),
  unique (tenant_id, provider_key, external_id)
);
create index on integrations.calls(tenant_id, lead_id, started_at desc);
create index on integrations.calls(tenant_id, peer_hash);
create index on integrations.calls(status, started_at) where status in ('dialing','ringing','answered');

-- Recording audio, encrypted, when no object store is bound (local and tests). Production uses the R2 bucket.
create table integrations.call_recordings (
  call_id uuid primary key references integrations.calls(id) on delete cascade,
  tenant_id uuid not null references identity.tenants(id),
  content_type text not null check (content_type in ('audio/mpeg','audio/wav')),
  ciphertext bytea not null check (octet_length(ciphertext) <= 50000000),
  created_at timestamptz not null default now()
);

-- ---------- Texts ----------
create table integrations.texts (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references identity.tenants(id),
  lead_id uuid,
  user_id uuid,
  provider_key text not null check (length(provider_key) <= 60),
  external_id text check (length(external_id) <= 200),
  direction text not null check (direction in ('outbound','inbound')),
  number_id uuid references integrations.phone_numbers(id),
  peer_hash text not null check (length(peer_hash) = 64),
  peer_masked text not null check (length(peer_masked) <= 40),
  body_ct text not null check (length(body_ct) <= 20000),   -- AES-256-GCM, bound to business and text
  keyword text check (keyword in ('stop','start','help')),
  status text not null default 'queued' check (status in ('queued','sent','delivered','failed','received')),
  segments int not null default 1 check (segments between 1 and 20),
  credits int not null default 0 check (credits between 0 and 1000),
  created_at timestamptz not null default now()
);
create unique index on integrations.texts(tenant_id, provider_key, external_id) where external_id is not null;
create index on integrations.texts(tenant_id, lead_id, created_at desc);
create index on integrations.texts(tenant_id, peer_hash);

-- ---------- Carrier registration for business texting (A2P 10DLC) ----------
-- The owner fills in the business details; the super admin submits them (registration costs money).
create table integrations.texting_registrations (
  tenant_id uuid primary key references identity.tenants(id),
  status text not null default 'draft' check (status in ('draft','submitted','pending','approved','rejected')),
  details_ct text not null check (length(details_ct) <= 40000),   -- AES-256-GCM: the business details, including the tax number
  summary jsonb not null default '{}',                            -- what may be shown: legal name, use case, masked tax number
  brand_id text check (length(brand_id) <= 100),
  campaign_id text check (length(campaign_id) <= 100),
  campaign_status text check (length(campaign_status) <= 60),
  note text check (length(note) <= 500),                          -- why it was rejected, in our words
  updated_by uuid not null,
  updated_at timestamptz not null default now(),
  submitted_by uuid,
  submitted_at timestamptz,
  checked_at timestamptz
);

do $$
declare t text;
begin
  foreach t in array array['integrations.telephony_accounts','integrations.phone_numbers','integrations.agent_credentials','integrations.calls',
    'integrations.call_recordings','integrations.texts','integrations.texting_registrations'] loop
    execute format('alter table %s enable row level security', t);
    execute format('alter table %s force row level security', t);
    execute format('create policy tenant_isolation on %s using (app.is_platform() or tenant_id = app.current_tenant()) with check (app.is_platform() or tenant_id = app.current_tenant())', t);
  end loop;
end $$;
grant select, insert, update on integrations.telephony_accounts, integrations.phone_numbers, integrations.agent_credentials, integrations.calls,
  integrations.texts, integrations.texting_registrations to proveandlaunch_app;
grant select, insert, update, delete on integrations.call_recordings to proveandlaunch_app;
grant delete on integrations.agent_credentials to proveandlaunch_app;

-- ---------- The National Do Not Call Registry (platform-wide) ----------
-- Fingerprints only (hashSubject: sha256 of "phone:<last 10 digits>"), imported by staff from the FTC download.
-- Businesses can't read it: dnc_listed() answers yes or no for one number.
create table integrations.national_dnc (
  hash text primary key check (length(hash) = 64),
  area_code text not null check (area_code ~ '^[0-9]{3}$'),
  added_at timestamptz not null default now()
);
create table integrations.dnc_imports (
  id bigserial primary key,
  area_codes text[] not null,
  added int not null check (added >= 0),
  removed int not null default 0 check (removed >= 0),
  source text not null check (length(source) <= 200),
  imported_by uuid not null,
  imported_at timestamptz not null default now()
);
alter table integrations.national_dnc enable row level security;
alter table integrations.national_dnc force row level security;
alter table integrations.dnc_imports enable row level security;
alter table integrations.dnc_imports force row level security;
create policy platform_only on integrations.national_dnc using (app.is_platform()) with check (app.is_platform());
create policy platform_only on integrations.dnc_imports using (app.is_platform()) with check (app.is_platform());
grant select, insert, delete on integrations.national_dnc to proveandlaunch_app;
grant select, insert on integrations.dnc_imports to proveandlaunch_app;
grant usage on sequence integrations.dnc_imports_id_seq to proveandlaunch_app;

-- Is this number on the registry, and when was the registry last refreshed (the FTC requires every 31 days)?
create or replace function integrations.dnc_listed(p_hash text)
returns table(listed boolean, refreshed_at timestamptz) language sql stable security definer set search_path = pg_catalog, public, extensions as $$
  select exists (select 1 from integrations.national_dnc where hash = p_hash),
         (select max(imported_at) from integrations.dnc_imports)
  where app.current_tenant() is not null or app.is_platform()
$$;
revoke all on function integrations.dnc_listed(text) from public;
grant execute on function integrations.dnc_listed(text) to proveandlaunch_app;

-- Which business holds a number (inbound texts and calls arrive addressed to it). Platform only.
-- (No function needed: webhook processing reads phone_numbers as the platform.)

-- ---------- The assistant writes a call summary from the transcript ----------
alter table ai.suggestions drop constraint suggestions_kind_check;
alter table ai.suggestions add constraint suggestions_kind_check check (kind in ('brief','follow_up','summary','call_summary'));
alter table ai.suggestions drop constraint suggestions_status_check;
alter table ai.suggestions add constraint suggestions_status_check check (status in ('pending','ready','draft','approved','rejected'));
alter table ai.suggestions add column call_id uuid;    -- integrations.calls(id) for a call summary; no cross-module key
create unique index on ai.suggestions(tenant_id, call_id) where call_id is not null;
create index on ai.suggestions(status, created_at) where status = 'pending';
-- The scheduled writer fills a pending call summary in place (the rep's decision columns stay as before).
grant update (sources, flags, engine, credits) on ai.suggestions to proveandlaunch_app;

-- ---------- Sales timeline: calls and texts the system records ----------
alter table sales.activities drop constraint activities_person_or_sequence;
alter table sales.activities add constraint activities_person_or_system check (user_id is not null or kind in ('sequence','call','text'));

-- The sales timeline consumer for calls and texts starts from now.
insert into platform.event_cursors(consumer, last_id) select 'sales.call-events', case when is_called then last_value else 0 end from platform.events_outbox_id_seq on conflict do nothing;
insert into platform.event_cursors(consumer, last_id) select 'ai.call-summaries', case when is_called then last_value else 0 end from platform.events_outbox_id_seq on conflict do nothing;
