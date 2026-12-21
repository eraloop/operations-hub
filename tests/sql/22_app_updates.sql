\set ON_ERROR_STOP on
-- Offers and news in the customer's app (migration 20261214140000). Run after 21_customer_push.sql (t.as_user, t.as_service, t.hint_of,
-- t.h, t.ada/t.bo/t.cy, t.psess, t.psub, t.pend; business A: owner 0c, staff 0b, customers Ada and Bo; B: owner 0f, customer Cy).
-- Every block runs in a transaction that is rolled back.
set timezone = 'UTC';

-- A phone that agreed to offers (the customer's own switch).
create or replace function t.poffers(p_endpoint text, p_on boolean default true) returns void language sql as $$
  update public.push_subscriptions set offers = p_on, offers_at = case when p_on then now() end, offers_wording = case when p_on then 'I agree' end where endpoint = p_endpoint
$$;
-- The owner sends an update to the app (as the signed-in owner of A, for a moment).
create or replace function t.qapp(p_body text, p_at timestamptz default null, p_who text default '0c', p_business uuid default null) returns jsonb language plpgsql as $$
declare r jsonb;
begin
  set local role authenticated;
  perform t.as_user(p_who, coalesce(p_business, t.a()));
  r := public.queue_app_update(p_body, null, null, null, p_at);
  reset role;
  return r;
end $$;
grant execute on all functions in schema t to public;

\echo '== Z0 privileges: the team asks and sends; the server keeps the customer''s switch and shows the news'
do $$
begin
  assert has_function_privilege('authenticated', 'public.queue_app_update(text, text, uuid, uuid, timestamptz)', 'execute')
     and has_function_privilege('authenticated', 'public.app_update_check(timestamptz)', 'execute')
     and not has_function_privilege('anon', 'public.queue_app_update(text, text, uuid, uuid, timestamptz)', 'execute')
     and not has_function_privilege('anon', 'public.app_update_check(timestamptz)', 'execute');
  assert has_function_privilege('service_role', 'public.set_push_offers(uuid, bytea, text, boolean, text)', 'execute')
     and has_function_privilege('service_role', 'public.customer_news(uuid)', 'execute')
     and not has_function_privilege('authenticated', 'public.set_push_offers(uuid, bytea, text, boolean, text)', 'execute')
     and not has_function_privilege('authenticated', 'public.customer_news(uuid)', 'execute')
     and not has_function_privilege('anon', 'public.customer_news(uuid)', 'execute')
     and not has_function_privilege('authenticated', 'private.app_update_plan(uuid, timestamptz)', 'execute');
  -- The team cannot mark an update as meant for the app by writing it themselves.
  assert not has_column_privilege('authenticated', 'public.community_updates', 'to_app', 'insert')
     and not has_column_privilege('authenticated', 'public.community_updates', 'app_send_at', 'insert')
     and not has_column_privilege('authenticated', 'public.community_updates', 'app_recipients', 'insert');
end $$;

\echo '== Z1 hours: from 08:00 to 20:00 where the business is; night waits for the morning'
begin;
do $$
begin
  assert private.app_update_window(t.a(), timestamptz '2026-12-20 06:00+00') = timestamptz '2026-12-20 08:00+00', 'before 08:00: the same morning';
  assert private.app_update_window(t.a(), timestamptz '2026-12-20 08:00+00') = timestamptz '2026-12-20 08:00+00', '08:00 is in';
  assert private.app_update_window(t.a(), timestamptz '2026-12-20 19:59+00') = timestamptz '2026-12-20 19:59+00', 'until 20:00';
  assert private.app_update_window(t.a(), timestamptz '2026-12-20 20:00+00') = timestamptz '2026-12-21 08:00+00', '20:00 is out: tomorrow morning';
  assert private.app_update_window(t.a(), timestamptz '2026-12-20 23:59+00') = timestamptz '2026-12-21 08:00+00';
  update public.business_settings set timezone = 'Africa/Douala' where business_id = t.a();
  assert private.app_update_window(t.a(), timestamptz '2026-12-20 06:30+00') = timestamptz '2026-12-20 07:00+00', '07:30 in Douala: 08:00 there';
  assert private.app_update_window(t.a(), timestamptz '2026-12-20 19:30+00') = timestamptz '2026-12-21 07:00+00', '20:30 in Douala: tomorrow 08:00 there';
  assert private.app_update_window(t.a(), timestamptz '2026-12-20 12:00+00') = timestamptz '2026-12-20 12:00+00';
  update public.business_settings set timezone = 'Pacific/Kiritimati' where business_id = t.a();
  assert (private.app_update_window(t.a(), timestamptz '2026-12-20 12:00+00') at time zone 'Pacific/Kiritimati')::time between time '08:00' and time '20:00', 'in any time zone';
end $$;
rollback;

\echo '== Z2 asking first: who would be told, and why not'
begin;
do $$
declare s jsonb;
begin
  perform t.as_service();
  perform t.psess(t.a(), t.ada(), 'ada1');
  perform t.psess(t.a(), t.ada(), 'ada2');
  perform t.psess(t.a(), t.bo(), 'bo1');
  perform t.psub(t.a(), 'ada1', 1);
  perform t.psub(t.a(), 'ada2', 2);
  perform t.psub(t.a(), 'bo1', 3);
  perform t.poffers(t.pend(1));
  perform t.poffers(t.pend(2));
  set local role authenticated;
  perform t.as_user('0b', t.a());
  s := public.app_update_check(timestamptz '2026-12-20 10:00+00');
  reset role;
  assert s ->> 'recipients' = '1', 'one customer (two phones, one person): ' || s::text;
  assert s ->> 'reason' is null and (s ->> 'send_at')::timestamptz = timestamptz '2026-12-20 10:00+00' and s ->> 'month_count' = '0', s::text;
  update public.business_settings set customer_app_enabled = false where business_id = t.a();
  set local role authenticated;
  perform t.as_user('0b', t.a());
  assert public.app_update_check() ->> 'reason' = 'app_off', 'sign-in off: nobody can be reached';
  reset role;
end $$;
rollback;

\echo '== Z3 sending: written, and one message for each phone with offers on, at the time allowed, for twelve hours'
begin;
do $$
declare r jsonb; upd uuid; c record; n int;
begin
  perform t.as_service();
  perform t.psess(t.a(), t.ada(), 'ada1');
  perform t.psess(t.a(), t.bo(), 'bo1');
  perform t.psess(t.b(), t.cy(), 'cy1');
  perform t.psub(t.a(), 'ada1', 1);
  perform t.psub(t.a(), 'bo1', 2);
  perform t.psub(t.b(), 'cy1', 3);
  perform t.poffers(t.pend(1));
  perform t.poffers(t.pend(3));
  -- Bo has not switched offers on.
  r := t.qapp(E'  Half price on braids\n\n   this Friday only  ', timestamptz '2026-12-20 22:15+00');
  upd := (r ->> 'id')::uuid;
  assert (r ->> 'send_at')::timestamptz = timestamptz '2026-12-21 08:00+00', 'written at night: sent in the morning: ' || r::text;
  assert r ->> 'recipients' = '1' and r ->> 'phones' = '1', r::text;
  assert (select to_app and app_send_at = timestamptz '2026-12-21 08:00+00' and app_recipients = 1 and body = 'Half price on braids' || E'\n\n   this Friday only' from public.community_updates where community_updates.id = upd), 'written trimmed, for the app, with when and how many';
  assert (select count(*) from public.push_outbox where kind = 'offer') = 1, 'only the phone that agreed: ' || (select count(*) from public.push_outbox where kind = 'offer');
  assert (select o.payload ->> 'update_id' = upd::text and o.payload ->> 'text' = 'Half price on braids this Friday only' and o.send_after = timestamptz '2026-12-21 08:00+00' and o.expires_at = timestamptz '2026-12-21 20:00+00' and o.business_id = t.a() and o.dedupe_key = 'update:' || upd
            from public.push_outbox o), 'the words flattened, for twelve hours from the morning, in A only';
  -- It goes when it is due, not before. (Moved to an hour from now: the morning above is a fixed date, already past on 2026-12-21.)
  update public.push_outbox set send_after = now() + interval '1 hour', expires_at = now() + interval '13 hours';
  assert (select count(*) from public.claim_push_batch(10)) = 0, 'not yet';
  update public.push_outbox set send_after = now() - interval '1 minute', expires_at = now() + interval '1 hour';
  select * into c from public.claim_push_batch(10);
  assert c.kind = 'offer' and c.endpoint = t.pend(1) and c.payload ->> 'text' = 'Half price on braids this Friday only', 'it goes to the phone that agreed';
end $$;
rollback;

\echo '== Z4 the limits: one a day and four a month for a business, counted where it is; two at once cannot both take the day'
begin;
do $$
declare r jsonb; i int;
begin
  perform t.as_service();
  update public.business_settings set customer_app_enabled = true where business_id = t.a();
  r := t.qapp('First', timestamptz '2026-12-03 10:00+00');
  assert t.hint_of(format('select t.qapp(%L, %L)', 'Second the same day', timestamptz '2026-12-03 15:00+00')) = '23514:day_taken', 'a second on the same day';
  assert t.hint_of(format('select t.qapp(%L, %L)', 'Second at night, the same day', timestamptz '2026-12-03 02:00+00')) = '23514:day_taken', 'a night one that waits for that morning is that day''s';
  perform t.qapp('Another day', timestamptz '2026-12-04 10:00+00');
  perform t.qapp('A third', timestamptz '2026-12-10 10:00+00');
  perform t.qapp('A fourth', timestamptz '2026-12-11 10:00+00');
  assert t.hint_of(format('select t.qapp(%L, %L)', 'A fifth', timestamptz '2026-12-18 10:00+00')) = '23514:month_full', 'four in the month';
  perform t.qapp('Next month is free', timestamptz '2027-01-05 10:00+00');
  assert (select count(*) from public.community_updates where to_app) = 5;
  assert (select count(*) from public.community_updates where body in ('Second the same day', 'Second at night, the same day', 'A fifth')) = 0, 'what was refused was not written';
  assert (select count(*) from public.push_outbox) = 0, 'and no one has offers on: no message';

  -- The month is the business's own: where it is fourteen hours ahead of UTC, noon UTC on December 31st is already January 1st.
  update public.business_settings set timezone = 'Pacific/Kiritimati' where business_id = t.a();
  delete from public.community_updates;
  insert into public.community_updates (business_id, body, to_app, app_send_at, app_recipients) values
    (t.a(), 'J2', true, timestamptz '2027-01-02 00:00+00', 0), (t.a(), 'J3', true, timestamptz '2027-01-03 00:00+00', 0),
    (t.a(), 'J4', true, timestamptz '2027-01-04 00:00+00', 0), (t.a(), 'J5', true, timestamptz '2027-01-05 00:00+00', 0);
  assert t.hint_of(format('select t.qapp(%L, %L)', 'January there', timestamptz '2026-12-31 20:00+00')) = '23514:month_full', 'it is January there: four already';
  perform t.qapp('Still December there', timestamptz '2026-12-31 05:00+00');
end $$;
rollback;

\echo '== Z5 who may send, and when the app is off'
begin;
do $$
begin
  perform t.as_service();
  update public.business_settings set customer_app_enabled = true where business_id = t.a() or business_id = t.b();
  assert t.hint_of(format('select t.qapp(%L, null, %L, %L)', 'From another business', '0f', t.a())) = '42501:', 'another business''s owner';
  assert t.hint_of(format('select t.qapp(%L, null, %L, %L)', 'From staff', '0b', t.a())) = 'no error', 'the team writes updates, not only the owner';
  assert (select to_app from public.community_updates where body = 'From staff');
  update public.business_settings set customer_app_enabled = false where business_id = t.a();
  assert t.hint_of(format('select t.qapp(%L, %L)', 'Too early', now() + interval '3 days')) = '23514:app_off', 'sign-in off: it cannot go';
  assert not exists (select 1 from public.community_updates where body in ('From another business', 'Too early')), 'a refusal writes nothing';
  set local role anon;
  assert t.hint_of(format('select public.queue_app_update(%L, null, null, null, null)', 'Hello')) like '42501:%', 'not signed in';
  reset role;
end $$;
rollback;

\echo '== Z6 an update deleted before it goes does not go'
begin;
do $$
declare a jsonb; b jsonb;
begin
  perform t.as_service();
  perform t.psess(t.a(), t.ada(), 'ada1');
  perform t.psub(t.a(), 'ada1', 1);
  perform t.poffers(t.pend(1));
  a := t.qapp('To delete', timestamptz '2026-12-03 10:00+00');
  b := t.qapp('To keep', timestamptz '2026-12-04 10:00+00');
  assert (select count(*) from public.push_outbox where kind = 'offer') = 2;
  delete from public.community_updates where id = (a ->> 'id')::uuid;
  assert (select count(*) from public.push_outbox where kind = 'offer') = 1 and (select payload ->> 'update_id' from public.push_outbox where kind = 'offer') = b ->> 'id', 'only the deleted one''s message went';
  -- One already sent stays in the books.
  update public.push_outbox set status = 'sent', done_at = now();
  delete from public.community_updates where id = (b ->> 'id')::uuid;
  assert (select count(*) from public.push_outbox where kind = 'offer') = 1, 'a message that went is a record, not a plan';
end $$;
rollback;

\echo '== Z7 the customer''s switch: per phone, their own, with the day and the words; off removes what waited'
begin;
do $$
declare ok boolean;
begin
  perform t.as_service();
  perform t.psess(t.a(), t.ada(), 'ada1');
  perform t.psess(t.a(), t.bo(), 'bo1');
  perform t.psub(t.a(), 'ada1', 1);
  perform t.psub(t.a(), 'ada1', 2);
  perform t.psub(t.a(), 'bo1', 3);
  assert t.hint_of(format('select public.set_push_offers(%L, t.h(%L), %L, true, null)', t.a(), 'ada1', t.pend(1))) = '22023:', 'agreeing needs the words';
  assert t.hint_of(format('select public.set_push_offers(%L, t.h(%L), %L, true, %L)', t.a(), 'ada1', t.pend(1), '   ')) = '22023:';
  assert public.set_push_offers(t.a(), t.h('ada1'), t.pend(1), true, '  I agree to offers from Salon A  ');
  assert (select offers and offers_at is not null and offers_wording = 'I agree to offers from Salon A' from public.push_subscriptions where endpoint = t.pend(1)), 'the day and the words, trimmed';
  assert (select not offers and offers_at is null and offers_wording is null from public.push_subscriptions where endpoint = t.pend(2)), 'her other phone is its own';
  assert not public.set_push_offers(t.a(), t.h('bo1'), t.pend(1), true, 'x'), 'Bo cannot answer for Ada''s phone';
  assert not public.set_push_offers(t.a(), t.h('nobody'), t.pend(1), false, null), 'nor can no one';
  assert not public.set_push_offers(t.a(), t.h('ada1'), t.pend(9), true, 'x'), 'a phone that is not there';
  assert (select offers from public.push_subscriptions where endpoint = t.pend(1)), 'still hers';

  perform t.qapp('Offer', timestamptz '2026-12-03 10:00+00');
  assert (select count(*) from public.push_outbox where kind = 'offer') = 1;
  assert public.set_push_offers(t.a(), t.h('ada1'), t.pend(1), false, null);
  assert (select not offers and offers_at is null and offers_wording is null from public.push_subscriptions where endpoint = t.pend(1)), 'off clears the record';
  assert (select count(*) from public.push_outbox where kind = 'offer') = 0, 'and what waited for that phone';
end $$;
rollback;

\echo '== Z8 STOP, however it comes: every phone''s offers go off, and what waited; not the reminders, not anyone else'
begin;
do $$
declare r jsonb;
begin
  perform t.as_service();
  update public.contacts set marketing_opt_in = true where id = t.ada();
  perform t.psess(t.a(), t.ada(), 'ada1');
  perform t.psess(t.a(), t.ada(), 'ada2');
  perform t.psess(t.a(), t.bo(), 'bo1');
  perform t.psub(t.a(), 'ada1', 1);
  perform t.psub(t.a(), 'ada2', 2);
  perform t.psub(t.a(), 'bo1', 3);
  perform t.poffers(t.pend(1));
  perform t.poffers(t.pend(2));
  perform t.poffers(t.pend(3));
  r := t.qapp('Offer', timestamptz '2026-12-03 10:00+00');
  assert (select count(*) from public.push_outbox where kind = 'offer') = 3;
  -- Ada sends STOP on WhatsApp (she had agreed to WhatsApp marketing).
  insert into public.messages (business_id, conversation_id, direction, type, content, status)
  values (t.a(), 'd1000000-0000-4000-8000-000000000001', 'inbound', 'text', 'Stop!', 'received');
  assert not (select marketing_opt_in from public.contacts where id = t.ada()), 'STOP did its work';
  assert (select count(*) from public.push_subscriptions where contact_id = t.ada() and offers) = 0 and (select count(*) from public.push_subscriptions where contact_id = t.ada() and (offers_at is not null or offers_wording is not null)) = 0, 'all her phones, and the record';
  assert (select count(*) from public.push_outbox where kind = 'offer') = 1 and (select count(*) from public.push_subscriptions where contact_id = t.bo() and offers) = 1, 'Bo keeps his';
  assert (select count(*) from public.push_subscriptions where contact_id = t.ada() and reminders) = 2, 'her reminders and rewards go on: they are not marketing';

  -- Bo never agreed to WhatsApp marketing, but did agree to offers in the app: his STOP counts all the same.
  assert not (select marketing_opt_in from public.contacts where id = t.bo());
  insert into public.messages (business_id, conversation_id, direction, type, content, status)
  values (t.a(), 'd1000000-0000-4000-8000-000000000002', 'inbound', 'text', 'STOP', 'received');
  assert (select count(*) from public.push_subscriptions where offers) = 0 and (select count(*) from public.push_outbox where kind = 'offer') = 0, 'a stop from someone who never opted in to WhatsApp marketing';

  -- The stop Meta itself reports (a customer who stopped marketing inside WhatsApp).
  perform public.set_push_offers(t.a(), t.h('bo1'), t.pend(3), true, 'I agree');
  perform private.stop_marketing(t.bo(), now() + interval '1 minute');
  assert not (select offers from public.push_subscriptions where endpoint = t.pend(3)), 'Meta''s own stop';
  -- ... but an old stop, delivered late, does not undo what they agreed to since.
  perform public.set_push_offers(t.a(), t.h('bo1'), t.pend(3), true, 'I agree again');
  perform t.qapp('A later one', timestamptz '2026-12-05 10:00+00');
  assert (select count(*) from public.push_outbox where kind = 'offer') = 1, 'what is queued for his phone';
  perform private.stop_marketing(t.bo(), now() - interval '1 day');
  assert (select offers from public.push_subscriptions where endpoint = t.pend(3)), 'a stop older than the agreement';
  assert (select count(*) from public.push_outbox where kind = 'offer') = 1, 'and what waits for him stays';

  -- The team turning consent off by hand.
  update public.contacts set marketing_opt_in = true where id = t.bo();
  update public.contacts set marketing_opt_in = false where id = t.bo();
  assert not (select offers from public.push_subscriptions where endpoint = t.pend(3)), 'consent off by hand';

  -- She switches them on again herself later: that is her word again. A change of her name leaves it alone.
  perform public.set_push_offers(t.a(), t.h('ada1'), t.pend(1), true, 'I agree again');
  update public.contacts set full_name = 'Ada L.' where id = t.ada();
  assert (select offers from public.push_subscriptions where endpoint = t.pend(1));
end $$;
rollback;

\echo '== Z9 the news in the app: sent ones only, the latest three, not older than 60 days, only this business''s'
begin;
do $$
declare n jsonb; i int;
begin
  perform t.as_service();
  update public.business_settings set customer_app_enabled = true where business_id in (t.a(), t.b());
  insert into public.community_updates (business_id, body, to_app, app_send_at, app_recipients) values
    (t.a(), 'Old news', true, now() - interval '61 days', 0),
    (t.a(), 'News 1', true, now() - interval '30 days', 0),
    (t.a(), 'News 2', true, now() - interval '10 days', 0),
    (t.a(), 'News 3', true, now() - interval '2 days', 0),
    (t.a(), 'News 4', true, now() - interval '1 day', 0),
    (t.a(), 'Still to come', true, now() + interval '1 day', 0),
    (t.a(), 'Only on WhatsApp', false, null, null),
    (t.b(), 'Laptop news', true, now() - interval '1 day', 0);
  n := public.customer_news(t.a());
  assert jsonb_array_length(n) = 3 and n -> 0 ->> 'body' = 'News 4' and n -> 1 ->> 'body' = 'News 3' and n -> 2 ->> 'body' = 'News 2', 'the latest three, newest first: ' || n::text;
  assert n::text !~ 'Still to come|Only on WhatsApp|Laptop news|Old news', 'not what is to come, not for WhatsApp alone, not another business''s';
  assert n -> 0 ? 'photo_url' and n -> 0 ? 'at' and not (n -> 0 ? 'app_recipients'), 'what a customer needs, no counts';
  assert public.customer_news(t.b()) -> 0 ->> 'body' = 'Laptop news';
  update public.business_settings set customer_app_enabled = false where business_id = t.a();
  assert public.customer_news(t.a()) = '[]'::jsonb, 'sign-in off';
  update public.business_settings set customer_app_enabled = true where business_id = t.a();
  update public.businesses set status = 'suspended' where id = t.a();
  assert public.customer_news(t.a()) = '[]'::jsonb, 'a suspended business';
  assert public.customer_news(gen_random_uuid()) = '[]'::jsonb and public.customer_news(null) = '[]'::jsonb;
end $$;
rollback;

\echo 'app updates: all passed'
