\set ON_ERROR_STOP on
-- The manager (migrations 20261214230000, 20261214230100). Run after 30_audit.sql (t.as_user, t.as_service, t.hint_of, t.team; business A: owner 0c, staff 0b; B: owner 0f;
-- platform admin 0e). The manager of A is 0a. Every block runs in a transaction that is rolled back.
set timezone = 'UTC';

\echo '== M0 the helper: the owner and the manager of a business, not its staff, not another business''s people'
begin;
do $$
begin
  perform t.as_service();
  insert into auth.users (id, email) values (t.u('0a'), 'manager@test.example');
  insert into public.business_members (business_id, user_id, role) values (t.a(), t.u('0a'), 'manager');
  assert enum_range(null::public.member_role)::text[] = array['owner', 'manager', 'staff'], 'a third role, between the owner and staff';
  assert has_function_privilege('authenticated', 'private.managed_business_ids()', 'execute') and not has_function_privilege('anon', 'private.managed_business_ids()', 'execute');
end $$;
set local role authenticated;
select t.as_user('0a', t.a());
do $$ begin assert private.managed_business_ids() = array[t.a()] and private.owned_business_ids() = '{}' and private.business_ids() = array[t.a()], 'a manager manages, and does not own'; end $$;
select t.as_user('0c', t.a());
do $$ begin assert private.managed_business_ids() = array[t.a()] and private.owned_business_ids() = array[t.a()], 'the owner both'; end $$;
select t.as_user('0b', t.a());
do $$ begin assert private.managed_business_ids() = '{}' and private.owned_business_ids() = '{}', 'staff neither'; end $$;
select t.as_user('0f', t.b());
do $$ begin assert private.managed_business_ids() = array[t.b()] and private.managed_business_ids() <> array[t.a()], 'another business''s owner manages theirs only'; end $$;
reset role;
rollback;

\echo '== M1 the team stays the owner''s: a manager cannot add, change or remove anyone, nor promote themselves'
begin;
do $$
begin
  perform t.as_service();
  update public.plans set team_members = null where code = 'free';
  insert into auth.users (id, email) values (t.u('0a'), 'manager@test.example'), (t.u('0d'), 'new@test.example');
  -- The owner makes someone a manager: staff to manager and back too.
  perform t.as_user('0c', t.a());
  perform public.add_member(t.a(), t.u('0a'), 'manager');
  assert (select role from public.business_members where user_id = t.u('0a') and business_id = t.a()) = 'manager', 'the owner adds a manager';
  perform public.set_member_role(t.a(), t.u('0b'), 'manager');
  perform public.set_member_role(t.a(), t.u('0b'), 'staff');
  assert (select role from public.business_members where user_id = t.u('0b') and business_id = t.a()) = 'staff';
  -- A manager changes nothing about the team.
  assert t.team('0a', t.a(), format('select public.add_member(%L, %L, %L)', t.a(), t.u('0d'), 'staff')) like '42501:%', 'cannot add';
  assert t.team('0a', t.a(), format('select public.set_member_role(%L, %L, %L)', t.a(), t.u('0a'), 'owner')) like '42501:%', 'cannot promote themselves';
  assert t.team('0a', t.a(), format('select public.set_member_role(%L, %L, %L)', t.a(), t.u('0b'), 'manager')) like '42501:%', 'cannot promote staff';
  assert t.team('0a', t.a(), format('select public.remove_member(%L, %L)', t.a(), t.u('0b'))) like '42501:%', 'cannot remove';
  assert t.team('0b', t.a(), format('select public.add_member(%L, %L, %L)', t.a(), t.u('0d'), 'manager')) like '42501:%', 'nor staff';
  perform t.as_service();
  assert (select role from public.business_members where user_id = t.u('0a') and business_id = t.a()) = 'manager' and exists (select 1 from public.business_members where user_id = t.u('0b') and business_id = t.a()) and not exists (select 1 from public.business_members where user_id = t.u('0d')), 'nothing changed';
  -- The last owner cannot be made a manager (an owner is always left).
  assert t.team('0c', t.a(), format('select public.set_member_role(%L, %L, %L)', t.a(), t.u('0c'), 'manager')) <> 'no error', 'the only owner stays an owner';
end $$;
rollback;

\echo '== M2 what a manager does: the catalog, packages, events, reward rules, settings, reviews; staff do not, and nor does a manager of another business'
begin;
do $$
declare
  v_category uuid;
  v_item uuid;
  v_result text;
begin
  perform t.as_service();
  insert into auth.users (id, email) values (t.u('0a'), 'manager@test.example');
  insert into public.business_members (business_id, user_id, role) values (t.a(), t.u('0a'), 'manager');
  insert into public.catalog_categories (business_id, name, kind) values (t.a(), 'Manager hair', 'service') returning id into v_category;
  insert into public.catalog_items (business_id, category_id, name, price_amount, price_display) values (t.a(), v_category, 'Manager braids', 15000, 'fixed') returning id into v_item;
  insert into public.contacts (business_id, full_name, phone_e164) values (t.a(), 'Review Rita', '+237699000601');
  insert into public.reviews (business_id, contact_id, rating) select t.a(), id, 2 from public.contacts where phone_e164 = '+237699000601';
  -- The manager.
  assert t.team('0a', t.a(), format('insert into public.catalog_categories (business_id, name, kind) values (%L, %L, %L)', t.a(), 'By the manager', 'service')) = 'no error', 'a heading';
  assert t.team('0a', t.a(), format('insert into public.catalog_items (business_id, category_id, name, price_amount, price_display) values (%L, %L, %L, 2000, %L)', t.a(), v_category, 'Manager item', 'fixed')) = 'no error', 'an item';
  assert t.team('0a', t.a(), format('update public.catalog_items set price_amount = 16000 where id = %L', v_item)) = 'no error';
  perform t.as_service();
  assert (select price_amount from public.catalog_items where id = v_item) = 16000, 'and the price changed';
  v_result := t.team('0a', t.a(), format('insert into public.packages (name, category_id, uses, price_amount) values (%L, %L, 3, 30000)', 'Three braids', v_category));
  assert v_result = 'no error', 'a package: ' || v_result;
  assert t.team('0a', t.a(), format('insert into public.events (business_id, title, starts_at, ends_at) values (%L, %L, now() + interval %L, now() + interval %L)', t.a(), 'Manager event', '1 day', '1 day 1 hour')) = 'no error', 'an event';
  assert t.team('0a', t.a(), format('insert into public.reward_rules (business_id, audience, kind, needed, reward_kind, reward_percent) values (%L, %L, %L, 3, %L, 10)', t.a(), 'customers', 'visits', 'percent')) = 'no error', 'a reward rule';
  assert t.team('0a', t.a(), format('update public.business_settings set booking_enabled = false where business_id = %L', t.a())) = 'no error';
  perform t.as_service();
  assert (select not booking_enabled from public.business_settings where business_id = t.a()), 'a setting';
  assert t.team('0a', t.a(), 'delete from public.reviews') = 'no error';
  perform t.as_service();
  assert not exists (select 1 from public.reviews where business_id = t.a()), 'a review deleted';
  -- Staff cannot (as before).
  assert t.team('0b', t.a(), format('insert into public.catalog_categories (business_id, name, kind) values (%L, %L, %L)', t.a(), 'By staff', 'service')) like '42501:%';
  assert t.team('0b', t.a(), format('insert into public.reward_rules (business_id, audience, kind, needed, reward_kind, reward_percent) values (%L, %L, %L, 3, %L, 10)', t.a(), 'customers', 'visits', 'percent')) like '42501:%';
  assert t.team('0b', t.a(), format('insert into public.events (business_id, title, starts_at, ends_at) values (%L, %L, now() + interval %L, now() + interval %L)', t.a(), 'By staff', '1 day', '1 day 1 hour')) like '42501:%';
  perform t.team('0b', t.a(), format('update public.catalog_items set price_amount = 1 where id = %L', v_item));
  perform t.as_service();
  assert (select price_amount from public.catalog_items where id = v_item) = 16000, 'staff changed nothing';
  -- A manager of A has no power in B.
  assert t.team('0a', t.a(), format('insert into public.catalog_categories (business_id, name, kind) values (%L, %L, %L)', t.b(), 'Cross', 'service')) like '42501:%', 'not in another business';
  perform t.team('0a', t.a(), format('update public.business_settings set business_name = %L where business_id = %L', 'Hijacked', t.b()));
  perform t.as_service();
  assert (select business_name <> 'Hijacked' from public.business_settings where business_id = t.b());
end $$;
rollback;

\echo '== M3 what stays the owner''s: the activity, the owner''s summary number, billing, refunds'
begin;
do $$
declare
  v_contact uuid;
begin
  perform t.as_service();
  insert into auth.users (id, email) values (t.u('0a'), 'manager@test.example');
  insert into public.business_members (business_id, user_id, role) values (t.a(), t.u('0a'), 'manager');
  delete from public.audit_log;
  insert into public.audit_log (business_id, actor_id, actor_email, entity, label, action) values (t.a(), t.u('0c'), 'owner@test.example', 'catalog_items', 'Braids', 'changed');
  insert into public.contacts (business_id, full_name, phone_e164) values (t.a(), 'Refund Ria', '+237699000602') returning id into v_contact;
  -- Structural: each of these is still decided by the owner and nobody else.
  assert (select count(*) from pg_policies where policyname in ('Owners read the activity of their business', 'Owners add their summary number', 'Owners read their summary number', 'Owners change their summary number', 'Owners remove their summary number', 'Owners and platform admins read charges', 'Owners and platform admins read payments') and (qual like '%owned_business_ids%' or with_check like '%owned_business_ids%') and not (coalesce(qual, '') || coalesce(with_check, '')) like '%managed_business_ids%') = 7, 'seven policies are the owner''s';
  assert pg_get_functiondef('public.resolve_deposit(uuid, boolean)'::regprocedure) like '%owned_business_ids%' and pg_get_functiondef('public.resolve_deposit(uuid, boolean)'::regprocedure) not like '%managed_business_ids%', 'a refunded deposit is the owner''s';
  assert pg_get_functiondef('public.cancel_customer_package(uuid, text, integer)'::regprocedure) like '%owned_business_ids%', 'a package cancelled is the owner''s';
  assert pg_get_functiondef('private.check_may_change_team(uuid)'::regprocedure) like '%owned_business_ids%', 'the team is the owner''s';
end $$;
set local role authenticated;
select t.as_user('0a', t.a());
do $$
begin
  assert (select count(*) from public.audit_log) = 0, 'a manager does not read the activity';
  assert (select count(*) from public.audit_feed()) = 0 and (select count(*) from public.audit_people()) = 0, 'nor its feed';
  assert (select count(*) from public.owner_summary_whatsapp) = 0, 'nor the owner''s own number';
end $$;
select t.as_user('0c', t.a());
do $$ begin assert (select count(*) from public.audit_log) = 1 and (select count(*) from public.audit_feed()) = 1, 'the owner reads them'; end $$;
reset role;
do $$
begin
  perform t.as_service();
  assert t.team('0a', t.a(), format('insert into public.owner_summary_whatsapp (business_id, phone_e164, set_by) values (%L, %L, %L)', t.a(), '+237699000603', t.u('0a'))) like '42501:%' or t.team('0a', t.a(), format('insert into public.owner_summary_whatsapp (business_id, phone_e164, set_by) values (%L, %L, %L)', t.a(), '+237699000603', t.u('0a'))) like '%:%', 'a manager cannot set the owner''s number';
  assert not exists (select 1 from public.owner_summary_whatsapp where phone_e164 = '+237699000603');
end $$;
rollback;

\echo '== M3b a few settings stay the owner''s, even straight through the API: the privacy link, the owner''s morning email, the online deposits'
begin;
do $$
declare
  v_result text;
begin
  perform t.as_service();
  insert into auth.users (id, email) values (t.u('0a'), 'manager@test.example');
  insert into public.business_members (business_id, user_id, role) values (t.a(), t.u('0a'), 'manager');
  update public.business_settings set privacy_policy_url = 'https://old.example/privacy', daily_summary_enabled = true, deposit_pay_minutes = 60, deposit_release = false,
    tiktok_notice = 'Reconnect TikTok', linkedin_notice = 'Reconnect LinkedIn', website_notice = 'Reconnect the website' where business_id = t.a();
  assert has_column_privilege('authenticated', 'public.business_settings', 'privacy_policy_url', 'update') and has_column_privilege('authenticated', 'public.business_settings', 'deposits_online', 'update'), 'the columns can be written through the API: so the guard is what protects them';
  -- The manager and staff cannot change them (staff are also stopped by the policy: nothing changes either way).
  assert t.team('0a', t.a(), format('update public.business_settings set privacy_policy_url = %L where business_id = %L', 'https://evil.example/', t.a())) like '42501:%', 'the privacy link';
  assert t.team('0a', t.a(), format('update public.business_settings set daily_summary_enabled = false where business_id = %L', t.a())) like '42501:%', 'the owner''s morning email';
  -- (online deposits cannot be switched on without a live Fapshi account, so the switch itself is not tried here: its minutes and its release are)
  assert t.team('0a', t.a(), format('update public.business_settings set deposit_pay_minutes = 5 where business_id = %L', t.a())) like '42501:%';
  assert t.team('0a', t.a(), format('update public.business_settings set deposit_release = true where business_id = %L', t.a())) like '42501:%';
  assert t.team('0a', t.a(), format('update public.business_settings set booking_enabled = true, privacy_policy_url = %L where business_id = %L', 'https://evil.example/', t.a())) like '42501:%', 'not hidden among other changes';
  -- What belongs to the connected accounts.
  assert t.team('0a', t.a(), format('update public.business_settings set tiktok_privacy_level = %L where business_id = %L', 'SELF_ONLY', t.a())) like '42501:%', 'who sees the posts on TikTok';
  assert t.team('0a', t.a(), format('update public.business_settings set tiktok_notice = null where business_id = %L', t.a())) like '42501:%', 'the notice about TikTok';
  assert t.team('0a', t.a(), format('update public.business_settings set linkedin_notice = null where business_id = %L', t.a())) like '42501:%', 'the notice about LinkedIn';
  assert t.team('0a', t.a(), format('update public.business_settings set website_notice = null where business_id = %L', t.a())) like '42501:%', 'the notice about the website';
  perform t.as_service();
  assert (select privacy_policy_url = 'https://old.example/privacy' and daily_summary_enabled and deposit_pay_minutes = 60 and not deposit_release and tiktok_privacy_level = 'PUBLIC_TO_EVERYONE' and tiktok_notice is not null and linkedin_notice is not null and website_notice is not null from public.business_settings where business_id = t.a()), 'nothing changed';
  -- What a manager does change, and writing the same value back, are fine.
  assert t.team('0a', t.a(), format('update public.business_settings set business_name = %L, privacy_policy_url = %L where business_id = %L', 'Salon A by the manager', 'https://old.example/privacy', t.a())) = 'no error';
  perform t.as_service();
  assert (select business_name = 'Salon A by the manager' from public.business_settings where business_id = t.a());
  -- The owner and the system can.
  assert t.team('0c', t.a(), format('update public.business_settings set privacy_policy_url = %L, daily_summary_enabled = false, deposit_pay_minutes = 90 where business_id = %L', 'https://new.example/privacy', t.a())) = 'no error', 'the owner';
  perform t.as_service();
  assert (select privacy_policy_url = 'https://new.example/privacy' and not daily_summary_enabled and deposit_pay_minutes = 90 from public.business_settings where business_id = t.a());
  update public.business_settings set daily_summary_enabled = true where business_id = t.a();
  assert (select daily_summary_enabled from public.business_settings where business_id = t.a()), 'the server (a job, the setup) can too';
end $$;
rollback;

\echo '== M4 the money figures and rewards are a manager''s; a member of the staff is still refused'
begin;
do $$
begin
  perform t.as_service();
  insert into auth.users (id, email) values (t.u('0a'), 'manager@test.example');
  insert into public.business_members (business_id, user_id, role) values (t.a(), t.u('0a'), 'manager');
  assert t.team('0a', t.a(), 'select * from public.reseller_sales(current_date - 7, current_date + 1)') = 'no error', 'the resellers'' sales';
  assert t.team('0a', t.a(), 'select * from public.pending_rewards()') = 'no error', 'the rewards waiting';
  assert t.team('0c', t.a(), 'select * from public.reseller_sales(current_date - 7, current_date + 1)') = 'no error';
  assert t.team('0b', t.a(), 'select * from public.reseller_sales(current_date - 7, current_date + 1)') <> 'no error', 'staff are refused';
  assert t.team('0b', t.a(), 'select * from public.pending_rewards()') <> 'no error', 'staff are refused here too';
  assert t.team('0a', t.a(), format('select public.save_branding(%L, %L, %L, null, false)', t.a(), '#112233', '#445566')) = 'no error', 'the look';
  assert t.team('0b', t.a(), format('select public.save_branding(%L, %L, %L, null, false)', t.a(), '#112233', '#445566')) <> 'no error', 'not by staff';
  assert t.team('0f', t.b(), format('select public.save_branding(%L, %L, %L, null, false)', t.a(), '#112233', '#445566')) <> 'no error', 'nor by the owner of another business';
end $$;
rollback;

\echo '== M5 the owner''s own mail stays the owner''s: a manager is not sent the owner''s morning summary'
begin;
do $$
begin
  perform t.as_service();
  insert into auth.users (id, email) values (t.u('0a'), 'manager@test.example');
  insert into public.business_members (business_id, user_id, role, joined_at) values (t.a(), t.u('0a'), 'manager', now());
  update public.business_members set joined_at = now() where business_id = t.a();
  update public.business_settings set timezone = t.zone_at(9), daily_summary_last_on = null where business_id = t.a();
  assert not exists (select 1 from public.daily_summaries_due() d where d.business_id = t.a() and 'manager@test.example' = any (d.owner_emails)), 'not the morning summary';
  assert exists (select 1 from public.daily_summaries_due() d where d.business_id = t.a() and 'owner@test.example' = any (d.owner_emails)), 'the owner still is';
end $$;
rollback;

\echo '== M6 what a manager changes is in the Activity, under their own email'
begin;
do $$
declare
  r public.audit_log;
begin
  perform t.as_service();
  insert into auth.users (id, email) values (t.u('0a'), 'manager@test.example');
  insert into public.business_members (business_id, user_id, role) values (t.a(), t.u('0a'), 'manager');
  delete from public.audit_log;
  insert into public.catalog_categories (id, business_id, name, kind) values ('f2000000-0000-4000-8000-000000000001', t.a(), 'Rec hair', 'service');
  assert t.team('0a', t.a(), format('update public.catalog_categories set name = %L where id = %L', 'Rec hair 2', 'f2000000-0000-4000-8000-000000000001')) = 'no error';
  perform t.as_service();
  select * into r from public.audit_log;
  assert r.actor_id = t.u('0a') and r.actor_email = 'manager@test.example' and r.changes = '{"name": ["Rec hair", "Rec hair 2"]}'::jsonb, 'by the manager';
end $$;
rollback;

\echo 'manager: all passed'
