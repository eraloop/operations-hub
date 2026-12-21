\set ON_ERROR_STOP on
-- What the messages cost (migration 20261221090000). Run after 52_plan_billing.sql (t.as_user, t.as_service, t.u, t.newcomer; owner 0c,
-- staff 0b). Its own business M (UTC). Every block that writes runs in a transaction that is rolled back.
set timezone = 'UTC';

create or replace function t.mc() returns uuid language sql immutable as $$ select 'e7e3c000-0000-4000-8000-0000000000e3'::uuid $$;
create or replace function t.mcx(p text) returns uuid language sql immutable as $$ select ('e7e30000-0000-4000-8000-0000000000' || p)::uuid $$;
-- The start of this month: messages are placed from it, so a test never depends on today's date.
create or replace function t.mc_month() returns timestamptz language sql stable as $$ select date_trunc('month', now()) $$;
-- An outbound message of M to one customer, delivered at a moment, as given.
create or replace function t.mc_msg(p_at timestamptz, p_type text default 'template', p_template uuid default null, p_status text default 'delivered',
  p_campaign uuid default null, p_routine uuid default null, p_billable boolean default null, p_category text default null,
  p_from_phone boolean default false, p_direction text default 'outbound') returns uuid language plpgsql as $$
declare v uuid := gen_random_uuid(); v_conv uuid;
begin
  select id into v_conv from public.conversations where business_id = t.mc() limit 1;
  insert into public.messages (id, business_id, conversation_id, direction, type, content, status, created_at, message_at, delivered_at,
                               template_id, campaign_id, automation_routine_id, billable, pricing_category, from_business_app, wamid)
  values (v, t.mc(), v_conv, p_direction::public.message_direction, p_type::public.message_type, 'Hello',
          p_status::public.message_status, p_at, p_at, case when p_status in ('delivered', 'read') then p_at end,
          p_template, p_campaign, p_routine, p_billable, p_category, p_from_phone, 'wamid.mc.' || v);
  return v;
end $$;
-- The report as one of the team sees it: "kind|source|category|messages|paid|cost" lines, in order.
create or replace function t.mc_report(p_since timestamptz, p_who text default '0c') returns text[] language plpgsql as $$
declare r text[];
begin
  set local role authenticated;
  perform t.as_user(p_who, t.mc());
  select coalesce(array_agg(x.source_kind || '|' || coalesce(right(x.source_id::text, 2), '-') || '|' || x.category || '|' || x.messages || '|' || x.paid || '|' || round(x.cost, 2)), '{}')
    into r from public.message_cost_report(p_since) x;
  reset role;
  return r;
end $$;
grant execute on all functions in schema t to public;

insert into public.businesses (id, name) values (t.mc(), 'Salon Costs');
insert into public.business_members (business_id, user_id, role) values (t.mc(), t.u('0c'), 'owner'), (t.mc(), t.u('0b'), 'staff');
update public.business_settings set timezone = 'UTC', business_name = 'Salon Costs' where business_id = t.mc();
insert into public.whatsapp_templates (id, business_id, meta_template_id, name, language, category, status) values
  (t.mcx('e1'), t.mc(), 'm-mc-1', 'mc_marketing', 'en', 'marketing', 'approved'),
  (t.mcx('e2'), t.mc(), 'm-mc-2', 'mc_utility', 'en', 'utility', 'approved');
insert into public.automation_routines (id, business_id, name, type, template_id, send_time, offset_hours, is_active) values
  (t.mcx('a1'), t.mc(), 'Birthday wishes', 'birthday', t.mcx('e1'), '09:00', null, true),
  (t.mcx('a2'), t.mc(), 'Reminder 24h', 'appointment_reminder', t.mcx('e2'), null, 24, true);
insert into public.campaigns (id, business_id, name, template_id, status) values (t.mcx('c1'), t.mc(), 'December offer', t.mcx('e1'), 'completed');
insert into public.contacts (id, business_id, full_name, phone_e164) values (t.mcx('f1'), t.mc(), 'Ada', '+237699530001');
insert into public.conversations (id, business_id, contact_id) values (t.mcx('b1'), t.mc(), t.mcx('f1'));

\echo '== M0 privileges: the owner and managers ask; the status webhook is the service role''s alone'
do $$
begin
  assert has_function_privilege('authenticated', 'public.message_cost_report(timestamptz)', 'execute')
     and not has_function_privilege('anon', 'public.message_cost_report(timestamptz)', 'execute');
  assert has_function_privilege('service_role', 'public.apply_whatsapp_status(uuid, text, public.message_status, timestamptz, integer, text, text, boolean, text, text)', 'execute')
     and not has_function_privilege('authenticated', 'public.apply_whatsapp_status(uuid, text, public.message_status, timestamptz, integer, text, text, boolean, text, text)', 'execute')
     and not has_function_privilege('anon', 'public.apply_whatsapp_status(uuid, text, public.message_status, timestamptz, integer, text, text, boolean, text, text)', 'execute');
  -- the old one is gone (not left beside the new one)
  assert (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'apply_whatsapp_status') = 1;
  assert not has_function_privilege('authenticated', 'private.whatsapp_price_xaf(text)', 'execute');
end $$;

\echo '== M1 the status webhook keeps what Meta charged; a later status without it keeps it; an unknown message stays unknown'
begin;
do $$
declare m uuid; r public.messages;
begin
  perform t.as_service();
  m := t.mc_msg(t.mc_month() + interval '1 hour', p_status => 'pending', p_template => t.mcx('e1'));
  assert public.apply_whatsapp_status(t.mc(), 'wamid.mc.' || m, 'sent', now(), null, null, null, true, ' Marketing ', 'regular') = m;
  select * into r from public.messages where id = m;
  assert r.status = 'sent' and r.billable and r.pricing_category = 'marketing' and r.pricing_type = 'regular', 'kept, in lower case';
  perform public.apply_whatsapp_status(t.mc(), 'wamid.mc.' || m, 'delivered', now());
  select * into r from public.messages where id = m;
  assert r.status = 'delivered' and r.delivered_at is not null and r.billable and r.pricing_category = 'marketing', 'a status without pricing keeps it';
  perform public.apply_whatsapp_status(t.mc(), 'wamid.mc.' || m, 'read', now(), null, null, null, false, 'utility', 'free_customer_service');
  select * into r from public.messages where id = m;
  assert not r.billable and r.pricing_category = 'utility' and r.pricing_type = 'free_customer_service', 'Meta''s latest word counts';
  assert public.apply_whatsapp_status(t.mc(), 'wamid.unknown', 'sent', now(), null, null, null, true, 'marketing', 'regular') is null;
  -- a category longer than the column allows is cut, not refused
  perform public.apply_whatsapp_status(t.mc(), 'wamid.mc.' || m, 'read', now(), null, null, null, true, repeat('x', 60), repeat('y', 60));
  select * into r from public.messages where id = m;
  assert char_length(r.pricing_category) = 40 and char_length(r.pricing_type) = 40;
end $$;
rollback;

\echo '== M2 delivered messages priced by what Meta said, else by what they were; failed, undelivered, from the phone and incoming ones cost nothing'
begin;
do $$
declare r text[]; m timestamptz := t.mc_month() + interval '2 days';
begin
  perform t.as_service();
  -- the campaign: two delivered offers Meta charged as marketing; one read (still charged); one failed; one only sent
  perform t.mc_msg(m, p_template => t.mcx('e1'), p_campaign => t.mcx('c1'), p_billable => true, p_category => 'marketing');
  perform t.mc_msg(m, p_template => t.mcx('e1'), p_campaign => t.mcx('c1'), p_status => 'read', p_billable => true, p_category => 'marketing');
  perform t.mc_msg(m, p_template => t.mcx('e1'), p_campaign => t.mcx('c1'), p_status => 'failed');
  perform t.mc_msg(m, p_template => t.mcx('e1'), p_campaign => t.mcx('c1'), p_status => 'sent');
  -- the birthday automation: Meta did not say, so the template's own category (marketing)
  perform t.mc_msg(m, p_template => t.mcx('e1'), p_routine => t.mcx('a1'));
  -- the reminder: a utility template, Meta did not say: charged as utility; another Meta said was free (sent while the customer chatted)
  perform t.mc_msg(m, p_template => t.mcx('e2'), p_routine => t.mcx('a2'));
  perform t.mc_msg(m, p_template => t.mcx('e2'), p_routine => t.mcx('a2'), p_billable => false, p_category => 'utility');
  -- a reply typed by the team: a service message, among the month's first 1,000: free
  perform t.mc_msg(m, p_type => 'text');
  -- sent from the phone, and an incoming one: not counted at all
  perform t.mc_msg(m, p_type => 'text', p_from_phone => true);
  perform t.mc_msg(m, p_type => 'text', p_status => 'received', p_direction => 'inbound');
  r := t.mc_report(t.mc_month());
  assert r = array[
    'automation|a1|marketing|1|1|13.79',
    'automation|a2|utility|2|1|2.45',
    'campaign|c1|marketing|2|2|27.58',
    'other|-|service|1|0|0.00'
  ], array_to_string(r, ' / ');
end $$;
rollback;

\echo '== M3 the first 1,000 service messages of a month are free when Meta did not say; the period still counts the month from its start'
begin;
do $$
declare r text[];
begin
  perform t.as_service();
  -- 1,000 replies on the 1st, then 3 more on the 10th: the 3 are charged
  insert into public.messages (business_id, conversation_id, direction, type, content, status, created_at, message_at, delivered_at)
  select t.mc(), t.mcx('b1'), 'outbound', 'text', 'Reply', 'delivered', t.mc_month() + interval '1 hour' + g * interval '1 second',
         t.mc_month() + interval '1 hour', t.mc_month() + interval '1 hour' + g * interval '1 second'
    from generate_series(1, 1000) g;
  perform t.mc_msg(t.mc_month() + interval '9 days', p_type => 'text');
  perform t.mc_msg(t.mc_month() + interval '9 days', p_type => 'text');
  perform t.mc_msg(t.mc_month() + interval '9 days', p_type => 'text', p_billable => false, p_category => 'service');
  -- the whole month: 1,003 replies, 2 charged (the third Meta said was free)
  r := t.mc_report(t.mc_month());
  assert r = array['other|-|service|1003|2|4.90'], array_to_string(r, ' / ');
  -- from the 5th: only the 3 of the 10th are shown, still counted after the month's first 1,000
  r := t.mc_report(t.mc_month() + interval '4 days');
  assert r = array['other|-|service|3|2|4.90'], array_to_string(r, ' / ');
  -- Meta's own word wins over the count: said charged, inside the first 1,000
  update public.messages set billable = true, pricing_category = 'service'
   where business_id = t.mc() and delivered_at = t.mc_month() + interval '1 hour' + interval '1 second';
  r := t.mc_report(t.mc_month());
  assert r = array['other|-|service|1003|3|7.35'], array_to_string(r, ' / ');
end $$;
rollback;

\echo '== M4 a category Meta did not list is priced as marketing; staff and other businesses are refused'
begin;
do $$
declare r text[]; v_refused boolean := false;
begin
  perform t.as_service();
  perform t.mc_msg(t.mc_month() + interval '1 day', p_template => t.mcx('e2'), p_billable => true, p_category => 'something_new');
  r := t.mc_report(t.mc_month());
  assert r = array['other|-|something_new|1|1|13.79'], array_to_string(r, ' / ');
  begin
    perform t.mc_report(t.mc_month(), '0b');
  exception when insufficient_privilege then v_refused := true;
  end;
  assert v_refused, 'staff do not see the costs';
  reset role;
  v_refused := false;
  begin
    set local role authenticated;
    perform t.as_user('0f', t.mc());
    perform * from public.message_cost_report(t.mc_month());
  exception when insufficient_privilege then v_refused := true;
  end;
  reset role;
  assert v_refused, 'another business''s owner is refused';
  v_refused := false;
  begin
    set local role authenticated;
    perform t.as_user('0c', t.mc());
    perform * from public.message_cost_report(null);
  exception when invalid_parameter_value then v_refused := true;
  end;
  reset role;
  assert v_refused, 'a period is needed';
end $$;
rollback;

\echo '== all passed'
