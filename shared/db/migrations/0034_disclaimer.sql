-- AI simulation disclaimer: who accepted which version, and when. One row per person, business and version.
-- A record of consent: the app can add rows but never change or delete them. Research is for owners and CMOs, so
-- salespeople can't read or write it, and nobody can accept on someone else's behalf.

create schema if not exists disclaimer;
grant usage on schema disclaimer to proveandlaunch_app;

create table disclaimer.acceptances (
  id bigserial primary key,
  tenant_id uuid not null references identity.tenants(id),
  user_id uuid not null references identity.users(id),
  version int not null check (version > 0),
  text_sha256 text not null check (text_sha256 ~ '^[0-9a-f]{64}$'),  -- fingerprint of the exact wording shown
  accepted_at timestamptz not null default now(),
  ip text check (char_length(ip) <= 100),
  user_agent text check (char_length(user_agent) <= 400),
  unique (tenant_id, user_id, version)
);
create index on disclaimer.acceptances(tenant_id, accepted_at desc);

alter table disclaimer.acceptances enable row level security;
alter table disclaimer.acceptances force row level security;
create policy tenant_isolation on disclaimer.acceptances
  using (app.is_platform() or tenant_id = app.current_tenant())
  with check (app.is_platform() or tenant_id = app.current_tenant());
create policy no_sales on disclaimer.acceptances as restrictive for all
  using (not app.is_sales()) with check (not app.is_sales());
-- A person can only record their own acceptance.
create policy own_acceptance on disclaimer.acceptances as restrictive for insert
  with check (app.is_platform() or user_id = app.current_user_id());

grant select, insert on disclaimer.acceptances to proveandlaunch_app;
grant usage on sequence disclaimer.acceptances_id_seq to proveandlaunch_app;
