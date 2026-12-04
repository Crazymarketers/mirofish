-- Accounts each person connects for themselves (their own phone system or calendar): OAuth tokens per business AND
-- per person, AES-256-GCM ciphertext (CONNECTIONS_ENCRYPTION_KEY) bound to tenant + user + provider. Only the person
-- who connected an account can read its row; the business owner sees who is connected through user_connection_status(),
-- which returns no secret. The app never sends a token to a browser.

create table integrations.user_connections (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references identity.tenants(id),
  user_id uuid not null references identity.users(id),
  provider_key text not null check (length(provider_key) <= 60),
  account_label text not null check (length(account_label) <= 120),
  -- the provider's own ids for the account and the person (e.g. RingCentral account and extension), for matching webhooks
  external_account_id text check (length(external_account_id) <= 100),
  external_user_id text check (length(external_user_id) <= 100),
  access_ct text not null,
  refresh_ct text,
  expires_at timestamptz,
  refresh_expires_at timestamptz,
  scopes text[] not null default '{}' check (cardinality(scopes) <= 50),
  -- per-connection webhook address (hash of the secret path token) and the secret the provider echoes back to us
  webhook_token_hash text unique,
  webhook_secret_ct text,
  status text not null default 'active' check (status in ('active','needs_reconnect','disconnected')),
  created_at timestamptz not null default now(),
  refreshed_at timestamptz,
  unique (tenant_id, user_id, provider_key)
);
create index on integrations.user_connections(provider_key, status, refresh_expires_at);
create index on integrations.user_connections(provider_key, external_account_id, external_user_id);

alter table integrations.user_connections enable row level security;
alter table integrations.user_connections force row level security;
-- Same business AND the person themselves. Not even the owner reads another person's tokens.
create policy own_connection on integrations.user_connections
  using (app.is_platform() or (tenant_id = app.current_tenant() and user_id = app.current_user_id()))
  with check (app.is_platform() or (tenant_id = app.current_tenant() and user_id = app.current_user_id()));
grant select, insert, update on integrations.user_connections to proveandlaunch_app;

-- Who in this business has connected a provider, and whether it still works. No tokens, no provider ids.
create or replace function integrations.user_connection_status(p_provider text)
returns table (user_id uuid, status text, account_label text, refreshed_at timestamptz)
language sql stable security definer set search_path = pg_catalog, public, extensions as $$
  select c.user_id, c.status, c.account_label, c.refreshed_at from integrations.user_connections c
  where app.current_tenant() is not null and c.tenant_id = app.current_tenant() and c.provider_key = p_provider
    and app.current_role() = 'owner'
$$;
revoke all on function integrations.user_connection_status(text) from public;
grant execute on function integrations.user_connection_status(text) to proveandlaunch_app;
