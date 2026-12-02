-- The AI sales assistant: call prep, follow-up drafts and meeting summaries for one lead.
-- Every row belongs to one business (row-level security). Drafts wait here until the rep approves or rejects them;
-- nothing in this schema can send anything.

create schema if not exists ai;
grant usage on schema ai to proveandlaunch_app;

create table ai.suggestions (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references identity.tenants(id),
  lead_id uuid not null references sales.leads(id) on delete cascade,
  user_id uuid not null references identity.users(id),
  kind text not null check (kind in ('brief','follow_up','summary')),
  status text not null default 'ready' check (status in ('ready','draft','approved','rejected')),
  content jsonb not null,                    -- the checked answer, never the raw model output
  sources jsonb not null default '[]',       -- what the answer was built from: [{id, label, kind}]
  flags jsonb not null default '[]',         -- imported text that looked like instructions and was removed
  engine text not null check (engine in ('demo','live')),   -- never a provider name
  credits int not null default 0 check (credits between 0 and 100),
  decided_by uuid references identity.users(id),
  decided_at timestamptz,
  created_at timestamptz not null default now()
);
create index on ai.suggestions(tenant_id, lead_id, created_at desc);
create index on ai.suggestions(tenant_id, user_id, created_at desc);
create index on ai.suggestions(tenant_id, status) where status = 'draft';

alter table ai.suggestions enable row level security;
alter table ai.suggestions force row level security;
create policy tenant_isolation on ai.suggestions
  using (app.is_platform() or tenant_id = app.current_tenant())
  with check (app.is_platform() or tenant_id = app.current_tenant());

-- Rows are a record: the app adds them and moves a draft to approved (keeping the rep's final wording) or rejected. Never deleted by the app.
grant select, insert on ai.suggestions to proveandlaunch_app;
grant update (status, decided_by, decided_at, content) on ai.suggestions to proveandlaunch_app;
