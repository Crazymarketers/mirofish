-- Idea test replaces Scenario simulation (2026-12-04). Scenario simulation never ran in production; a local one is
-- relabelled (and stopped, since its inputs don't fit the Idea test) so the new check holds.
--
-- Other research models are being renamed or added in parallel migrations, so this rewrites whatever list the current
-- check holds, swapping only scenario_simulation for idea_test, instead of writing the whole list out.
do $$
declare
  def text;
  models text[];
begin
  select pg_get_constraintdef(oid) into def from pg_constraint
   where conrelid = 'research.experiments'::regclass and conname = 'experiments_model_type_check';
  -- Works whether the check is written as IN ('a','b') or = ANY ('{a,b}'::text[]).
  select coalesce(array_agg(distinct m[1]) filter (where m[1] not in ('check', 'model_type', 'any', 'array', 'text', 'in')),
                  array['buyer_panel','social_reaction','market_simulation'])
    into models from regexp_matches(coalesce(def, ''), '([a-z][a-z_]+)', 'g') as m;
  models := array_append(array_remove(models, 'scenario_simulation'), 'idea_test');
  select array_agg(distinct x order by x) into models from unnest(models) as x;
  alter table research.experiments drop constraint if exists experiments_model_type_check;
  update research.experiments set model_type = 'idea_test', status = case when status = 'complete' then status else 'cancelled' end
   where model_type = 'scenario_simulation';
  execute format('alter table research.experiments add constraint experiments_model_type_check check (model_type = any (%L::text[]))', models);
end $$;
