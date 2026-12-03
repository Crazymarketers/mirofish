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
