\set ON_ERROR_STOP on
-- Money brought back (migration 20261220120000). Run after 48_customer_origins.sql (t.as_user, t.as_service, t.u, t.hint_of,
-- t.newcomer; owner 0c, staff 0b, B's owner 0f). Its own business K (UTC). Every block runs in a transaction that is rolled back.
set timezone = 'UTC';

create or replace function t.bk() returns uuid language sql immutable as $$ select 'e7d00000-0000-4000-8000-0000000000d9'::uuid $$;
create or replace function t.bkx(p text) returns uuid language sql immutable as $$ select ('e7da0000-0000-4000-8000-0000000000' || p)::uuid $$;
-- The report as one of the team sees it: "kind|label|sent|customers|visits|revenue" lines, in order.
create or replace function t.bk_report(p_who text default '0c', p_days integer default 30) returns text[] language plpgsql as $$
declare r text[];
begin
  set local role authenticated;
  perform t.as_user(p_who, t.bk());
  select coalesce(array_agg(x.source_kind || '|' || x.label || '|' || x.sent || '|' || x.customers || '|' || x.visits || '|' || coalesce(x.revenue::text, '-')), '{}')
    into r from public.brought_back_report(now() - make_interval(days => p_days)) x;
  reset role;
  return r;
end $$;
-- A visit of K completed this long ago: paid (p_paid), or its lines less a discount.
create or replace function t.bk_visit(p_contact uuid, p_ago interval, p_paid integer default null, p_line integer default null, p_discount integer default 0, p_appt uuid default null)
returns uuid language plpgsql as $$
declare v uuid := gen_random_uuid();
begin
  insert into public.visits (id, business_id, contact_id, status, checked_in_at, completed_at, amount_paid, discount_amount, appointment_id)
  values (v, t.bk(), p_contact, 'completed', now() - p_ago - interval '1 hour', now() - p_ago, p_paid, p_discount, p_appt);
  if p_line is not null then
    insert into public.visit_items (business_id, visit_id, item_type, item_name, unit_price) values (t.bk(), v, 'service', 'Braids', p_line);
  end if;
  return v;
end $$;
-- An automation's message to a customer, this long ago.
create or replace function t.bk_auto(p_contact uuid, p_routine uuid, p_ago interval, p_status text default 'delivered') returns void language plpgsql as $$
declare v_conv uuid;
begin
  select id into v_conv from public.conversations where business_id = t.bk() and contact_id = p_contact limit 1;
  if v_conv is null then
    v_conv := gen_random_uuid();
    insert into public.conversations (id, business_id, contact_id) values (v_conv, t.bk(), p_contact);
  end if;
  insert into public.messages (business_id, conversation_id, direction, type, content, status, created_at, message_at, template_id, automation_routine_id)
  values (t.bk(), v_conv, 'outbound', 'template', 'Automatic', p_status::public.message_status, now() - p_ago, now() - p_ago, t.bkx('e1'), p_routine);
end $$;
-- A message the team sent (or left) from the Today screen.
create or replace function t.bk_today(p_contact uuid, p_kind text, p_ago interval, p_outcome text default 'sent') returns void language sql as $$
  insert into public.send_list_done (business_id, contact_id, kind, subject_key, outcome, done_at)
  values (t.bk(), p_contact, p_kind, p_contact::text || ':' || (floor(random() * 1000000))::bigint, p_outcome, now() - p_ago)
$$;
grant execute on all functions in schema t to public;

insert into public.businesses (id, name) values (t.bk(), 'Salon K');
insert into public.business_members (business_id, user_id, role) values (t.bk(), t.u('0c'), 'owner'), (t.bk(), t.u('0b'), 'staff');
update public.business_settings set timezone = 'UTC', business_name = 'Salon K' where business_id = t.bk();
insert into public.whatsapp_templates (id, business_id, meta_template_id, name, language, category, status) values
  (t.bkx('e1'), t.bk(), 'm-bk-1', 'bk_marketing', 'en', 'marketing', 'approved');
insert into public.automation_routines (id, business_id, name, type, template_id, send_time, offset_hours, is_active) values
  (t.bkx('a1'), t.bk(), 'Birthday wishes', 'birthday', t.bkx('e1'), '09:00', null, true),
  (t.bkx('a2'), t.bk(), 'Reminder 24h', 'appointment_reminder', t.bkx('e1'), null, 24, true);
insert into public.campaigns (id, business_id, name, template_id, status) values (t.bkx('c1'), t.bk(), 'December offer', t.bkx('e1'), 'completed');

\echo '== K0 privileges: the team asks; anonymous visitors do not'
do $$
begin
  assert has_function_privilege('authenticated', 'public.brought_back_report(timestamptz)', 'execute')
     and not has_function_privilege('anon', 'public.brought_back_report(timestamptz)', 'execute');
end $$;

\echo '== K1 each visit to the latest message within 14 days before it, not one booked before; what the visits came to; money for managers'
begin;
do $$
declare ada uuid; bo uuid; cy uuid; dee uuid; eve uuid; fay uuid; gil uuid; appt uuid := gen_random_uuid(); r text[];
begin
  perform t.as_service();
  ada := t.newcomer('Ada Campaign', '+237699490001', t.bk());
  bo := t.newcomer('Bo Due', '+237699490002', t.bk());
  cy := t.newcomer('Cy Too Late', '+237699490003', t.bk());
  dee := t.newcomer('Dee Booked Before', '+237699490004', t.bk());
  eve := t.newcomer('Eve Automation', '+237699490005', t.bk());
  fay := t.newcomer('Fay Birthday', '+237699490006', t.bk());
  gil := t.newcomer('Gil Failed', '+237699490007', t.bk());
  insert into public.campaign_recipients (business_id, campaign_id, contact_id, status, sent_at) values
    (t.bk(), t.bkx('c1'), ada, 'read', now() - interval '10 days'),
    (t.bk(), t.bkx('c1'), bo, 'delivered', now() - interval '10 days'),
    (t.bk(), t.bkx('c1'), cy, 'sent', now() - interval '20 days'),
    (t.bk(), t.bkx('c1'), gil, 'failed', now() - interval '5 days');
  -- Ada: the campaign, then a paid visit.
  perform t.bk_visit(ada, interval '5 days', 10000);
  -- Bo: the campaign, then a due message from Today, then a visit (its line less the discount): the due message brought him.
  perform t.bk_today(bo, 'due', interval '7 days');
  perform t.bk_visit(bo, interval '3 days', null, 8000, 1000);
  -- Cy: 18 days after the campaign: too late to count.
  perform t.bk_visit(cy, interval '2 days', 4000);
  -- Dee: Win back, but the visit was booked before it.
  insert into public.winback_nudges (contact_id, business_id, nudged_at, sent_at) values (dee, t.bk(), now() - interval '6 days', now() - interval '6 days');
  insert into public.appointments (id, business_id, contact_id, service_name, start_time, end_time, status, created_at)
  values (appt, t.bk(), dee, 'Braids', now() - interval '1 day 1 hour', now() - interval '1 day', 'confirmed', now() - interval '8 days');
  perform t.bk_visit(dee, interval '1 day', 9000, null, 0, appt);
  -- Eve: the birthday automation, then a reminder (no nudge), then a visit.
  perform t.bk_auto(eve, t.bkx('a1'), interval '4 days');
  perform t.bk_auto(eve, t.bkx('a2'), interval '3 days');
  perform t.bk_visit(eve, interval '2 days', 5000);
  -- Fay: a birthday message from Today, then two visits; one left for now earlier is no message.
  perform t.bk_today(fay, 'birthday', interval '10 days', 'skipped');
  perform t.bk_today(fay, 'birthday', interval '3 days');
  perform t.bk_visit(fay, interval '2 days', 3000);
  perform t.bk_visit(fay, interval '1 day', 3000);
  -- Gil: a failed automation message is no message either.
  perform t.bk_auto(gil, t.bkx('a1'), interval '3 days', 'failed');
  perform t.bk_visit(gil, interval '1 day', 7000);

  r := t.bk_report();
  assert r = array[
    'campaign|December offer|3|1|1|10000',
    'today|due|1|1|1|7000',
    'today|birthday|1|1|2|6000',
    'automation|Birthday wishes|1|1|1|5000',
    'winback|winback|1|0|0|0'
  ], r::text;
  -- Staff: the same counts, no money.
  assert t.bk_report('0b') = array[
    'campaign|December offer|3|1|1|-',
    'today|due|1|1|1|-',
    'today|birthday|1|1|2|-',
    'automation|Birthday wishes|1|1|1|-',
    'winback|winback|1|0|0|-'
  ], t.bk_report('0b')::text;
  -- A shorter period: only what was sent in it (the campaign went 10 days ago).
  assert t.bk_report('0c', 5) = array['today|birthday|1|1|2|6000', 'automation|Birthday wishes|1|1|1|5000'], t.bk_report('0c', 5)::text;
  -- Another business sees none of it; a period is needed.
  set local role authenticated;
  perform t.as_user('0f', t.b());
  assert (select count(*) from public.brought_back_report(now() - interval '30 days')) = 0;
  reset role;
  assert t.team('0c', t.bk(), 'select count(*) from public.brought_back_report(null)') = '22023:';
end $$;
rollback;

\echo '== all passed'
