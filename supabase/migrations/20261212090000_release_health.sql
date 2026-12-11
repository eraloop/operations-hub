-- =============================================================================
-- Release checks (roadmap step 2)
--
-- What the app asks the database after a release (/api/health) and shows its
-- administrator: the latest migration applied, and whether the scheduled jobs
-- can reach the app (its address and the secret they share, in Vault).
-- =============================================================================

create or replace function public.release_health(p_worker_secret_sha256 text default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_latest  text;
  v_site    text;
  v_secret  text;
begin
  if not private.is_service_role() then
    raise exception 'Only the server checks the release' using errcode = 'insufficient_privilege';
  end if;

  -- The table the setup, the release and the Supabase CLI keep (null on a database set up some other way).
  if to_regclass('supabase_migrations.schema_migrations') is not null then
    execute 'select max(version) from supabase_migrations.schema_migrations' into v_latest;
  end if;
  select d.decrypted_secret into v_site   from vault.decrypted_secrets d where d.name = 'site_url';
  select d.decrypted_secret into v_secret from vault.decrypted_secrets d where d.name = 'worker_secret';

  return jsonb_build_object(
    'latest_migration', v_latest,
    'site_url_set', coalesce(v_site ~ '^https://', false),
    'worker_configured', v_secret is not null and exists (select 1 from vault.secrets s where s.name = 'project_url'),
    -- Whether the app holds the secret the jobs send (compared by its SHA-256, which the app passes).
    'secret_matches', case when p_worker_secret_sha256 is null or v_secret is null then null
                           else encode(sha256(convert_to(v_secret, 'UTF8')), 'hex') = lower(p_worker_secret_sha256) end
  );
end;
$$;

comment on function public.release_health(text) is
  'The app''s /api/health: latest migration applied and whether scheduled jobs can reach the app. Service role only.';

revoke all on function public.release_health(text) from public, anon, authenticated;
grant execute on function public.release_health(text) to service_role;
