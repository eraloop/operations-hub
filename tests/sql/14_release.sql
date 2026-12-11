\set ON_ERROR_STOP on
-- The release checks (migration 20261212090000). Run after 01_assistant.sql (t.as_service).
set timezone = 'UTC';

\echo '== R0 the server only'
do $$
begin
  assert has_function_privilege('service_role', 'public.release_health(text)', 'execute')
     and not has_function_privilege('authenticated', 'public.release_health(text)', 'execute')
     and not has_function_privilege('anon', 'public.release_health(text)', 'execute');
end $$;

\echo '== R1 nothing set up; then the latest migration, the app''s address and the secret the jobs share with it'
begin;
delete from vault.secrets where name in ('site_url', 'worker_secret', 'project_url');
drop schema if exists supabase_migrations cascade;
do $$
declare h jsonb;
begin
  perform t.as_service();
  h := public.release_health();
  assert h ->> 'latest_migration' is null and not (h ->> 'site_url_set')::boolean and not (h ->> 'worker_configured')::boolean
     and h -> 'secret_matches' = 'null'::jsonb, h::text;
end $$;
create schema supabase_migrations;
create table supabase_migrations.schema_migrations (version text primary key, statements text[], name text);
insert into supabase_migrations.schema_migrations (version) values ('20261211120000'), ('20261212090000'), ('20261202101153');
select vault.create_secret('https://app.example', 'site_url'), vault.create_secret('shared-secret', 'worker_secret'),
       vault.create_secret('https://ref.supabase.co', 'project_url');
do $$
declare h jsonb;
begin
  perform t.as_service();
  h := public.release_health(encode(sha256(convert_to('shared-secret', 'UTF8')), 'hex'));
  assert h ->> 'latest_migration' = '20261212090000' and (h ->> 'site_url_set')::boolean and (h ->> 'worker_configured')::boolean
     and (h ->> 'secret_matches')::boolean, h::text;
  assert (public.release_health(upper(encode(sha256(convert_to('shared-secret', 'UTF8')), 'hex'))) ->> 'secret_matches')::boolean;
  assert not (public.release_health(encode(sha256(convert_to('another', 'UTF8')), 'hex')) ->> 'secret_matches')::boolean;
end $$;
-- An address that is not https is no address the jobs can call.
update vault.secrets set secret = 'http://localhost:3000' where name = 'site_url';
do $$
begin
  perform t.as_service();
  assert not (public.release_health() ->> 'site_url_set')::boolean;
end $$;
rollback;

\echo 'release: all passed'
