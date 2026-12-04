-- Saved signal searches: a salesperson saves a prospect search ("companies in Texas hiring bookkeepers") and it is
-- refreshed on a schedule as a background job. New matches are recorded once, raise a notification for the person who
-- saved it, and can be added to a list in one click. Everything is per business (row-level security) and private to the
-- person who saved it (checked in the sales module).

create table sales.saved_searches (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references identity.tenants(id),
  name text not null check (length(trim(name)) between 1 and 120),
  filters jsonb not null,
  cadence text not null default 'daily' check (cadence in ('daily','weekly')),
  created_by uuid not null references identity.users(id),
  list_id uuid references sales.lists(id) on delete set null,   -- where "Add to a list" puts its matches
  paused boolean not null default false,
  paused_reason text check (length(paused_reason) <= 200),
  next_run_at timestamptz not null default now(),
  last_run_at timestamptz,
  last_error text check (length(last_error) <= 300),
  last_opened_at timestamptz not null default now(),
  runs int not null default 0,
  created_at timestamptz not null default now()
);
create unique index on sales.saved_searches(tenant_id, created_by, lower(name));
create index on sales.saved_searches(next_run_at) where not paused;

create table sales.saved_search_matches (
  id bigserial primary key,
  tenant_id uuid not null references identity.tenants(id),
  search_id uuid not null references sales.saved_searches(id) on delete cascade,
  company_id uuid not null references sales.companies(id) on delete cascade,
  why text not null default '' check (length(why) <= 300),
  baseline boolean not null default false,     -- found when the search was saved: never announced as new
  found_at timestamptz not null default now(),
  seen_at timestamptz,
  unique (search_id, company_id)
);
create index on sales.saved_search_matches(search_id, found_at desc);

-- In-app notifications for one person. Today: new matches for a saved search.
create table sales.notifications (
  id bigserial primary key,
  tenant_id uuid not null references identity.tenants(id),
  user_id uuid not null references identity.users(id),
  kind text not null check (kind in ('signal_matches')),
  search_id uuid references sales.saved_searches(id) on delete cascade,
  count int not null default 0 check (count >= 0),
  title text not null check (length(title) between 1 and 200),
  created_at timestamptz not null default now(),
  read_at timestamptz
);
create index on sales.notifications(tenant_id, user_id, created_at desc) where read_at is null;

do $$
declare t text;
begin
  foreach t in array array['sales.saved_searches','sales.saved_search_matches','sales.notifications'] loop
    execute format('alter table %s enable row level security', t);
    execute format('alter table %s force row level security', t);
    execute format('create policy tenant_isolation on %s using (app.is_platform() or tenant_id = app.current_tenant()) with check (app.is_platform() or tenant_id = app.current_tenant())', t);
  end loop;
end $$;

grant select, insert, update, delete on sales.saved_searches to proveandlaunch_app;
grant select, insert, update on sales.saved_search_matches, sales.notifications to proveandlaunch_app;
grant usage on sequence sales.saved_search_matches_id_seq, sales.notifications_id_seq to proveandlaunch_app;
