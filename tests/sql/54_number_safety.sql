\set ON_ERROR_STOP on
-- Keeping the WhatsApp number safe (migration 20261221100000). Run after 53_message_costs.sql (t.as_user, t.as_service, t.u; owner 0c).
-- Its own business N. The other suites send at any hour (tests/sql/shim.sql sets hub.sending_hours to 'always' for the database);
-- this one sets it back for its own session, and puts N in a time zone where it is night, or day, right now. Every block that writes
-- runs in a transaction that is rolled back.
set timezone = 'UTC';
set hub.sending_hours = '';

create or replace function t.ns() returns uuid language sql immutable as $$ select 'e7e4c000-0000-4000-8000-0000000000e4'::uuid $$;
create or replace function t.nsx(p text) returns uuid language sql immutable as $$ select ('e7e40000-0000-4000-8000-0000000000' || p)::uuid $$;
-- A time zone where it is p_hour o'clock now (and the minutes of now).
create or replace function t.ns_zone(p_hour integer) returns text language plpgsql stable as $$
declare v_off integer := ((p_hour - extract(hour from now() at time zone 'UTC')::integer) % 24 + 24) % 24;
begin
  if v_off > 14 then v_off := v_off - 24; end if;
  return case when v_off = 0 then 'UTC' when v_off > 0 then 'Etc/GMT-' || v_off else 'Etc/GMT+' || -v_off end;
end $$;
create or replace function t.ns_at(p_hour integer) returns void language sql as $$
  update public.business_settings set timezone = t.ns_zone(p_hour) where business_id = t.ns();
$$;
-- What Meta says about N's number, as the server.
create or replace function t.ns_health(p_quality text, p_status text default 'CONNECTED', p_limit text default 'TIER_250', p_number text default 'pn-ns-1')
returns jsonb language plpgsql as $$
declare r jsonb;
begin
  perform t.as_service();
  set local role service_role;
  r := public.record_number_health(t.ns(), p_number, p_quality, p_status, p_limit);
  reset role;
  return r;
end $$;
-- The contacts a campaign hands out now, as the server.
create or replace function t.ns_claim(p_campaign uuid) returns integer language plpgsql as $$
declare n integer;
begin
  set local role service_role;
  select count(*) into n from public.claim_campaign_recipients(p_campaign, 25);
  reset role;
  return n;
end $$;
-- N's automations due now, by name.
create or replace function t.ns_due() returns text[] language plpgsql as $$
declare r text[];
begin
  set local role service_role;
  select coalesce(array_agg(x.name order by x.name), '{}') into r from public.due_routines(500) x where x.business_id = t.ns();
  reset role;
  return r;
end $$;
grant execute on all functions in schema t to public;

insert into public.businesses (id, name) values (t.ns(), 'Salon Safety');
insert into public.business_members (business_id, user_id, role) values (t.ns(), t.u('0c'), 'owner');
update public.business_settings set timezone = 'UTC', business_name = 'Salon Safety', whatsapp_phone_number_id = 'pn-ns-1' where business_id = t.ns();
insert into public.whatsapp_templates (id, business_id, meta_template_id, name, language, category, status) values
  (t.nsx('e1'), t.ns(), 'm-ns-1', 'ns_offer', 'en', 'marketing', 'approved'),
  (t.nsx('e2'), t.ns(), 'm-ns-2', 'ns_update', 'en', 'utility', 'approved');
insert into public.contacts (id, business_id, full_name, phone_e164, marketing_opt_in) values
  (t.nsx('f1'), t.ns(), 'Ada', '+237699540001', true),
  (t.nsx('f2'), t.ns(), 'Ben', '+237699540002', true);

\echo '== N0 privileges: the server records, lists and asks; nobody else'
do $$
begin
  assert has_function_privilege('service_role', 'public.record_number_health(uuid, text, text, text, text)', 'execute')
     and not has_function_privilege('authenticated', 'public.record_number_health(uuid, text, text, text, text)', 'execute')
     and not has_function_privilege('anon', 'public.record_number_health(uuid, text, text, text, text)', 'execute');
  assert has_function_privilege('service_role', 'public.numbers_to_check(integer)', 'execute')
     and not has_function_privilege('authenticated', 'public.numbers_to_check(integer)', 'execute');
  assert has_function_privilege('service_role', 'public.offers_wait(uuid)', 'execute')
     and not has_function_privilege('authenticated', 'public.offers_wait(uuid)', 'execute');
  -- (the queue's functions run as the server: it may use the helpers; the team may not)
  assert has_function_privilege('service_role', 'private.sending_hours_open(uuid, timestamptz)', 'execute')
     and has_function_privilege('service_role', 'private.whatsapp_at_risk(uuid)', 'execute')
     and has_function_privilege('service_role', 'private.daytime(time)', 'execute')
     and not has_function_privilege('authenticated', 'private.whatsapp_at_risk(uuid)', 'execute')
     and not has_function_privilege('authenticated', 'private.sending_hours_open(uuid, timestamptz)', 'execute');
  -- (the team cannot write the rating themselves)
  assert not has_column_privilege('authenticated', 'public.business_settings', 'whatsapp_at_risk_since', 'update')
     and not has_column_privilege('authenticated', 'public.business_settings', 'whatsapp_quality', 'update');
  assert exists (select 1 from cron.job where jobname = 'hub-number-health' and command like '%/api/jobs/number-health%');
end $$;

\echo '== N1 the sending hours: 08:00 to 20:00 where the business is; a daily time moved into them'
begin;
do $$
begin
  assert not private.sending_hours_open(t.ns(), '2026-12-21 07:59+00');
  assert private.sending_hours_open(t.ns(), '2026-12-21 08:00+00');
  assert private.sending_hours_open(t.ns(), '2026-12-21 19:59+00');
  assert not private.sending_hours_open(t.ns(), '2026-12-21 20:00+00');
  update public.business_settings set timezone = 'Africa/Douala' where business_id = t.ns();
  assert private.sending_hours_open(t.ns(), '2026-12-21 07:30+00'), '08:30 in Douala';
  assert not private.sending_hours_open(t.ns(), '2026-12-21 19:30+00'), '20:30 in Douala';
  -- (a business with no settings row counts in UTC)
  assert not private.sending_hours_open(gen_random_uuid(), '2026-12-21 03:00+00');

  assert private.daytime('06:00') = '08:00' and private.daytime('21:00') = '19:30' and private.daytime('10:15') = '10:15';
  assert private.daytime('08:00') = '08:00' and private.daytime('19:30') = '19:30' and private.daytime(null) is null;

  -- The switch the other suites use: any hour.
  set local hub.sending_hours = 'always';
  assert private.sending_hours_open(t.ns(), '2026-12-21 03:00+00');
  assert private.daytime('06:00') = '06:00';
end $$;
rollback;

\echo '== N2 the rating: kept for the number connected; RED, flagged or restricted is at risk, from the first reading that says so'
begin;
do $$
declare r jsonb; s public.business_settings; since timestamptz;
begin
  -- Only the server.
  perform t.as_user('0c', t.ns());
  begin
    perform public.record_number_health(t.ns(), 'pn-ns-1', 'RED', 'CONNECTED', null);
    assert false, 'the owner cannot record a rating';
  exception when insufficient_privilege then null;
  end;

  r := t.ns_health('GREEN');
  assert r = '{"recorded": true, "at_risk": false, "changed": false}'::jsonb, r::text;
  select * into s from public.business_settings where business_id = t.ns();
  assert s.whatsapp_quality = 'GREEN' and s.whatsapp_number_status = 'CONNECTED' and s.whatsapp_messaging_limit = 'TIER_250'
     and s.whatsapp_quality_number = 'pn-ns-1' and s.whatsapp_quality_checked_at is not null and s.whatsapp_at_risk_since is null;
  assert not private.whatsapp_at_risk(t.ns());

  r := t.ns_health(' red ', 'connected', null);
  assert r = '{"recorded": true, "at_risk": true, "changed": true}'::jsonb, r::text;
  select * into s from public.business_settings where business_id = t.ns();
  assert s.whatsapp_quality = 'RED' and s.whatsapp_number_status = 'CONNECTED', 'kept in capitals';
  assert s.whatsapp_messaging_limit = 'TIER_250', 'a reading without the limit keeps the one known for this number';
  assert s.whatsapp_at_risk_since is not null and private.whatsapp_at_risk(t.ns());
  since := s.whatsapp_at_risk_since;

  -- Still red an hour later: not a change, and "since" stays the first reading's.
  update public.business_settings set whatsapp_at_risk_since = since - interval '1 hour' where business_id = t.ns();
  r := t.ns_health('RED');
  assert r ->> 'changed' = 'false' and (r ->> 'at_risk')::boolean;
  assert (select whatsapp_at_risk_since from public.business_settings where business_id = t.ns()) = since - interval '1 hour';

  -- Yellow: a warning, not at risk; recovered.
  r := t.ns_health('yellow');
  assert r = '{"recorded": true, "at_risk": false, "changed": true}'::jsonb, r::text;
  assert (select whatsapp_at_risk_since is null and whatsapp_quality = 'YELLOW' from public.business_settings where business_id = t.ns());

  -- Flagged or restricted, whatever the colour.
  assert (t.ns_health('GREEN', 'FLAGGED') ->> 'at_risk')::boolean;
  assert (t.ns_health('UNKNOWN', 'RESTRICTED') ->> 'at_risk')::boolean;
  assert not (t.ns_health(null, null, null) ->> 'at_risk')::boolean, 'nothing known: not at risk';

  -- A reading of a number that is not the one connected changes nothing.
  perform t.ns_health('RED');
  r := t.ns_health('GREEN', p_number => 'pn-old');
  assert r = '{"recorded": false}'::jsonb, r::text;
  assert private.whatsapp_at_risk(t.ns()), 'still the red reading of pn-ns-1';

  -- Another number connected: the earlier number's reading counts for nothing, and its limit is not carried over.
  update public.business_settings set whatsapp_phone_number_id = 'pn-ns-2' where business_id = t.ns();
  assert not private.whatsapp_at_risk(t.ns());
  r := t.ns_health('GREEN', 'CONNECTED', null, 'pn-ns-2');
  assert (r ->> 'recorded')::boolean;
  assert (select whatsapp_messaging_limit is null and whatsapp_quality_number = 'pn-ns-2' from public.business_settings where business_id = t.ns());
end $$;
rollback;

\echo '== N3 the numbers to ask about: not asked within 50 minutes, or asked about another number'
begin;
do $$
declare listed boolean;
begin
  perform t.as_service();
  set local role service_role;
  select exists (select 1 from public.numbers_to_check(500) x where x.business_id = t.ns() and x.phone_number_id = 'pn-ns-1') into listed;
  reset role;
  assert listed, 'never asked';

  perform t.ns_health('GREEN');
  set local role service_role;
  select exists (select 1 from public.numbers_to_check(500) x where x.business_id = t.ns()) into listed;
  reset role;
  assert not listed, 'just asked';

  update public.business_settings set whatsapp_quality_checked_at = now() - interval '2 hours' where business_id = t.ns();
  set local role service_role;
  select exists (select 1 from public.numbers_to_check(500) x where x.business_id = t.ns()) into listed;
  reset role;
  assert listed, 'asked two hours ago';

  update public.business_settings set whatsapp_quality_checked_at = now(), whatsapp_phone_number_id = 'pn-ns-2' where business_id = t.ns();
  set local role service_role;
  select exists (select 1 from public.numbers_to_check(500) x where x.business_id = t.ns() and x.phone_number_id = 'pn-ns-2') into listed;
  reset role;
  assert listed, 'a new number';

  update public.businesses set status = 'suspended' where id = t.ns();
  set local role service_role;
  select exists (select 1 from public.numbers_to_check(500) x where x.business_id = t.ns()) into listed;
  reset role;
  assert not listed, 'a suspended business';

  perform t.as_user('0c', t.ns());
  begin
    perform public.numbers_to_check(5);
    assert false, 'the owner cannot list numbers';
  exception when insufficient_privilege then null;
  end;
end $$;
rollback;

\echo '== N4 campaigns: nothing at night (the rest waits for 08:00); an offer waits while the number is at risk, a notice goes'
begin;
do $$
declare offer uuid := gen_random_uuid(); notice uuid := gen_random_uuid();
begin
  perform t.as_service();
  insert into public.campaigns (id, business_id, name, template_id, status) values
    (offer, t.ns(), 'Weekend offer', t.nsx('e1'), 'sending'),
    (notice, t.ns(), 'New opening hours', t.nsx('e2'), 'sending');
  insert into public.campaign_recipients (business_id, campaign_id, contact_id) values
    (t.ns(), offer, t.nsx('f1')), (t.ns(), offer, t.nsx('f2')), (t.ns(), notice, t.nsx('f1'));

  perform t.ns_at(2);
  assert t.ns_claim(offer) = 0 and t.ns_claim(notice) = 0, 'nothing at 02:00';
  assert (select count(*) from public.campaign_recipients where campaign_id in (offer, notice) and status = 'pending') = 3, 'all still waiting';
  -- (the campaign is not finished: someone is left)
  set local role service_role;
  perform public.finish_campaigns();
  reset role;
  assert (select status from public.campaigns where id = offer) = 'sending';

  -- Midday, but the number is red: the offer waits, the notice goes.
  perform t.ns_at(12);
  perform t.ns_health('RED');
  assert t.ns_claim(offer) = 0, 'the offer waits while at risk';
  assert t.ns_claim(notice) = 1, 'the notice goes';
  assert (select count(*) from public.campaign_recipients where campaign_id = offer and status = 'pending') = 2;

  -- Recovered: the offer goes.
  perform t.ns_health('GREEN');
  assert t.ns_claim(offer) = 2;
end $$;
rollback;

\echo '== N5 automations: at night only a booking''s reminder; a daily time is moved into the day; an offer waits while at risk'
begin;
do $$
begin
  perform t.as_service();
  insert into public.automation_routines (id, business_id, name, type, template_id, send_time, offset_hours, is_active) values
    (t.nsx('a1'), t.ns(), 'Birthday early', 'birthday', t.nsx('e1'), '06:00', null, true),
    (t.nsx('a2'), t.ns(), 'Birthday late', 'birthday', t.nsx('e1'), '21:00', null, true),
    (t.nsx('a3'), t.ns(), 'Birthday note', 'birthday', t.nsx('e2'), '06:00', null, true),
    (t.nsx('a4'), t.ns(), 'Reminder', 'appointment_reminder', t.nsx('e2'), null, 24, true);
  -- (the reminder has a message waiting for more than a day: it is due whatever the hour)
  insert into public.conversations (id, business_id, contact_id) values (t.nsx('b1'), t.ns(), t.nsx('f1'));
  insert into public.messages (business_id, conversation_id, direction, type, content, status, created_at, automation_routine_id)
  values (t.ns(), t.nsx('b1'), 'outbound', 'template', 'See you', 'pending', now() - interval '25 hours', t.nsx('a4'));

  perform t.ns_at(2);
  assert t.ns_due() = array['Reminder'], 'at 02:00: ' || t.ns_due()::text;

  perform t.ns_at(12);
  assert t.ns_due() = array['Birthday early', 'Birthday note', 'Reminder'], 'at 12:00 (21:00 is moved to 19:30, still later): ' || t.ns_due()::text;

  perform t.ns_health('RED');
  assert t.ns_due() = array['Birthday note', 'Reminder'], 'at risk, the offers wait: ' || t.ns_due()::text;
end $$;
rollback;

\echo '== N5b the daily time itself: before 08:00 is 08:00, after 19:30 is 19:30'
begin;
do $$
declare r public.automation_routines;
begin
  insert into public.automation_routines (id, business_id, name, type, template_id, send_time, offset_hours, is_active, winback_config)
  values (t.nsx('a5'), t.ns(), 'Early win back', 'inactivity_winback', t.nsx('e1'), '05:00', null, true, '{"schedule": "rolling_daily"}'),
         (t.nsx('a6'), t.ns(), 'Late birthday', 'birthday', t.nsx('e1'), '21:00', null, true, '{}');
  -- 07:xx: a 05:00 automation waits for 08:00.
  select * into r from public.automation_routines where id = t.nsx('a5');
  assert not private.winback_routine_is_due(r, t.ns_zone(7)), 'win back at 07:xx';
  update public.automation_routines set type = 'birthday' where id = t.nsx('a5');
  select * into r from public.automation_routines where id = t.nsx('a5');
  assert not private.daily_routine_is_due(r, t.ns_zone(7)), 'birthday at 07:xx';
  assert private.daily_routine_is_due(r, t.ns_zone(9)), 'birthday at 09:xx';
  -- 20:xx: a 21:00 automation went at 19:30.
  select * into r from public.automation_routines where id = t.nsx('a6');
  assert private.daily_routine_is_due(r, t.ns_zone(20)), 'a 21:00 birthday is due at 20:xx';
  update public.automation_routines set type = 'inactivity_winback', winback_config = '{"schedule": "rolling_daily"}' where id = t.nsx('a6');
  select * into r from public.automation_routines where id = t.nsx('a6');
  assert private.winback_routine_is_due(r, t.ns_zone(20)), 'a 21:00 win back is due at 20:xx';
end $$;
rollback;

\echo '== N6 offers_wait (for the wanted alerts): why, and until when'
begin;
do $$
declare w record;
begin
  perform t.as_service();
  perform t.ns_at(12);
  select * into w from public.offers_wait(t.ns());
  assert not w.waits and w.reason is null and w.until is null, 'midday, healthy';

  perform t.ns_at(2);
  select * into w from public.offers_wait(t.ns());
  assert w.waits and w.reason like 'Night%' and w.until > now() and w.until <= now() + interval '6 hours', 'until 08:00: ' || w.until::text;
  assert extract(hour from w.until at time zone t.ns_zone(2)) = 8 and extract(minute from w.until at time zone t.ns_zone(2)) = 0;

  perform t.ns_health('RED');
  select * into w from public.offers_wait(t.ns());
  assert w.waits and w.reason like '%at risk%' and w.until = now() + interval '1 hour', 'at risk comes first';

  perform t.as_user('0c', t.ns());
  begin
    perform public.offers_wait(t.ns());
    assert false, 'the owner cannot ask';
  exception when insufficient_privilege then null;
  end;
end $$;
rollback;

\echo '== N7 a monthly win back that could not go on its day (the number at risk) goes later, once, up to a week late'
do $$
begin
  assert private.winback_run_date('day_1', '2026-12-21') = '2026-12-01';
  assert private.winback_run_date('day_28', '2026-12-21') = '2026-11-28';
  assert private.winback_run_date('day_28', '2026-12-28') = '2026-12-28';
  assert private.winback_run_date('day_28', '2026-03-01') = '2026-02-28';
  assert private.winback_run_date('last_day', '2026-12-21') = '2026-11-30';
  assert private.winback_run_date('last_day', '2026-12-31') = '2026-12-31';
  assert private.winback_run_date('last_day', '2028-03-01') = '2028-02-29';
  assert private.winback_run_date(null, '2026-01-05') = '2025-12-31';
end $$;
begin;
set local hub.sending_hours = 'always';
do $$
declare r public.automation_routines; d text; rd date; today date := (now() at time zone 'UTC')::date;
begin
  insert into public.automation_routines (id, business_id, name, type, template_id, send_time, offset_hours, is_active, winback_config)
  values (t.nsx('a7'), t.ns(), 'Monthly win back', 'inactivity_winback', t.nsx('e1'), '00:00', null, true, '{}');
  foreach d in array array['day_1', 'day_28', 'last_day'] loop
    rd := private.winback_run_date(d, today);
    select * into r from public.automation_routines where id = t.nsx('a7');
    r.winback_config := jsonb_build_object('schedule', 'end_of_month', 'run_day', d);
    r.created_at := rd - 40;
    r.last_run_at := rd - 20;
    assert private.winback_routine_is_due(r, 'UTC') = (today - rd <= 7), d || ': its day was ' || rd;
    r.last_run_at := rd;
    assert not private.winback_routine_is_due(r, 'UTC'), d || ': it went on its day';
    r.last_run_at := null;
    r.created_at := rd + 1;
    assert not private.winback_routine_is_due(r, 'UTC'), d || ': made after its day';
    r.created_at := rd;
    assert private.winback_routine_is_due(r, 'UTC') = (today - rd <= 7), d || ': made on its day';
  end loop;
end $$;
rollback;

reset hub.sending_hours;
\echo '== all passed'
