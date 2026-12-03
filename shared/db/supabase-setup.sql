-- One-time setup for a NEW Supabase project (staging, or a rebuilt production). Paste into the Supabase SQL
-- editor and run once, after replacing the two passwords. Mirrors shared/db/bootstrap.ts, which does the same
-- for a local Postgres. Production already has all of this: don't run it there.
--
--   proveandlaunch_owner  runs migrations (from GitHub Actions). Owns the tables. Never used by the app.
--   proveandlaunch_app    the running app (through Hyperdrive). Not the owner, cannot bypass row-level security.

create role proveandlaunch_owner login nosuperuser bypassrls password 'REPLACE_WITH_OWNER_PASSWORD';
create role proveandlaunch_app login nosuperuser nobypassrls nocreatedb nocreaterole password 'REPLACE_WITH_APP_PASSWORD';

-- Lets the SQL editor (which runs as postgres) act as the owner if a migration ever has to be run by hand.
grant proveandlaunch_owner to postgres;

grant create on database postgres to proveandlaunch_owner;
grant usage, create on schema public to proveandlaunch_owner;
grant usage on schema public to proveandlaunch_app;

create extension if not exists citext with schema extensions;
create extension if not exists pgcrypto with schema extensions;
grant usage on schema extensions to proveandlaunch_owner, proveandlaunch_app;
alter role proveandlaunch_owner set search_path = public, extensions;
alter role proveandlaunch_app set search_path = public, extensions;
