-- Ad test research model: a fifth model type, and the images businesses upload for their ads.
-- Images are encrypted with the business's own key before they are stored. In production the encrypted bytes go to
-- the private R2 bucket (storage = 'r2', key research/<tenant_id>/<id>); without the bucket (local and tests) they
-- are kept in ciphertext. Either way this table is the only way to find an image, and it is row-level secured.

alter table research.experiments drop constraint experiments_model_type_check;
alter table research.experiments add constraint experiments_model_type_check
  check (model_type in ('buyer_panel','scenario_simulation','social_reaction','market_simulation','ad_test'));

create table research.ad_assets (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references identity.tenants(id),
  created_by uuid not null references identity.users(id),
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  mime text not null check (mime in ('image/png','image/jpeg','image/webp')),
  bytes int not null check (bytes between 1 and 1572864),          -- 1.5 MB
  storage text not null check (storage in ('r2','db')),
  ciphertext bytea check (octet_length(ciphertext) <= 1572864 + 64),
  created_at timestamptz not null default now(),
  delete_after timestamptz not null default now() + interval '90 days',
  check ((storage = 'db') = (ciphertext is not null)),
  unique (tenant_id, id)
);
create index on research.ad_assets(tenant_id, created_at desc);
create index on research.ad_assets(delete_after);

alter table research.ad_assets enable row level security;
alter table research.ad_assets force row level security;
create policy tenant_isolation on research.ad_assets
  using (app.is_platform() or tenant_id = app.current_tenant())
  with check (app.is_platform() or tenant_id = app.current_tenant());
create policy no_sales on research.ad_assets as restrictive for all using (not app.is_sales()) with check (not app.is_sales());

-- Added, kept for 90 days after use, then removed by the cleanup job (as the platform). Never edited.
grant select, insert on research.ad_assets to proveandlaunch_app;
grant update (delete_after) on research.ad_assets to proveandlaunch_app;
grant delete on research.ad_assets to proveandlaunch_app;
