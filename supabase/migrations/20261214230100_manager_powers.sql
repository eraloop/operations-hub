-- What a manager may do. A manager runs the business day to day, so they do nearly everything the owner does (the catalog and its prices, rewards,
-- events, campaigns, the assistant, the look, opening hours, customers, the money figures) but NOT: the plan and billing, the team (who is in and their
-- roles), connecting WhatsApp or social accounts, the owner's own morning summary, the record of who changed what (Activity), the keys of the
-- business's Fapshi account, and money given back (a deposit refunded, a prepaid package cancelled), which stay with the owner.
--
-- `owned_business_ids()` keeps its meaning (the owner), so everything not listed here stays the owner's. `managed_business_ids()` is the owner or a
-- manager, and the places below, and only these, were moved from the first to the second.

create or replace function private.managed_business_ids()
returns uuid[]
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(array_agg(m.business_id), '{}'::uuid[])
    from public.business_members m
   where m.user_id = auth.uid()
     and m.role in ('owner'::public.member_role, 'manager'::public.member_role)
     and m.business_id = any (private.business_ids());
$$;
comment on function private.managed_business_ids() is
  'Active businesses the caller owns or manages, narrowed to the one the request names.';
revoke all on function private.managed_business_ids() from public, anon;
grant execute on function private.managed_business_ids() to authenticated, service_role;

-- Tables: who may write them. Each policy is taken as it stands and only "owner" becomes "owner or manager" in it (a policy has other conditions too:
-- the look files must not have dot steps in their names), then it is renamed to say who may. The migration stops if a policy is missing or does not
-- name the owner: nothing is half done.
do $$
declare
  v_policy record;
  v_found  record;
  v_sql    text;
begin
  for v_policy in
    select * from (values
      ('public', 'business_settings', 'Owners can update business settings', 'Owners and managers can update business settings'),
      ('public', 'catalog_categories', 'Owners can manage catalog categories', 'Owners and managers can manage catalog categories'),
      ('public', 'catalog_items', 'Owners can manage catalog items', 'Owners and managers can manage catalog items'),
      ('public', 'catalog_suggestions', 'Owners can manage suggestions', 'Owners and managers can manage suggestions'),
      ('public', 'events', 'Owners write the events', 'Owners and managers write the events'),
      ('public', 'packages', 'Owners can manage packages', 'Owners and managers can manage packages'),
      ('public', 'product_units', 'Owners can delete units not sold', 'Owners and managers can delete units not sold'),
      ('public', 'reviews', 'Owners can delete reviews', 'Owners and managers can delete reviews'),
      ('public', 'reward_rules', 'Owners write the reward rules', 'Owners and managers write the reward rules')
    ) as t (schema_name, table_name, policy_name, new_name)
  loop
    select p.qual, p.with_check into v_found
      from pg_policies p
     where p.schemaname = v_policy.schema_name and p.tablename = v_policy.table_name and p.policyname = v_policy.policy_name;
    if not found then
      raise exception 'The policy % on %.% is missing', v_policy.policy_name, v_policy.schema_name, v_policy.table_name;
    end if;
    if coalesce(v_found.qual, '') || coalesce(v_found.with_check, '') not like '%owned_business_ids%' then
      raise exception 'The policy % on %.% does not name the owner', v_policy.policy_name, v_policy.schema_name, v_policy.table_name;
    end if;
    v_sql := format('alter policy %I on %I.%I', v_policy.policy_name, v_policy.schema_name, v_policy.table_name);
    if v_found.qual is not null then
      v_sql := v_sql || ' using (' || replace(v_found.qual, 'owned_business_ids', 'managed_business_ids') || ')';
    end if;
    if v_found.with_check is not null then
      v_sql := v_sql || ' with check (' || replace(v_found.with_check, 'owned_business_ids', 'managed_business_ids') || ')';
    end if;
    execute v_sql;
    execute format('alter policy %I on %I.%I rename to %I', v_policy.policy_name, v_policy.schema_name, v_policy.table_name, v_policy.new_name);
  end loop;
end $$;

-- On hosted Supabase, storage.objects is owned by supabase_storage_admin: postgres can drop and create policies on it,
-- but cannot rename one with ALTER POLICY ... RENAME TO.
drop policy if exists "Owners and the platform's admins manage a business's look files" on storage.objects;
create policy "Owners, managers and admins manage look files"
  on storage.objects for all to authenticated
  using (
    bucket_id = 'branding'
    and ((storage.foldername(name))[1] = any ((select private.managed_business_ids())::text[]) or (select private.is_platform_admin()))
  )
  with check (
    bucket_id = 'branding'
    and ((storage.foldername(name))[1] = any ((select private.managed_business_ids())::text[]) or (select private.is_platform_admin()))
    -- Names are plain: no "." or ".." steps that a backup or a path join could read as somewhere else.
    and name !~ '(^|/)\.{1,2}(/|$)'
  );

-- Functions that check who is asking: the same function as now with "owner" read as "owner or manager". (Each is looked up by its signature, taken as it
-- stands, and the migration stops if one is missing or does not name the owner: nothing is half done.)
do $$
declare
  v_signature text;
  v_oid       oid;
  v_def       text;
begin
  foreach v_signature in array array[
    'private.smart_groups_guard()',
    'private.product_unit_valid()',
    'public.set_service_suggestions(uuid, uuid[])',
    'public.save_branding(uuid, text, text, text, boolean)',
    'public.pending_rewards()',
    'public.reseller_sales(date, date)',
    'public.decide_pending_reward(uuid, boolean, text)'
  ] loop
    v_oid := to_regprocedure(v_signature);
    if v_oid is null then
      raise exception 'The function % is missing', v_signature;
    end if;
    v_def := pg_get_functiondef(v_oid);
    if v_def not like '%owned_business_ids%' then
      raise exception 'The function % does not name the owner', v_signature;
    end if;
    execute replace(v_def, 'owned_business_ids', 'managed_business_ids');
  end loop;
end $$;

-- A few settings stay the owner's even though the rest of the row is a manager's now, whatever way the change comes (a screen, or the API
-- itself): the link to the privacy policy, the owner's own morning email, the online deposits (they belong to the owner's Fapshi account), and what
-- belongs to the connected accounts (who may see the posts on TikTok, the notices about a connection that needs the owner).
create or replace function private.settings_owner_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (new.privacy_policy_url is distinct from old.privacy_policy_url
      or new.daily_summary_enabled is distinct from old.daily_summary_enabled
      or new.deposits_online is distinct from old.deposits_online
      or new.deposit_pay_minutes is distinct from old.deposit_pay_minutes
      or new.deposit_release is distinct from old.deposit_release
      or new.tiktok_privacy_level is distinct from old.tiktok_privacy_level
      or new.tiktok_notice is distinct from old.tiktok_notice
      or new.linkedin_notice is distinct from old.linkedin_notice
      or new.website_notice is distinct from old.website_notice)
     and not private.is_service_role()
     and not (new.business_id = any (private.owned_business_ids())) then
    raise exception 'Only the business owner can change this' using errcode = 'insufficient_privilege';
  end if;
  return new;
end;
$$;
revoke all on function private.settings_owner_guard() from public, anon, authenticated;

create trigger settings_owner_guard
  before update of privacy_policy_url, daily_summary_enabled, deposits_online, deposit_pay_minutes, deposit_release, tiktok_privacy_level, tiktok_notice, linkedin_notice,
    website_notice on public.business_settings
  for each row execute function private.settings_owner_guard();
