\set ON_ERROR_STOP on
-- Due to come back, and at most one offer a week (migration 20261220100000). Run after 46_shop_orders.sql (t.as_user, t.as_service, t.u,
-- t.team, t.hint_of, t.newcomer; owner 0c, staff 0b, B's owner 0f). Its own business D (UTC), so that nothing an earlier suite left counts.
-- Every block runs in a transaction that is rolled back.
set timezone = 'UTC';

create or replace function t.od() returns uuid language sql immutable as $$ select 'e7d00000-0000-4000-8000-0000000000d7'::uuid $$;
create or replace function t.odx(p text) returns uuid language sql immutable as $$ select ('e7de0000-0000-4000-8000-0000000000' || p)::uuid $$;
-- The list as one of the team sees it.
create or replace function t.od_list(p_who text default '0b') returns jsonb language plpgsql as $$
declare r jsonb;
begin
  set local role authenticated;
  perform t.as_user(p_who, t.od());
  r := public.send_list(30);
  reset role;
  return r;
end $$;
create or replace function t.od_winback(p_who text default '0b') returns jsonb language plpgsql as $$
declare r jsonb;
begin
  set local role authenticated;
  perform t.as_user(p_who, t.od());
  r := public.winback_candidates(50);
  reset role;
  return r;
end $$;
create or replace function t.od_done(p_kind text, p_key text, p_outcome text default 'sent', p_who text default '0b') returns text language sql as $$
  select t.team(p_who, t.od(), format('select public.mark_send_done(%L, %L, %L)', p_kind, p_key, p_outcome))
$$;
create or replace function t.od_names(r jsonb, k text) returns text[] language sql immutable as $$
  select coalesce(array_agg(x.i ->> 'name' order by x.ord), '{}') from jsonb_array_elements(r -> k -> 'items') with ordinality as x(i, ord)
$$;
create or replace function t.od_people(r jsonb) returns text[] language sql immutable as $$
  select coalesce(array_agg(x.i ->> 'name' order by x.ord), '{}') from jsonb_array_elements(r -> 'people') with ordinality as x(i, ord)
$$;
-- A customer of D.
create or replace function t.od_customer(p_name text, p_phone text) returns uuid language sql as $$ select t.newcomer(p_name, p_phone, t.od()) $$;
-- A visit of D that ended this long ago, with a service (from the catalog when p_item is given).
create or replace function t.od_visit(p_contact uuid, p_ago interval, p_service text default 'Braids', p_item uuid default null, p_product text default null) returns uuid language plpgsql as $$
declare v uuid := gen_random_uuid(); v_at timestamptz := now() - p_ago;
begin
  insert into public.visits (id, business_id, contact_id, status, checked_in_at, completed_at)
  values (v, t.od(), p_contact, 'completed', v_at - interval '1 hour', v_at);
  if p_service is not null then
    insert into public.visit_items (business_id, visit_id, catalog_item_id, item_type, item_name, unit_price) values (t.od(), v, p_item, 'service', p_service, 10000);
  end if;
  if p_product is not null then
    insert into public.visit_items (business_id, visit_id, item_type, item_name, unit_price) values (t.od(), v, 'product', p_product, 3000);
  end if;
  return v;
end $$;
-- A message to a customer of D with a template (marketing e2, utility e1), this long ago.
create or replace function t.od_msg(p_contact uuid, p_template uuid, p_status text default 'sent', p_ago interval default '1 day', p_campaign uuid default null, p_key text default null) returns uuid language plpgsql as $$
declare v_conv uuid; v uuid := gen_random_uuid();
begin
  select id into v_conv from public.conversations where business_id = t.od() and contact_id = p_contact limit 1;
  if v_conv is null then
    v_conv := gen_random_uuid();
    insert into public.conversations (id, business_id, contact_id) values (v_conv, t.od(), p_contact);
  end if;
  insert into public.messages (id, business_id, conversation_id, direction, type, content, status, message_at, created_at, template_id, campaign_id, dedupe_key)
  values (v, t.od(), v_conv, 'outbound', 'template', 'An offer', p_status::public.message_status, now() - p_ago, now() - p_ago, p_template, p_campaign, p_key);
  return v;
end $$;
-- What the list keys a due customer with: their id and the day of the visit their rhythm counts from.
create or replace function t.od_key(p_contact uuid) returns text language sql stable as $$
  select i.contact_id::text || ':' || to_char((i.anchor_at at time zone 'UTC')::date, 'YYYYMMDD') from public.customer_insights i where i.contact_id = p_contact
$$;
-- A marketing message at this moment (to test where "a week" begins).
create or replace function t.od_msg_at(p_contact uuid, p_at timestamptz) returns void language plpgsql as $$
begin
  perform t.od_msg(p_contact, t.odx('e2'), 'delivered', now() - p_at);
end $$;
create or replace function t.od_offer(p_contact uuid) returns boolean language sql stable as $$ select private.offer_recently(t.od(), p_contact) $$;
grant execute on all functions in schema t to public;

insert into public.businesses (id, name) values (t.od(), 'Salon D');
insert into public.business_members (business_id, user_id, role) values (t.od(), t.u('0c'), 'owner'), (t.od(), t.u('0b'), 'staff');
update public.business_settings set timezone = 'UTC', customer_language = 'en', business_name = 'Salon D' where business_id = t.od();
insert into public.catalog_categories (id, business_id, name, kind) values (t.odx('c1'), t.od(), 'Hands', 'service');
insert into public.catalog_items (id, business_id, category_id, item_type, name, price_amount, price_display, duration_mins, rebook_days, is_active) values
  (t.odx('a1'), t.od(), t.odx('c1'), 'service', 'Nails', 8000, 'fixed', 60, 14, true);
insert into public.whatsapp_templates (id, business_id, meta_template_id, name, language, category, status) values
  (t.odx('e1'), t.od(), 'm-od-1', 'od_utility', 'en', 'utility', 'approved'),
  (t.odx('e2'), t.od(), 'm-od-2', 'od_marketing', 'en', 'marketing', 'approved');
insert into public.automation_routines (id, business_id, name, type, template_id, send_time, is_active)
values (t.odx('b1'), t.od(), 'Birthdays', 'birthday', t.odx('e2'), '09:00', true);

\echo '== D0 privileges: the team marks a win-back as written; nobody reads or writes the held offers but the server'
do $$
begin
  assert has_function_privilege('authenticated', 'public.mark_winback_sent(uuid)', 'execute')
     and not has_function_privilege('anon', 'public.mark_winback_sent(uuid)', 'execute')
     and not has_function_privilege('authenticated', 'private.offer_recently(uuid, uuid, uuid, text)', 'execute')
     and not has_table_privilege('authenticated', 'public.offer_holds', 'select')
     and not has_table_privilege('authenticated', 'public.offer_holds', 'insert')
     and not has_table_privilege('anon', 'public.offer_holds', 'select')
     and has_table_privilege('service_role', 'public.offer_holds', 'select');
  assert (select relrowsecurity from pg_class where oid = 'public.offer_holds'::regclass), 'row level security is on';
end $$;

\echo '== D1 due to come back: past their usual time and not yet at risk, not here in the last 7 days, nothing booked; the longest waiting first'
begin;
do $$
declare r jsonb; ada uuid; bo uuid; cy uuid; dee uuid; eve uuid; fay uuid; gus uuid; res uuid; uma uuid; key_ada text;
begin
  perform t.as_service();
  ada := t.od_customer('Ada Due', '+237699470001');
  bo := t.od_customer('Bo Not Yet', '+237699470002');
  cy := t.od_customer('Cy Too Long', '+237699470003');
  dee := t.od_customer('Dee Booked', '+237699470004');
  eve := t.od_customer('Eve Stopped', '+237699470005');
  fay := t.od_customer('Fay Nails', '+237699470006');
  gus := t.od_customer('Gus No Number', '+237699470007');
  res := t.od_customer('Res Reseller', '+237699470008');
  perform t.od_visit(ada, interval '45 days', 'Braids', null, 'Edge control');
  perform t.od_visit(bo, interval '20 days');
  perform t.od_visit(cy, interval '70 days');
  perform t.od_visit(dee, interval '45 days');
  insert into public.appointments (business_id, contact_id, service_name, start_time, end_time, status)
  values (t.od(), dee, 'Braids', now() + interval '5 days', now() + interval '5 days 1 hour', 'confirmed');
  perform t.od_visit(eve, interval '45 days');
  update public.contacts set marketing_stopped_at = now() - interval '1 day' where id = eve;
  -- Nails come back after 14 days (the catalog's re-book cycle): 16 days is due.
  perform t.od_visit(fay, interval '16 days', 'Nails', t.odx('a1'));
  perform t.od_visit(gus, interval '45 days');
  update public.contacts set phone_e164 = null, whatsapp_user_id = 'wa-od-no-phone' where id = gus;
  perform t.od_visit(res, interval '45 days');
  update public.contacts set is_reseller = true where id = res;
  -- Uma's braids were 45 days ago, but she bought a product three days ago: she was just here.
  uma := t.od_customer('Uma Just Here', '+237699470009');
  perform t.od_visit(uma, interval '45 days');
  perform t.od_visit(uma, interval '3 days', null, null, 'Edge control');

  assert (select gap_basis from public.customer_insights where contact_id = fay) = 'catalog', 'Fay''s rhythm is the catalog''s';
  assert (select usual_gap_days from public.customer_insights where contact_id = ada) = 42, 'Ada''s is the usual six weeks';

  r := t.od_list();
  assert t.od_names(r, 'due') = array['Ada Due', 'Fay Nails'], 'the longest waiting first: ' || t.od_names(r, 'due')::text;
  assert (r #>> '{due,total}') = '2';
  assert r #>> '{due,items,0,services}' = 'Braids' and r #>> '{due,items,0,products}' = 'Edge control', 'what Ada had: ' || (r -> 'due' -> 'items' -> 0)::text;
  assert (r #>> '{due,items,0,weeks}')::integer = 6 and (r #>> '{due,items,0,usual_days}')::integer = 42;
  assert r #>> '{due,items,0,last_on}' = to_char((now() - interval '45 days')::date, 'YYYY-MM-DD');
  assert r #>> '{due,items,0,phone}' = '+237699470001' and r #>> '{due,items,0,contact_id}' = ada::text;
  key_ada := t.od_key(ada);
  assert r #>> '{due,items,0,key}' = key_ada, 'the key names the customer and the day they were expected back';
  assert key_ada = ada::text || ':' || to_char((now() - interval '45 days')::date, 'YYYYMMDD'), 'the day of the braids';

  -- Another day is not on the list; the right one is, once; it does not come back, and it counts as an offer.
  assert t.od_done('due', ada::text || ':' || to_char(now()::date + 30, 'YYYYMMDD')) = 'P0002:', 'another day';
  assert t.od_done('due', bo::text || ':' || to_char(now()::date, 'YYYYMMDD')) = 'P0002:', 'Bo is not due';
  assert not t.od_offer(ada);
  assert t.od_done('due', key_ada) = 'no error';
  assert t.od_done('due', key_ada) = 'no error', 'twice is fine';
  assert t.od_names(t.od_list(), 'due') = array['Fay Nails'];
  assert t.od_offer(ada), 'a due message sent is an offer';
  -- "Not now" is not an offer.
  assert t.od_done('due', t.od_key(fay), 'skipped') = 'no error';
  assert t.od_names(t.od_list(), 'due') = '{}'::text[];
  assert not t.od_offer(fay), 'left for now: not an offer';
  -- Her usual time is worked out again (the re-book cycle changed): she was handled for this visit, and stays so.
  update public.catalog_items set rebook_days = 15 where id = t.odx('a1');
  perform private.refresh_contact_insight(fay);
  assert (select usual_gap_days from public.customer_insights where contact_id = fay) = 15, 'the new cycle';
  assert t.od_names(t.od_list(), 'due') = '{}'::text[], 'handled for this visit, whatever the day she is expected';

  -- Another business cannot mark it.
  assert t.team('0f', t.b(), format('select public.mark_send_done(%L, %L, %L)', 'due', t.od_key(bo), 'sent')) = 'P0002:';
end $$;
rollback;

\echo '== D2 a new visit or a booking moves the day: they leave the list, and come back due on the new day'
begin;
do $$
declare ada uuid; key_before text;
begin
  perform t.as_service();
  ada := t.od_customer('Ada Due', '+237699470011');
  perform t.od_visit(ada, interval '45 days');
  key_before := t.od_key(ada);
  assert t.od_names(t.od_list(), 'due') = array['Ada Due'];
  perform t.od_visit(ada, interval '2 days');
  assert t.od_names(t.od_list(), 'due') = '{}'::text[], 'she came again';
  assert t.od_done('due', key_before) = 'P0002:', 'the old day is gone';
end $$;
rollback;

\echo '== D3 at most one offer a week: Birthdays, Due and Win back wait 7 days after a marketing message or an offer sent from Today'
begin;
do $$
declare hal uuid; ivy uuid; jo uuid; kim uuid; lee uuid; today date := now()::date; r jsonb;
begin
  perform t.as_service();
  -- Hal: birthday today and due.
  hal := t.od_customer('Hal Both', '+237699470021');
  update public.contacts set birth_date = (today - interval '28 years')::date where id = hal;
  perform t.od_visit(hal, interval '45 days');
  -- Ivy: due a day after Hal, with messages of every sort.
  ivy := t.od_customer('Ivy Messaged', '+237699470022');
  perform t.od_visit(ivy, interval '44 days');
  -- Kim: away 90 days (Win back) and birthday today. Lee: away 95 days.
  kim := t.od_customer('Kim Away', '+237699470023');
  update public.contacts set birth_date = (today - interval '28 years')::date where id = kim;
  perform t.od_visit(kim, interval '90 days');
  lee := t.od_customer('Lee Away', '+237699470024');
  perform t.od_visit(lee, interval '95 days');

  r := t.od_list();
  assert t.od_names(r, 'birthday') = array['Hal Both', 'Kim Away'], t.od_names(r, 'birthday')::text;
  assert t.od_names(r, 'due') = array['Hal Both', 'Ivy Messaged'], t.od_names(r, 'due')::text;
  assert t.od_people(t.od_winback()) = array['Kim Away', 'Lee Away'], t.od_people(t.od_winback())::text;

  -- The birthday message sent by hand: Hal leaves Due too.
  assert t.od_done('birthday', hal::text || ':' || extract(year from today)::integer) = 'no error';
  assert t.od_names(t.od_list(), 'due') = array['Ivy Messaged'], 'an offer this week';
  -- Kim's birthday sent: she leaves Win back.
  assert t.od_done('birthday', kim::text || ':' || extract(year from today)::integer) = 'no error';
  assert t.od_people(t.od_winback()) = array['Lee Away'];

  -- Not offers: a utility message, a failed marketing message, a marketing message eight days ago.
  perform t.od_msg(ivy, t.odx('e1'), 'sent', interval '1 day');
  perform t.od_msg(ivy, t.odx('e2'), 'failed', interval '1 day');
  perform t.od_msg(ivy, t.odx('e2'), 'delivered', interval '8 days');
  assert t.od_names(t.od_list(), 'due') = array['Ivy Messaged'], 'none of those is an offer this week';
  -- A marketing message six days ago is.
  perform t.od_msg(ivy, t.odx('e2'), 'read', interval '6 days');
  assert t.od_names(t.od_list(), 'due') = '{}'::text[];
end $$;
rollback;

\echo '== D3b "a week" is in the business''s days: an offer seven days ago, at any minute, does not hold today; six days ago, at midnight, does'
begin;
do $$
declare wk uuid; six uuid; val uuid; appt uuid; v_conv uuid;
begin
  perform t.as_service();
  wk := t.od_customer('Weekly', '+237699470061');
  perform t.od_msg_at(wk, date_trunc('day', now()) - interval '7 days' + interval '23 hours 59 minutes');
  assert not t.od_offer(wk), 'last Monday at any minute: this Monday is a new week';
  six := t.od_customer('Six Days', '+237699470062');
  perform t.od_msg_at(six, date_trunc('day', now()) - interval '6 days');
  assert t.od_offer(six), 'six days ago, just after midnight';
  -- A message about a booking is no offer, whatever its template's category.
  val := t.od_customer('Val Reminded', '+237699470063');
  appt := gen_random_uuid();
  insert into public.appointments (id, business_id, contact_id, service_name, start_time, end_time, status)
  values (appt, t.od(), val, 'Braids', now() + interval '1 day', now() + interval '1 day 1 hour', 'confirmed');
  v_conv := gen_random_uuid();
  insert into public.conversations (id, business_id, contact_id) values (v_conv, t.od(), val);
  insert into public.messages (business_id, conversation_id, direction, type, content, status, template_id, appointment_id)
  values (t.od(), v_conv, 'outbound', 'template', 'Reminder', 'sent', t.odx('e2'), appt);
  assert not t.od_offer(val), 'a reminder, though Meta calls its template marketing';
end $$;
rollback;

\echo '== D4 Win back: Message on WhatsApp is an offer, Not now is not; both keep the customer off the list for 30 days'
begin;
do $$
declare mo uuid; ned uuid;
begin
  perform t.as_service();
  mo := t.od_customer('Mo Written', '+237699470031');
  perform t.od_visit(mo, interval '90 days');
  ned := t.od_customer('Ned Left', '+237699470032');
  perform t.od_visit(ned, interval '90 days');
  assert t.team('0b', t.od(), format('select public.mark_winback_sent(%L)', mo)) = 'no error';
  assert t.team('0b', t.od(), format('select public.mark_winback(%L)', ned)) = 'no error';
  assert t.od_people(t.od_winback()) = '{}'::text[], 'both handled';
  assert (select sent_at is not null and nudged_by = t.u('0b') from public.winback_nudges where contact_id = mo), 'written';
  assert (select sent_at is null from public.winback_nudges where contact_id = ned), 'left';
  assert t.od_offer(mo) and not t.od_offer(ned);
  -- Not now after writing keeps the writing.
  assert t.team('0b', t.od(), format('select public.mark_winback(%L)', mo)) = 'no error';
  assert t.od_offer(mo);
  -- Another business's customer.
  assert t.team('0f', t.b(), format('select public.mark_winback_sent(%L)', mo)) = 'P0002:';
end $$;
rollback;

\echo '== D5 automations: an offer within a week of the last one is held, and the routine does not pick it again; other messages go'
begin;
do $$
declare ola uuid; pat uuid; first_id uuid; v uuid;
begin
  perform t.as_service();
  ola := t.od_customer('Ola Offered', '+237699470041');
  pat := t.od_customer('Pat Fresh', '+237699470042');
  perform t.od_msg(ola, t.odx('e2'), 'delivered', interval '2 days');
  set local role service_role;

  -- Ola had an offer two days ago: the routine's marketing message is held.
  v := public.queue_whatsapp_message(ola, 'Happy birthday', '{}'::jsonb, 'birthday:r1:' || ola || ':2026', 'template', t.odx('e2'), null, null, t.odx('b1'));
  assert v is null, 'held';
  reset role;
  assert (select count(*) from public.offer_holds where contact_id = ola and routine_id = t.odx('b1') and dedupe_key = 'birthday:r1:' || ola || ':2026') = 1;
  assert private.dedupe_key_taken(t.od(), 'birthday:r1:' || ola || ':2026'), 'not picked again';
  assert (select count(*) from public.messages where dedupe_key = 'birthday:r1:' || ola || ':2026') = 0, 'nothing in the chat';
  set local role service_role;
  -- Held again: nothing doubles.
  assert public.queue_whatsapp_message(ola, 'Happy birthday', '{}'::jsonb, 'birthday:r1:' || ola || ':2026', 'template', t.odx('e2'), null, null, t.odx('b1')) is null;
  -- A utility message to Ola goes.
  assert public.queue_whatsapp_message(ola, 'Your receipt', '{}'::jsonb, 'receipt:od:1', 'template', t.odx('e1')) is not null, 'not an offer';
  -- A reminder of her booking goes too, though its template is marketing.
  reset role;
  insert into public.appointments (id, business_id, contact_id, service_name, start_time, end_time, status)
  values (t.odx('f1'), t.od(), ola, 'Braids', now() + interval '1 day', now() + interval '1 day 1 hour', 'confirmed');
  set local role service_role;
  assert public.queue_whatsapp_message(ola, 'See you tomorrow', '{}'::jsonb, 'reminder:b1:' || t.odx('f1') || ':1', 'template', t.odx('e2'), null, null, t.odx('b1'), t.odx('f1')) is not null,
    'a message about her booking is never held';
  -- Pat had none: the first offer goes; a second one the same week is held (the first is on its way).
  first_id := public.queue_whatsapp_message(pat, 'An offer', '{}'::jsonb, 'smart:od:pat:1', 'template', t.odx('e2'), null, null, t.odx('b1'));
  assert first_id is not null, 'the first offer of the week';
  assert public.queue_whatsapp_message(pat, 'Another', '{}'::jsonb, 'smart:od:pat:2', 'template', t.odx('e2'), null, null, t.odx('b1')) is null, 'the second waits';
  reset role;
  assert (select count(*) from public.offer_holds where contact_id = ola) = 1 and (select count(*) from public.offer_holds where contact_id = pat) = 1;
  -- When the first one failed, it was no offer: another may go.
  update public.messages set status = 'failed' where id = first_id;
  set local role service_role;
  assert public.queue_whatsapp_message(pat, 'Again', '{}'::jsonb, 'smart:od:pat:3', 'template', t.odx('e2'), null, null, t.odx('b1')) is not null;
  reset role;
end $$;
rollback;

\echo '== D5b long rhythms: a customer who buys every three months is due, and Win back leaves them to that list'
begin;
do $$
declare wes uuid; xan uuid;
begin
  perform t.as_service();
  -- Wes buys only products: his usual time is three months. 95 days on, he is due (not yet at risk: 135 days).
  wes := t.od_customer('Wes Products', '+237699470071');
  perform t.od_visit(wes, interval '95 days', null, null, 'Scalp oil');
  -- Xan's braids were 95 days ago: past one and a half times six weeks, at risk: Win back.
  xan := t.od_customer('Xan Away', '+237699470072');
  perform t.od_visit(xan, interval '95 days');
  assert (select usual_gap_days from public.customer_insights where contact_id = wes) = 90;
  assert t.od_names(t.od_list(), 'due') = array['Wes Products'], t.od_names(t.od_list(), 'due')::text;
  assert t.od_list() #>> '{due,items,0,products}' = 'Scalp oil' and t.od_list() #> '{due,items,0,services}' = 'null'::jsonb;
  assert t.od_people(t.od_winback()) = array['Xan Away'], 'Wes is on Due, not also on Win back: ' || t.od_people(t.od_winback())::text;
  -- Left for now: not back on Due for this purchase, nor on Win back for 30 days.
  assert t.od_done('due', t.od_key(wes), 'skipped') = 'no error';
  assert t.od_names(t.od_list(), 'due') = '{}'::text[];
  assert t.od_people(t.od_winback()) = array['Xan Away'];
end $$;
rollback;

\echo '== D6 campaigns: a marketing campaign skips who had an offer this week, with the reason; its own message does not count'
begin;
do $$
declare quin uuid; rae uuid; sid uuid; tom uuid; c_offer uuid := gen_random_uuid(); c_note uuid := gen_random_uuid(); claimed uuid[];
begin
  perform t.as_service();
  quin := t.od_customer('Quin Offered', '+237699470051');
  rae := t.od_customer('Rae Fresh', '+237699470052');
  sid := t.od_customer('Sid Opted Out', '+237699470053');
  tom := t.od_customer('Tom Own', '+237699470054');
  update public.contacts set marketing_opt_in = true where id in (quin, rae, tom);
  perform t.od_msg(quin, t.odx('e2'), 'delivered', interval '3 days');
  insert into public.campaigns (id, business_id, name, template_id, status) values
    (c_offer, t.od(), 'Weekend offer', t.odx('e2'), 'sending'),
    (c_note, t.od(), 'Opening hours', t.odx('e1'), 'sending');
  insert into public.campaign_recipients (business_id, campaign_id, contact_id) values
    (t.od(), c_offer, quin), (t.od(), c_offer, rae), (t.od(), c_offer, sid), (t.od(), c_offer, tom),
    (t.od(), c_note, quin);
  -- Tom's only recent offer is this campaign's own message (an earlier try): it does not hold him.
  perform t.od_msg(tom, t.odx('e2'), 'pending', interval '1 minute', c_offer);

  set local role service_role;
  select array_agg(x.contact_id order by x.contact_id) into claimed from public.claim_campaign_recipients(c_offer, 25) x;
  reset role;
  assert claimed = (select array_agg(id order by id) from unnest(array[rae, tom]) id), 'Rae and Tom: ' || claimed::text;
  assert (select status = 'skipped' and error_message = 'Had an offer in the last 7 days (at most one a week)'
            from public.campaign_recipients where campaign_id = c_offer and contact_id = quin), 'Quin is skipped, and why';
  assert (select status = 'skipped' and error_message = 'Contact opted out before sending'
            from public.campaign_recipients where campaign_id = c_offer and contact_id = sid), 'opting out comes first';
  assert (select attempts from public.campaign_recipients where campaign_id = c_offer and contact_id = quin) = 0, 'no try used';

  -- A campaign that is not marketing goes to Quin.
  set local role service_role;
  select array_agg(x.contact_id) into claimed from public.claim_campaign_recipients(c_note, 25) x;
  reset role;
  assert claimed = array[quin], 'not an offer';
end $$;
rollback;

\echo '== all passed'
