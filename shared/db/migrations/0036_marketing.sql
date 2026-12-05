-- Marketing department (replaces the CMO role). Two roles, marketing_lead and marketing_member, assigned by the owner.
-- Anything that leaves marketing goes through an approval a lead (or the owner) decides; nobody decides their own work.
-- A monthly research budget set by the owner; notifications for decisions; summarised sales insight only.

-- ---------- Roles: migrate every CMO to marketing lead, then CMO can't be stored any more ----------
alter table identity.users drop constraint if exists users_role_check;
alter table identity.invitations drop constraint if exists invitations_role_check;

-- Moves every CMO to marketing lead, with one audit row each naming the old role. A function so the move can be
-- tested; the migration runs it once. The self-role-change trigger needs a signed-in person, so it doesn't fire here.
create or replace function identity.migrate_cmo_to_marketing_lead() returns int
language plpgsql set search_path = pg_catalog, public, extensions as $$
declare n int;
begin
  insert into platform.audit_log(tenant_id, actor_user_id, actor_role, action, target_type, target_id, metadata)
  select u.tenant_id, null, 'system', 'team.role_changed', 'user', u.id::text,
         jsonb_build_object('field', 'Role', 'before', 'CMO', 'after', 'Marketing lead', 'label', u.name || ' moved from CMO to Marketing lead')
  from identity.users u where u.role = 'cmo';
  update identity.users set role = 'marketing_lead' where role = 'cmo';
  get diagnostics n = row_count;
  update identity.invitations set role = 'marketing_lead' where role = 'cmo';
  return n;
end $$;
revoke execute on function identity.migrate_cmo_to_marketing_lead() from public;
select identity.migrate_cmo_to_marketing_lead();

alter table identity.users add constraint users_role_check
  check (role in ('super_admin','owner','marketing_lead','marketing_member','sales'));
alter table identity.invitations add constraint invitations_role_check
  check (role in ('owner','marketing_lead','marketing_member','sales'));

-- Only an owner (or ProveAndLaunch) changes someone's role, and only ProveAndLaunch makes or unmakes owners.
-- The app checks this first (canAssignRole); this keeps it true if app code slips.
create or replace function identity.guard_role_change() returns trigger
language plpgsql set search_path = pg_catalog, public, extensions as $$
declare r text := app.current_role();
begin
  if new.role is not distinct from old.role then return new; end if;
  if app.is_platform() or r = 'system' or r is null then return new; end if;
  if r <> 'owner' then raise exception 'Only an owner can change roles' using errcode = '42501'; end if;
  if new.role = 'owner' or old.role = 'owner' then raise exception 'Only ProveAndLaunch can assign owners' using errcode = '42501'; end if;
  return new;
end $$;
drop trigger if exists users_guard_role_change on identity.users;
create trigger users_guard_role_change before update on identity.users for each row execute function identity.guard_role_change();

-- Invitations name a role; only an owner (or the platform) may create or change one.
create or replace function identity.guard_invitation_write() returns trigger
language plpgsql set search_path = pg_catalog, public, extensions as $$
declare r text := app.current_role();
begin
  if app.is_platform() or r = 'system' or r is null or r = 'owner' then return new; end if;
  raise exception 'Only an owner can invite people' using errcode = '42501';
end $$;
drop trigger if exists invitations_guard_write on identity.invitations;
create trigger invitations_guard_write before insert or update on identity.invitations for each row execute function identity.guard_invitation_write();

-- ---------- Marketing never reads individual sales work ----------
create or replace function app.is_marketing() returns boolean
language sql stable as $$ select coalesce(app.ctx()->>'r' in ('marketing_lead','marketing_member'), false) $$;
grant execute on function app.is_marketing() to proveandlaunch_app;

-- Leads, logged calls, emails, texts, meetings, recordings, AI notes and personal connections. Prospect lists and
-- companies stay readable: leads review draft buyer lists before they go to sales.
do $$
declare t text;
begin
  foreach t in array array['sales.leads','sales.activities','sales.meetings','sales.transfers','sales.notifications',
    'sales.saved_searches','sales.saved_search_matches','ai.suggestions','integrations.calls','integrations.call_recordings',
    'integrations.texts','integrations.outreach_enrolments','integrations.ringcentral_dials','integrations.calendar_channels',
    'integrations.user_connections','integrations.agent_credentials','integrations.phone_requests'] loop
    execute format('create policy no_marketing on %s as restrictive for all using (not app.is_marketing()) with check (not app.is_marketing())', t);
  end loop;
end $$;

-- "60% said too expensive": outcome tags counted for the business, nothing else. No lead, contact, rep, note or body.
create or replace function sales.outcome_summary(p_from timestamptz, p_to timestamptz)
returns table (outcome text, n int)
language sql stable security definer set search_path = pg_catalog, public, extensions as $$
  select a.outcome, count(*)::int
  from sales.activities a
  where a.tenant_id = app.current_tenant()
    and app.current_role() in ('owner','marketing_lead','marketing_member')
    and a.outcome is not null and a.at >= p_from and a.at < p_to
  group by a.outcome
$$;
revoke execute on function sales.outcome_summary(timestamptz, timestamptz) from public;
grant execute on function sales.outcome_summary(timestamptz, timestamptz) to proveandlaunch_app;

-- ---------- Marketing module ----------
create schema if not exists marketing;
grant usage on schema marketing to proveandlaunch_app;

-- Work waiting for, or past, a lead's decision. payload is what was submitted and never changes; an edit-and-approve
-- keeps the edited version beside it.
create table marketing.approvals (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references identity.tenants(id),
  kind text not null check (kind in ('ad_copy','buyer_profile','campaign_draft','extra_paid_round','over_budget_run')),
  title text not null check (char_length(title) between 1 and 200),
  payload jsonb not null default '{}' check (octet_length(payload::text) <= 32000),
  edited_payload jsonb check (edited_payload is null or octet_length(edited_payload::text) <= 32000),
  experiment_id uuid,
  credits int check (credits is null or credits between 0 and 1000000),
  source_module text check (source_module ~ '^[a-z]{2,30}$'),
  source_id text check (char_length(source_id) <= 100),
  submitted_by uuid not null references identity.users(id),
  status text not null default 'pending' check (status in ('pending','approved','rejected','withdrawn')),
  decided_by uuid references identity.users(id),
  decision_note text check (char_length(decision_note) <= 2000),
  decided_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((status in ('approved','rejected')) = (decided_by is not null and decided_at is not null)),
  check (status <> 'rejected' or char_length(coalesce(decision_note, '')) > 0),
  check (decided_by is null or decided_by <> submitted_by),
  unique (tenant_id, id)
);
create unique index on marketing.approvals(tenant_id, source_module, source_id) where source_module is not null;
create index on marketing.approvals(tenant_id, status, created_at desc);
create index on marketing.approvals(tenant_id, submitted_by, created_at desc);

-- Every submit, edit, decision and withdrawal, append-only.
create table marketing.approval_events (
  id bigserial primary key,
  tenant_id uuid not null,
  approval_id uuid not null,
  actor_user_id uuid,
  action text not null check (action in ('submitted','approved','rejected','edited_approved','withdrawn')),
  note text check (char_length(note) <= 2000),
  at timestamptz not null default now(),
  foreign key (tenant_id, approval_id) references marketing.approvals(tenant_id, id)
);
create index on marketing.approval_events(approval_id, at);

-- The owner's monthly research budget, in credits. No row: no department cap (the wallet still limits spend).
create table marketing.budgets (
  tenant_id uuid primary key references identity.tenants(id),
  monthly_credits int not null check (monthly_credits between 0 and 10000000),
  updated_by uuid references identity.users(id),
  updated_at timestamptz not null default now()
);

-- Research credits charged against the budget, one row per charge.
create table marketing.spend (
  id bigserial primary key,
  tenant_id uuid not null references identity.tenants(id),
  experiment_id uuid,
  credits int not null check (credits between -1000000 and 1000000),
  approval_id uuid,
  actor_user_id uuid,
  created_at timestamptz not null default now()
);
create index on marketing.spend(tenant_id, created_at);

-- Told when your work is decided; leads told when something is waiting.
create table marketing.notifications (
  id bigserial primary key,
  tenant_id uuid not null references identity.tenants(id),
  user_id uuid not null references identity.users(id),
  kind text not null check (kind in ('approval_waiting','approved','rejected','edited_approved')),
  approval_id uuid not null,
  created_at timestamptz not null default now(),
  read_at timestamptz,
  foreign key (tenant_id, approval_id) references marketing.approvals(tenant_id, id)
);
create index on marketing.notifications(user_id, created_at desc) where read_at is null;

do $$
declare t text;
begin
  foreach t in array array['marketing.approvals','marketing.approval_events','marketing.budgets','marketing.spend','marketing.notifications'] loop
    execute format('alter table %s enable row level security', t);
    execute format('alter table %s force row level security', t);
    execute format('create policy tenant_isolation on %s using (app.is_platform() or tenant_id = app.current_tenant()) with check (app.is_platform() or tenant_id = app.current_tenant())', t);
    -- Marketing is not for salespeople, even if app code slipped.
    execute format('create policy no_sales on %s as restrictive for all using (not app.is_sales()) with check (not app.is_sales())', t);
  end loop;
end $$;

-- You read and clear only your own notifications. System work (event consumers) writes them for others.
create policy own_notifications on marketing.notifications as restrictive for all
  using (app.is_platform() or app.current_role() = 'system' or user_id = app.current_user_id())
  with check (true);

-- Submissions are in your own name (system work files them for the person named in the event).
create policy submit_as_self on marketing.approvals as restrictive for insert
  with check (app.is_platform() or app.current_role() = 'system'
              or (submitted_by = app.current_user_id() and app.current_role() in ('marketing_lead','marketing_member')));

-- History is written in your own name (system work, such as filing a drafted ad, writes it for the drafter).
create policy history_as_self on marketing.approval_events as restrictive for insert
  with check (app.is_platform() or app.current_role() = 'system' or actor_user_id = app.current_user_id());

-- A notification is about an approval in your business; you may only write one when it concerns work you sent or decided.
create policy notify_about_real_work on marketing.notifications as restrictive for insert
  with check (app.is_platform() or app.current_role() = 'system' or exists (
    select 1 from marketing.approvals a where a.id = approval_id and (a.submitted_by = app.current_user_id() or a.decided_by = app.current_user_id())));

-- Only the budget's owner sets it.
create policy owner_sets_budget on marketing.budgets as restrictive for all
  using (true)
  with check (app.is_platform() or app.current_role() = 'owner');

-- Decisions: once, by a lead or the owner, never on your own submission. The submitted payload never changes.
create or replace function marketing.guard_approval_update() returns trigger
language plpgsql set search_path = pg_catalog, public, extensions as $$
declare r text := app.current_role(); me uuid := app.current_user_id();
begin
  if new.id is distinct from old.id or new.tenant_id is distinct from old.tenant_id or new.kind is distinct from old.kind
     or new.payload is distinct from old.payload or new.submitted_by is distinct from old.submitted_by
     or new.experiment_id is distinct from old.experiment_id or new.credits is distinct from old.credits
     or new.source_module is distinct from old.source_module or new.source_id is distinct from old.source_id
     or new.created_at is distinct from old.created_at then
    raise exception 'A submission can''t be changed' using errcode = '42501';
  end if;
  if old.status <> 'pending' then raise exception 'This has already been decided' using errcode = '42501'; end if;
  if new.status = 'withdrawn' then
    if me is distinct from old.submitted_by then raise exception 'Only the person who sent it can withdraw it' using errcode = '42501'; end if;
    return new;
  end if;
  if new.status in ('approved','rejected') then
    if app.is_platform() then raise exception 'ProveAndLaunch staff don''t decide a business''s approvals' using errcode = '42501'; end if;
    if r not in ('owner','marketing_lead') then raise exception 'Only a marketing lead or the owner can decide' using errcode = '42501'; end if;
    if new.decided_by is distinct from me then raise exception 'A decision is in your own name' using errcode = '42501'; end if;
    if new.decided_by = old.submitted_by then raise exception 'You can''t decide your own work' using errcode = '42501'; end if;
    return new;
  end if;
  raise exception 'Unknown change' using errcode = '42501';
end $$;
create trigger guard_approval_update before update on marketing.approvals for each row execute function marketing.guard_approval_update();

grant select, insert on marketing.approvals to proveandlaunch_app;
grant update (status, edited_payload, decided_by, decision_note, decided_at, updated_at) on marketing.approvals to proveandlaunch_app;
grant select, insert on marketing.approval_events to proveandlaunch_app;
grant usage on sequence marketing.approval_events_id_seq to proveandlaunch_app;
grant select, insert, update on marketing.budgets to proveandlaunch_app;
grant select, insert on marketing.spend to proveandlaunch_app;
grant usage on sequence marketing.spend_id_seq to proveandlaunch_app;
grant select, insert on marketing.notifications to proveandlaunch_app;
grant update (read_at) on marketing.notifications to proveandlaunch_app;
grant usage on sequence marketing.notifications_id_seq to proveandlaunch_app;
