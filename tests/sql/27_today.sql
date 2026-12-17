\set ON_ERROR_STOP on
-- The Today screen's win-back list (migration 20261214190000). Run after 26_events.sql (t.as_user, t.as_service, t.hint_of, t.ada/t.bo/t.cy,
-- t.newcomer; business A: owner 0c, staff 0b, customers Ada and Bo; B: owner 0f, customer Cy). Every block runs in a transaction that is rolled back.
set timezone = 'UTC';

-- A customer who last came this many days ago, with this many visits.
create or replace function t.lapsed(p_name text, p_phone text, p_days integer, p_visits integer default 2, p_business uuid default null) returns uuid language plpgsql as $$
declare v uuid := t.newcomer(p_name, p_phone, p_business);
begin
  update public.contacts set total_visits_count = p_visits, last_visit_at = now() - make_interval(days => p_days) where id = v;
  return v;
end $$;
-- The list as one of the team sees it.
create or replace function t.winback(p_who text default '0b', p_business uuid default null, p_limit integer default 8) returns jsonb language plpgsql as $$
declare r jsonb;
begin
  set local role authenticated;
  perform t.as_user(p_who, coalesce(p_business, t.a()));
  r := public.winback_candidates(p_limit);
  reset role;
  return r;
end $$;
grant execute on all functions in schema t to public;

\echo '== T0 privileges: the team reads the list and marks; nobody writes the table by hand'
do $$
begin
  assert has_function_privilege('authenticated', 'public.winback_candidates(integer)', 'execute')
     and has_function_privilege('authenticated', 'public.mark_winback(uuid)', 'execute')
     and not has_function_privilege('anon', 'public.winback_candidates(integer)', 'execute')
     and not has_function_privilege('anon', 'public.mark_winback(uuid)', 'execute')
     and has_table_privilege('authenticated', 'public.winback_nudges', 'select')
     and not has_table_privilege('authenticated', 'public.winback_nudges', 'insert')
     and not has_table_privilege('authenticated', 'public.winback_nudges', 'update')
     and not has_table_privilege('authenticated', 'public.winback_nudges', 'delete')
     and not has_table_privilege('anon', 'public.winback_nudges', 'select');
end $$;

\echo '== T1 who is to be won back: visited, away for 60 days, a number, not opted out, nothing booked or going on, not written to; the most loyal first'
begin;
do $$
declare r jsonb; loyal uuid; recent uuid; asked uuid; stopped uuid; booked uuid; nonumber uuid; partner uuid; teamoff uuid; shop uuid; open_ uuid; written uuid; conv uuid;
begin
  perform t.as_service();
  -- (the fixtures' own customers have no visits yet)
  loyal := t.lapsed('Loyal Lapsed', '+237699000001', 90, 9);
  recent := t.lapsed('Less Loyal', '+237699000002', 61, 3);
  -- Never asked about marketing (an imported list, say): not opted out.
  asked := t.lapsed('Never Asked', '+237699000010', 100, 1);
  perform t.lapsed('Not Yet', '+237699000003', 59, 5);
  perform t.lapsed('Never Visited', '+237699000004', 200, 0);
  nonumber := t.lapsed('No Number', '+237699000005', 100, 4);
  update public.contacts set phone_e164 = null, whatsapp_user_id = 'wa-no-phone' where id = nonumber;
  stopped := t.lapsed('Said Stop', '+237699000006', 100, 4);
  update public.contacts set marketing_stopped_at = now() where id = stopped;
  booked := t.lapsed('Has Booking', '+237699000007', 100, 4);
  insert into public.appointments (business_id, contact_id, service_name, start_time, end_time, status) values (t.a(), booked, 'Braids', now() + interval '3 days', now() + interval '3 days 1 hour', 'confirmed');
  perform t.lapsed('Other Business', '+237699000008', 100, 4, t.b());
  -- A partner who resells is not a customer to win back; nor is someone the team switched marketing off for.
  partner := t.lapsed('Partner Reseller', '+237699000011', 100, 8);
  update public.contacts set is_reseller = true where id = partner;
  teamoff := t.lapsed('Team Opt Out', '+237699000012', 100, 8);
  update public.contacts set marketing_opt_in = true where id = teamoff;
  update public.contacts set marketing_opt_in = false where id = teamoff;
  assert (select marketing_opt_in_changed_at is not null and marketing_stopped_at is null from public.contacts where id = teamoff), 'the team switched it off';
  -- In the shop now: checked in, or with a visit open.
  shop := t.lapsed('In The Shop', '+237699000013', 100, 8);
  insert into public.appointments (business_id, contact_id, service_name, start_time, end_time, status) values (t.a(), shop, 'Braids', now() - interval '3 hours', now() - interval '2 hours', 'checked_in');
  open_ := t.lapsed('Visit Open', '+237699000014', 100, 8);
  insert into public.visits (business_id, contact_id, status) values (t.a(), open_, 'checked_in');
  -- Written to lately (a campaign, an automation, a reply): not again at once; long ago is fine.
  written := t.lapsed('Written To', '+237699000015', 100, 8);
  conv := gen_random_uuid();
  insert into public.conversations (id, business_id, contact_id) values (conv, t.a(), written);
  insert into public.messages (business_id, conversation_id, direction, type, content, status, message_at) values (t.a(), conv, 'outbound', 'text', 'We miss you', 'sent', now() - interval '10 days');
  r := t.winback();
  assert (r ->> 'total') = '3', 'three to win back: ' || r::text;
  assert r #>> '{people,0,contact_id}' = loyal::text and r #>> '{people,1,contact_id}' = recent::text and r #>> '{people,2,contact_id}' = asked::text, 'the most loyal first';
  assert r #>> '{people,0,name}' = 'Loyal Lapsed' and r #>> '{people,0,phone}' = '+237699000001' and (r #>> '{people,0,visits}') = '9';
  update public.messages set message_at = now() - interval '40 days' where conversation_id = conv;
  assert (t.winback() ->> 'total') = '4', 'a message long ago does not matter';
  update public.visits set status = 'cancelled', cancelled_at = now() where id = (select id from public.visits where contact_id = open_ limit 1);
  update public.appointments set status = 'cancelled' where contact_id = shop;
  assert (t.winback() ->> 'total') = '6', 'no longer in the shop';
  -- A cancelled booking does not count as one coming.
  update public.appointments set status = 'cancelled' where contact_id = booked;
  assert (t.winback() ->> 'total') = '7', 'a cancelled booking is no booking';
  -- The limit: at most that many are listed, the total is all of them; the one listed is the most loyal.
  r := t.winback('0b', null, 1);
  assert jsonb_array_length(r -> 'people') = 1 and (r ->> 'total') = '7', 'one listed of seven';
  assert r #>> '{people,0,contact_id}' in (loyal::text, shop::text, open_::text, written::text), 'and it is one of the most loyal (eight or nine visits), not just the first found';
  assert (t.winback('0b', null, 1) #>> '{people,0,contact_id}') = loyal::text, 'the one with nine visits';
  assert jsonb_array_length(t.winback('0b', null, 0) -> 'people') = 1 and jsonb_array_length(t.winback('0b', null, 1000) -> 'people') = 7, 'the limit is kept sensible';
  -- Another business sees only its own.
  assert (t.winback('0f', t.b()) ->> 'total') = '1';
end $$;
rollback;

\echo '== T2 written to: one tap hides them for thirty days, for the team of that business only'
begin;
do $$
declare ada uuid; r jsonb; other uuid;
begin
  perform t.as_service();
  ada := t.lapsed('Ada Lapsed', '+237699100001', 90, 5);
  other := t.lapsed('Other Business', '+237699100002', 90, 5, t.b());
  assert (t.winback() ->> 'total') = '1';
  set local role authenticated; perform t.as_user('0b', t.a());
  assert public.mark_winback(ada);
  reset role;
  assert (t.winback() ->> 'total') = '0', 'not listed any more';
  assert (select nudged_by = t.u('0b') from public.winback_nudges where contact_id = ada), 'who wrote to them';
  -- Not for a customer of another business.
  assert t.team('0b', t.a(), format('select public.mark_winback(%L)', other)) = 'P0002:', 'another business''s customer';
  assert t.team('0f', t.b(), format('select public.mark_winback(%L)', ada)) = 'P0002:';
  -- Thirty days later they come back; written to again, they go again.
  update public.winback_nudges set nudged_at = now() - interval '31 days' where contact_id = ada;
  assert (t.winback() ->> 'total') = '1', 'back after thirty days';
  set local role authenticated; perform t.as_user('0c', t.a());
  assert public.mark_winback(ada);
  reset role;
  assert (select count(*) = 1 and bool_and(nudged_by = t.u('0c')) from public.winback_nudges where contact_id = ada), 'one row, the latest hand';
  assert (t.winback() ->> 'total') = '0';
  -- A customer who is removed takes the note with them.
  delete from public.contacts where id = ada;
  assert not exists (select 1 from public.winback_nudges where contact_id = ada);
  -- The other business cannot read this business's notes.
  set local role authenticated; perform t.as_user('0f', t.b());
  assert (select count(*) from public.winback_nudges) = 0;
  reset role;
end $$;
rollback;

\echo 'today: all passed'
