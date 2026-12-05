-- Manual signals: post-launch observations a marketing lead logs by hand for Social reaction and Market simulation
-- experiments when no integration reports them (accepted price, best market). The lead's own words about results,
-- never a customer's contact details. Owned by the learning module; per business (RLS); salespeople can't read it.
create table learning.manual_signals (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references identity.tenants(id),
  experiment_id uuid not null,
  dimension text not null check (dimension in ('price_accepted','best_market')),
  actual text not null check (char_length(actual) between 1 and 120),
  observation text not null check (char_length(observation) between 10 and 1000),
  metric text check (char_length(metric) between 1 and 60),
  value numeric check (value is null or (value > -1e12 and value < 1e12)),
  observed_at date not null,
  recorded_by uuid not null,
  created_at timestamptz not null default now()
);
create index on learning.manual_signals(tenant_id, experiment_id, dimension, observed_at desc);

alter table learning.manual_signals enable row level security;
alter table learning.manual_signals force row level security;
create policy tenant_isolation on learning.manual_signals
  using (app.is_platform() or tenant_id = app.current_tenant()) with check (app.is_platform() or tenant_id = app.current_tenant());
create policy no_sales on learning.manual_signals as restrictive for all using (not app.is_sales()) with check (not app.is_sales());

-- Append-only: a correction is a newer entry (the latest per dimension counts).
grant select, insert on learning.manual_signals to proveandlaunch_app;
