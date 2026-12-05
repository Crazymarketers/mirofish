-- Shared research layer: evidence gathered before each run, a per-business persona library, the focus group a person
-- approves, the protocol transcript, saved predictions (calibration), cross-model checks, Learning feedback, and
-- credits held for a run. Every table belongs to one business (row-level security) and salespeople can't read any of it.
-- Numbered after the Marketing department's 0034.

-- ---------- Experiments: new steps, a study to compare within, and the credits held ----------
alter table research.experiments drop constraint experiments_status_check;
alter table research.experiments add constraint experiments_status_check check (status in ('draft','preparing','awaiting_approval','queued',
  'building_personas','individual_evaluation','group_discussion','adversarial_review','interviews','synthesising','complete','failed','cancelled'));
alter table research.experiments
  add column study_id uuid,                                   -- experiments that answer the same question, compared across models
  add column competitors jsonb not null default '[]',         -- competitor domains to gather news for
  add column estimate jsonb,                                  -- { estimateId, tokens, llmCalls, credits, costCents }: credits only shown to the business
  add column credits_held int not null default 0 check (credits_held >= 0),
  add column credits_charged int check (credits_charged >= 0),
  add column prepare_fee int not null default 0 check (prepare_fee >= 0);
create index on research.experiments(tenant_id, study_id) where study_id is not null;
grant update (estimate, credits_held, credits_charged, prepare_fee) on research.experiments to proveandlaunch_app;

alter table research.jobs drop constraint jobs_operation_check;
alter table research.jobs add constraint jobs_operation_check check (operation in ('prepare','start','poll','cancel'));

-- ---------- Evidence: each source with its link and dates, numbered E1, E2... per experiment ----------
create table research.evidence (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references identity.tenants(id),
  experiment_id uuid not null,
  ref text not null check (ref ~ '^E[0-9]{1,3}$'),
  source text not null check (source ~ '^[a-z_]{2,30}$'),     -- market, academic, competitor, business_data, or a registered source
  kind text not null check (kind in ('web','document','dataset','business_data')),
  title text not null check (char_length(title) between 1 and 300),
  url text check (url ~ '^https?://' and char_length(url) <= 2000),
  snippet text not null default '' check (char_length(snippet) <= 600),
  published_at date,
  retrieved_at timestamptz not null default now(),
  unique (experiment_id, ref),
  foreign key (tenant_id, experiment_id) references research.experiments(tenant_id, id) on delete cascade
);
create index on research.evidence(tenant_id, experiment_id);

-- ---------- Persona library: reusable within one business ----------
create table research.personas (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references identity.tenants(id),
  segment text not null check (char_length(segment) between 1 and 120),
  label text not null check (char_length(label) between 1 and 120),
  role text not null check (char_length(role) between 1 and 120),
  demographics jsonb not null,                                -- { ageBand, location, companySize, industry }
  income text not null check (char_length(income) between 1 and 80),
  needs jsonb not null default '[]',
  habits jsonb not null default '[]',
  objections jsonb not null default '[]',
  evidence jsonb not null default '[]',                       -- [{ title, url, publishedAt, kind, note }]
  origin text not null check (origin in ('built','edited','added')),
  status text not null default 'active' check (status in ('active','archived')),
  grounding_version int not null default 0,
  created_by uuid references identity.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, id)
);
create index on research.personas(tenant_id, segment) where status = 'active';

-- ---------- Focus groups: what a person approves before anything runs ----------
create table research.focus_groups (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references identity.tenants(id),
  experiment_id uuid not null unique,
  status text not null default 'proposed' check (status in ('proposed','approved')),
  snapshot jsonb,                                             -- the persona records frozen at approval: what the engine gets
  approved_by uuid references identity.users(id),
  approved_at timestamptz,
  updated_at timestamptz not null default now(),
  check ((status = 'approved') = (snapshot is not null and approved_at is not null)),
  unique (tenant_id, id),
  foreign key (tenant_id, experiment_id) references research.experiments(tenant_id, id) on delete cascade
);
create table research.focus_group_members (
  tenant_id uuid not null references identity.tenants(id),
  focus_group_id uuid not null,
  persona_id uuid not null,
  group_name text not null check (char_length(group_name) between 1 and 120),
  primary key (focus_group_id, persona_id),
  foreign key (tenant_id, focus_group_id) references research.focus_groups(tenant_id, id) on delete cascade,
  foreign key (tenant_id, persona_id) references research.personas(tenant_id, id)
);

-- ---------- What real customers said (from the Learning module), per model and segment ----------
create table research.grounding (
  tenant_id uuid not null references identity.tenants(id),
  model_type text not null check (model_type ~ '^[a-z_]{2,40}$'),
  segment text not null check (char_length(segment) between 1 and 120),
  phrases jsonb not null,
  version int not null default 1,
  updated_at timestamptz not null default now(),
  primary key (tenant_id, model_type, segment)
);

-- ---------- The protocol transcript of a finished run ----------
create table research.transcripts (
  tenant_id uuid not null references identity.tenants(id),
  experiment_id uuid primary key,
  transcript jsonb not null,
  created_at timestamptz not null default now(),
  foreign key (tenant_id, experiment_id) references research.experiments(tenant_id, id) on delete cascade
);

-- ---------- Calibration: every prediction saved with an id, scored later against real results ----------
create table research.predictions (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references identity.tenants(id),
  experiment_id uuid not null unique,
  model_type text not null,
  prediction jsonb not null,
  created_at timestamptz not null default now(),
  foreign key (tenant_id, experiment_id) references research.experiments(tenant_id, id) on delete cascade
);

-- ---------- Cross-model validation: overlapping findings compared, conflicts flagged ----------
create table research.validations (
  id bigserial primary key,
  tenant_id uuid not null references identity.tenants(id),
  experiment_id uuid not null,
  other_experiment_id uuid not null,
  dimension text not null check (dimension in ('segment_fit','option_score','top_objection','price_acceptance','purchase_intent')),
  subject text not null check (char_length(subject) between 1 and 300),
  value numeric not null,
  other_value numeric not null,
  verdict text not null check (verdict in ('agree','conflict')),
  created_at timestamptz not null default now(),
  foreign key (tenant_id, experiment_id) references research.experiments(tenant_id, id) on delete cascade,
  foreign key (tenant_id, other_experiment_id) references research.experiments(tenant_id, id) on delete cascade
);
create index on research.validations(tenant_id, experiment_id);
create index on research.validations(tenant_id, other_experiment_id);

do $$
declare t text;
begin
  foreach t in array array['research.evidence','research.personas','research.focus_groups','research.focus_group_members','research.grounding',
    'research.transcripts','research.predictions','research.validations'] loop
    execute format('alter table %s enable row level security', t);
    execute format('alter table %s force row level security', t);
    execute format('create policy tenant_isolation on %s using (app.is_platform() or tenant_id = app.current_tenant()) with check (app.is_platform() or tenant_id = app.current_tenant())', t);
    execute format('create policy no_sales on %s as restrictive for all using (not app.is_sales()) with check (not app.is_sales())', t);
  end loop;
end $$;

grant select, insert on research.evidence, research.transcripts, research.predictions, research.validations to proveandlaunch_app;
grant delete on research.evidence to proveandlaunch_app;
grant select, insert on research.personas to proveandlaunch_app;
grant update (label, role, demographics, income, needs, habits, objections, evidence, origin, status, grounding_version, updated_at) on research.personas to proveandlaunch_app;
grant select, insert on research.focus_groups to proveandlaunch_app;
grant update (status, snapshot, approved_by, approved_at, updated_at) on research.focus_groups to proveandlaunch_app;
grant select, insert, delete, update (group_name) on research.focus_group_members to proveandlaunch_app;
grant select, insert, update (phrases, version, updated_at) on research.grounding to proveandlaunch_app;
grant usage on sequence research.validations_id_seq to proveandlaunch_app;

-- ---------- Price of research tokens: credits per 1,000 tokens (the super admin can change it on the price book) ----------
insert into admin.operation_prices(version, key, name, description, credits, partner_cost_cents, sort)
select v.version, 'research_tokens', 'Research tokens', 'Simulation work, per 1,000 tokens', 1, 0.6,
  coalesce((select max(sort) + 1 from admin.operation_prices o where o.version = v.version), 0)
from (select max(version) version from admin.price_book) v
where v.version is not null
on conflict (version, key) do nothing;
