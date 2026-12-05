-- Research → sales → learning loop (design: docs/superpowers/specs/2026-12-04-research-sales-learning-loop.md).
-- Modules still never read each other's tables: research publishes the buyer profile, sales builds a draft list and
-- playbook from it, sales publishes attributed signals, learning aggregates them and sends grounding back to research.
-- Every table below belongs to one business (tenant_id + forced row-level security).

-- ---------- Research: when the buyer profile went to sales ----------
alter table research.experiments add column sent_to_sales_at timestamptz;
alter table research.experiments add column sent_to_sales_by uuid references identity.users(id);
grant update (sent_to_sales_at, sent_to_sales_by) on research.experiments to proveandlaunch_app;

-- ---------- Sales: research lists, playbooks, lead attribution ----------
alter table sales.lists add column status text not null default 'approved' check (status in ('draft','approved'));
alter table sales.lists add column experiment_id uuid;
alter table sales.lists add column approved_by uuid references identity.users(id);
alter table sales.lists add column approved_at timestamptz;
alter table sales.lists drop constraint lists_source_check;
alter table sales.lists add constraint lists_source_check check (source in ('search','owner','ads','idea','research'));
-- One open draft per experiment, so sending the profile twice can't make two drafts.
create unique index lists_one_draft_per_experiment on sales.lists(tenant_id, experiment_id) where status = 'draft';
create index on sales.lists(tenant_id, experiment_id) where experiment_id is not null;
grant update (status, approved_by, approved_at, name) on sales.lists to proveandlaunch_app;

-- A salesperson never sees a draft list or what's on it: only approved lists reach sales.
create policy sales_approved_lists on sales.lists as restrictive for all
  using (not app.is_sales() or status = 'approved')
  with check (not app.is_sales() or status = 'approved');
create policy sales_approved_list_members on sales.list_members as restrictive for all
  using (not app.is_sales() or list_id in (select id from sales.lists))
  with check (not app.is_sales() or list_id in (select id from sales.lists));

alter table sales.leads add column experiment_id uuid;
create index on sales.leads(tenant_id, experiment_id) where experiment_id is not null;
-- Lead source is free text checked in app code (search, ads, idea, owner, research); research leads say 'research'.

create table sales.playbooks (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references identity.tenants(id),
  experiment_id uuid not null,
  list_id uuid not null references sales.lists(id) on delete cascade,
  status text not null default 'draft' check (status in ('draft','approved')),
  title text not null check (char_length(title) between 1 and 120),
  -- [{ "objection": "...", "answer": "..." }], up to 10
  objections jsonb not null default '[]' check (jsonb_typeof(objections) = 'array' and jsonb_array_length(objections) <= 10),
  -- ["approved line", ...], up to 10
  messaging jsonb not null default '[]' check (jsonb_typeof(messaging) = 'array' and jsonb_array_length(messaging) <= 10),
  approved_by uuid references identity.users(id),
  approved_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, list_id)
);
create index on sales.playbooks(tenant_id, status);
alter table sales.playbooks enable row level security;
alter table sales.playbooks force row level security;
create policy tenant_isolation on sales.playbooks using (app.is_platform() or tenant_id = app.current_tenant()) with check (app.is_platform() or tenant_id = app.current_tenant());
create policy sales_approved_playbooks on sales.playbooks as restrictive for all
  using (not app.is_sales() or status = 'approved') with check (not app.is_sales() or status = 'approved');
grant select, insert on sales.playbooks to proveandlaunch_app;
grant update (status, objections, messaging, approved_by, approved_at, updated_at) on sales.playbooks to proveandlaunch_app;

-- ---------- Ads (stub until the Meta and Google connection) ----------
create schema if not exists ads;
grant usage on schema ads to proveandlaunch_app;
create table ads.campaign_drafts (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references identity.tenants(id),
  experiment_id uuid not null,
  option_label text not null check (char_length(option_label) between 1 and 300),
  headline text not null check (char_length(headline) between 1 and 120),
  body text not null check (char_length(body) between 1 and 1000),
  status text not null default 'awaiting_approval' check (status in ('awaiting_approval','approved','rejected')),
  created_by uuid not null references identity.users(id),
  decided_at timestamptz,
  decision_note text check (char_length(decision_note) <= 500),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on ads.campaign_drafts(tenant_id, created_at desc);
create table ads.receipts (
  tenant_id uuid not null references identity.tenants(id),
  event_id bigint not null,
  primary key (tenant_id, event_id)
);

-- ---------- Learning ----------
create schema if not exists learning;
grant usage on schema learning to proveandlaunch_app;

-- Experiments learning knows about (from research.experiment_completed and the buyer-profile hand-off).
create table learning.experiments (
  tenant_id uuid not null references identity.tenants(id),
  experiment_id uuid not null,
  model_type text not null check (model_type ~ '^[a-z_]{1,40}$'),
  completed_at timestamptz,
  sent_to_sales_at timestamptz,
  list_id uuid,
  list_approved_at timestamptz,
  primary key (tenant_id, experiment_id)
);

-- One row per attributed sales signal. event_id makes a redelivered event change nothing.
create table learning.signals (
  id bigserial primary key,
  tenant_id uuid not null references identity.tenants(id),
  event_id bigint not null,
  experiment_id uuid not null,
  lead_id uuid not null,
  kind text not null check (kind in ('lead_added','call_made','call_connected','email_sent','email_replied','meeting_booked','meeting_held',
    'outcome_tagged','stage_changed','deal_won','deal_lost')),
  outcome text check (outcome in ('interested','too_expensive','not_now','wrong_fit')),
  stage text check (stage in ('new','contacted','meeting','proposal','won','lost')),
  value_cents bigint check (value_cents >= 0),
  segment text not null default '' check (char_length(segment) <= 160),
  at timestamptz not null,
  unique (tenant_id, event_id)
);
create index on learning.signals(tenant_id, experiment_id);

-- Customers' own words, cleaned by sales before they leave it (no emails, phones, links or names).
create table learning.phrases (
  id bigserial primary key,
  tenant_id uuid not null references identity.tenants(id),
  event_id bigint not null,
  experiment_id uuid not null,
  lead_id uuid not null,
  outcome text not null check (outcome in ('interested','too_expensive','not_now','wrong_fit')),
  category text not null check (category in ('price','timing','fit','trust','competitor','authority','need','other')),
  phrase text not null check (char_length(phrase) between 1 and 200),
  segment text not null default '' check (char_length(segment) <= 160),
  at timestamptz not null,
  unique (tenant_id, event_id)
);
create index on learning.phrases(tenant_id, experiment_id);

create table learning.ad_campaigns (
  tenant_id uuid not null references identity.tenants(id),
  campaign_id uuid not null,
  experiment_id uuid not null,
  option_label text not null check (char_length(option_label) between 1 and 300),
  primary key (tenant_id, campaign_id)
);
create table learning.ad_results (
  id bigserial primary key,
  tenant_id uuid not null references identity.tenants(id),
  event_id bigint not null,
  campaign_id uuid not null,
  experiment_id uuid not null,
  impressions bigint not null check (impressions >= 0),
  clicks bigint not null check (clicks >= 0),
  conversions bigint not null check (conversions >= 0),
  spend_cents bigint not null default 0 check (spend_cents >= 0),
  period_end timestamptz not null,
  unique (tenant_id, event_id)
);
create index on learning.ad_results(tenant_id, experiment_id);

-- Prediction vs reality, one row per experiment, dimension and segment ('' = all). Scores only, never phrases.
create table learning.accuracy (
  tenant_id uuid not null references identity.tenants(id),
  experiment_id uuid not null,
  model_type text not null check (model_type ~ '^[a-z_]{1,40}$'),
  dimension text not null check (dimension in ('top_objection','best_segment','winning_ad','price_accepted','best_market')),
  segment text not null default '' check (char_length(segment) <= 160),
  predicted text check (char_length(predicted) <= 300),
  actual text check (char_length(actual) <= 300),
  label text not null check (label in ('match','partial','miss','waiting','not_used')),
  score int check (score between 0 and 100),
  sample int not null default 0 check (sample >= 0),
  scored_at timestamptz,
  updated_at timestamptz not null default now(),
  primary key (tenant_id, experiment_id, dimension, segment)
);
create index on learning.accuracy(tenant_id, model_type);

-- What the loop changed: a grounding update sent to research, or a new verdict on a prediction. Aggregates only.
create table learning.changes (
  id bigserial primary key,
  tenant_id uuid not null references identity.tenants(id),
  experiment_id uuid,
  model_type text not null check (model_type ~ '^[a-z_]{1,40}$'),
  dimension text check (dimension in ('top_objection','best_segment','winning_ad','price_accepted','best_market')),
  segment text not null default '' check (char_length(segment) <= 160),
  text text not null check (char_length(text) between 1 and 400),
  based_on jsonb not null default '[]',
  persona_set text check (char_length(persona_set) <= 120),
  at timestamptz not null default now()
);
create index on learning.changes(tenant_id, at desc);

-- How many phrases each (model, segment) had when grounding was last sent, so research gets a fresh set every 5.
create table learning.grounding_state (
  tenant_id uuid not null references identity.tenants(id),
  model_type text not null check (model_type ~ '^[a-z_]{1,40}$'),
  segment text not null default '' check (char_length(segment) <= 160),
  version int not null default 0,
  phrases_sent int not null default 0,
  updated_at timestamptz not null default now(),
  primary key (tenant_id, model_type, segment)
);

do $$
declare t text;
begin
  foreach t in array array['ads.campaign_drafts','ads.receipts','learning.experiments','learning.signals','learning.phrases','learning.ad_campaigns',
    'learning.ad_results','learning.accuracy','learning.changes','learning.grounding_state'] loop
    execute format('alter table %s enable row level security', t);
    execute format('alter table %s force row level security', t);
    execute format('create policy tenant_isolation on %s using (app.is_platform() or tenant_id = app.current_tenant()) with check (app.is_platform() or tenant_id = app.current_tenant())', t);
    -- Ads and learning are marketing's. A salesperson can't read or write them, even if app code slipped.
    execute format('create policy no_sales on %s as restrictive for all using (not app.is_sales()) with check (not app.is_sales())', t);
  end loop;
end $$;

grant select, insert on ads.campaign_drafts to proveandlaunch_app;
grant update (headline, body, status, decided_at, decision_note, updated_at) on ads.campaign_drafts to proveandlaunch_app;
grant select, insert on ads.receipts to proveandlaunch_app;

grant select, insert on learning.experiments to proveandlaunch_app;
grant update (completed_at, sent_to_sales_at, list_id, list_approved_at) on learning.experiments to proveandlaunch_app;
grant select, insert on learning.signals, learning.phrases, learning.ad_campaigns, learning.ad_results, learning.changes to proveandlaunch_app;
grant select, insert on learning.accuracy to proveandlaunch_app;
grant update (predicted, actual, label, score, sample, scored_at, updated_at) on learning.accuracy to proveandlaunch_app;
grant select, insert on learning.grounding_state to proveandlaunch_app;
grant update (version, phrases_sent, updated_at) on learning.grounding_state to proveandlaunch_app;
grant usage on sequence learning.signals_id_seq, learning.phrases_id_seq, learning.ad_results_id_seq, learning.changes_id_seq to proveandlaunch_app;
