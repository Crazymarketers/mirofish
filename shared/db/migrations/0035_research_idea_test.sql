-- Idea test replaces Scenario simulation (2026-12-04). Scenario simulation never ran in production; a local draft of one is
-- relabelled so the new check holds (its inputs don't fit the Idea test, so it can't run until it is set up again).
alter table research.experiments drop constraint if exists experiments_model_type_check;
update research.experiments set model_type = 'idea_test', status = case when status = 'complete' then status else 'cancelled' end
  where model_type = 'scenario_simulation';
alter table research.experiments add constraint experiments_model_type_check
  check (model_type in ('buyer_panel','idea_test','social_reaction','market_simulation'));
