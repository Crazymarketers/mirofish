-- Alerts outside the console (Integration Rulebook 4 and 5, go-live checklist "Monitoring and alerts live").
-- The scheduled job sends new security alerts and incidents to Slack and/or email once, then stamps them here.
alter table admin.security_alerts add column if not exists notified_at timestamptz;
alter table admin.incidents add column if not exists notified_at timestamptz;
-- Anything already in the console counts as seen, so turning delivery on doesn't replay history.
update admin.security_alerts set notified_at = now() where notified_at is null;
update admin.incidents set notified_at = now() where notified_at is null;
create index if not exists security_alerts_unsent on admin.security_alerts(created_at) where notified_at is null;
