-- Rep continuity: when the owner hands one person's open leads to another, the move is recorded
-- so it can be undone for 30 days. Only the leads that moved are moved back.
create table sales.transfers (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references identity.tenants(id),
  from_user uuid not null references identity.users(id),
  to_user uuid not null references identity.users(id),
  reason text not null check (reason in ('resigned','immediate','leave','territory')),
  last_day date,
  lead_ids uuid[] not null default '{}',
  created_by uuid not null references identity.users(id),
  created_at timestamptz not null default now(),
  undone_at timestamptz,
  check (from_user <> to_user)
);
create index on sales.transfers(tenant_id, created_at desc);

alter table sales.transfers enable row level security;
alter table sales.transfers force row level security;
create policy tenant_isolation on sales.transfers using (app.is_platform() or tenant_id = app.current_tenant()) with check (app.is_platform() or tenant_id = app.current_tenant());
grant select, insert, update on sales.transfers to proveandlaunch_app;
