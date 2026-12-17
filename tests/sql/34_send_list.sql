\set ON_ERROR_STOP on
-- The "To send today" list (migration 20261216090000). Run after 33_checkout_payments.sql (t.as_user, t.as_service, t.u, t.a/t.b, t.hint_of,
-- t.team, t.newcomer; owner 0c, staff 0b, B's owner 0f). Its own business S (UTC) so that nothing an earlier suite left can be on the list.
-- Every block runs in a transaction that is rolled back. (Birth dates are 28 years back: that keeps a 29 February a 29 February.)
set timezone = 'UTC';

create or replace function t.sl() returns uuid language sql immutable as $$ select 'a5000000-0000-4000-8000-0000000000a5'::uuid $$;
create or replace function t.slx(p text) returns uuid language sql immutable as $$ select ('a5e00000-0000-4000-8000-0000000000' || p)::uuid $$;
-- The list as one of the team sees it.
create or replace function t.sl_list(p_who text default '0b', p_business uuid default null, p_limit integer default 30) returns jsonb language plpgsql as $$
declare r jsonb;
begin
  set local role authenticated;
  perform t.as_user(p_who, coalesce(p_business, t.sl()));
  r := public.send_list(p_limit);
  reset role;
  return r;
end $$;
-- One handled message, as one of the team: the error's code and hint, or 'no error'.
create or replace function t.sl_done(p_kind text, p_key text, p_outcome text default 'sent', p_who text default '0b', p_business uuid default null) returns text language sql as $$
  select t.team(p_who, coalesce(p_business, t.sl()), format('select public.mark_send_done(%L, %L, %L)', p_kind, p_key, p_outcome))
$$;
-- The names listed for a kind, in order.
create or replace function t.sl_names(r jsonb, k text) returns text[] language sql immutable as $$
  select coalesce(array_agg(x.i ->> 'name' order by x.ord), '{}') from jsonb_array_elements(r -> k -> 'items') with ordinality as x(i, ord)
$$;
-- A booking this long from now (a negative interval: already started), made this long ago, and confirmed this long ago (the team's "confirm"
-- is what the confirmation message is about; a long time ago means the customer has been told by now).
create or replace function t.sl_appt(p_contact uuid, p_in interval, p_status public.appointment_status default 'confirmed', p_made interval default '1 day', p_business uuid default null, p_confirmed interval default '5 days') returns uuid language plpgsql as $$
declare v uuid := gen_random_uuid();
begin
  insert into public.appointments (id, business_id, contact_id, service_name, start_time, end_time, status, created_at)
  values (v, coalesce(p_business, t.sl()), p_contact, 'Braids', now() + p_in, now() + p_in + interval '1 hour', p_status, now() - p_made);
  if p_status = 'confirmed' then
    update public.appointments set confirmed_at = now() - p_confirmed where id = v;
  end if;
  return v;
end $$;
-- The key the list gives a booking.
create or replace function t.sl_key(p_appt uuid) returns text language sql stable as $$
  select a.id::text || ':' || round(extract(epoch from a.start_time))::bigint from public.appointments a where a.id = p_appt
$$;
-- A message the machine left for a customer (sent, failed or pending) under a dedupe key, this long ago.
create or replace function t.sl_msg(p_contact uuid, p_appt uuid, p_key text, p_status text default 'sent', p_ago interval default '0 seconds') returns void language plpgsql as $$
declare v_conv uuid;
begin
  select id into v_conv from public.conversations where business_id = t.sl() and contact_id = p_contact limit 1;
  if v_conv is null then
    v_conv := gen_random_uuid();
    insert into public.conversations (id, business_id, contact_id) values (v_conv, t.sl(), p_contact);
  end if;
  insert into public.messages (business_id, conversation_id, direction, type, content, status, message_at, created_at, appointment_id, dedupe_key)
  values (t.sl(), v_conv, 'outbound', 'text', 'Automatic', p_status::public.message_status, now() - p_ago, now() - p_ago, p_appt, p_key);
end $$;
-- A visit that ended this long ago, with a service and/or a product.
create or replace function t.sl_visit(p_contact uuid, p_ago interval, p_status public.visit_status default 'completed', p_service text default null, p_product text default null) returns uuid language plpgsql as $$
declare v uuid := gen_random_uuid(); v_at timestamptz := now() - p_ago;
begin
  insert into public.visits (id, business_id, contact_id, status, checked_in_at, completed_at, cancelled_at)
  values (v, t.sl(), p_contact, p_status, v_at - interval '1 hour', case when p_status = 'completed' then v_at end, case when p_status = 'cancelled' then v_at end);
  if p_service is not null then
    insert into public.visit_items (business_id, visit_id, item_type, item_name, unit_price) values (t.sl(), v, 'service', p_service, 10000);
  end if;
  if p_product is not null then
    insert into public.visit_items (business_id, visit_id, item_type, item_name, unit_price) values (t.sl(), v, 'product', p_product, 3000);
  end if;
  return v;
end $$;
grant execute on all functions in schema t to public;

insert into public.businesses (id, name) values (t.sl(), 'Salon S');
insert into public.business_members (business_id, user_id, role) values (t.sl(), t.u('0c'), 'owner'), (t.sl(), t.u('0b'), 'staff');
update public.business_settings set timezone = 'UTC', customer_language = 'en', business_name = 'Salon S' where business_id = t.sl();
insert into public.catalog_categories (id, business_id, name, kind) values (t.slx('c1'), t.sl(), 'Care', 'product');
insert into public.catalog_items (id, business_id, category_id, item_type, name, price_amount, price_display, in_stock, is_active) values
  (t.slx('b1'), t.sl(), t.slx('c1'), 'product', 'Braid spray', 3500, 'fixed', true, true),
  (t.slx('b2'), t.sl(), t.slx('c1'), 'product', 'Edge control', 2000, 'fixed', true, true),
  (t.slx('b3'), t.sl(), t.slx('c1'), 'product', 'Scalp oil', 4000, 'fixed', true, true);

insert into public.whatsapp_templates (id, business_id, meta_template_id, name, language, category, status) values
  (t.slx('e1'), t.sl(), 'm-sl-1', 'sl_utility', 'en', 'utility', 'approved'),
  (t.slx('e2'), t.sl(), 'm-sl-2', 'sl_marketing', 'en', 'marketing', 'approved');

\echo '== L0 privileges: the team reads the list and marks; nobody writes the table by hand'
do $$
begin
  assert has_function_privilege('authenticated', 'public.send_list(integer)', 'execute')
     and has_function_privilege('authenticated', 'public.mark_send_done(text, text, text)', 'execute')
     and not has_function_privilege('service_role', 'public.send_list(integer)', 'execute')
     and not has_function_privilege('service_role', 'public.mark_send_done(text, text, text)', 'execute')
     and not has_function_privilege('anon', 'public.send_list(integer)', 'execute')
     and not has_function_privilege('anon', 'public.mark_send_done(text, text, text)', 'execute')
     and has_table_privilege('authenticated', 'public.send_list_done', 'select')
     and not has_table_privilege('authenticated', 'public.send_list_done', 'insert')
     and not has_table_privilege('authenticated', 'public.send_list_done', 'update')
     and not has_table_privilege('authenticated', 'public.send_list_done', 'delete')
     and not has_table_privilege('anon', 'public.send_list_done', 'select');
  assert (select relrowsecurity from pg_class where oid = 'public.send_list_done'::regclass), 'row level security is on';
end $$;

\echo '== L1 reminders: confirmed, in the next 36 hours, booked at least two hours ago, a number, not reminded; the soonest first'
begin;
do $$
declare r jsonb; ada uuid; bo uuid; cy uuid; dee uuid; eve uuid; fay uuid; gus uuid; hal uuid; ivy uuid; jo uuid; kit uuid; a_ada uuid; a_ivy uuid; a_jo uuid; a_kit uuid; epoch bigint;
begin
  perform t.as_service();
  ada := t.newcomer('Ada Soon', '+237699300001', t.sl());
  bo := t.newcomer('Bo Later', '+237699300002', t.sl());
  cy := t.newcomer('Cy Far', '+237699300003', t.sl());
  dee := t.newcomer('Dee Pending', '+237699300004', t.sl());
  eve := t.newcomer('Eve Cancelled', '+237699300005', t.sl());
  fay := t.newcomer('Fay Started', '+237699300006', t.sl());
  gus := t.newcomer('Gus Just Booked', '+237699300007', t.sl());
  hal := t.newcomer('Hal No Number', '+237699300008', t.sl());
  update public.contacts set phone_e164 = null, whatsapp_user_id = 'wa-sl-no-phone' where id = hal;
  ivy := t.newcomer('Ivy Reminded', '+237699300009', t.sl());
  jo := t.newcomer('Jo Told By Machine', '+237699300010', t.sl());
  kit := t.newcomer('Kit Already Here', '+237699300011', t.sl());
  a_ada := t.sl_appt(ada, interval '5 hours');
  perform t.sl_appt(bo, interval '30 hours');
  perform t.sl_appt(cy, interval '40 hours');
  perform t.sl_appt(dee, interval '3 hours', 'pending');
  perform t.sl_appt(eve, interval '6 hours', 'cancelled');
  perform t.sl_appt(fay, interval '-2 hours');
  perform t.sl_appt(gus, interval '7 hours', 'confirmed', interval '30 minutes');
  perform t.sl_appt(hal, interval '8 hours');
  a_ivy := t.sl_appt(ivy, interval '9 hours');
  update public.appointments set reminder_sent = true where id = a_ivy;
  a_jo := t.sl_appt(jo, interval '10 hours');
  a_kit := t.sl_appt(kit, interval '11 hours');

  r := t.sl_list();
  assert (r #>> '{reminder,total}') = '4', 'Ada, Bo, Jo and Kit: ' || r::text;
  assert t.sl_names(r, 'reminder') = array['Ada Soon', 'Jo Told By Machine', 'Kit Already Here', 'Bo Later'], 'the soonest first: ' || t.sl_names(r, 'reminder')::text;
  assert r #>> '{reminder,items,0,appointment_id}' = a_ada::text and r #>> '{reminder,items,0,phone}' = '+237699300001' and r #>> '{reminder,items,0,service}' = 'Braids'
     and r #>> '{reminder,items,0,contact_id}' = ada::text, 'what the message needs';
  assert (r #>> '{reminder,items,0,key}') = t.sl_key(a_ada), 'the key names the booking and its time';

  -- A reminder that an automatic message already sent is not offered again by hand; a failed one does not count.
  epoch := round(extract(epoch from (select start_time from public.appointments where id = a_jo)))::bigint;
  perform t.sl_msg(jo, a_jo, 'reminder:' || gen_random_uuid() || ':' || a_jo || ':' || epoch, 'failed');
  assert (t.sl_list() #>> '{reminder,total}') = '4', 'a message that failed is no reminder';
  delete from public.messages where appointment_id = a_jo;
  perform t.sl_msg(jo, a_jo, 'reminder:' || gen_random_uuid() || ':' || a_jo || ':' || epoch, 'sent');
  assert t.sl_names(t.sl_list(), 'reminder') = array['Ada Soon', 'Kit Already Here', 'Bo Later'], 'sent by the machine: not by hand as well';

  -- Someone who has already arrived (a visit is open for the booking) needs no reminder.
  insert into public.visits (business_id, contact_id, appointment_id, status, checked_in_at) values (t.sl(), kit, a_kit, 'checked_in', now());
  assert t.sl_names(t.sl_list(), 'reminder') = array['Ada Soon', 'Bo Later'], 'Kit is here';

  -- The limit: at most that many are listed, the total is all of them.
  r := t.sl_list('0b', null, 1);
  assert jsonb_array_length(r -> 'reminder' -> 'items') = 1 and (r #>> '{reminder,total}') = '2' and r #>> '{reminder,items,0,name}' = 'Ada Soon', 'one listed of two';
  assert jsonb_array_length(t.sl_list('0b', null, 0) -> 'reminder' -> 'items') = 1 and jsonb_array_length(t.sl_list('0b', null, 1000) -> 'reminder' -> 'items') = 2, 'the limit is kept sensible';
  -- Reminded: gone from the list (a booking that is moved is reminded again: see L7).
  update public.appointments set reminder_sent = true where id = a_ada;
  assert t.sl_names(t.sl_list(), 'reminder') = array['Bo Later'], 'reminded';
end $$;
rollback;

\echo '== L2 confirmation: confirmed in the last three days and still to come; not when a machine told them, not when handled'
begin;
do $$
declare r jsonb; ada uuid; bo uuid; cy uuid; dee uuid; eve uuid; fay uuid; gil uuid; hal uuid; ivy uuid; jo uuid; kit uuid; lee uuid; mia uuid;
        a_ada uuid; a_bo uuid; a_cy uuid; a_dee uuid; a_fay uuid; a_jo uuid; a_kit uuid; a_mia uuid; a_lee uuid;
begin
  perform t.as_service();
  ada := t.newcomer('Ada Booked', '+237699310001', t.sl());
  bo := t.newcomer('Bo Machine', '+237699310002', t.sl());
  cy := t.newcomer('Cy Moved', '+237699310003', t.sl());
  dee := t.newcomer('Dee Old', '+237699310004', t.sl());
  eve := t.newcomer('Eve Pending', '+237699310005', t.sl());
  fay := t.newcomer('Fay Failed Message', '+237699310006', t.sl());
  gil := t.newcomer('Gil Confirmed Again', '+237699310007', t.sl());
  hal := t.newcomer('Hal Past', '+237699310008', t.sl());
  ivy := t.newcomer('Ivy No Number', '+237699310009', t.sl());
  update public.contacts set phone_e164 = null, whatsapp_user_id = 'wa-sl-ivy' where id = ivy;
  jo := t.newcomer('Jo Reminded', '+237699310010', t.sl());
  kit := t.newcomer('Kit Arrived', '+237699310011', t.sl());
  lee := t.newcomer('Lee Not Now', '+237699310012', t.sl());
  mia := t.newcomer('Mia Edited', '+237699310013', t.sl());
  a_ada := t.sl_appt(ada, interval '2 days', 'confirmed', interval '1 day', null, interval '1 hour');
  a_bo := t.sl_appt(bo, interval '3 days', 'confirmed', interval '1 day', null, interval '1 hour');
  a_cy := t.sl_appt(cy, interval '4 days', 'confirmed', interval '1 day', null, interval '1 hour');
  -- Confirmed long ago, and touched again since (a note, a deposit): the customer has been told by now.
  a_dee := t.sl_appt(dee, interval '7 days', 'confirmed', interval '6 days', null, interval '4 days');
  perform t.sl_appt(eve, interval '8 days', 'pending');
  a_fay := t.sl_appt(fay, interval '5 days', 'confirmed', interval '1 day', null, interval '1 hour');
  perform t.sl_appt(gil, interval '6 days', 'confirmed', interval '9 days', null, interval '1 hour');
  perform t.sl_appt(hal, interval '-2 hours', 'confirmed', interval '1 day', null, interval '1 hour');
  perform t.sl_appt(ivy, interval '9 days', 'confirmed', interval '1 day', null, interval '1 hour');
  a_jo := t.sl_appt(jo, interval '10 days', 'confirmed', interval '1 day', null, interval '1 hour');
  update public.appointments set reminder_sent = true where id = a_jo;
  a_kit := t.sl_appt(kit, interval '11 days', 'confirmed', interval '1 day', null, interval '1 hour');
  insert into public.visits (business_id, contact_id, appointment_id, status, checked_in_at) values (t.sl(), kit, a_kit, 'checked_in', now());
  a_lee := t.sl_appt(lee, interval '12 days', 'confirmed', interval '1 day', null, interval '1 hour');
  a_mia := t.sl_appt(mia, interval '13 days', 'confirmed', interval '10 days', null, interval '8 days');
  update public.appointments set notes = 'Brings her own hair' where id = a_mia;   -- touches updated_at, not the confirmation

  r := t.sl_list();
  assert (r #>> '{confirmation,total}') = '6', 'Ada, Bo, Cy, Fay, Gil and Lee wait; the others do not: ' || r::text;
  -- (Bo, Cy: see below.)
  -- Told by the automatic booking message (or its move notice): not by hand as well. A failed one told nobody.
  perform t.sl_msg(bo, a_bo, 'appt:booked:' || a_bo, 'sent');
  perform t.sl_msg(cy, a_cy, 'appt:rescheduled:' || a_cy || ':' || round(extract(epoch from (select start_time from public.appointments where id = a_cy)))::bigint, 'sent');
  perform t.sl_msg(fay, a_fay, 'appt:booked:' || a_fay, 'failed');
  -- A "booked" message from an earlier confirmation (the booking was cancelled and confirmed again): the customer has not heard about this one.
  perform t.sl_msg(gil, (select id from public.appointments where contact_id = gil), 'appt:booked:' || (select id from public.appointments where contact_id = gil), 'sent', interval '9 days');
  assert t.sl_names(t.sl_list(), 'confirmation') = array['Ada Booked', 'Fay Failed Message', 'Gil Confirmed Again', 'Lee Not Now'], 'the machine told Bo and Cy: ' || t.sl_names(t.sl_list(), 'confirmation')::text;
  -- Not now: gone, and a reminder is not made of it.
  assert t.sl_done('confirmation', t.sl_key(a_lee), 'skipped') = 'no error';
  assert t.sl_names(t.sl_list(), 'confirmation') = array['Ada Booked', 'Fay Failed Message', 'Gil Confirmed Again'];
  -- Handled by hand: gone.
  assert t.sl_done('confirmation', t.sl_list() #>> '{confirmation,items,0,key}') = 'no error';
  assert t.sl_names(t.sl_list(), 'confirmation') = array['Fay Failed Message', 'Gil Confirmed Again'];
  -- Reminded already: nothing more to say about the booking.
  update public.appointments set reminder_sent = true where id = a_fay;
  assert t.sl_names(t.sl_list(), 'confirmation') = array['Gil Confirmed Again'], 'a booking that was reminded needs no confirmation';
end $$;
rollback;

\echo '== L3 a booking that waits for its confirmation is not reminded too; a message sent lately keeps the reminder away for twelve hours'
begin;
do $$
declare ada uuid; bo uuid; cy uuid; a_ada uuid; a_bo uuid; a_cy uuid; r jsonb;
begin
  perform t.as_service();
  ada := t.newcomer('Ada Soon', '+237699320001', t.sl());
  bo := t.newcomer('Bo Machine', '+237699320002', t.sl());
  cy := t.newcomer('Cy Machine Failed', '+237699320003', t.sl());
  -- Booked yesterday for tomorrow, confirmed an hour ago: one message, the confirmation (it says the time).
  a_ada := t.sl_appt(ada, interval '10 hours', 'confirmed', interval '1 day', null, interval '1 hour');
  r := t.sl_list();
  assert (r #>> '{confirmation,total}') = '1' and (r #>> '{reminder,total}') = '0', 'the confirmation first, not both: ' || r::text;
  -- Not now: the confirmation is out of the way, so the reminder is offered.
  assert t.sl_done('confirmation', t.sl_key(a_ada), 'skipped') = 'no error';
  assert (t.sl_list() #>> '{reminder,total}') = '1', 'a "not now" does not hold the reminder back';
  -- Sent by hand: no reminder for twelve hours.
  delete from public.send_list_done;
  assert t.sl_done('confirmation', t.sl_key(a_ada), 'sent') = 'no error';
  assert (t.sl_list() #>> '{reminder,total}') = '0', 'just told, no reminder yet';
  update public.appointments set confirmed_at = now() - interval '14 hours' where id = a_ada;
  update public.send_list_done set done_at = now() - interval '11 hours' where kind = 'confirmation';
  assert (t.sl_list() #>> '{reminder,total}') = '0', 'eleven hours: still told';
  update public.send_list_done set done_at = now() - interval '13 hours' where kind = 'confirmation';
  assert (t.sl_list() #>> '{reminder,total}') = '1', 'thirteen hours later it is due';

  -- Told by an automatic message lately (not on the confirmation list, but the same twelve hours).
  a_bo := t.sl_appt(bo, interval '12 hours', 'confirmed', interval '1 day', null, interval '3 hours');
  perform t.sl_msg(bo, a_bo, 'appt:booked:' || a_bo, 'sent', interval '3 hours');
  assert (t.sl_list() #>> '{confirmation,total}') = '0' and t.sl_names(t.sl_list(), 'reminder') = array['Ada Soon'], 'Bo was told three hours ago';
  update public.messages set created_at = now() - interval '13 hours' where dedupe_key = 'appt:booked:' || a_bo;
  update public.appointments set confirmed_at = now() - interval '14 hours' where id = a_bo;
  assert t.sl_names(t.sl_list(), 'reminder') = array['Ada Soon', 'Bo Machine'], 'and again after twelve hours';
  -- A move notice that failed told nobody.
  a_cy := t.sl_appt(cy, interval '13 hours', 'confirmed', interval '1 day', null, interval '5 days');
  perform t.sl_msg(cy, a_cy, 'appt:rescheduled:' || a_cy || ':' || round(extract(epoch from (select start_time from public.appointments where id = a_cy)))::bigint, 'failed', interval '2 hours');
  assert t.sl_names(t.sl_list(), 'reminder') = array['Ada Soon', 'Bo Machine', 'Cy Machine Failed'];
end $$;
rollback;

\echo '== L4 thanks: the latest visit completed in the last 36 hours, one per customer, what it had'
begin;
do $$
declare r jsonb; ada uuid; bo uuid; cy uuid; dee uuid; eve uuid; fay uuid; gus uuid; v_ada uuid; v_gus uuid; r_follow uuid := gen_random_uuid();
begin
  perform t.as_service();
  ada := t.newcomer('Ada Services', '+237699330001', t.sl());
  bo := t.newcomer('Bo Product', '+237699330002', t.sl());
  cy := t.newcomer('Cy Both Visits', '+237699330003', t.sl());
  dee := t.newcomer('Dee Old Visit', '+237699330004', t.sl());
  eve := t.newcomer('Eve Cancelled', '+237699330005', t.sl());
  fay := t.newcomer('Fay No Number', '+237699330006', t.sl());
  gus := t.newcomer('Gus Followed Up', '+237699330007', t.sl());
  update public.contacts set phone_e164 = null, whatsapp_user_id = 'wa-sl-fay' where id = fay;
  v_ada := t.sl_visit(ada, interval '2 hours', 'completed', 'Knotless');
  perform t.sl_visit(bo, interval '30 hours', 'completed', null, 'Gel');
  perform t.sl_visit(cy, interval '20 hours', 'completed', 'Twists');
  perform t.sl_visit(cy, interval '3 hours', 'completed', 'Cornrows', 'Spray');
  perform t.sl_visit(dee, interval '40 hours', 'completed', 'Knotless');
  perform t.sl_visit(eve, interval '2 hours', 'cancelled', 'Knotless');
  perform t.sl_visit(fay, interval '2 hours', 'completed', 'Knotless');
  v_gus := t.sl_visit(gus, interval '1 hour', 'completed', 'Knotless');

  r := t.sl_list();
  assert (r #>> '{thanks,total}') = '4', 'Ada, Gus, Cy, Bo: ' || r::text;
  assert t.sl_names(r, 'thanks') = array['Gus Followed Up', 'Ada Services', 'Cy Both Visits', 'Bo Product'], 'the most recent first: ' || t.sl_names(r, 'thanks')::text;
  assert r #>> '{thanks,items,1,visit_id}' = v_ada::text and r #>> '{thanks,items,1,services}' = 'Knotless' and (r #> '{thanks,items,1,products}') = 'null'::jsonb, 'what Ada had';
  assert r #>> '{thanks,items,2,services}' = 'Cornrows' and r #>> '{thanks,items,2,products}' = 'Spray', 'Cy''s latest visit, not the one before';
  assert (r #> '{thanks,items,3,services}') = 'null'::jsonb and r #>> '{thanks,items,3,products}' = 'Gel', 'Bo bought a product';
  assert (r #>> '{thanks,items,1,key}') = v_ada::text || ':0';
  -- The automatic after-visit follow-up already went for Gus's visit (a failed one would not count): he is not thanked by hand as well.
  insert into public.automation_routines (id, business_id, name, type, template_id, send_time, followup_config, is_active)
  values (r_follow, t.sl(), 'Care', 'visit_followup', t.slx('e1'), '10:00', '{"days": 1}', true);
  perform t.sl_msg(gus, null, 'followup:' || r_follow || ':' || v_gus, 'failed');
  assert (t.sl_list() #>> '{thanks,total}') = '4', 'a follow-up that failed told nobody';
  delete from public.messages where dedupe_key = 'followup:' || r_follow || ':' || v_gus;
  perform t.sl_msg(gus, null, 'followup:' || r_follow || ':' || v_gus, 'sent');
  assert t.sl_names(t.sl_list(), 'thanks') = array['Ada Services', 'Cy Both Visits', 'Bo Product'], 'Gus has been followed up';
  delete from public.automation_routines where id = r_follow;
  assert t.sl_names(t.sl_list(), 'thanks') = array['Ada Services', 'Cy Both Visits', 'Bo Product'], 'also after the owner deleted the automation';
  -- Handled: gone.
  assert t.sl_done('thanks', v_ada::text || ':0') = 'no error';
  assert t.sl_names(t.sl_list(), 'thanks') = array['Cy Both Visits', 'Bo Product'];
end $$;
rollback;

\echo '== L5 birthdays: today, in the business''s time zone; not for those who asked for no marketing messages, nor resellers, nor those the machine greeted'
begin;
do $$
declare r jsonb; ada uuid; bo uuid; cy uuid; dee uuid; eve uuid; fay uuid; gil uuid; hal uuid; ivy uuid; today date := (now() at time zone 'UTC')::date; r_bd uuid := gen_random_uuid();
begin
  perform t.as_service();
  ada := t.newcomer('Ada Today', '+237699340001', t.sl());
  bo := t.newcomer('Bo Tomorrow', '+237699340002', t.sl());
  cy := t.newcomer('Cy Stopped', '+237699340003', t.sl());
  dee := t.newcomer('Dee Opted Out', '+237699340004', t.sl());
  eve := t.newcomer('Eve Never Asked', '+237699340005', t.sl());
  fay := t.newcomer('Fay No Date', '+237699340006', t.sl());
  gil := t.newcomer('Gil Reseller', '+237699340007', t.sl());
  hal := t.newcomer('Hal No Number', '+237699340008', t.sl());
  update public.contacts set phone_e164 = null, whatsapp_user_id = 'wa-sl-hal' where id = hal;
  ivy := t.newcomer('Ivy Greeted By Machine', '+237699340009', t.sl());
  update public.contacts set birth_date = (today - interval '28 years')::date where id in (ada, cy, dee, eve, gil, hal, ivy);
  update public.contacts set birth_date = (today + 1 - interval '28 years')::date where id = bo;
  update public.contacts set marketing_stopped_at = now() where id = cy;
  update public.contacts set marketing_opt_in = true where id = dee;
  update public.contacts set marketing_opt_in = false where id = dee;
  update public.contacts set is_reseller = true where id = gil;
  assert (select marketing_opt_in_changed_at is not null from public.contacts where id = dee), 'the team switched it off';

  r := t.sl_list();
  assert (r #>> '{birthday,total}') = '3' and t.sl_names(r, 'birthday') = array['Ada Today', 'Eve Never Asked', 'Ivy Greeted By Machine'], 'Ada, Eve who was never asked, and Ivy for now: ' || r::text;
  assert (r #>> '{birthday,items,0,key}') = ada::text || ':' || extract(year from today)::integer, 'the key carries the year: it comes back next year';
  -- The automatic birthday message already went to Ivy this year (a failed one told nobody).
  insert into public.automation_routines (id, business_id, name, type, template_id, send_time, is_active) values (r_bd, t.sl(), 'Birthday', 'birthday', t.slx('e2'), '00:00', true);
  perform t.sl_msg(ivy, null, format('birthday:%s:%s:%s', r_bd, ivy, extract(year from today)::integer), 'failed');
  assert t.sl_names(t.sl_list(), 'birthday') = array['Ada Today', 'Eve Never Asked', 'Ivy Greeted By Machine'], 'a failed greeting told nobody';
  delete from public.messages where dedupe_key like 'birthday:%';
  perform t.sl_msg(ivy, null, format('birthday:%s:%s:%s', r_bd, ivy, extract(year from today)::integer), 'pending');
  assert t.sl_names(t.sl_list(), 'birthday') = array['Ada Today', 'Eve Never Asked'], 'a greeting on its way counts';
  delete from public.messages where dedupe_key like 'birthday:%';
  insert into public.messages (business_id, conversation_id, direction, type, content, status, message_at, updated_at, dedupe_key)
  select t.sl(), cv.id, 'outbound', 'text', 'Abandoned', 'pending', now() - interval '20 minutes', now() - interval '10 minutes', format('birthday:%s:%s:%s', r_bd, ivy, extract(year from today)::integer)
    from public.conversations cv where cv.contact_id = ivy;
  assert t.sl_names(t.sl_list(), 'birthday') = array['Ada Today', 'Eve Never Asked', 'Ivy Greeted By Machine'], 'one whose run died ten minutes ago does not';
  delete from public.messages where dedupe_key like 'birthday:%';
  perform t.sl_msg(ivy, null, format('birthday:%s:%s:%s', r_bd, ivy, extract(year from today)::integer), 'delivered');
  assert t.sl_names(t.sl_list(), 'birthday') = array['Ada Today', 'Eve Never Asked'], 'the machine greeted Ivy, and it arrived';
  delete from public.automation_routines where id = r_bd;
  assert t.sl_names(t.sl_list(), 'birthday') = array['Ada Today', 'Eve Never Asked'], 'also after the owner deleted the automation';
  -- Last year's greeting does not count.
  update public.messages set dedupe_key = format('birthday:%s:%s:%s', r_bd, ivy, extract(year from today)::integer - 1) where dedupe_key like 'birthday:%';
  assert t.sl_names(t.sl_list(), 'birthday') = array['Ada Today', 'Eve Never Asked', 'Ivy Greeted By Machine'], 'last year''s greeting is last year''s';
  assert t.sl_done('birthday', r #>> '{birthday,items,0,key}') = 'no error';
  assert t.sl_names(t.sl_list(), 'birthday') = array['Eve Never Asked', 'Ivy Greeted By Machine'];
  -- A message for last year or next year is not this year's.
  assert t.sl_done('birthday', ada::text || ':' || (extract(year from today)::integer + 5)) = 'P0002:', 'another year is not on the list';
end $$;
rollback;

\echo '== L5b the business''s own day decides who has a birthday today, at both ends of the clock'
begin;
do $$
declare z text; local_day date; utc_day date := (now() at time zone 'UTC')::date; ada uuid; bo uuid; r jsonb; differs integer := 0;
begin
  perform t.as_service();
  foreach z in array array['Pacific/Kiritimati', 'Pacific/Pago_Pago', 'Africa/Douala'] loop
    update public.business_settings set timezone = z where business_id = t.sl();
    delete from public.contacts where business_id = t.sl();
    local_day := (now() at time zone z)::date;
    ada := t.newcomer('Ada Local', '+237699345001', t.sl());
    bo := t.newcomer('Bo Elsewhere', '+237699345002', t.sl());
    update public.contacts set birth_date = (local_day - interval '28 years')::date where id = ada;
    update public.contacts set birth_date = (utc_day - interval '28 years')::date where id = bo;
    r := t.sl_list();
    assert t.sl_names(r, 'birthday') @> array['Ada Local'], 'the business''s own day in ' || z || ': ' || r::text;
    if local_day <> utc_day then
      differs := differs + 1;
      assert not (t.sl_names(r, 'birthday') @> array['Bo Elsewhere']), 'not the UTC day in ' || z;
      assert t.sl_done('birthday', ada::text || ':' || extract(year from local_day)::integer) = 'no error', 'marked on the local day';
    end if;
  end loop;
  assert differs >= 1, 'at least one zone is on another day than UTC';
end $$;
rollback;

\echo '== L6 pickup: set aside, and the last day is today or within two days'
begin;
do $$
declare r jsonb; ada uuid; bo uuid; cy uuid; dee uuid; eve uuid; fay uuid; ivy uuid; today date := (now() at time zone 'UTC')::date; rsv uuid;
begin
  perform t.as_service();
  ada := t.newcomer('Ada Today', '+237699350001', t.sl());
  bo := t.newcomer('Bo In Two', '+237699350002', t.sl());
  cy := t.newcomer('Cy In Three', '+237699350003', t.sl());
  dee := t.newcomer('Dee Collected', '+237699350004', t.sl());
  eve := t.newcomer('Eve Yesterday', '+237699350005', t.sl());
  fay := t.newcomer('Fay No Number', '+237699350006', t.sl());
  update public.contacts set phone_e164 = null, whatsapp_user_id = 'wa-sl-fay-hold' where id = fay;
  rsv := gen_random_uuid();
  insert into public.product_reservations (id, business_id, contact_id, catalog_item_id, product_name, quantity, status, source, reserved_until) values
    (rsv, t.sl(), ada, t.slx('b1'), 'Braid spray', 2, 'reserved', 'staff', today),
    (gen_random_uuid(), t.sl(), bo, t.slx('b1'), 'Braid spray', 1, 'reserved', 'staff', today + 2),
    (gen_random_uuid(), t.sl(), cy, t.slx('b2'), 'Edge control', 1, 'reserved', 'staff', today + 3),
    (gen_random_uuid(), t.sl(), dee, t.slx('b2'), 'Edge control', 1, 'collected', 'staff', today + 1),
    (gen_random_uuid(), t.sl(), eve, t.slx('b3'), 'Scalp oil', 1, 'reserved', 'staff', today - 1),
    (gen_random_uuid(), t.sl(), fay, t.slx('b3'), 'Scalp oil', 1, 'reserved', 'staff', today + 1);
  r := t.sl_list();
  assert (r #>> '{pickup,total}') = '2' and t.sl_names(r, 'pickup') = array['Ada Today', 'Bo In Two'], 'the last day first: ' || r::text;
  assert r #>> '{pickup,items,0,product}' = 'Braid spray' and (r #>> '{pickup,items,0,quantity}') = '2' and r #>> '{pickup,items,0,until}' = today::text, 'what is kept and until when';
  assert t.sl_done('pickup', r #>> '{pickup,items,0,key}') = 'no error';
  assert t.sl_names(t.sl_list(), 'pickup') = array['Bo In Two'];
  -- It was collected meanwhile: no longer on the list, and it cannot be marked.
  update public.product_reservations set status = 'collected' where contact_id = bo;
  assert (t.sl_list() #>> '{pickup,total}') = '0';
  assert t.sl_done('pickup', r #>> '{pickup,items,1,key}') = 'P0002:', 'not on the list any more';
  -- The last day moves: a new message.
  update public.product_reservations set status = 'reserved', reserved_until = today + 1 where contact_id = bo;
  assert (t.sl_list() #>> '{pickup,total}') = '1', 'new last day: a new message (it was handled for the other day)';
end $$;
rollback;

\echo '== L7 handling a message: it leaves the list, twice is fine, a stale or foreign one is refused, a reminder sent by hand marks the booking'
begin;
do $$
declare r jsonb; ada uuid; bo uuid; a_ada uuid; a_bo uuid; key_ada text; key_bo text; cy uuid; a_cy uuid; far uuid; a_far uuid; a_old uuid; old_v uuid; cancelled_v uuid; fresh_v uuid; today date := (now() at time zone 'UTC')::date; rsv_far uuid; rsv_now uuid;
begin
  perform t.as_service();
  ada := t.newcomer('Ada Soon', '+237699360001', t.sl());
  bo := t.newcomer('Bo Later', '+237699360002', t.sl());
  cy := t.newcomer('Cy Other Business', '+237699360003', t.b());
  far := t.newcomer('Far Away', '+237699360004', t.sl());
  a_ada := t.sl_appt(ada, interval '5 hours');
  a_bo := t.sl_appt(bo, interval '9 hours');
  a_cy := t.sl_appt(cy, interval '5 hours', 'confirmed', interval '1 day', t.b());
  a_far := t.sl_appt(far, interval '30 days');
  r := t.sl_list();
  key_ada := r #>> '{reminder,items,0,key}';
  key_bo := r #>> '{reminder,items,1,key}';

  -- Sent by hand: gone, who and when are kept, and the booking says a reminder went out.
  assert t.sl_done('reminder', key_ada, 'sent') = 'no error';
  assert t.sl_names(t.sl_list(), 'reminder') = array['Bo Later'];
  assert (select reminder_sent from public.appointments where id = a_ada), 'the booking is reminded';
  assert (select outcome = 'sent' and done_by = t.u('0b') and contact_id = ada and kind = 'reminder' from public.send_list_done where subject_key = key_ada);
  -- Twice is fine; "not now" after "sent" does not turn it back; one row each.
  assert t.sl_done('reminder', key_ada, 'sent') = 'no error';
  assert t.sl_done('reminder', key_ada, 'skipped') = 'no error';
  assert (select count(*) = 1 and bool_and(outcome = 'sent') from public.send_list_done where subject_key = key_ada), 'one row, still sent';
  -- Not now: gone, and the booking is NOT marked as reminded. Sent after "not now" is still allowed (the other way round is not).
  assert t.sl_done('reminder', key_bo, 'skipped', '0c') = 'no error';
  assert (t.sl_list() #>> '{reminder,total}') = '0';
  assert not (select reminder_sent from public.appointments where id = a_bo), 'a message left alone is not a reminder';
  assert (select done_by = t.u('0c') from public.send_list_done where subject_key = key_bo), 'the owner can too';
  assert t.sl_done('reminder', key_bo, 'sent') = 'no error';
  assert (select outcome from public.send_list_done where subject_key = key_bo) = 'sent' and (select reminder_sent from public.appointments where id = a_bo), 'left alone, then sent: sent';
  update public.send_list_done set outcome = 'skipped' where subject_key = key_bo;
  update public.appointments set reminder_sent = false where id = a_bo;
  -- A message of another kind or another business, a booking that moved, was cancelled or is unknown, a key that is no key: refused.
  assert t.sl_done('thanks', key_bo) = 'P0002:', 'not a visit';
  assert t.sl_done('reminder', t.sl_key(a_cy)) = 'P0002:', 'another business''s booking';
  assert t.sl_done('reminder', gen_random_uuid()::text || ':1') = 'P0002:', 'unknown';
  assert t.sl_done('reminder', t.sl_key(a_far)) = 'P0002:', 'a booking a month away is not due a reminder';
  assert t.sl_done('confirmation', t.sl_key(a_far)) = 'no error', 'but it can be told it is booked';
  -- A booking that began days ago is past telling or reminding.
  a_old := t.sl_appt(ada, interval '-3 days');
  assert t.sl_done('reminder', t.sl_key(a_old)) = 'P0002:' and t.sl_done('confirmation', t.sl_key(a_old)) = 'P0002:', 'a booking that began three days ago';
  update public.appointments set start_time = start_time + interval '1 hour', end_time = end_time + interval '1 hour' where id = a_bo;
  assert t.sl_done('reminder', key_bo, 'sent') = 'P0002:', 'it moved: this message is for the old time';
  assert t.sl_done('confirmation', key_bo, 'sent') = 'P0002:', 'and so is the confirmation';
  update public.appointments set status = 'cancelled' where id = a_bo;
  assert t.sl_done('confirmation', t.sl_key(a_bo)) = 'P0002:', 'cancelled';
  assert t.sl_done('nothing', key_bo) = '22023:' and t.sl_done('reminder', key_bo, 'maybe') = '22023:' and t.sl_done('reminder', 'not a key') = '22023:'
     and t.sl_done('reminder', null) = '22023:' and t.sl_done(null, key_bo) = '22023:' and t.sl_done('reminder', key_bo, null) = '22023:', 'bad input';
  -- Moved after it was reminded by hand: reminded again for the new time (the booking's flag is reset by the move, and the key is new).
  update public.appointments set status = 'confirmed', start_time = now() + interval '12 hours', end_time = now() + interval '13 hours' where id = a_bo;
  assert (select count(*) from public.send_list_done where kind = 'reminder' and contact_id = bo) = 1, 'bo was only left alone before';
  assert not (select reminder_sent from public.appointments where id = a_bo);
  -- The move is news for the customer first (the confirmation list); once that is dealt with, the reminder is due for the new time.
  assert t.sl_names(t.sl_list(), 'confirmation') = array['Bo Later'] and t.sl_names(t.sl_list(), 'reminder') = '{}', 'the new time is a new message: ' || t.sl_list()::text;
  update public.appointments set start_time = now() + interval '20 hours', end_time = now() + interval '21 hours' where id = a_ada;
  assert not (select reminder_sent from public.appointments where id = a_ada), 'moving resets the flag';
  assert t.sl_names(t.sl_list(), 'confirmation') = array['Bo Later', 'Ada Soon'] and (t.sl_list() #>> '{reminder,total}') = '0', 'Ada''s new time too';
  assert t.sl_done('confirmation', t.sl_key(a_bo), 'skipped') = 'no error' and t.sl_done('confirmation', t.sl_key(a_ada), 'skipped') = 'no error';
  assert t.sl_names(t.sl_list(), 'reminder') = array['Bo Later', 'Ada Soon'], 'Ada is reminded again for the new time';

  -- Thanks: only a visit completed lately, only the stamp the list gives, never a visit that was not completed.
  old_v := t.sl_visit(ada, interval '80 hours', 'completed', 'Knotless');
  cancelled_v := t.sl_visit(ada, interval '2 hours', 'cancelled', 'Knotless');
  fresh_v := t.sl_visit(bo, interval '2 hours', 'completed', 'Knotless');
  assert t.sl_done('thanks', old_v::text || ':0') = 'P0002:', 'an old visit';
  assert t.sl_done('thanks', cancelled_v::text || ':0') = 'P0002:', 'a visit that was not completed';
  assert t.sl_done('thanks', fresh_v::text || ':5') = 'P0002:', 'not the stamp the list gives';
  assert t.sl_done('thanks', fresh_v::text || ':0') = 'no error';
  -- Birthday: today, or yesterday (a tap just after midnight), not another day.
  update public.contacts set birth_date = (today + 5 - interval '28 years')::date where id = ada;
  assert t.sl_done('birthday', ada::text || ':' || extract(year from today)::integer) = 'P0002:', 'a birthday five days away';
  update public.contacts set birth_date = (today - 1 - interval '28 years')::date where id = ada;
  assert t.sl_done('birthday', ada::text || ':' || extract(year from today - 1)::integer) = 'no error', 'yesterday''s birthday, handled a little late';
  update public.contacts set birth_date = null where id = ada;
  assert t.sl_done('birthday', ada::text || ':' || extract(year from today)::integer) = 'P0002:', 'no birth date';
  -- Pickup: the reservation's own last day, and only one that lapses about now.
  rsv_far := gen_random_uuid(); rsv_now := gen_random_uuid();
  insert into public.product_reservations (id, business_id, contact_id, catalog_item_id, product_name, quantity, status, source, reserved_until) values
    (rsv_far, t.sl(), far, t.slx('b1'), 'Braid spray', 1, 'reserved', 'staff', today + 10),
    (rsv_now, t.sl(), far, t.slx('b2'), 'Edge control', 1, 'reserved', 'staff', today + 1);
  assert t.sl_done('pickup', rsv_far::text || ':' || to_char(today + 10, 'YYYYMMDD')) = 'P0002:', 'a hold that lapses in ten days';
  assert t.sl_done('pickup', rsv_now::text || ':' || to_char(today + 2, 'YYYYMMDD')) = 'P0002:', 'not its last day';
  assert t.sl_done('pickup', rsv_now::text || ':' || to_char(today + 1, 'YYYYMMDD')) = 'no error';
end $$;
rollback;

\echo '== L8 only the team of the business sees and handles its list; a customer who is removed takes the notes with them'
begin;
do $$
declare ada uuid; cy uuid; cy2 uuid; cy3 uuid; cy4 uuid; r jsonb; today date := (now() at time zone 'UTC')::date; rsv_b uuid := gen_random_uuid(); v_b uuid := gen_random_uuid();
begin
  perform t.as_service();
  update public.business_settings set timezone = 'UTC' where business_id = t.b();
  ada := t.newcomer('Ada Soon', '+237699370001', t.sl());
  cy := t.newcomer('Cy Of B', '+237699370002', t.b());
  cy2 := t.newcomer('Cy B Birthday', '+237699370003', t.b());
  cy3 := t.newcomer('Cy B Visit', '+237699370004', t.b());
  cy4 := t.newcomer('Cy B Hold', '+237699370005', t.b());
  perform t.sl_appt(ada, interval '5 hours');
  perform t.sl_appt(cy, interval '5 hours', 'confirmed', interval '1 day', t.b());
  perform t.sl_appt(cy2, interval '3 hours', 'confirmed', interval '1 day', t.b(), interval '1 hour');
  update public.contacts set birth_date = (today - interval '28 years')::date where id = cy2;
  insert into public.visits (id, business_id, contact_id, status, checked_in_at, completed_at) values (v_b, t.b(), cy3, 'completed', now() - interval '3 hours', now() - interval '2 hours');
  insert into public.catalog_categories (id, business_id, name, kind) values (t.slx('c9'), t.b(), 'Care B', 'product');
  insert into public.catalog_items (id, business_id, category_id, item_type, name, price_amount, price_display, in_stock, is_active) values (t.slx('b9'), t.b(), t.slx('c9'), 'product', 'B oil', 1000, 'fixed', true, true);
  insert into public.product_reservations (id, business_id, contact_id, catalog_item_id, product_name, quantity, status, source, reserved_until) values (rsv_b, t.b(), cy4, t.slx('b9'), 'B oil', 1, 'reserved', 'staff', today);
  r := t.sl_list();
  assert t.sl_names(r, 'reminder') = array['Ada Soon'], 'not B''s customers';
  assert t.sl_names(r, 'confirmation') = '{}' and t.sl_names(r, 'thanks') = '{}' and t.sl_names(r, 'birthday') = '{}' and t.sl_names(r, 'pickup') = '{}', 'nothing of B''s in any list: ' || r::text;
  r := t.sl_list('0f', t.b());
  assert t.sl_names(r, 'reminder') = array['Cy Of B'] and t.sl_names(r, 'confirmation') = array['Cy B Birthday'] and t.sl_names(r, 'birthday') = array['Cy B Birthday']
     and t.sl_names(r, 'thanks') = array['Cy B Visit'] and t.sl_names(r, 'pickup') = array['Cy B Hold'], 'B sees its own: ' || r::text;
  r := t.sl_list();
  -- Someone who is not on S's team gets nothing from S; nor can they handle its messages.
  assert t.team('0f', t.sl(), 'select public.send_list()') = '42501:', 'not a member';
  assert t.sl_done('reminder', r #>> '{reminder,items,0,key}', 'sent', '0f', t.sl()) = '42501:', 'nor handle';
  assert t.sl_done('reminder', r #>> '{reminder,items,0,key}', 'sent', '0f', t.b()) = 'P0002:', 'S''s booking is not on B''s list';
  -- Nor a customer's birthday, a visit or a hold of the other business, by its key.
  assert t.sl_done('birthday', cy2::text || ':' || extract(year from today)::integer) = 'P0002:', 'B''s customer is not S''s to greet';
  assert t.sl_done('thanks', v_b::text || ':0') = 'P0002:', 'B''s visit is not S''s to thank';
  assert t.sl_done('pickup', rsv_b::text || ':' || to_char(today, 'YYYYMMDD')) = 'P0002:', 'B''s hold is not S''s to chase';
  assert t.sl_done('confirmation', (select a.id::text || ':' || round(extract(epoch from a.start_time))::bigint from public.appointments a where a.contact_id = cy2)) = 'P0002:', 'B''s booking';
  assert t.sl_done('pickup', rsv_b::text || ':' || to_char(today, 'YYYYMMDD'), 'sent', '0f', t.b()) = 'no error', 'while B''s team can';
  -- Handled notes are the team's to read, and nobody else's.
  assert t.sl_done('reminder', r #>> '{reminder,items,0,key}', 'sent') = 'no error';
  set local role authenticated; perform t.as_user('0b', t.sl());
  assert (select count(*) from public.send_list_done) = 1;
  perform t.as_user('0f', t.b());
  assert (select count(*) from public.send_list_done) = 1 and (select kind from public.send_list_done) = 'pickup', 'only B''s own';
  reset role;
  -- Removed with the customer.
  delete from public.contacts where id = ada;
  assert (select count(*) from public.send_list_done where business_id = t.sl()) = 0;
  -- No team context at all: refused.
  set local role authenticated; perform set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'sub', t.u('0b'))::text, true); perform set_config('request.headers', '', true);
  assert t.hint_of('select public.send_list()') = '42501:', 'no business';
  reset role;
end $$;
rollback;

\echo '== L9 a long list: thirty to start with, a hundred at most, and the total is everyone'
begin;
do $$
declare r jsonb; today date := (now() at time zone 'UTC')::date;
begin
  perform t.as_service();
  insert into public.contacts (business_id, full_name, phone_e164, birth_date)
  select t.sl(), 'Many ' || lpad(n::text, 3, '0'), '+2376995' || lpad(n::text, 4, '0'), (today - interval '28 years')::date from generate_series(1, 105) as n;
  r := t.sl_list('0b', null, 30);
  assert (r #>> '{birthday,total}') = '105' and jsonb_array_length(r -> 'birthday' -> 'items') = 30, 'thirty listed of 105';
  assert r #>> '{birthday,items,0,name}' = 'Many 001' and r #>> '{birthday,items,29,name}' = 'Many 030', 'in order';
  r := t.sl_list('0b', null, 100000);
  assert (r #>> '{birthday,total}') = '105' and jsonb_array_length(r -> 'birthday' -> 'items') = 100, 'a hundred at most';
end $$;
rollback;

\echo '== L10 when a booking was confirmed: set when it becomes confirmed or is moved, cleared when it is not, not changed by a note'
begin;
do $$
declare ada uuid; a uuid; t0 timestamptz;
begin
  perform t.as_service();
  ada := t.newcomer('Ada Confirmed', '+237699380001', t.sl());
  a := t.sl_appt(ada, interval '2 days', 'pending');
  assert (select confirmed_at is null from public.appointments where id = a), 'pending: not confirmed';
  update public.appointments set status = 'confirmed' where id = a;
  t0 := (select confirmed_at from public.appointments where id = a);
  assert t0 is not null and t0 > now() - interval '1 minute', 'confirmed now';
  update public.appointments set confirmed_at = now() - interval '2 days' where id = a;
  update public.appointments set notes = 'A note', deposit_paid = false where id = a;
  assert (select confirmed_at < now() - interval '1 day' from public.appointments where id = a), 'a note does not change it';
  update public.appointments set start_time = start_time + interval '1 hour', end_time = end_time + interval '1 hour' where id = a;
  assert (select confirmed_at > now() - interval '1 minute' from public.appointments where id = a), 'moved: confirmed again for the new time';
  update public.appointments set confirmed_at = now() - interval '2 days' where id = a;
  update public.appointments set status = 'completed' where id = a;
  update public.appointments set status = 'confirmed' where id = a;
  assert (select confirmed_at < now() - interval '1 day' from public.appointments where id = a), 'completed by mistake and reopened: the same confirmation';
  update public.appointments set reminder_sent = true where id = a;
  update public.appointments set status = 'cancelled' where id = a;
  assert (select confirmed_at is null from public.appointments where id = a), 'cancelled: not confirmed';
  update public.appointments set status = 'confirmed' where id = a;
  assert (select confirmed_at > now() - interval '1 minute' and not reminder_sent from public.appointments where id = a), 'taken up again: confirmed now, and due a reminder again';
  update public.appointments set status = 'no_show' where id = a;
  assert (select confirmed_at is null from public.appointments where id = a), 'missed: not confirmed';
  insert into public.appointments (id, business_id, contact_id, service_name, start_time, end_time, status)
  values ('a5ab0000-0000-4000-8000-0000000000a1', t.sl(), ada, 'Braids', now() + interval '5 days', now() + interval '5 days 1 hour', 'confirmed');
  assert (select confirmed_at > now() - interval '1 minute' from public.appointments where id = 'a5ab0000-0000-4000-8000-0000000000a1'), 'made confirmed';
end $$;
rollback;

\echo '== L11 a reminder or a birthday message sent by hand stops the automatic one, and the other way round'
begin;
do $$
declare ada uuid; bo uuid; a_ada uuid; v_ada uuid; r_rem uuid := gen_random_uuid(); r_bd uuid := gen_random_uuid(); today date := (now() at time zone 'UTC')::date; k text; k_rem text; k_bd text;
begin
  perform t.as_service();
  ada := t.newcomer('Ada Both', '+237699390001', t.sl());
  bo := t.newcomer('Bo Birthday', '+237699390002', t.sl());
  update public.contacts set marketing_opt_in = true, birth_date = (today - interval '28 years')::date where id in (ada, bo);
  a_ada := t.sl_appt(ada, interval '20 hours');
  insert into public.automation_routines (id, business_id, name, type, template_id, offset_hours, is_active) values (r_rem, t.sl(), 'Reminder 24', 'appointment_reminder', t.slx('e1'), 24, true);
  insert into public.automation_routines (id, business_id, name, type, template_id, send_time, is_active) values (r_bd, t.sl(), 'Birthday', 'birthday', t.slx('e2'), '00:00', true);
  assert (select count(*) from public.routine_targets(r_rem, 50) where appointment_id = a_ada) = 1, 'the machine would remind Ada';
  assert (select count(*) from public.routine_targets(r_bd, 50) where contact_id = ada) = 1, 'and greet her';

  -- What the worker picked a moment ago, before anyone tapped anything.
  select dedupe_key into k_rem from public.routine_targets(r_rem, 50) where appointment_id = a_ada;
  select dedupe_key into k_bd from public.routine_targets(r_bd, 50) where contact_id = ada;
  -- Another message about the same booking says nothing about its reminder.
  assert t.sl_done('confirmation', t.sl_key(a_ada), 'sent') = 'no error';
  assert (select count(*) from public.routine_targets(r_rem, 50) where appointment_id = a_ada) = 1, 'told it is booked: still reminded by the machine';
  -- "Not now" says nothing about the message: the machine goes on.
  assert t.sl_done('reminder', t.sl_key(a_ada), 'skipped') = 'no error' and t.sl_done('birthday', ada::text || ':' || extract(year from today)::integer, 'skipped') = 'no error';
  assert (select count(*) from public.routine_targets(r_rem, 50) where appointment_id = a_ada) = 1 and (select count(*) from public.routine_targets(r_bd, 50) where contact_id = ada) = 1, 'left alone: the machine sends';
  -- Sent by hand: the machine does not send it as well, whichever routine it is (a 2-hour reminder too).
  assert t.sl_done('reminder', t.sl_key(a_ada), 'sent') = 'no error' and t.sl_done('birthday', ada::text || ':' || extract(year from today)::integer, 'sent') = 'no error';
  assert (select count(*) from public.routine_targets(r_rem, 50) where appointment_id = a_ada) = 0, 'reminded by hand: no automatic reminder';
  assert (select count(*) from public.routine_targets(r_bd, 50) where contact_id = ada) = 0, 'greeted by hand: no automatic greeting';
  assert (select count(*) from public.routine_targets(r_bd, 50) where contact_id = bo) = 1, 'Bo is greeted by the machine';
  assert private.dedupe_key_taken(t.sl(), 'reminder:' || gen_random_uuid() || ':' || a_ada || ':' || round(extract(epoch from (select start_time from public.appointments where id = a_ada)))::bigint);
  assert not private.dedupe_key_taken(t.sl(), 'reminder:' || gen_random_uuid() || ':' || a_ada || ':1'), 'another time is another message';
  v_ada := t.sl_visit(ada, interval '2 hours', 'completed', 'Knotless');
  assert t.sl_done('thanks', v_ada::text || ':0', 'sent') = 'no error';
  assert not private.dedupe_key_taken(t.sl(), 'thanks:' || gen_random_uuid() || ':' || v_ada || ':0'), 'only reminders and birthdays';
  -- What the worker had already picked is not sent either: it cannot reserve the message.
  assert public.queue_whatsapp_message(ada, 'Reminder', '{}', k_rem, 'template', t.slx('e1'), null, null, r_rem, a_ada) is null, 'picked before the tap: not sent';
  assert public.queue_whatsapp_message(ada, 'Happy birthday', '{}', k_bd, 'template', t.slx('e2'), null, null, r_bd) is null, 'nor the greeting';
  assert not exists (select 1 from public.messages where dedupe_key in (k_rem, k_bd)), 'and nothing was reserved';
  select dedupe_key into k from public.routine_targets(r_bd, 50) where contact_id = bo;
  assert public.queue_whatsapp_message(bo, 'Happy birthday', '{}', k, 'template', t.slx('e2'), null, null, r_bd) is not null, 'Bo''s is reserved as ever';
  delete from public.messages where dedupe_key = k;
  -- A hand reminder is for the booking as it was confirmed then: called off and taken up again, the machine reminds again.
  update public.send_list_done set done_at = now() - interval '1 hour' where kind = 'reminder';
  update public.appointments set status = 'cancelled' where id = a_ada;
  update public.appointments set status = 'confirmed' where id = a_ada;
  assert (select count(*) from public.routine_targets(r_rem, 50) where appointment_id = a_ada) = 1, 'taken up again: reminded again';
  update public.appointments set confirmed_at = now() - interval '5 days' where id = a_ada;
  assert (select count(*) from public.routine_targets(r_rem, 50) where appointment_id = a_ada) = 0;
  assert not private.dedupe_key_taken(t.b(), 'reminder:' || gen_random_uuid() || ':' || a_ada || ':' || round(extract(epoch from (select start_time from public.appointments where id = a_ada)))::bigint), 'not across businesses';
  -- Moved after the hand reminder: the new time is reminded by the machine again.
  update public.appointments set start_time = now() + interval '21 hours', end_time = now() + interval '22 hours' where id = a_ada;
  assert (select count(*) from public.routine_targets(r_rem, 50) where appointment_id = a_ada) = 1, 'a new time, a new reminder';

  -- The other way round: the machine's message is in the book, and the list does not offer it.
  select dedupe_key into k from public.routine_targets(r_bd, 50) where contact_id = bo;
  perform t.sl_msg(bo, null, k, 'sent');
  assert not (t.sl_names(t.sl_list(), 'birthday') @> array['Bo Birthday']), 'the machine greeted Bo';
  assert (select count(*) from public.routine_targets(r_bd, 50) where contact_id = bo) = 0, 'and does not greet him twice';
end $$;
rollback;

\echo '== L12 a booking that changes after the customer heard about it is news again'
begin;
do $$
declare ada uuid; bo uuid; cy uuid; dee uuid; eve uuid; a_ada uuid; a_bo uuid; a_cy uuid; a_dee uuid; a_eve uuid; t1 timestamptz;
begin
  perform t.as_service();
  ada := t.newcomer('Ada Corrected', '+237699400001', t.sl());
  bo := t.newcomer('Bo Moved Back', '+237699400002', t.sl());
  cy := t.newcomer('Cy Taken Up Again', '+237699400003', t.sl());
  dee := t.newcomer('Dee Slip', '+237699400004', t.sl());
  eve := t.newcomer('Eve Old Reminder', '+237699400005', t.sl());

  -- The time was wrong and is corrected half an hour after the automatic message went out with it.
  a_ada := t.sl_appt(ada, interval '2 days', 'confirmed', interval '1 day', null, interval '1 hour');
  perform t.sl_msg(ada, a_ada, 'appt:booked:' || a_ada, 'sent', interval '5 minutes');
  assert t.sl_names(t.sl_list(), 'confirmation') = '{}', 'told';
  update public.appointments set start_time = start_time - interval '4 hours', end_time = end_time - interval '4 hours' where id = a_ada;
  assert t.sl_names(t.sl_list(), 'confirmation') = array['Ada Corrected'], 'told the old time five minutes ago: the new one is news';
  assert t.sl_done('confirmation', t.sl_key(a_ada), 'sent') = 'no error';

  -- Told for one time, moved, told again, moved back to the first time.
  a_bo := t.sl_appt(bo, interval '4 days', 'confirmed', interval '1 day', null, interval '2 hours');
  t1 := (select start_time from public.appointments where id = a_bo);
  assert t.sl_done('confirmation', t.sl_key(a_bo), 'sent') = 'no error';
  update public.send_list_done set done_at = now() - interval '1 hour' where contact_id = bo;
  update public.appointments set confirmed_at = now() - interval '2 hours' where id = a_bo;
  assert t.sl_names(t.sl_list(), 'confirmation') = '{}', 'handled';
  update public.appointments set start_time = t1 + interval '1 day', end_time = t1 + interval '1 day 1 hour' where id = a_bo;
  assert t.sl_names(t.sl_list(), 'confirmation') = array['Bo Moved Back'], 'moved';
  assert t.sl_done('confirmation', t.sl_key(a_bo), 'sent') = 'no error';
  update public.send_list_done set done_at = now() - interval '1 hour' where contact_id = bo;
  update public.appointments set start_time = t1, end_time = t1 + interval '1 hour' where id = a_bo;
  assert t.sl_names(t.sl_list(), 'confirmation') = array['Bo Moved Back'], 'and back: the customer was last told the other day';
  -- This time it is left alone: that is the answer, the old "sent" does not speak for it.
  assert t.sl_done('confirmation', t.sl_key(a_bo), 'skipped') = 'no error';
  assert (select outcome from public.send_list_done where kind = 'confirmation' and subject_key = t.sl_key(a_bo)) = 'skipped', 'left alone this time';
  assert t.sl_names(t.sl_list(), 'confirmation') = '{}';

  -- Reminded by hand, called off, taken up again.
  a_cy := t.sl_appt(cy, interval '20 hours');
  assert t.sl_done('reminder', t.sl_key(a_cy), 'sent') = 'no error';
  update public.send_list_done set done_at = now() - interval '1 hour' where contact_id = cy;
  update public.appointments set status = 'cancelled' where id = a_cy;
  update public.appointments set status = 'confirmed' where id = a_cy;
  assert t.sl_names(t.sl_list(), 'confirmation') = array['Cy Taken Up Again'], 'it is on again: tell them';
  assert t.sl_done('confirmation', t.sl_key(a_cy), 'skipped') = 'no error';
  assert t.sl_names(t.sl_list(), 'reminder') = array['Cy Taken Up Again'], 'and remind them: the old reminder was for the booking that was called off';

  -- "Completed" tapped by mistake and undone leaves a cancelled visit behind: the booking is still a booking.
  a_dee := t.sl_appt(dee, interval '22 hours');
  insert into public.visits (business_id, contact_id, appointment_id, status, checked_in_at, cancelled_at) values (t.sl(), dee, a_dee, 'cancelled', now() - interval '1 hour', now());
  assert t.sl_names(t.sl_list(), 'reminder') = array['Cy Taken Up Again', 'Dee Slip'], 'a cancelled visit is nobody arriving';
  update public.appointments set confirmed_at = now() - interval '1 hour' where id = a_dee;
  assert t.sl_names(t.sl_list(), 'confirmation') = array['Dee Slip'], 'for the confirmation too';
  -- A note about another message of the same booking is not the confirmation.
  assert t.sl_done('reminder', t.sl_key(a_dee), 'skipped') = 'no error';
  assert t.sl_names(t.sl_list(), 'confirmation') = array['Dee Slip'], 'a reminder left alone does not answer the confirmation';

  -- An automatic reminder for the old time says nothing about the new one; one that was read is one that went.
  a_eve := t.sl_appt(eve, interval '26 hours');
  perform t.sl_msg(eve, a_eve, 'reminder:' || gen_random_uuid() || ':' || a_eve || ':' || round(extract(epoch from (select start_time from public.appointments where id = a_eve)))::bigint, 'read');
  assert not (t.sl_names(t.sl_list(), 'reminder') @> array['Eve Old Reminder']), 'reminded by the machine, and read';
  update public.appointments set start_time = start_time + interval '2 hours', end_time = end_time + interval '2 hours' where id = a_eve;
  update public.appointments set confirmed_at = now() - interval '5 days' where id = a_eve;
  assert t.sl_names(t.sl_list(), 'reminder') @> array['Eve Old Reminder'], 'moved: the reminder for the old time does not count';
end $$;
rollback;

\echo '== L13 the assistant said it is confirmed: that is not said again by hand'
begin;
do $$
declare ada uuid; bo uuid; a_ada uuid; a_bo uuid; conv uuid;
begin
  perform t.as_service();
  ada := t.newcomer('Ada Assistant', '+237699410001', t.sl());
  bo := t.newcomer('Bo By Staff', '+237699410002', t.sl());
  a_ada := t.sl_appt(ada, interval '10 hours', 'confirmed', interval '1 day', null, interval '30 minutes');
  update public.appointments set source = 'whatsapp' where id = a_ada;
  a_bo := t.sl_appt(bo, interval '2 days', 'confirmed', interval '1 day', null, interval '30 minutes');
  assert t.sl_names(t.sl_list(), 'confirmation') = array['Ada Assistant', 'Bo By Staff'], 'nobody has said anything yet';
  insert into public.conversations (business_id, contact_id) values (t.sl(), ada) returning id into conv;
  insert into public.messages (business_id, conversation_id, direction, type, content, status, message_at, created_at, assistant_turn_id, dedupe_key)
  values (t.sl(), conv, 'outbound', 'text', 'It is confirmed', 'failed', now() - interval '29 minutes', now() - interval '29 minutes', gen_random_uuid(), 'assistant:t:1');
  assert t.sl_names(t.sl_list(), 'confirmation') = array['Ada Assistant', 'Bo By Staff'], 'a reply that failed told nobody';
  insert into public.messages (business_id, conversation_id, direction, type, content, status, message_at, created_at, assistant_turn_id, dedupe_key)
  values (t.sl(), conv, 'outbound', 'text', 'It is confirmed', 'sent', now() - interval '29 minutes', now() - interval '29 minutes', gen_random_uuid(), 'assistant:t:2');
  assert t.sl_names(t.sl_list(), 'confirmation') = array['Bo By Staff'], 'the assistant told Ada';
  assert t.sl_names(t.sl_list(), 'reminder') = '{}', 'and half an hour later is too soon for a reminder';
  -- Much later than the confirmation, an assistant reply is about something else.
  update public.appointments set confirmed_at = now() - interval '2 hours' where id = a_ada;
  assert t.sl_names(t.sl_list(), 'confirmation') = array['Ada Assistant', 'Bo By Staff'], 'a reply 90 minutes after the confirmation is not the confirmation';
  -- A booking the team made is theirs to announce, whatever the assistant chats about.
  update public.appointments set confirmed_at = now() - interval '30 minutes', source = 'manual' where id = a_ada;
  assert t.sl_names(t.sl_list(), 'confirmation') = array['Ada Assistant', 'Bo By Staff'], 'only bookings made on WhatsApp';
end $$;
rollback;

\echo 'send list: all passed'
