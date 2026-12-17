\set ON_ERROR_STOP on
-- Invite links (migration 20261214160000). Run after 23_reseller_sales.sql (t.as_user, t.as_service, t.hint_of, t.ada/t.bo/t.cy,
-- t.sale, t.rcat/t.ritem; business A: owner 0c, staff 0b, customers Ada and Bo; B: owner 0f, customer Cy).
-- Every block runs in a transaction that is rolled back.
set timezone = 'UTC';

-- A new contact (made just now, as a booking or a WhatsApp message makes one).
create or replace function t.newcomer(p_name text, p_phone text, p_business uuid default null) returns uuid language plpgsql as $$
declare v uuid := gen_random_uuid();
begin
  insert into public.contacts (id, business_id, full_name, phone_e164) values (v, coalesce(p_business, t.a()), p_name, p_phone);
  return v;
end $$;
-- The team (staff 0b of A) says who brought a customer.
create or replace function t.broughtby(p_contact uuid, p_referrer uuid, p_who text default '0b', p_business uuid default null) returns boolean language plpgsql as $$
declare r boolean;
begin
  set local role authenticated;
  perform t.as_user(p_who, coalesce(p_business, t.a()));
  r := public.set_contact_invited_by(p_contact, p_referrer);
  reset role;
  return r;
end $$;
grant execute on all functions in schema t to public;

\echo '== N0 privileges: the server records and shows the customer''s own; the team reads and corrects'
do $$
begin
  assert has_function_privilege('service_role', 'public.record_invite(uuid, text, uuid, text)', 'execute')
     and has_function_privilege('service_role', 'public.referrer_code(uuid, uuid)', 'execute')
     and has_function_privilege('service_role', 'public.customer_invites(uuid, uuid)', 'execute')
     and not has_function_privilege('authenticated', 'public.record_invite(uuid, text, uuid, text)', 'execute')
     and not has_function_privilege('authenticated', 'public.referrer_code(uuid, uuid)', 'execute')
     and not has_function_privilege('authenticated', 'public.customer_invites(uuid, uuid)', 'execute')
     and not has_function_privilege('anon', 'public.record_invite(uuid, text, uuid, text)', 'execute');
  assert has_function_privilege('authenticated', 'public.set_contact_invited_by(uuid, uuid)', 'execute')
     and has_function_privilege('authenticated', 'public.contact_invites(uuid)', 'execute')
     and has_function_privilege('authenticated', 'public.contact_referrer_code(uuid)', 'execute')
     and not has_function_privilege('anon', 'public.contact_invites(uuid)', 'execute')
     and not has_function_privilege('authenticated', 'private.referral_first_visit(uuid, timestamptz)', 'execute');
  assert has_table_privilege('authenticated', 'public.referrer_codes', 'select')
     and not has_table_privilege('authenticated', 'public.referrer_codes', 'insert')
     and not has_table_privilege('authenticated', 'public.referrer_codes', 'update')
     and not has_table_privilege('anon', 'public.referrer_codes', 'select');
end $$;

\echo '== N1 a code per customer: eight letters and digits, made once, theirs alone, the business''s own'
begin;
do $$
declare a text; b text; codes int;
begin
  perform t.as_service();
  a := public.referrer_code(t.a(), t.ada());
  assert a ~ '^[0-9A-HJKMNP-TV-Z]{8}$', 'its shape: ' || coalesce(a, 'null');
  assert public.referrer_code(t.a(), t.ada()) = a, 'the same each time';
  b := public.referrer_code(t.a(), t.bo());
  assert b <> a and b ~ '^[0-9A-HJKMNP-TV-Z]{8}$', 'another customer, another code';
  assert public.referrer_code(t.a(), t.cy()) is null, 'a customer of another business has none here';
  assert public.referrer_code(t.a(), gen_random_uuid()) is null and public.referrer_code(t.a(), null) is null;
  assert (select count(*) from public.referrer_codes) = 2;

  -- Many customers: all different.
  insert into public.contacts (business_id, full_name, phone_e164) select t.a(), 'Bulk ' || i, '+2376990' || lpad(i::text, 5, '0') from generate_series(1, 60) i;
  perform public.referrer_code(t.a(), c.id) from public.contacts c where c.business_id = t.a();
  assert (select count(*) = count(distinct code) from public.referrer_codes), 'no two the same';
  assert (select bool_and(length(regexp_replace(code, '[^0-9]', '', 'g')) >= 2) from public.referrer_codes), 'two digits at least: never an ordinary word';

  -- The team's way: their own business's customers only.
  set local role authenticated;
  perform t.as_user('0b', t.a());
  assert public.contact_referrer_code(t.ada()) = a, 'the same code';
  assert t.hint_of(format('select public.contact_referrer_code(%L)', t.cy())) = '42501:', 'another business''s customer';
  reset role;
  set local role anon;
  assert t.hint_of(format('select public.contact_referrer_code(%L)', t.ada())) like '42501:%';
  reset role;
  -- A customer removed takes their code with them.
  delete from public.contacts where id = t.bo();
  assert not exists (select 1 from public.referrer_codes where code = b);
end $$;
rollback;

\echo '== N2 a new person comes through a code: recorded once, for the first to bring them, never for themselves or someone who is not new'
begin;
do $$
declare code text; neo uuid; old uuid; r jsonb; visited uuid; item uuid; cat uuid;
begin
  perform t.as_service();
  code := public.referrer_code(t.a(), t.ada());
  neo := t.newcomer('Neo Newcomer', '+237690000001');

  r := public.record_invite(t.a(), code, neo, 'booking');
  assert r = '{"ok": true}'::jsonb, r::text;
  assert (select kind = 'invite' and referrer_id = t.ada() and invitee_id = neo and via = 'booking' and visit_id is null and recorded_by is null from public.attributions where invitee_id = neo), 'who brought whom, and how';
  assert public.record_invite(t.a(), code, neo, 'booking') = '{"ok": false, "reason": "already_invited"}'::jsonb, 'again: nothing new';
  -- The first to bring someone keeps them.
  assert public.record_invite(t.a(), public.referrer_code(t.a(), t.bo()), neo, 'whatsapp') = '{"ok": false, "reason": "already_invited"}'::jsonb;
  assert (select referrer_id from public.attributions where invitee_id = neo) = t.ada();

  -- The code, any case, with spaces around it.
  old := t.newcomer('Neo Two', '+237690000002');
  assert (public.record_invite(t.a(), '  ' || lower(code) || ' ', old, 'check_in') ->> 'ok') = 'true', 'case and spaces do not matter';
  -- What is refused, and why.
  assert public.record_invite(t.a(), 'ZZZZZZZZ', t.newcomer('Neo Three', '+237690000003'), 'booking') = '{"ok": false, "reason": "unknown_code"}'::jsonb;
  assert public.record_invite(t.a(), null, neo, 'booking') = '{"ok": false, "reason": "unknown_code"}'::jsonb;
  assert public.record_invite(t.a(), public.referrer_code(t.b(), t.cy()), t.newcomer('Neo Four', '+237690000004'), 'booking') = '{"ok": false, "reason": "unknown_code"}'::jsonb, 'another business''s code';
  assert public.record_invite(t.a(), code, gen_random_uuid(), 'booking') = '{"ok": false, "reason": "unknown_contact"}'::jsonb;
  assert public.record_invite(t.a(), code, t.cy(), 'booking') = '{"ok": false, "reason": "unknown_contact"}'::jsonb, 'a customer of another business';
  assert public.record_invite(t.a(), code, t.ada(), 'whatsapp') = '{"ok": false, "reason": "self"}'::jsonb, 'nobody invites themselves';
  assert t.hint_of(format('select public.record_invite(%L, %L, %L, %L)', t.a(), code, neo, 'staff')) = '22023:', 'the team has its own function';
  assert t.hint_of(format('select public.record_invite(%L, %L, %L, %L)', t.a(), code, neo, null)) = '22023:';

  -- Someone who is not new: one who has visited, or whose booking is older than the one that brought them.
  old := t.newcomer('Old Contact', '+237690000005');
  insert into public.appointments (business_id, contact_id, service_name, start_time, end_time, status, created_at)
  values (t.a(), old, 'Braids', now() + interval '3 days', now() + interval '3 days 1 hour', 'confirmed', now() - interval '2 hours');
  assert public.record_invite(t.a(), code, old, 'booking') = '{"ok": false, "reason": "not_new"}'::jsonb, 'a booking from before';
  old := t.newcomer('Lead Who Wrote First', '+237690000008');
  update public.contacts set created_at = now() - interval '9 days' where id = old;
  assert (public.record_invite(t.a(), code, old, 'booking') ->> 'ok') = 'true', 'a lead who wrote last week and books now is new';
  old := t.newcomer('Booked Just Now', '+237690000009');
  insert into public.appointments (business_id, contact_id, service_name, start_time, end_time, status)
  values (t.a(), old, 'Braids', now() + interval '5 days', now() + interval '5 days 1 hour', 'confirmed');
  assert (public.record_invite(t.a(), code, old, 'booking') ->> 'ok') = 'true', 'the booking that brought them is not an earlier one';
  visited := t.newcomer('Visited Already', '+237690000006');
  cat := t.rcat('service', 'Hair N2');
  item := t.ritem(cat, 'service', 'Braids N2');
  perform t.sale(visited, now(), item);
  assert public.record_invite(t.a(), code, visited, 'booking') = '{"ok": false, "reason": "not_new"}'::jsonb, 'has visited';

  -- A business that is not active takes none.
  update public.businesses set status = 'suspended' where id = t.a();
  assert public.record_invite(t.a(), code, t.newcomer('Neo Five', '+237690000007'), 'booking') = '{"ok": false, "reason": "unknown_code"}'::jsonb;
end $$;
rollback;

\echo '== N2b a great many in a day: the twenty-first is not taken (the team is the one to look at that); the team''s own records are not counted'
begin;
do $$
declare code text; i int; r jsonb;
begin
  perform t.as_service();
  code := public.referrer_code(t.a(), t.ada());
  for i in 1..20 loop
    r := public.record_invite(t.a(), code, t.newcomer('Bulk ' || i, '+23769100' || lpad(i::text, 4, '0')), 'booking');
    assert r = '{"ok": true}'::jsonb, 'the ' || i || 'th: ' || r::text;
  end loop;
  assert public.record_invite(t.a(), code, t.newcomer('Bulk 21', '+237691009999'), 'booking') = '{"ok": false, "reason": "too_many"}'::jsonb, 'the twenty-first';
  assert t.broughtby(t.newcomer('By the team', '+237691009998'), t.ada()), 'the team is not stopped';
  update public.attributions set created_at = now() - interval '2 days' where via = 'booking';
  assert (public.record_invite(t.a(), code, t.newcomer('Next day', '+237691009997'), 'booking') ->> 'ok') = 'true', 'the next day';
end $$;
rollback;

\echo '== N3 when a referral counts: the first visit with something priced on it, while it stays completed'
begin;
do $$
declare code text; neo uuid; cat uuid; item uuid; v uuid; s jsonb; c jsonb;
begin
  perform t.as_service();
  code := public.referrer_code(t.a(), t.ada());
  neo := t.newcomer('Neo Counted', '+237690000011');
  perform public.record_invite(t.a(), code, neo, 'whatsapp');
  -- (recorded a week ago, so that the visits below come after it)
  update public.attributions set created_at = now() - interval '7 days' where invitee_id = neo;
  cat := t.rcat('service', 'Hair N3');
  item := t.ritem(cat, 'service', 'Braids N3');

  assert private.referral_first_visit(neo, now() - interval '7 days') is null, 'no visit yet';
  -- The inviter sees counts, never who.
  s := public.customer_invites(t.a(), t.ada());
  assert s = jsonb_build_object('code', code, 'brought', 1, 'visited', 0), s::text;
  assert s::text !~* 'Neo|invitee|contact', 'counts only, no names: ' || s::text;

  v := t.sale(neo, now() - interval '2 hours', item, 0);
  assert private.referral_first_visit(neo, now() - interval '7 days') is null, 'a visit with nothing priced on it does not count';
  v := t.sale(neo, now() - interval '90 minutes', item, 25000);
  update public.visits set subtotal_amount = 25000, discount_amount = 25000, amount_paid = 0 where id = v;
  assert private.referral_first_visit(neo, now() - interval '7 days') is null, 'a visit wholly discounted is not money either';
  v := t.sale(neo, now() - interval '1 hour', item, 25000);
  assert private.referral_first_visit(neo, now() - interval '7 days') = now() - interval '1 hour', 'the first priced visit';
  assert private.referral_first_visit(neo, now() - interval '59 days') = now() - interval '1 hour', 'within sixty days of being recorded';
  assert private.referral_first_visit(neo, now() - interval '61 days') is null, 'a visit more than sixty days after they were recorded is too late';
  assert private.referral_first_visit(neo, now()) is null, 'and one from before they were recorded is not theirs';
  assert (public.customer_invites(t.a(), t.ada()) ->> 'visited') = '1', 'visited';
  update public.visits set status = 'cancelled', cancelled_at = now() where id = v;
  assert private.referral_first_visit(neo, now() - interval '7 days') is null and (public.customer_invites(t.a(), t.ada()) ->> 'visited') = '0', 'cancelled: back to waiting';
  v := t.sale(neo, now() - interval '30 minutes', item, 25000);
  assert (public.customer_invites(t.a(), t.ada()) ->> 'visited') = '1' and (public.customer_invites(t.a(), t.ada()) ->> 'brought') = '1', 'a later visit counts instead';

  -- What the team sees: names, how they came, waiting or counted.
  set local role authenticated;
  perform t.as_user('0b', t.a());
  c := public.contact_invites(t.ada());
  reset role;
  assert c ->> 'code' = code and jsonb_array_length(c -> 'brought') = 1 and c -> 'invited_by' = 'null'::jsonb, c::text;
  assert c #>> '{brought,0,name}' = 'Neo Counted' and c #>> '{brought,0,via}' = 'whatsapp' and c #>> '{brought,0,first_visit_at}' is not null, c::text;
  update public.visits set status = 'cancelled', cancelled_at = now() where contact_id = neo;
  set local role authenticated;
  perform t.as_user('0b', t.a());
  c := public.contact_invites(t.ada());
  assert c #> '{brought,0,first_visit_at}' = 'null'::jsonb, 'waiting for a first visit';
  c := public.contact_invites(neo);
  assert c #>> '{invited_by,name}' = 'Ada Lovelace' and c #>> '{invited_by,via}' = 'whatsapp', 'and from the other side: who brought them';
  assert not exists (select 1 from public.referrer_codes r where r.contact_id = neo) and c -> 'code' = 'null'::jsonb, 'reading makes no code';
  assert t.hint_of(format('select public.contact_invites(%L)', t.cy())) = '42501:', 'another business''s customer';
  reset role;
  assert public.customer_invites(t.a(), t.cy()) is null, 'a customer that is not this business''s';
end $$;
rollback;

\echo '== N4 the team says who brought someone: a new person, never themselves, replacing the one before; or takes it away'
begin;
do $$
declare neo uuid; visited uuid; cat uuid; item uuid;
begin
  perform t.as_service();
  neo := t.newcomer('Neo Staff', '+237690000021');
  assert t.broughtby(neo, t.ada()), 'recorded';
  assert (select referrer_id = t.ada() and via = 'staff' and recorded_by = t.u('0b') from public.attributions where invitee_id = neo), 'by the team, and who';
  assert not t.broughtby(neo, t.ada()), 'the same changes nothing';
  assert t.broughtby(neo, t.bo(), '0c'), 'corrected by the owner';
  assert (select count(*) = 1 and bool_and(referrer_id = t.bo() and recorded_by = t.u('0c')) from public.attributions where invitee_id = neo), 'one inviter';
  assert t.hint_of(format('select t.broughtby(%L, %L)', neo, neo)) = '23514:self_invite', 'nobody invites themselves';
  assert t.hint_of(format('select t.broughtby(%L, %L)', neo, t.cy())) like '23%', 'another business''s customer cannot be the inviter';
  assert t.hint_of(format('select t.broughtby(%L, %L)', gen_random_uuid(), t.ada())) = 'P0002:';
  assert t.hint_of(format('select t.broughtby(%L, %L, %L, %L)', neo, t.ada(), '0f', t.b())) = 'P0002:', 'another business''s team';
  assert t.broughtby(neo, null), 'taken away';
  assert not exists (select 1 from public.attributions where kind = 'invite'), 'and gone';
  assert not t.broughtby(neo, null), 'nothing left to take away';

  -- Someone who has visited cannot be said to have been brought, but what was recorded can always be removed.
  visited := t.newcomer('Visited Staff', '+237690000022');
  cat := t.rcat('service', 'Hair N4');
  item := t.ritem(cat, 'service', 'Braids N4');
  assert t.broughtby(visited, t.ada());
  perform t.sale(visited, now(), item);
  assert t.hint_of(format('select t.broughtby(%L, %L)', visited, t.bo())) = '23514:not_new', 'they have visited';
  assert t.broughtby(visited, null), 'but it can be taken away';
  assert t.hint_of(format('select t.broughtby(%L, %L)', visited, t.bo())) = '23514:not_new';
end $$;
rollback;

\echo '== N5 the table keeps its shape; what goes with a customer goes with them'
begin;
do $$
declare neo uuid; item uuid; v uuid; buyer uuid;
begin
  perform t.as_service();
  neo := t.newcomer('Neo Shape', '+237690000031');
  assert t.hint_of(format('insert into public.attributions (business_id, kind, referrer_id, invitee_id, via) values (%L, %L, %L, %L, %L)', t.a(), 'invite', t.ada(), neo, 'carrier pigeon')) = '23514:', 'a way that is not one';
  assert t.hint_of(format('insert into public.attributions (business_id, kind, referrer_id, invitee_id) values (%L, %L, %L, %L)', t.a(), 'invite', t.ada(), neo)) = '23514:', 'an invitation says how';
  item := t.ritem(t.rcat('product', 'Things N5'), 'product', 'Thing N5');
  buyer := t.newcomer('Buyer N5', '+237690000032');
  v := t.sale(buyer, now(), item);
  assert t.hint_of(format('insert into public.attributions (business_id, kind, referrer_id, visit_id, invitee_id, via) values (%L, %L, %L, %L, %L, %L)', t.a(), 'invite', t.ada(), v, neo, 'staff')) = '23514:', 'an invitation is not about a visit';
  assert t.hint_of(format('insert into public.attributions (business_id, kind, referrer_id, visit_id, via) values (%L, %L, %L, %L, %L)', t.a(), 'sale', t.bo(), v, 'staff')) like '23514:%', 'a sale has no way (nor, here, a reseller)';
  update public.contacts set is_reseller = true where id = t.bo();
  assert t.hint_of(format('insert into public.attributions (business_id, kind, referrer_id, visit_id, via) values (%L, %L, %L, %L, %L)', t.a(), 'sale', t.bo(), v, 'staff')) = '23514:', 'a sale has no way';
  perform t.broughtby(neo, t.ada());
  assert t.hint_of(format('insert into public.attributions (business_id, kind, referrer_id, invitee_id, via) values (%L, %L, %L, %L, %L)', t.a(), 'invite', t.bo(), neo, 'staff')) = '23505:', 'one inviter';

  -- The one who brought them removed: the record goes. The invited one removed: so does it.
  delete from public.contacts where id = t.ada();
  assert not exists (select 1 from public.attributions where kind = 'invite'), 'the inviter removed';
  perform t.broughtby(neo, t.bo());
  delete from public.contacts where id = neo;
  assert not exists (select 1 from public.attributions where kind = 'invite'), 'the invited one removed';
end $$;
rollback;

\echo '== N6 the sales of resellers are untouched; the reward engine takes invitations in its stride'
begin;
do $$
declare cat uuid; item uuid; neo uuid; v uuid; rule uuid;
begin
  perform t.as_service();
  update public.contacts set is_reseller = true where id = t.bo();
  cat := t.rcat('product', 'Laptops N6');
  item := t.ritem(cat, 'product', 'ThinkPad N6');
  rule := t.rule(cat, 1, '{"kind":"sales","audience":"resellers"}');
  neo := t.newcomer('Neo Reseller', '+237690000041');
  perform t.broughtby(neo, t.bo());
  v := t.sale(neo, now() - interval '1 hour', item);
  perform t.soldby(v, t.bo());
  set constraints all immediate;
  assert (select count(*) from public.reward_grants where contact_id = t.bo() and rule_id = rule) = 1, 'a sale still counts, with an invitation beside it';
  assert (select count(*) from public.attributions where kind = 'sale') = 1 and (select count(*) from public.attributions where kind = 'invite') = 1;
  -- A reseller's list shows sales only.
  set local role authenticated;
  perform t.as_user('0c', t.a());
  assert (select count(*) from public.reseller_sales(current_date - 1, current_date + 1)) = 1;
  reset role;
  perform t.soldby(v, null);
  assert (select count(*) from public.attributions where kind = 'invite') = 1, 'taking away a sale leaves the invitation';
end $$;
rollback;

\echo 'invite links: all passed'
