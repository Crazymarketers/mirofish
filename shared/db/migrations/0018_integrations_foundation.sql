-- Integrations foundation: each business's own connected accounts (OAuth tokens, encrypted), webhook receipts,
-- links from provider ids to our records, a normalised per-business store, and the lookup ledger.

-- ---------- Business-owned accounts (calendar, phone system, sequencer) ----------
-- Tokens are AES-256-GCM ciphertext (CONNECTIONS_ENCRYPTION_KEY) bound to tenant + provider; the app never sends them to a browser.
create table integrations.tenant_connections (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references identity.tenants(id),
  provider_key text not null check (length(provider_key) <= 60),
  account_label text not null check (length(account_label) <= 120),
  access_ct text not null,
  refresh_ct text,
  expires_at timestamptz,
  scopes text[] not null default '{}',
  webhook_token_hash text unique,
  webhook_secret_ct text,
  status text not null default 'active' check (status in ('active','needs_reconnect','disconnected')),
  created_by uuid not null,
  created_at timestamptz not null default now(),
  refreshed_at timestamptz,
  unique (tenant_id, provider_key)
);
alter table integrations.tenant_connections enable row level security;
alter table integrations.tenant_connections force row level security;
create policy tenant_isolation on integrations.tenant_connections
  using (app.is_platform() or tenant_id = app.current_tenant()) with check (app.is_platform() or tenant_id = app.current_tenant());
grant select, insert, update, delete on integrations.tenant_connections to proveandlaunch_app;

-- ---------- Webhooks: one receipt per provider event (idempotency), platform only ----------
create table integrations.webhook_receipts (
  provider_key text not null check (length(provider_key) <= 60),
  event_id text not null check (length(event_id) <= 200),
  tenant_id uuid references identity.tenants(id),
  kind text not null check (length(kind) <= 40),
  outcome text not null check (outcome in ('published','ignored','failed')),
  received_at timestamptz not null default now(),
  primary key (provider_key, event_id)
);
alter table integrations.webhook_receipts enable row level security;
alter table integrations.webhook_receipts force row level security;
create policy platform_only on integrations.webhook_receipts using (app.is_platform()) with check (app.is_platform());
grant select, insert on integrations.webhook_receipts to proveandlaunch_app;

-- Claims an event once. Callable from the business's own context (verified webhook work runs as that business)
-- without letting a business read or write any other receipt.
create or replace function integrations.claim_webhook(p_provider text, p_event text, p_tenant uuid, p_kind text, p_outcome text)
returns boolean language plpgsql volatile security definer set search_path = pg_catalog, public, extensions as $$
declare n int;
begin
  if not app.is_platform() and (app.current_tenant() is null or p_tenant is distinct from app.current_tenant()) then
    raise exception 'claim_webhook: wrong business';
  end if;
  insert into integrations.webhook_receipts(provider_key, event_id, tenant_id, kind, outcome)
  values (left(p_provider, 60), left(p_event, 200), p_tenant, left(p_kind, 40), p_outcome) on conflict do nothing;
  get diagnostics n = row_count;
  return n = 1;
end $$;
revoke all on function integrations.claim_webhook(text, text, uuid, text, text) from public;
grant execute on function integrations.claim_webhook(text, text, uuid, text, text) to proveandlaunch_app;

-- ---------- Which of our records a provider's id stands for (per business) ----------
create table integrations.external_refs (
  tenant_id uuid not null references identity.tenants(id),
  provider_key text not null check (length(provider_key) <= 60),
  external_id text not null check (length(external_id) <= 200),
  entity text not null check (entity in ('lead','call','event')),
  our_id uuid not null,
  -- privacy fingerprints (hashSubject) of the person the link is about: erasure deletes the link, opt-out checks read it
  subject_hashes text[] not null default '{}' check (cardinality(subject_hashes) <= 4),
  created_at timestamptz not null default now(),
  primary key (tenant_id, provider_key, external_id)
);
create index on integrations.external_refs(provider_key, external_id);
create index on integrations.external_refs using gin (subject_hashes);
alter table integrations.external_refs enable row level security;
alter table integrations.external_refs force row level security;
create policy tenant_isolation on integrations.external_refs
  using (app.is_platform() or tenant_id = app.current_tenant()) with check (app.is_platform() or tenant_id = app.current_tenant());
grant select, insert, update, delete on integrations.external_refs to proveandlaunch_app;

-- ---------- Normalised provider records, per business (never shared: no provider allows it) ----------
create table integrations.records (
  tenant_id uuid not null references identity.tenants(id),
  kind text not null check (kind in ('company','contact')),
  source text not null check (length(source) <= 60),
  external_id text not null check (length(external_id) <= 200),
  data jsonb not null,
  email_hash text,                -- privacy fingerprint sha256('email:<address>'), for deletion requests
  phone_hash text,                -- sha256('phone:<last 10 digits>')
  retrieved_at timestamptz not null default now(),
  last_verified_at timestamptz,
  primary key (tenant_id, kind, source, external_id)
);
create index on integrations.records(tenant_id, kind, external_id);
create index on integrations.records(email_hash) where email_hash is not null;
create index on integrations.records(phone_hash) where phone_hash is not null;

-- ---------- One row per billable lookup (append-only) ----------
create table integrations.lookup_ledger (
  id bigserial primary key,
  tenant_id uuid not null references identity.tenants(id),
  user_id uuid,
  operation text not null check (length(operation) <= 40),
  subject_ref text not null check (length(subject_ref) <= 200),
  provider_key text not null check (length(provider_key) <= 60),
  served_from text not null check (served_from in ('provider','store','mock')),
  cost_cents int not null check (cost_cents >= 0),
  credits_charged int not null check (credits_charged >= 0),
  job_id bigint,
  at timestamptz not null default now()
);
create index on integrations.lookup_ledger(tenant_id, at desc);

do $$
declare t text;
begin
  foreach t in array array['integrations.records','integrations.lookup_ledger'] loop
    execute format('alter table %s enable row level security', t);
    execute format('alter table %s force row level security', t);
    execute format('create policy tenant_isolation on %s using (app.is_platform() or tenant_id = app.current_tenant()) with check (app.is_platform() or tenant_id = app.current_tenant())', t);
  end loop;
end $$;
grant select, insert, update, delete on integrations.records to proveandlaunch_app;
grant select, insert on integrations.lookup_ledger to proveandlaunch_app;
grant usage on sequence integrations.lookup_ledger_id_seq to proveandlaunch_app;
