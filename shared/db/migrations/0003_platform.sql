-- Append-only audit log. The app can insert and read; it can never update or delete.
create table platform.audit_log (
  id bigserial primary key,
  tenant_id uuid references identity.tenants(id),
  actor_user_id uuid,
  actor_role text,
  action text not null,
  target_type text,
  target_id text,
  reason text,
  ip text,
  user_agent text,
  metadata jsonb not null default '{}'::jsonb,
  at timestamptz not null default now()
);
create index on platform.audit_log(tenant_id, at desc);
create index on platform.audit_log(at desc);

alter table platform.audit_log enable row level security;
alter table platform.audit_log force row level security;
create policy audit_read on platform.audit_log for select
  using (app.is_platform() or (tenant_id is not null and tenant_id = app.current_tenant()));
create policy audit_insert on platform.audit_log for insert
  with check (app.has_context() and (app.is_platform() or (tenant_id is not null and tenant_id = app.current_tenant())));

-- Transactional outbox: events are written in the same transaction as the change.
create table platform.events_outbox (
  id bigserial primary key,
  tenant_id uuid references identity.tenants(id),
  type text not null,
  actor_user_id uuid,
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  published_at timestamptz
);
create index on platform.events_outbox(published_at) where published_at is null;

alter table platform.events_outbox enable row level security;
alter table platform.events_outbox force row level security;
create policy outbox_read on platform.events_outbox for select using (app.is_platform());
create policy outbox_update on platform.events_outbox for update using (app.is_platform()) with check (app.is_platform());
create policy outbox_insert on platform.events_outbox for insert
  with check (app.has_context() and (app.is_platform() or (tenant_id is not null and tenant_id = app.current_tenant())));

grant select, insert on platform.audit_log to proveandlaunch_app;
grant select, insert, update on platform.events_outbox to proveandlaunch_app;
grant usage on sequence platform.audit_log_id_seq, platform.events_outbox_id_seq to proveandlaunch_app;
