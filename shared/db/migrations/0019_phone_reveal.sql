-- Phone reveals, priced apart from email reveals (decision 2026-12-03). Some providers find a number in the background:
-- the request is kept here until it is found or given up on. No phone number is stored in this table (the normalised
-- store keeps the number once found); only the provider's request id, the status and whether it is on a Do Not Call list.
create table integrations.phone_requests (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references identity.tenants(id),
  contact_ref text not null check (length(contact_ref) between 1 and 200),
  provider_key text not null check (length(provider_key) between 1 and 60),
  request_id text not null check (request_id ~ '^-?[0-9]{1,20}$'),
  status text not null default 'pending' check (status in ('pending','found','none')),
  dnc boolean,
  next_check_at timestamptz not null default now(),
  checks int not null default 0 check (checks >= 0),
  requested_by uuid,
  created_at timestamptz not null default now(),
  finished_at timestamptz
);
create index on integrations.phone_requests(tenant_id, contact_ref, created_at desc);
alter table integrations.phone_requests enable row level security;
alter table integrations.phone_requests force row level security;
create policy tenant_isolation on integrations.phone_requests
  using (app.is_platform() or tenant_id = app.current_tenant()) with check (app.is_platform() or tenant_id = app.current_tenant());
grant select, insert, update, delete on integrations.phone_requests to proveandlaunch_app;

-- The salesperson's view of a phone reveal: pending while the number is being found, ok once revealed, none when there was no number.
alter table sales.contacts
  add column phone_state text check (phone_state in ('pending','ok','none')),
  add column phone_revealed_at timestamptz,
  add column phone_dnc boolean;

-- Price of one phone reveal in the current price book. The super admin can change it on the price book screen.
-- Apollo uses 1 credit to match the person and 8 more for a mobile number (9 x 7 cents = 63 cents to us).
insert into admin.operation_prices(version, key, name, description, credits, partner_cost_cents, sort)
select v.version, 'phone_lookup', 'Phone lookup', 'Find one direct or mobile number', 10, 63,
  coalesce((select max(sort) + 1 from admin.operation_prices o where o.version = v.version), 0)
from (select max(version) version from admin.price_book) v
where v.version is not null
on conflict (version, key) do nothing;
