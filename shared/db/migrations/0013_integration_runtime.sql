-- Live provider adapters: the secrets vault, the job queue, per-provider breaker and rate state, a cache of
-- search results per business, and where each stored prospect record came from.
-- All integrations tables stay platform-only: businesses never see provider names, keys, jobs or calls.

-- ---------- Vault: provider secrets, encrypted with VAULT_ENCRYPTION_KEY (AES-256-GCM) ----------
create table integrations.vault_secrets (
  ref text primary key check (ref like 'vault://%'),
  ciphertext text not null,
  created_at timestamptz not null default now()
);

-- ---------- Jobs: every provider call is a job with attempts, a deadline and an outcome ----------
create table integrations.jobs (
  id bigserial primary key,
  tenant_id uuid references identity.tenants(id),
  user_id uuid,
  provider_key text not null,
  operation text not null check (length(operation) <= 40),
  payload jsonb not null default '{}',
  status text not null default 'queued' check (status in ('queued','running','done','failed')),
  attempts int not null default 0,
  max_attempts int not null default 3 check (max_attempts between 1 and 10),
  run_after timestamptz not null default now(),
  last_error text,
  created_at timestamptz not null default now(),
  started_at timestamptz,
  finished_at timestamptz
);
create index on integrations.jobs(status, run_after) where status in ('queued','running');
create index on integrations.jobs(provider_key, created_at desc);

-- ---------- Breaker and rate window per provider ----------
create table integrations.provider_state (
  provider_id uuid primary key references integrations.providers(id),
  breaker text not null default 'closed' check (breaker in ('closed','open','half_open')),
  failures int not null default 0,
  opened_at timestamptz,
  window_start timestamptz not null default now(),
  window_count int not null default 0,
  throttled_until timestamptz,
  rate_limit_pct int,
  updated_at timestamptz not null default now()
);

-- ---------- Search results cached per business (cache-first; never shared across businesses) ----------
create table integrations.query_cache (
  tenant_id uuid not null references identity.tenants(id),
  operation text not null,
  key_hash text not null,
  provider_key text not null,
  result jsonb not null,
  retrieved_at timestamptz not null default now(),
  primary key (tenant_id, operation, key_hash)
);

-- ---------- The call log gets the detail the console needs ----------
alter table integrations.provider_calls alter column tenant_id drop not null;  -- syncs and health checks belong to no business
alter table integrations.provider_calls
  add column job_id bigint,
  add column attempt int not null default 1,
  add column duration_ms int,
  add column error text check (length(error) <= 300);
alter table integrations.provider_calls drop constraint provider_calls_result_check;
alter table integrations.provider_calls add constraint provider_calls_result_check
  check (result in ('ok','cached','error','timeout','rate_limited','circuit_open','auth_failed'));
alter table integrations.providers add column credit_label text;

do $$
declare t text;
begin
  foreach t in array array['integrations.vault_secrets','integrations.jobs','integrations.provider_state','integrations.query_cache'] loop
    execute format('alter table %s enable row level security', t);
    execute format('alter table %s force row level security', t);
    execute format('create policy platform_only on %s using (app.is_platform()) with check (app.is_platform())', t);
  end loop;
end $$;
grant select, insert, delete on integrations.vault_secrets to proveandlaunch_app;
grant select, insert, update on integrations.jobs, integrations.provider_state to proveandlaunch_app;
grant select, insert, update, delete on integrations.query_cache to proveandlaunch_app;
grant usage on sequence integrations.jobs_id_seq to proveandlaunch_app;
grant update on integrations.providers to proveandlaunch_app;

-- ---------- Provenance on every stored prospect record (Rulebook 2: source, retrieved, last verified) ----------
alter table sales.companies add column source text not null default 'demo', add column retrieved_at timestamptz not null default now();
alter table sales.contacts add column source text not null default 'demo', add column retrieved_at timestamptz not null default now(), add column verified_at timestamptz;
