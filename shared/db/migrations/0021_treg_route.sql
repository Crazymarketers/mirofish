-- Treg becomes the last contact source by default: 'Apollo → Lusha → treg'. Treg is only asked when Apollo and Lusha
-- both have no verified email (or no phone), or are down. Businesses with a saved route keep it; the super admin changes
-- those on the routing screen. Same function as 0011, only the 'con' default changes.
create or replace function integrations.route_for(p_cap text)
returns text language sql stable security definer set search_path = pg_catalog, public, extensions as $$
  select coalesce((select choices ->> p_cap from integrations.routing where tenant_id = app.current_tenant()),
                  case p_cap when 'sig' then 'TheirStack' when 'con' then 'Apollo → Lusha → treg' when 'ver' then 'treg' else null end)
  where app.current_tenant() is not null
$$;

update integrations.providers set used_for = 'Verification, backup contacts and company details', backup = 'ZeroBounce'
  where key = 'treg' and used_for = 'Email and phone verification';
