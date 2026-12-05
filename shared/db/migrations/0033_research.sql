-- Research module: experiments (one brief run through one research model) and the background jobs that run them.
-- Every row belongs to one business (row-level security). Which engine ran an experiment is stored for the platform
-- (engine_key, inside result.runMetadata) and never shown to a business by the app.

create schema if not exists research;
grant usage on schema research to proveandlaunch_app;

create table research.experiments (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references identity.tenants(id),
  created_by uuid not null references identity.users(id),
  model_type text not null check (model_type in ('buyer_panel','scenario_simulation','social_reaction','market_simulation')),
  brief text not null check (char_length(brief) between 20 and 4000),
  audience jsonb not null,
  inputs jsonb not null default '{}',
  status text not null default 'draft' check (status in ('draft','queued','building_personas','individual_evaluation','group_discussion',
    'adversarial_review','interviews','synthesising','complete','failed','cancelled')),
  percent int not null default 0 check (percent between 0 and 100),
  engine_key text check (engine_key ~ '^[a-z0-9_]{1,40}$'),  -- platform only
  engine_ref text check (char_length(engine_ref) <= 16000),   -- the engine's own id for this run; never shown
  result jsonb,                                                -- the checked ResearchResult, never the raw engine answer
  error text check (char_length(error) <= 300),                -- a plain message safe to show the business
  queued_at timestamptz,
  started_at timestamptz,
  finished_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((status = 'complete') = (result is not null)),
  unique (tenant_id, id)
);
create index on research.experiments(tenant_id, created_at desc);
create index on research.experiments(tenant_id, status) where status not in ('draft','complete','failed','cancelled');

-- The queue: start an engine run, check on it, or tell the engine to stop. Claimed one at a time with skip locked.
-- A run's poll job is one row, put back in the queue after each check, so a long run doesn't pile up rows.
create table research.jobs (
  id bigserial primary key,
  tenant_id uuid not null references identity.tenants(id),
  experiment_id uuid not null,
  operation text not null check (operation in ('start','poll','cancel')),
  status text not null default 'queued' check (status in ('queued','running','done','failed')),
  attempts int not null default 0,
  max_attempts int not null default 5 check (max_attempts between 1 and 10),
  run_after timestamptz not null default now(),
  last_error text check (char_length(last_error) <= 300),
  created_at timestamptz not null default now(),
  started_at timestamptz,
  finished_at timestamptz,
  -- A job always belongs to its experiment's own business, even for rows written by hand.
  foreign key (tenant_id, experiment_id) references research.experiments(tenant_id, id) on delete cascade
);
create index on research.jobs(run_after) where status = 'queued';
create index on research.jobs(experiment_id);

do $$
declare t text;
begin
  foreach t in array array['research.experiments','research.jobs'] loop
    execute format('alter table %s enable row level security', t);
    execute format('alter table %s force row level security', t);
    execute format('create policy tenant_isolation on %s using (app.is_platform() or tenant_id = app.current_tenant()) with check (app.is_platform() or tenant_id = app.current_tenant())', t);
    -- Research is for owners and CMOs. A salesperson can't read or write it, even if app code slipped.
    execute format('create policy no_sales on %s as restrictive for all using (not app.is_sales()) with check (not app.is_sales())', t);
  end loop;
end $$;

-- Experiments are a record: added, moved along by the job, cancelled. Never deleted by the app.
grant select, insert on research.experiments to proveandlaunch_app;
grant update (status, percent, engine_key, engine_ref, result, error, queued_at, started_at, finished_at, updated_at) on research.experiments to proveandlaunch_app;
grant select, insert on research.jobs to proveandlaunch_app;
grant update (status, attempts, run_after, last_error, started_at, finished_at) on research.jobs to proveandlaunch_app;
grant usage on sequence research.jobs_id_seq to proveandlaunch_app;
