-- =============================================================================
-- Settings diagnostics and contacts tools (PROJECT_SPEC.md, Step 4.1)
-- =============================================================================
-- Functions behind the Settings and Contacts screens. The contacts functions
-- are SECURITY INVOKER: they run as the signed-in user, so Row-Level Security
-- decides what they can see and change exactly as for direct table access.
-- Those that write also name the request's business, so they change nothing
-- when a request does not say which business it works in.
-- =============================================================================


-- =============================================================================
-- 1. Scheduler status (Settings > Diagnostics)
-- =============================================================================
-- Whether the worker can run (its Vault secrets exist), each cron job's last
-- run, and the worker's latest HTTP response. The worker serves every business:
-- platform admins or the service role only.
create or replace function public.scheduler_status()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_jobs      jsonb;
  v_response  jsonb;
begin
  if not (private.is_platform_admin() or private.is_service_role()) then
    raise exception 'only a platform admin can view the scheduler status'
      using errcode = 'insufficient_privilege';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
           'name', j.jobname,
           'schedule', j.schedule,
           'active', j.active,
           'last_run_at', d.start_time,
           'last_status', d.status,
           'last_message', left(d.return_message, 300)
         ) order by j.jobname), '[]'::jsonb)
    into v_jobs
    from cron.job j
    left join lateral (
      select rd.start_time, rd.status, rd.return_message
        from cron.job_run_details rd
       where rd.jobid = j.jobid
       order by rd.start_time desc
       limit 1
    ) d on true
   where j.jobname like 'hub-%';

  -- pg_net keeps responses for a few hours; its schema varies across versions.
  begin
    select jsonb_build_object(
             'status_code', r.status_code,
             'at', r.created,
             'timed_out', r.timed_out,
             'error', r.error_msg,
             'body', left(r.content, 500)
           )
      into v_response
      from net._http_response r
     order by r.created desc
     limit 1;
  exception when undefined_table or undefined_column then
    v_response := null;
  end;

  return jsonb_build_object(
    'vault_configured', (select count(*) = 2 from vault.secrets s where s.name in ('project_url', 'worker_secret')),
    'jobs', v_jobs,
    'last_worker_response', v_response
  );
end;
$$;

comment on function public.scheduler_status() is
  'Platform diagnostics: worker Vault secrets present, last pg_cron runs, last worker HTTP response. Platform admins only.';


-- =============================================================================
-- 2. Tags
-- =============================================================================

create or replace function public.contact_tag_counts()
returns table (tag text, contacts bigint)
language sql
stable
set search_path = ''
as $$
  select t.tag, count(*)
    from public.contacts c
   cross join lateral unnest(c.tags) as t(tag)
   group by t.tag
   order by lower(t.tag);
$$;

-- Renaming onto an existing tag merges the two (the contacts trigger de-duplicates).
create or replace function public.rename_contact_tag(p_from text, p_to text)
returns integer
language plpgsql
set search_path = ''
as $$
declare
  v_to     text := btrim(coalesce(p_to, ''));
  v_count  integer;
begin
  if v_to = '' then
    raise exception 'the new tag name cannot be empty' using errcode = 'invalid_parameter_value';
  end if;
  update public.contacts c
     set tags = array_replace(c.tags, p_from, v_to)
   where c.business_id = private.current_business_id()
     and c.tags @> array[p_from];
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

create or replace function public.delete_contact_tag(p_tag text)
returns integer
language plpgsql
set search_path = ''
as $$
declare
  v_count integer;
begin
  update public.contacts c
     set tags = array_remove(c.tags, p_tag)
   where c.business_id = private.current_business_id()
     and c.tags @> array[p_tag];
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;


-- =============================================================================
-- 3. Birthday calendar
-- =============================================================================

create or replace function public.contacts_celebrating(p_month integer)
returns table (
  contact_id        uuid,
  display_name      text,
  kind              text,
  celebrates_on     date,
  day               integer,
  label             text,
  marketing_opt_in  boolean
)
language sql
stable
set search_path = ''
as $$
  select c.id, coalesce(c.full_name, c.whatsapp_profile_name, c.phone_e164, c.whatsapp_username),
         'birthday', c.birth_date, extract(day from c.birth_date)::integer, null::text, c.marketing_opt_in
    from public.contacts c
   where extract(month from c.birth_date) = p_month
  union all
  select c.id, coalesce(c.full_name, c.whatsapp_profile_name, c.phone_e164, c.whatsapp_username),
         'special_date', c.special_date, extract(day from c.special_date)::integer, c.special_date_label, c.marketing_opt_in
    from public.contacts c
   where extract(month from c.special_date) = p_month
   order by 5, 2;
$$;


-- =============================================================================
-- 4. CSV import
-- =============================================================================

-- Which of these E.164 numbers already belong to a contact (duplicate check).
create or replace function public.existing_contact_phones(p_phones text[])
returns setof text
language sql
stable
set search_path = ''
as $$
  select c.phone_e164 from public.contacts c where c.phone_e164 = any (p_phones);
$$;

-- Imports a batch of normalised rows (the app validates and de-duplicates them
-- first). Existing numbers are skipped, or, with p_update_existing, enriched:
-- blank import cells never overwrite saved data and tags are merged.
create or replace function public.import_contacts(p_rows jsonb, p_update_existing boolean default false)
returns table (inserted integer, updated integer, skipped integer)
language plpgsql
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_total     integer := jsonb_array_length(p_rows);
  v_inserted  integer := 0;
  v_updated   integer := 0;
begin
  if p_update_existing then
    update public.contacts c
       set full_name          = coalesce(r.full_name, c.full_name),
           email              = coalesce(r.email, c.email),
           birth_date         = coalesce(r.birth_date, c.birth_date),
           special_date       = coalesce(r.special_date, c.special_date),
           special_date_label = coalesce(r.special_date_label, c.special_date_label),
           notes              = coalesce(r.notes, c.notes),
           tags               = c.tags || coalesce(r.tags, '{}'::text[]),
           marketing_opt_in   = coalesce(r.marketing_opt_in, c.marketing_opt_in)
      from jsonb_to_recordset(p_rows) as r(
             full_name text, phone_e164 text, email text, birth_date date, special_date date,
             special_date_label text, tags text[], notes text, marketing_opt_in boolean)
     where c.business_id = private.current_business_id()
       and c.phone_e164 = r.phone_e164;
    get diagnostics v_updated = row_count;
  end if;

  insert into public.contacts (
    full_name, phone_e164, email, birth_date, special_date, special_date_label, tags, notes, marketing_opt_in
  )
  select r.full_name, r.phone_e164, r.email, r.birth_date, r.special_date, r.special_date_label,
         coalesce(r.tags, '{}'::text[]), r.notes, coalesce(r.marketing_opt_in, false)
    from jsonb_to_recordset(p_rows) as r(
           full_name text, phone_e164 text, email text, birth_date date, special_date date,
           special_date_label text, tags text[], notes text, marketing_opt_in boolean)
  on conflict on constraint contacts_phone_e164_key do nothing;
  get diagnostics v_inserted = row_count;

  return query select v_inserted, v_updated, v_total - v_inserted - v_updated;
end;
$$;

comment on function public.import_contacts(jsonb, boolean) is
  'CSV import: insert new contacts; skip existing numbers or, with p_update_existing, overwrite them with the non-empty CSV values and merge tags.';


-- =============================================================================
-- 5. Privileges
-- =============================================================================

-- For members: which rows they see is up to Row-Level Security, which the
-- service role bypasses, so these would mix every business's rows for it.
revoke all on function
  public.scheduler_status(),
  public.contact_tag_counts(),
  public.rename_contact_tag(text, text),
  public.delete_contact_tag(text),
  public.contacts_celebrating(integer),
  public.existing_contact_phones(text[]),
  public.import_contacts(jsonb, boolean)
from public, anon, service_role;

grant execute on function
  public.scheduler_status(),
  public.contact_tag_counts(),
  public.rename_contact_tag(text, text),
  public.delete_contact_tag(text),
  public.contacts_celebrating(integer),
  public.existing_contact_phones(text[]),
  public.import_contacts(jsonb, boolean)
to authenticated;
