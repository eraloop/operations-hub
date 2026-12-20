\set ON_ERROR_STOP on
-- A customer's last visit before the app (migration 20261220130000). Run after 49_brought_back.sql (t.as_user, t.as_service, t.u, t.team,
-- t.hint_of, t.newcomer; owner 0c, staff 0b, B's owner 0f). Its own business V (UTC). Every block runs in a transaction that is rolled back.
set timezone = 'UTC';

create or replace function t.lv() returns uuid language sql immutable as $$ select 'e7d00000-0000-4000-8000-0000000000da'::uuid $$;
-- The "To send today" list and Win back, as one of the team sees them.
create or replace function t.lv_due() returns text[] language plpgsql as $$
declare r jsonb;
begin
  set local role authenticated;
  perform t.as_user('0b', t.lv());
  r := public.send_list(30);
  reset role;
  return (select coalesce(array_agg(x.i ->> 'name' order by x.ord), '{}') from jsonb_array_elements(r -> 'due' -> 'items') with ordinality as x(i, ord));
end $$;
create or replace function t.lv_winback() returns jsonb language plpgsql as $$
declare r jsonb;
begin
  set local role authenticated;
  perform t.as_user('0b', t.lv());
  r := public.winback_candidates(50);
  reset role;
  return r;
end $$;
-- The team says when a customer last came (as the one-tap action does).
create or replace function t.lv_said(p_contact uuid, p_day date) returns text language sql as $$
  select t.team('0b', t.lv(), format('update public.contacts set earlier_visit_on = %L where id = %L', p_day, p_contact))
$$;
-- A customer of V the team says last came on a day.
create or replace function t.lv_customer_said(p_name text, p_phone text, p_day date) returns uuid language plpgsql as $$
declare v uuid := t.newcomer(p_name, p_phone, t.lv());
begin
  perform t.lv_said(v, p_day);
  return v;
end $$;
grant execute on all functions in schema t to public;

insert into public.businesses (id, name) values (t.lv(), 'Salon V');
insert into public.business_members (business_id, user_id, role) values (t.lv(), t.u('0c'), 'owner'), (t.lv(), t.u('0b'), 'staff');
update public.business_settings set timezone = 'UTC', business_name = 'Salon V', business_kind = 'beauty' where business_id = t.lv();

\echo '== V0 privileges: the team may say when a customer last came'
do $$
begin
  assert has_column_privilege('authenticated', 'public.contacts', 'earlier_visit_on', 'update')
     and has_column_privilege('authenticated', 'public.contacts', 'earlier_visit_on', 'insert');
end $$;

\echo '== V1 one tap: the customer has a rhythm at once, and is due when their time has passed; a shop''s rhythm is longer'
begin;
do $$
declare ada uuid; bo uuid; i public.customer_insights;
begin
  perform t.as_service();
  ada := t.newcomer('Ada Said', '+237699500001', t.lv());
  bo := t.newcomer('Bo Recent', '+237699500002', t.lv());
  assert not exists (select 1 from public.customer_insights where contact_id = ada), 'no visit, no rhythm';
  assert t.lv_said(ada, current_date - 45) = 'no error';
  assert t.lv_said(bo, current_date - 10) = 'no error';
  select * into i from public.customer_insights where contact_id = ada;
  assert i.anchor_at::date = current_date - 45 and i.usual_gap_days = 42 and i.risk_level = 'due' and i.visits_12m = 1, i::text;
  assert (select risk_level from public.customer_insights where contact_id = bo) = 'on_track';
  assert t.lv_due() = array['Ada Said'], t.lv_due()::text;
  assert (select total_visits_count from public.contacts where id = ada) = 0, 'no visit is invented in the visits';

  -- A shop: what was bought comes back after the longer default time.
  update public.business_settings set business_kind = 'shop' where business_id = t.lv();
  perform private.refresh_contact_insight(ada);
  assert (select usual_gap_days from public.customer_insights where contact_id = ada) = 90;
  assert t.lv_due() = '{}'::text[];

  -- Taken back: no rhythm any more.
  assert t.lv_said(ada, null) = 'no error';
  assert not exists (select 1 from public.customer_insights where contact_id = ada);
end $$;
rollback;

\echo '== V2 the same visit recorded later is not counted twice; a visit recorded after it gives the customer a rhythm of their own'
begin;
do $$
declare ada uuid; i public.customer_insights;
begin
  perform t.as_service();
  ada := t.newcomer('Ada', '+237699500011', t.lv());
  perform t.lv_said(ada, current_date - 40);
  insert into public.visits (business_id, contact_id, status, checked_in_at, completed_at)
  values (t.lv(), ada, 'completed', (current_date - 40)::timestamptz + interval '9 hours', (current_date - 40)::timestamptz + interval '10 hours');
  assert (select visits_12m from public.customer_insights where contact_id = ada) = 1, 'that day''s visit is the one they said';
  insert into public.visits (business_id, contact_id, status, checked_in_at, completed_at)
  values (t.lv(), ada, 'completed', now() - interval '12 days 1 hour', now() - interval '12 days');
  select * into i from public.customer_insights where contact_id = ada;
  assert i.visits_12m = 2 and i.anchor_at::date = (now() - interval '12 days')::date and i.gaps_seen = 1, i::text;
end $$;
rollback;

\echo '== V3 the import: the last visit kept (a day to come left out); for a customer already there, the later of the two'
begin;
do $$
declare r record;
begin
  perform t.as_service();
  perform t.lv_said(t.newcomer('Cy Known', '+237699500023', t.lv()), current_date - 20);
  set local role authenticated;
  perform t.as_user('0b', t.lv());
  select * into r from public.import_contacts(jsonb_build_array(
    jsonb_build_object('full_name', 'Ada Imported', 'phone_e164', '+237699500021', 'tags', '[]'::jsonb, 'last_visit_on', current_date - 50),
    jsonb_build_object('full_name', 'Bo Future', 'phone_e164', '+237699500022', 'tags', '[]'::jsonb, 'last_visit_on', current_date + 5),
    jsonb_build_object('full_name', 'Cy Known', 'phone_e164', '+237699500023', 'tags', '[]'::jsonb, 'last_visit_on', current_date - 60)
  ), true);
  reset role;
  assert r.inserted = 2 and r.updated = 1, r::text;
  assert (select earlier_visit_on from public.contacts where phone_e164 = '+237699500021' and business_id = t.lv()) = current_date - 50;
  assert (select earlier_visit_on is null from public.contacts where phone_e164 = '+237699500022' and business_id = t.lv()), 'a day to come is left out';
  assert (select earlier_visit_on from public.contacts where phone_e164 = '+237699500023' and business_id = t.lv()) = current_date - 20, 'the later of the two';
  assert t.lv_due() = array['Ada Imported'], 'due from the first day: ' || t.lv_due()::text;
end $$;
rollback;

\echo '== V4 Win back counts a visit two months ago or more that the owner said, for a customer with none recorded'
begin;
do $$
declare dee uuid; eve uuid; r jsonb;
begin
  perform t.as_service();
  dee := t.newcomer('Dee Long Ago', '+237699500031', t.lv());
  eve := t.newcomer('Eve Last Month', '+237699500032', t.lv());
  perform t.lv_said(dee, current_date - 120);
  perform t.lv_said(eve, current_date - 30);
  r := t.lv_winback();
  assert (r ->> 'total')::integer = 1 and r #>> '{people,0,name}' = 'Dee Long Ago', r::text;
  assert (r #>> '{people,0,last_visit_at}')::timestamptz::date = current_date - 120, 'the day they said';
end $$;
rollback;

\echo '== V5 the full refresh keeps them; the built-in groups do not call them new or never seen; "visited between" and Win back use the latest visit'
begin;
do $$
declare ada uuid; bo uuid; cy uuid; c public.contacts; i public.customer_insights; r record;
begin
  perform t.as_service();
  ada := t.lv_customer_said('Ada Said', '+237699500041', current_date - 45);
  -- The whole business worked out again (nightly, and every few minutes for those who change): Ada keeps her rhythm.
  perform private.refresh_business_insights(t.lv());
  assert exists (select 1 from public.customer_insights where contact_id = ada and risk_level = 'due'), 'kept by the full refresh';

  select * into c from public.contacts where id = ada;
  select * into i from public.customer_insights where contact_id = ada;
  assert private.builtin_groups(c, i) = array['due'], 'due, but neither new nor never seen: ' || private.builtin_groups(c, i)::text;
  assert private.in_smart_group(c, i, 'custom', '{"visited_min_days": 30, "visited_max_days": 60}'::jsonb), 'visited 45 days ago';
  assert not private.in_smart_group(c, i, 'custom', '{"visited_max_days": 30}'::jsonb);
  bo := t.newcomer('Bo Never', '+237699500042', t.lv());
  select * into c from public.contacts where id = bo;
  assert 'never' = any (private.builtin_groups(c, null)), 'one who never came is still never seen';

  -- A visit recorded three months ago, and the owner says they came three weeks ago: not for Win back.
  cy := t.newcomer('Cy Back Since', '+237699500043', t.lv());
  insert into public.visits (business_id, contact_id, status, checked_in_at, completed_at)
  values (t.lv(), cy, 'completed', now() - interval '90 days 1 hour', now() - interval '90 days');
  perform t.lv_said(cy, current_date - 21);
  assert not exists (select 1 from jsonb_array_elements(t.lv_winback() -> 'people') p where p ->> 'contact_id' = cy::text), 'came since';

  -- An import with a year before 2000 does not fail its batch: the day is left out.
  set local role authenticated;
  perform t.as_user('0b', t.lv());
  select * into r from public.import_contacts(jsonb_build_array(
    jsonb_build_object('full_name', 'Dee Old', 'phone_e164', '+237699500044', 'tags', '[]'::jsonb, 'last_visit_on', '1999-05-01'),
    -- (a page opened before the column existed sends none)
    jsonb_build_object('full_name', 'Eve Older Page', 'phone_e164', '+237699500045', 'tags', '[]'::jsonb)
  ), false);
  reset role;
  assert r.inserted = 2, r::text;
  assert (select count(*) from public.contacts where business_id = t.lv() and phone_e164 in ('+237699500044', '+237699500045') and earlier_visit_on is null) = 2;
end $$;
rollback;

\echo '== all passed'
