\set ON_ERROR_STOP on
-- Notifications on the customer's phone (migration 20261214130000). Run after 20_reward_checkout.sql (t.as_user, t.as_service,
-- t.hint_of, t.h, t.ada/t.bo/t.cy, t.rcat/t.ritem/t.rvisit/t.rule; business A: owner 0c, staff 0b, customers Ada and Bo;
-- B: owner 0f, customer Cy). Every block runs in a transaction that is rolled back.
set timezone = 'UTC';

-- A signed-in phone of a customer: its session. (The secret is only here, in the test.)
create or replace function t.psess(p_business uuid, p_contact uuid, p_secret text) returns uuid language plpgsql as $$
declare v uuid;
begin
  update public.business_settings set customer_app_enabled = true where business_id = p_business;
  insert into public.customer_sessions (business_id, contact_id, token_hash, expires_at)
  values (p_business, p_contact, t.h(p_secret), now() + interval '90 days') returning id into v;
  return v;
end $$;
create or replace function t.pend(p_n integer) returns text language sql immutable as $$ select 'https://fcm.googleapis.com/fcm/send/device-' || p_n $$;
-- That phone agrees to notifications (the server's call).
create or replace function t.psub(p_business uuid, p_secret text, p_n integer) returns uuid language sql as $$
  select public.save_push_subscription(p_business, t.h(p_secret), t.pend(p_n), repeat('A', 87), repeat('B', 22))
$$;
-- A booking, made a few days ago unless said otherwise.
create or replace function t.pappt(p_contact uuid, p_start timestamptz, p_status public.appointment_status default 'confirmed', p_made timestamptz default now() - interval '3 days') returns uuid language plpgsql as $$
declare v uuid;
begin
  insert into public.appointments (business_id, contact_id, service_name, start_time, end_time, status, created_at)
  values (t.a(), p_contact, 'Braids', p_start, p_start + interval '1 hour', p_status, p_made) returning id into v;
  return v;
end $$;
-- A rule that began a month ago (a rule counts from the day it was switched on).
create or replace function t.prule(p_cat uuid, p_needed integer) returns uuid language plpgsql as $$
declare v uuid;
begin
  alter table public.reward_rules disable trigger reward_rule_starts;
  v := t.rule(p_cat, p_needed, '{"percent": 20, "days": 30}');
  update public.reward_rules set starts_on = current_date - 30 where id = v;
  alter table public.reward_rules enable trigger reward_rule_starts;
  return v;
end $$;
grant execute on all functions in schema t to public;

\echo '== Y0 privileges: the server sends; nobody else touches a phone''s address or keys'
do $$
begin
  assert has_function_privilege('service_role', 'public.save_push_subscription(uuid, bytea, text, text, text)', 'execute')
     and has_function_privilege('service_role', 'public.claim_push_batch(integer)', 'execute')
     and has_function_privilege('service_role', 'public.finish_push(uuid, uuid, text, text)', 'execute')
     and has_function_privilege('service_role', 'public.push_keys()', 'execute')
     and has_function_privilege('service_role', 'public.note_app_opened(uuid, bytea)', 'execute');
  assert not has_function_privilege('authenticated', 'public.save_push_subscription(uuid, bytea, text, text, text)', 'execute')
     and not has_function_privilege('authenticated', 'public.claim_push_batch(integer)', 'execute')
     and not has_function_privilege('authenticated', 'public.finish_push(uuid, uuid, text, text)', 'execute')
     and not has_function_privilege('authenticated', 'public.push_keys()', 'execute')
     and not has_function_privilege('anon', 'public.push_keys()', 'execute')
     and not has_function_privilege('anon', 'public.claim_push_batch(integer)', 'execute')
     and not has_function_privilege('authenticated', 'private.enqueue_push_reminders()', 'execute')
     and not has_function_privilege('authenticated', 'private.push_enqueue(uuid, uuid, text, text, jsonb, timestamptz, timestamptz)', 'execute');
  assert has_function_privilege('authenticated', 'public.customer_app_numbers()', 'execute') and not has_function_privilege('anon', 'public.customer_app_numbers()', 'execute');
  assert not has_table_privilege('authenticated', 'public.push_subscriptions', 'select')
     and not has_table_privilege('authenticated', 'public.push_outbox', 'select')
     and not has_table_privilege('anon', 'public.push_subscriptions', 'select')
     and not has_table_privilege('authenticated', 'public.push_server_keys', 'select')
     and not has_table_privilege('anon', 'public.push_server_keys', 'select')
     and (select relrowsecurity from pg_class where oid = 'public.push_server_keys'::regclass)
     and has_table_privilege('service_role', 'public.push_subscriptions', 'select');
end $$;

\echo '== Y1 the key pair: made once, the first one stays'
begin;
do $$
declare first jsonb; second jsonb;
begin
  perform t.as_service();
  assert public.push_keys() is null, 'none before the first use';
  assert t.hint_of(format('select public.save_push_keys(%L, %L)', 'short', 'short')) like '23514:%', 'a key of the wrong shape is refused';
  first := public.save_push_keys(repeat('P', 87), repeat('S', 43));
  assert first ->> 'public_key' = repeat('P', 87) and first ->> 'private_key' = repeat('S', 43), first::text;
  second := public.save_push_keys(repeat('Q', 87), repeat('T', 43));
  assert second = first, 'a second pair does not replace the first: ' || second::text;
  assert (select count(*) from public.push_server_keys) = 1;
end $$;
rollback;

\echo '== Y2 a phone agrees: only a signed-in customer, only a push service''s address, keys of the right shape'
begin;
do $$
declare v uuid; n int;
begin
  perform t.as_service();
  assert t.hint_of(format('select public.save_push_subscription(%L, t.h(%L), %L, %L, %L)', t.a(), 'nobody', t.pend(1), repeat('A', 87), repeat('B', 22))) = 'P0002:no_session', 'no session';
  perform t.psess(t.a(), t.ada(), 'ada1');
  v := t.psub(t.a(), 'ada1', 1);
  assert v is not null and (select contact_id = t.ada() and reminders and not offers and offers_at is null from public.push_subscriptions where id = v);
  assert t.psub(t.a(), 'ada1', 1) = v, 'the same phone again is the same row';
  assert (select count(*) from public.push_subscriptions) = 1;

  -- Only the big push services (the server sends to this address).
  assert t.hint_of(format('select public.save_push_subscription(%L, t.h(%L), %L, %L, %L)', t.a(), 'ada1', 'https://evil.example/push', repeat('A', 87), repeat('B', 22))) like '23514:%', 'someone else''s address';
  assert t.hint_of(format('select public.save_push_subscription(%L, t.h(%L), %L, %L, %L)', t.a(), 'ada1', 'https://fcm.googleapis.com.evil.example/x', repeat('A', 87), repeat('B', 22))) like '23514:%', 'a look-alike host';
  assert t.hint_of(format('select public.save_push_subscription(%L, t.h(%L), %L, %L, %L)', t.a(), 'ada1', 'https://fcm.googleapis.com@evil.example/x', repeat('A', 87), repeat('B', 22))) like '23514:%', 'a user-info trick';
  assert t.hint_of(format('select public.save_push_subscription(%L, t.h(%L), %L, %L, %L)', t.a(), 'ada1', 'http://fcm.googleapis.com/fcm/send/x', repeat('A', 87), repeat('B', 22))) like '23514:%', 'not https';
  assert t.hint_of(format('select public.save_push_subscription(%L, t.h(%L), %L, %L, %L)', t.a(), 'ada1', 'https://evil.example/https://fcm.googleapis.com/x', repeat('A', 87), repeat('B', 22))) like '23514:%', 'a push service named later in the address';
  assert t.hint_of(format('select public.save_push_subscription(%L, t.h(%L), %L, %L, %L)', t.a(), 'ada1', 'https://notfcm.googleapis.com/x', repeat('A', 87), repeat('B', 22))) like '23514:%', 'another host of the same domain';
  assert t.hint_of(format('select public.save_push_subscription(%L, t.h(%L), %L, %L, %L)', t.a(), 'ada1', 'https://push.apple.com.evil.example/x', repeat('A', 87), repeat('B', 22))) like '23514:%', 'a look-alike of Apple';
  assert t.hint_of(format('select public.save_push_subscription(%L, t.h(%L), %L, %L, %L)', t.a(), 'ada1', 'https://fcm.googleapis.com:8443/fcm/send/x', repeat('A', 87), repeat('B', 22))) like '23514:%', 'another port';
  assert t.hint_of(format('select public.save_push_subscription(%L, t.h(%L), %L, %L, %L)', t.a(), 'ada1', 'https://fcm.googleapis.com/', repeat('A', 87), repeat('B', 22))) like '23514:%', 'no path';
  -- Each push service of the big browsers.
  perform public.save_push_subscription(t.a(), t.h('ada1'), 'https://updates.push.services.mozilla.com/wpush/v2/abc', repeat('A', 87), repeat('B', 22));
  perform public.save_push_subscription(t.a(), t.h('ada1'), 'https://web.push.apple.com/QOabc', repeat('A', 87), repeat('B', 22));
  perform public.save_push_subscription(t.a(), t.h('ada1'), 'https://wns2-par02p.notify.windows.com/w/?token=abc', repeat('A', 87), repeat('B', 22));
  assert t.hint_of(format('select public.save_push_subscription(%L, t.h(%L), %L, %L, %L)', t.a(), 'ada1', t.pend(9), 'short', repeat('B', 22))) like '23514:%', 'keys of the wrong shape';
  assert t.hint_of(format('select public.save_push_subscription(%L, t.h(%L), %L, %L, %L)', t.a(), 'ada1', t.pend(9), repeat('A', 87), 'short')) like '23514:%';

  -- Sign-in off, a suspended business, a revoked or expired session: no phone.
  update public.business_settings set customer_app_enabled = false where business_id = t.a();
  assert t.hint_of(format('select public.save_push_subscription(%L, t.h(%L), %L, %L, %L)', t.a(), 'ada1', t.pend(2), repeat('A', 87), repeat('B', 22))) = 'P0002:no_session', 'sign-in off';
  update public.business_settings set customer_app_enabled = true where business_id = t.a();
  update public.customer_sessions set expires_at = now() - interval '1 second' where token_hash = t.h('ada1');
  assert t.hint_of(format('select public.save_push_subscription(%L, t.h(%L), %L, %L, %L)', t.a(), 'ada1', t.pend(2), repeat('A', 87), repeat('B', 22))) = 'P0002:no_session', 'an expired session';
  -- Another business's session is not this business's.
  perform t.psess(t.b(), t.cy(), 'cy1');
  assert t.hint_of(format('select public.save_push_subscription(%L, t.h(%L), %L, %L, %L)', t.a(), 'cy1', t.pend(3), repeat('A', 87), repeat('B', 22))) = 'P0002:no_session';
end $$;
rollback;

\echo '== Y3 one address belongs to one business; a customer keeps five phones; a shared phone does not carry consent over'
begin;
do $$
declare v uuid; i int;
begin
  perform t.as_service();
  perform t.psess(t.a(), t.ada(), 'ada1');
  perform t.psess(t.a(), t.bo(), 'bo1');
  perform t.psess(t.b(), t.cy(), 'cy1');
  perform t.psub(t.a(), 'ada1', 1);
  assert t.hint_of(format('select public.save_push_subscription(%L, t.h(%L), %L, %L, %L)', t.b(), 'cy1', t.pend(1), repeat('A', 87), repeat('B', 22))) = '23514:endpoint_taken', 'Cy cannot take Ada''s phone';
  assert (select business_id = t.a() and contact_id = t.ada() from public.push_subscriptions where endpoint = t.pend(1)), 'untouched';

  -- Five at most, the newest stay (each phone is made older than the next, since a transaction has one "now").
  update public.push_subscriptions set created_at = now() - interval '10 minutes' where endpoint = t.pend(1);
  for i in 2..8 loop
    perform t.psub(t.a(), 'ada1', i);
    update public.push_subscriptions set created_at = now() - ((10 - i) || ' minutes')::interval where endpoint = t.pend(i);
  end loop;
  assert (select count(*) from public.push_subscriptions where contact_id = t.ada()) = 5, 'five phones';
  assert not exists (select 1 from public.push_subscriptions where endpoint in (t.pend(1), t.pend(2), t.pend(3))), 'the oldest went';
  assert (select count(*) from public.push_subscriptions where endpoint in (t.pend(4), t.pend(5), t.pend(6), t.pend(7), t.pend(8))) = 5, 'the newest stayed';

  -- Bo signs in on Ada's phone: nothing Ada agreed to carries over; Ada's offers switch is not Bo's.
  update public.push_subscriptions set offers = true, offers_at = now(), offers_wording = 'Ada saw this', reminders = false where endpoint = t.pend(8);
  perform public.save_push_subscription(t.a(), t.h('bo1'), t.pend(8), repeat('C', 87), repeat('D', 22));
  assert (select contact_id = t.bo() and reminders and not offers and offers_at is null and offers_wording is null and p256dh = repeat('C', 87) from public.push_subscriptions where endpoint = t.pend(8)), 'Bo starts clean';
  -- The same customer again keeps their own switches.
  update public.push_subscriptions set offers = true, offers_at = now(), offers_wording = 'Bo saw this', reminders = false where endpoint = t.pend(8);
  perform public.save_push_subscription(t.a(), t.h('bo1'), t.pend(8), repeat('C', 87), repeat('D', 22));
  assert (select offers and not reminders and offers_wording = 'Bo saw this' from public.push_subscriptions where endpoint = t.pend(8)), 'their own switches stay';
end $$;
rollback;

\echo '== Y4 the state of a phone, and stopping it: only the customer''s own'
begin;
do $$
declare s jsonb;
begin
  perform t.as_service();
  perform t.psess(t.a(), t.ada(), 'ada1');
  perform t.psess(t.a(), t.bo(), 'bo1');
  perform t.psub(t.a(), 'ada1', 1);
  s := public.push_subscription_state(t.a(), t.h('ada1'), t.pend(1));
  assert s = '{"reminders": true, "offers": false}'::jsonb, s::text;
  assert public.push_subscription_state(t.a(), t.h('ada1'), t.pend(2)) is null, 'an unknown phone';
  assert public.push_subscription_state(t.a(), t.h('bo1'), t.pend(1)) is null, 'Bo cannot see Ada''s phone';
  assert public.push_subscription_state(t.a(), t.h('nobody'), t.pend(1)) is null;
  assert not public.remove_push_subscription(t.a(), t.h('bo1'), t.pend(1)), 'Bo cannot end Ada''s phone';
  assert not public.remove_push_subscription(t.a(), t.h('nobody'), t.pend(1));
  assert (select count(*) from public.push_subscriptions) = 1;
  assert public.remove_push_subscription(t.a(), t.h('ada1'), t.pend(1)), 'her own';
  assert (select count(*) from public.push_subscriptions) = 0;
  assert not public.remove_push_subscription(t.a(), t.h('ada1'), t.pend(1)), 'nothing left to end';
end $$;
rollback;

\echo '== Y5 a phone''s sign-in ending ends its notifications (and what was waiting for it)'
begin;
do $$
declare v uuid;
begin
  perform t.as_service();
  perform t.psess(t.a(), t.ada(), 'ada1');
  perform t.psess(t.a(), t.ada(), 'ada2');
  perform t.psess(t.a(), t.bo(), 'bo1');
  perform t.psub(t.a(), 'ada1', 1);
  perform t.psub(t.a(), 'ada2', 2);
  perform t.psub(t.a(), 'bo1', 3);
  perform private.push_enqueue(t.a(), t.ada(), 'reward', 'k1', '{}', now(), now() + interval '1 day');
  assert (select count(*) from public.push_outbox) = 2, 'one for each of Ada''s two phones';

  perform public.customer_sign_out(t.a(), t.h('ada1'));
  assert (select count(*) from public.push_subscriptions where contact_id = t.ada()) = 1 and not exists (select 1 from public.push_subscriptions where endpoint = t.pend(1)), 'signing out of a phone ends that phone';
  assert (select count(*) from public.push_outbox) = 1, 'and its waiting messages';

  perform public.revoke_customer_access(t.ada());
  assert (select count(*) from public.push_subscriptions where contact_id = t.ada()) = 0, 'signing out everywhere';
  assert (select count(*) from public.push_subscriptions where contact_id = t.bo()) = 1, 'Bo is untouched';

  -- A new number revokes the old holder's sessions.
  perform t.psess(t.a(), t.ada(), 'ada3');
  perform t.psub(t.a(), 'ada3', 4);
  update public.contacts set phone_e164 = '+237699999999' where id = t.ada();
  assert (select count(*) from public.push_subscriptions where contact_id = t.ada()) = 0, 'a new number';

  -- The business turns the app off.
  update public.business_settings set customer_app_enabled = false where business_id = t.a();
  assert (select count(*) from public.push_subscriptions) = 0, 'sign-in off ends every phone';
end $$;
rollback;

\echo '== Y6 a reward earned: one message for each phone with reminders on, once; not for an imported one'
begin;
do $$
declare cat uuid; item uuid; rule uuid; n int; p jsonb;
begin
  perform t.as_service();
  perform t.psess(t.a(), t.ada(), 'ada1');
  perform t.psess(t.a(), t.ada(), 'ada2');
  perform t.psess(t.a(), t.bo(), 'bo1');
  perform t.psub(t.a(), 'ada1', 1);
  perform t.psub(t.a(), 'ada2', 2);
  perform t.psub(t.a(), 'bo1', 3);
  update public.push_subscriptions set reminders = false where endpoint = t.pend(2);

  cat := t.rcat('service', 'Hair Y6');
  item := t.ritem(cat, 'service', 'Braids Y6');
  rule := t.prule(cat, 2);
  perform t.rvisit(t.ada(), now() - interval '3 days', item);
  assert (select count(*) from public.push_outbox) = 0, 'a visit alone earns nothing';
  perform t.rvisit(t.ada(), now() - interval '1 day', item);
  assert private.evaluate_rewards(t.ada()) = 1;
  assert (select count(*) from public.push_outbox) = 1, 'one phone has it on: ' || (select count(*) from public.push_outbox);
  select o.payload into p from public.push_outbox o join public.push_subscriptions s on s.id = o.subscription_id where s.endpoint = t.pend(1) and o.kind = 'reward';
  assert p ->> 'kind' = 'percent' and (p ->> 'percent')::int = 20 and p ->> 'valid_until' = (current_date + 30)::text and p ? 'grant_id', p::text;
  assert (select o.status = 'queued' and o.expires_at > now() and o.send_after <= now() from public.push_outbox o limit 1);
  assert private.evaluate_rewards(t.ada()) = 0 and (select count(*) from public.push_outbox) = 1, 'looked at again: nothing new';

  -- A reward moved over from the old card was not earned today.
  insert into public.reward_grants (business_id, contact_id, code, reward_kind, reward_percent, valid_until, source_count, imported)
  values (t.a(), t.ada(), 'RWIMPORT', 'percent', 10, current_date + 10, 1, true);
  assert (select count(*) from public.push_outbox) = 1, 'imported: no notification';
  -- Another reward earned later: a message of its own.
  insert into public.reward_grants (business_id, contact_id, code, reward_kind, reward_percent, valid_until, source_count)
  values (t.a(), t.ada(), 'RWSECOND', 'percent', 10, current_date + 10, 1);
  assert (select count(*) from public.push_outbox) = 2, 'a second reward, a second message';
  -- A reward for Bo, who has a phone too: his own message.
  insert into public.reward_grants (business_id, contact_id, code, reward_kind, reward_percent, valid_until, source_count)
  values (t.a(), t.bo(), 'RWBO', 'percent', 10, current_date + 10, 1);
  assert (select count(*) from public.push_outbox where subscription_id in (select id from public.push_subscriptions where contact_id = t.bo())) = 1 and (select count(*) from public.push_outbox) = 3, 'Bo''s own message';
end $$;
rollback;

\echo '== Y7 a notification never stops a reward: if it cannot be queued, the reward is still given'
begin;
do $$
declare cat uuid; item uuid;
begin
  perform t.as_service();
  perform t.psess(t.a(), t.ada(), 'ada1');
  perform t.psub(t.a(), 'ada1', 1);
  alter table public.push_outbox add constraint y7_never check (false) not valid;
  cat := t.rcat('service', 'Hair Y7');
  item := t.ritem(cat, 'service', 'Braids Y7');
  perform t.prule(cat, 1);
  perform t.rvisit(t.ada(), now() - interval '1 day', item);
  assert private.evaluate_rewards(t.ada()) = 1, 'the reward is earned';
  assert (select count(*) from public.reward_grants where contact_id = t.ada()) = 1;
  assert (select count(*) from public.push_outbox) = 0, 'the message could not be made, and nothing broke';
end $$;
rollback;

\echo '== Y8 reminders: a day before and two hours before; not for what was booked too late, cancelled, or far off'
begin;
do $$
declare a1 uuid; a2 uuid; a3 uuid; a4 uuid; a5 uuid; a6 uuid; a7 uuid; r record; n int;
begin
  perform t.as_service();
  perform t.psess(t.a(), t.ada(), 'ada1');
  perform t.psess(t.a(), t.bo(), 'bo1');
  perform t.psub(t.a(), 'ada1', 1);
  -- Bo has no phone for notifications.
  assert private.enqueue_push_reminders() = 0 and (select count(*) from public.push_outbox) = 0, 'nothing to remind';

  a1 := t.pappt(t.ada(), now() + interval '10 hours');                                            -- within the day: the day-before one
  a2 := t.pappt(t.ada(), now() + interval '90 minutes');                                          -- within two hours: the two-hour one only
  a3 := t.pappt(t.ada(), now() + interval '20 minutes');                                          -- too close to be useful
  a4 := t.pappt(t.ada(), now() + interval '3 days');                                              -- not yet
  a5 := t.pappt(t.ada(), now() + interval '15 hours', 'confirmed', now() - interval '2 hours');   -- booked 2 hours ago for 15 hours on: after the day-before moment
  a6 := t.pappt(t.ada(), now() + interval '6 hours', 'cancelled');
  a7 := t.pappt(t.bo(), now() + interval '8 hours');                                              -- Bo has no phone
  assert private.enqueue_push_reminders() = 2, 'two reminders: ' || (select count(*) from public.push_outbox);
  assert (select count(*) from public.push_outbox where payload ->> 'appointment_id' = a1::text and (payload ->> 'hours')::int = 24) = 1;
  assert (select count(*) from public.push_outbox where payload ->> 'appointment_id' = a2::text and (payload ->> 'hours')::int = 2) = 1;
  assert (select count(*) from public.push_outbox where payload ->> 'appointment_id' in (a3::text, a4::text, a5::text, a6::text, a7::text)) = 0;
  assert (select expires_at from public.push_outbox where payload ->> 'appointment_id' = a1::text) = (select start_time - interval '4 hours' from public.appointments where id = a1), 'stale after the day-before moment passes';
  assert (select payload ->> 'service' from public.push_outbox where payload ->> 'appointment_id' = a1::text) = 'Braids';
  assert private.enqueue_push_reminders() = 0, 'asked again: the same ones, not made twice';

  -- A reminder switched off does not come.
  update public.push_subscriptions set reminders = false;
  perform t.pappt(t.ada(), now() + interval '20 hours');
  assert private.enqueue_push_reminders() = 0;
  update public.push_subscriptions set reminders = true;
  assert private.enqueue_push_reminders() = 1, 'switched back on';
end $$;
rollback;

\echo '== Y9 a moved or cancelled appointment is not reminded of at its old time'
begin;
do $$
declare a uuid; r record; n int;
begin
  perform t.as_service();
  perform t.psess(t.a(), t.ada(), 'ada1');
  perform t.psub(t.a(), 'ada1', 1);
  a := t.pappt(t.ada(), now() + interval '10 hours');
  assert private.enqueue_push_reminders() = 1;
  -- Moved a day later (before the reminder was sent): the claim puts the old one aside.
  update public.appointments set start_time = start_time + interval '1 day', end_time = end_time + interval '1 day' where id = a;
  assert (select count(*) from public.claim_push_batch(10)) = 0, 'nothing for the old time';
  assert (select status = 'skipped' and last_error = 'the appointment changed' from public.push_outbox), 'put aside';
  -- Back to a time within the day: a new reminder (a new key), the old one stays aside.
  update public.appointments set start_time = now() + interval '9 hours', end_time = now() + interval '10 hours' where id = a;
  n := private.enqueue_push_reminders();
  assert n = 1, 'a new reminder for the new time: ' || n;
  assert (select count(*) from public.push_outbox) = 2, 'and the old one stays aside: ' || (select string_agg(status || ':' || dedupe_key, ', ') from public.push_outbox);
  assert (select count(*) from public.claim_push_batch(10)) = 1, 'the new one is sent';
  -- Cancelled after it was claimed and before it went: the lease holds it, finishing says it was sent (it already went out);
  -- a cancelled one still waiting is put aside.
  update public.push_outbox set status = 'queued', lease_until = null, lease_token = null where status = 'queued';
  update public.appointments set status = 'cancelled' where id = a;
  assert (select count(*) from public.claim_push_batch(10)) = 0, 'cancelled: not reminded';
end $$;
rollback;

\echo '== Y10 claiming: only what is due, once, with a lease; a business that is off or suspended is left alone'
begin;
do $$
declare c1 record; c2 record; n int;
begin
  perform t.as_service();
  perform t.psess(t.a(), t.ada(), 'ada1');
  perform t.psub(t.a(), 'ada1', 1);
  perform private.push_enqueue(t.a(), t.ada(), 'reward', 'due', '{"kind":"other","text":"A coffee","valid_until":"2030-01-01"}', now() - interval '1 minute', now() + interval '1 day');
  perform private.push_enqueue(t.a(), t.ada(), 'reward', 'later', '{}', now() + interval '1 hour', now() + interval '1 day');
  select * into c1 from public.claim_push_batch(10);
  assert c1.outbox_id is not null and c1.kind = 'reward' and c1.endpoint = t.pend(1) and c1.p256dh = repeat('A', 87) and c1.auth = repeat('B', 22), 'the due one';
  assert c1.business_name = 'Salon A';
  assert c1.language in ('en', 'fr') and c1.time_zone = 'UTC' and c1.app_key ~ '^[0-9a-f]{16}$' and c1.look like '%-%', 'what the words and the icon need';
  assert (select attempts = 1 and lease_until > now() from public.push_outbox where id = c1.outbox_id);
  assert (select count(*) from public.claim_push_batch(10)) = 0, 'leased: not handed out twice';
  -- The lease runs out: it is handed out again, with a new lease.
  update public.push_outbox set lease_until = now() - interval '1 second' where id = c1.outbox_id;
  select * into c2 from public.claim_push_batch(10);
  assert c2.outbox_id = c1.outbox_id and c2.lease <> c1.lease and (select attempts = 2 from public.push_outbox where id = c1.outbox_id), 'again after the lease';
  -- The first run, late, can no longer say anything about it.
  perform public.finish_push(c1.outbox_id, c1.lease, 'sent');
  assert (select status = 'queued' from public.push_outbox where id = c1.outbox_id), 'an old lease changes nothing';
  perform public.finish_push(c2.outbox_id, c2.lease, 'sent');
  assert (select status = 'sent' and done_at is not null and lease_token is null from public.push_outbox where id = c1.outbox_id);
  assert (select last_sent_at is not null from public.push_subscriptions where endpoint = t.pend(1));

  -- Off or suspended: not claimed (and not lost).
  perform private.push_enqueue(t.a(), t.ada(), 'reward', 'again', '{}', now() - interval '1 minute', now() + interval '1 day');
  update public.businesses set status = 'suspended' where id = t.a();
  assert (select count(*) from public.claim_push_batch(10)) = 0, 'a suspended business';
  update public.businesses set status = 'active' where id = t.a();
  update public.customer_sessions set expires_at = now() - interval '1 second' where token_hash = t.h('ada1');
  assert (select count(*) from public.claim_push_batch(10)) = 0, 'an expired sign-in';
  assert (select status = 'skipped' and last_error = 'the sign-in ended' from public.push_outbox where dedupe_key = 'again'), 'what waited for a sign-in that ran out is put aside';
  update public.customer_sessions set expires_at = now() + interval '1 day' where token_hash = t.h('ada1');
  perform private.push_enqueue(t.a(), t.ada(), 'reward', 'again2', '{}', now() - interval '1 minute', now() + interval '1 day');
  update public.push_subscriptions set reminders = false;
  assert (select count(*) from public.claim_push_batch(10)) = 0, 'reminders switched off since';
  update public.push_subscriptions set reminders = true;
  assert (select count(*) from public.claim_push_batch(10)) = 1, 'back on: it goes';
end $$;
rollback;

\echo '== Y11 offers need their own switch, with its record'
begin;
do $$
begin
  perform t.as_service();
  perform t.psess(t.a(), t.ada(), 'ada1');
  perform t.psub(t.a(), 'ada1', 1);
  assert private.push_enqueue(t.a(), t.ada(), 'offer', 'o1', '{}', now(), now() + interval '1 day') = 0, 'offers are off by default';
  assert t.hint_of('update public.push_subscriptions set offers = true') like '23514:%', 'switched on without the day and the words: refused';
  update public.push_subscriptions set offers = true, offers_at = now(), offers_wording = 'Offers from Salon A';
  assert private.push_enqueue(t.a(), t.ada(), 'offer', 'o1', '{}', now() - interval '1 minute', now() + interval '1 day') = 1;
  update public.push_subscriptions set reminders = false;
  assert (select count(*) from public.claim_push_batch(10)) = 1, 'offers do not need reminders';
  update public.push_outbox set status = 'queued', lease_until = null, lease_token = null;
  update public.push_subscriptions set offers = false, offers_at = null, offers_wording = null;
  assert (select count(*) from public.claim_push_batch(10)) = 0, 'offers switched off since: not sent';
end $$;
rollback;

\echo '== Y12 how a send went: retry waits longer each time and gives up; gone forgets the phone; rejected stops'
begin;
do $$
declare c record; i int; before_ts timestamptz;
begin
  perform t.as_service();
  perform t.psess(t.a(), t.ada(), 'ada1');
  perform t.psub(t.a(), 'ada1', 1);
  perform private.push_enqueue(t.a(), t.ada(), 'reward', 'r1', '{}', now() - interval '1 minute', now() + interval '1 day');
  select * into c from public.claim_push_batch(10);
  perform public.finish_push(c.outbox_id, c.lease, 'retry', 'a 503');
  assert (select status = 'queued' and lease_token is null and send_after > now() + interval '30 seconds' and send_after <= now() + interval '90 seconds' and last_error = 'a 503' from public.push_outbox), 'one minute after the first try';
  assert (select count(*) from public.claim_push_batch(10)) = 0, 'not before then';
  for i in 2..4 loop
    update public.push_outbox set send_after = now() - interval '1 second';
    select * into c from public.claim_push_batch(10);
    assert c.outbox_id is not null and (select attempts = i from public.push_outbox), 'try ' || i;
    perform public.finish_push(c.outbox_id, c.lease, 'retry', 'a 503');
    assert (select send_after > now() + ((i * i - 1) || ' minutes')::interval and send_after <= now() + ((i * i + 1) || ' minutes')::interval from public.push_outbox), 'waits ' || i * i || ' minutes';
  end loop;
  update public.push_outbox set send_after = now() - interval '1 second';
  select * into c from public.claim_push_batch(10);
  assert (select attempts = 5 from public.push_outbox);
  perform public.finish_push(c.outbox_id, c.lease, 'retry', 'a 503');
  assert (select status = 'failed' and done_at is not null from public.push_outbox), 'five tries, then it stops';

  -- A claim that never finished five times over also stops.
  perform private.push_enqueue(t.a(), t.ada(), 'reward', 'r2', '{}', now() - interval '1 minute', now() + interval '1 day');
  update public.push_outbox set attempts = 5, lease_until = now() - interval '1 second' where dedupe_key = 'r2';
  assert (select count(*) from public.claim_push_batch(10)) = 0;
  assert (select status = 'failed' from public.push_outbox where dedupe_key = 'r2');

  -- Rejected: it will never work.
  perform private.push_enqueue(t.a(), t.ada(), 'reward', 'r3', '{}', now() - interval '1 minute', now() + interval '1 day');
  select * into c from public.claim_push_batch(10);
  perform public.finish_push(c.outbox_id, c.lease, 'rejected', 'a 400');
  assert (select status = 'failed' and last_error = 'a 400' from public.push_outbox where dedupe_key = 'r3');

  -- Gone: the push service no longer knows the phone.
  perform private.push_enqueue(t.a(), t.ada(), 'reward', 'r4', '{}', now() - interval '1 minute', now() + interval '1 day');
  select * into c from public.claim_push_batch(10);
  perform public.finish_push(c.outbox_id, c.lease, 'gone', 'a 410');
  assert (select count(*) from public.push_subscriptions) = 0 and (select count(*) from public.push_outbox) = 0, 'the phone and what waited for it are gone';

  assert t.hint_of(format('select public.finish_push(%L, %L, %L)', gen_random_uuid(), gen_random_uuid(), 'wat')) like '22023:%', 'an unknown outcome';
  perform public.finish_push(gen_random_uuid(), gen_random_uuid(), 'sent');
end $$;
rollback;

\echo '== Y13 too late is not sent; done rows are swept after a week'
begin;
do $$
declare c record;
begin
  perform t.as_service();
  perform t.psess(t.a(), t.ada(), 'ada1');
  perform t.psub(t.a(), 'ada1', 1);
  perform private.push_enqueue(t.a(), t.ada(), 'reward', 'old', '{}', now() - interval '2 days', now() - interval '1 minute');
  assert (select count(*) from public.claim_push_batch(10)) = 0;
  assert (select status = 'skipped' and last_error = 'too late' from public.push_outbox where dedupe_key = 'old');
  update public.push_outbox set done_at = now() - interval '8 days';
  perform private.push_enqueue(t.a(), t.ada(), 'reward', 'new', '{}', now() - interval '1 minute', now() + interval '1 day');
  select * into c from public.claim_push_batch(10);
  perform public.finish_push(c.outbox_id, c.lease, 'sent');
  perform private.sweep_push();
  assert (select count(*) from public.push_outbox) = 1 and exists (select 1 from public.push_outbox where dedupe_key = 'new'), 'the old one went, the recent one stays';
end $$;
rollback;

\echo '== Y14 the owner''s numbers: links, customers using the app, installed, notified; only for their own business'
begin;
do $$
declare s jsonb; r uuid;
begin
  perform t.as_service();
  perform t.psess(t.a(), t.ada(), 'ada1');
  perform t.psess(t.a(), t.bo(), 'bo1');
  perform t.psess(t.b(), t.cy(), 'cy1');
  insert into public.customer_links (business_id, contact_id, token_hash, expires_at, created_via, consumed_at)
  values (t.a(), t.ada(), t.h('l1'), now() + interval '1 day', 'whatsapp', now()),
         (t.a(), t.bo(), t.h('l2'), now() + interval '1 day', 'staff', null),
         (t.a(), t.bo(), t.h('l3'), now() + interval '1 day', 'whatsapp', null),
         (t.a(), t.bo(), t.h('l4'), now() + interval '1 day', 'app', now()),
         (t.b(), t.cy(), t.h('l5'), now() + interval '1 day', 'whatsapp', now());
  update public.customer_links set created_at = now() - interval '40 days' where token_hash = t.h('l3');
  perform public.note_app_opened(t.a(), t.h('ada1'));
  perform public.note_app_opened(t.a(), t.h('ada1'));
  perform public.note_app_opened(t.a(), t.h('nobody'));
  perform t.psub(t.a(), 'ada1', 1);
  perform t.psub(t.a(), 'ada1', 2);
  perform t.psub(t.b(), 'cy1', 3);
  -- Di opened the app only once, long ago.
  insert into public.contacts (id, business_id, full_name, phone_e164) values ('c1000000-0000-4000-8000-0000000000d1', t.a(), 'Di', '+237670000099');
  perform t.psess(t.a(), 'c1000000-0000-4000-8000-0000000000d1', 'di1');
  update public.customer_sessions set last_seen_at = now() - interval '40 days' where token_hash = t.h('di1');
  perform public.note_app_opened(t.a(), t.h('di1'));
  assert (select installed_at is not null from public.customer_sessions where token_hash = t.h('ada1')) and (select installed_at is null from public.customer_sessions where token_hash = t.h('bo1')), 'opened from the home screen';

  set local role authenticated;
  perform t.as_user('0c', t.a());
  s := public.customer_app_numbers();
  reset role;
  assert s = '{"links_sent": 2, "links_used": 1, "customers_active": 2, "customers_installed": 1, "customers_notified": 1}'::jsonb, s::text;

  set local role authenticated;
  perform t.as_user('0f', t.a());
  assert t.hint_of('select public.customer_app_numbers()') = '42501:', 'another business''s owner';
  reset role;
  set local role anon;
  assert t.hint_of('select public.customer_app_numbers()') like '42501:%', 'not signed in';
  reset role;
end $$;
rollback;

\echo '== Y15 a phone signing in again: the earlier sign-in ends; the same customer keeps their notifications, another does not inherit them'
begin;
do $$
declare v uuid;
begin
  perform t.as_service();
  perform t.psess(t.a(), t.ada(), 'ada1');
  perform t.psess(t.a(), t.ada(), 'ada2');
  perform t.psess(t.a(), t.bo(), 'bo1');
  perform t.psub(t.a(), 'ada1', 1);
  perform private.push_enqueue(t.a(), t.ada(), 'reward', 'k1', '{}', now(), now() + interval '1 day');
  -- A new sign-in that nobody replaced: the phone's notifications are not on for it (they are bound to the first).
  assert public.push_subscription_state(t.a(), t.h('ada1'), t.pend(1)) is not null, 'on for the sign-in it was made under';
  assert public.push_subscription_state(t.a(), t.h('ada2'), t.pend(1)) is null, 'but not for another sign-in';

  -- Ada opens a new link on the phone that held ada1: ada1 ends, her notifications move to ada2.
  perform public.replace_customer_session(t.a(), t.h('ada1'), t.h('ada2'));
  assert (select revoked_at is not null from public.customer_sessions where token_hash = t.h('ada1')), 'the earlier sign-in ended';
  assert (select revoked_at is null from public.customer_sessions where token_hash = t.h('ada2'));
  assert public.push_subscription_state(t.a(), t.h('ada2'), t.pend(1)) is not null, 'still on, now under the new sign-in';
  assert (select count(*) from public.push_subscriptions where contact_id = t.ada()) = 1 and (select count(*) from public.push_outbox) = 1, 'and what waited for it';

  -- Bo signs in on Ada's phone: nothing of Ada's stays there.
  perform public.replace_customer_session(t.a(), t.h('ada2'), t.h('bo1'));
  assert (select count(*) from public.push_subscriptions where contact_id = t.ada()) = 0 and (select count(*) from public.push_outbox) = 0, 'another customer on the phone: it ends';
  assert (select revoked_at is not null from public.customer_sessions where token_hash = t.h('ada2'));

  -- Nothing to replace: nothing happens.
  perform public.replace_customer_session(t.a(), null, t.h('bo1'));
  perform public.replace_customer_session(t.a(), t.h('nobody'), t.h('bo1'));
  perform public.replace_customer_session(t.a(), t.h('bo1'), t.h('bo1'));
  assert (select revoked_at is null from public.customer_sessions where token_hash = t.h('bo1')), 'the same one, or none, ends nothing';
  -- Another business's sign-in is not this one's to end.
  perform t.psess(t.b(), t.cy(), 'cy1');
  perform public.replace_customer_session(t.a(), t.h('cy1'), t.h('bo1'));
  assert (select revoked_at is null from public.customer_sessions where token_hash = t.h('cy1'));
  assert not has_function_privilege('authenticated', 'public.replace_customer_session(uuid, bytea, bytea)', 'execute') and has_function_privilege('service_role', 'public.replace_customer_session(uuid, bytea, bytea)', 'execute');
end $$;
rollback;

\echo '== Y16 a reward that is no longer there is not announced; a sign-in that ended is not written to'
begin;
do $$
declare g uuid; c record; n int;
begin
  perform t.as_service();
  perform t.psess(t.a(), t.ada(), 'ada1');
  perform t.psub(t.a(), 'ada1', 1);
  insert into public.reward_grants (business_id, contact_id, code, reward_kind, reward_percent, valid_until, source_count)
  values (t.a(), t.ada(), 'RWGONE1', 'percent', 10, current_date + 10, 1) returning id into g;
  assert (select count(*) from public.push_outbox where kind = 'reward') = 1;
  update public.push_outbox set send_after = now() - interval '1 minute';
  -- Withdrawn (a cancelled visit) before it went out.
  update public.reward_grants set status = 'withdrawn', withdrawn_at = now(), withdrawn_reason = 'visit cancelled' where id = g;
  assert (select count(*) from public.claim_push_batch(10)) = 0, 'a withdrawn reward';
  assert (select status = 'skipped' and last_error = 'the reward is no longer available' from public.push_outbox), 'put aside, with the reason';
  -- Used already.
  insert into public.reward_grants (business_id, contact_id, code, reward_kind, reward_percent, valid_until, source_count)
  values (t.a(), t.ada(), 'RWGONE2', 'percent', 10, current_date + 10, 1) returning id into g;
  update public.push_outbox set send_after = now() - interval '1 minute' where status = 'queued';
  update public.reward_grants set status = 'used', used_at = now() where id = g;
  assert (select count(*) from public.claim_push_batch(10)) = 0, 'a used reward';
  -- Still there: it goes.
  insert into public.reward_grants (business_id, contact_id, code, reward_kind, reward_percent, valid_until, source_count)
  values (t.a(), t.ada(), 'RWHERE1', 'percent', 10, current_date + 10, 1);
  update public.push_outbox set send_after = now() - interval '1 minute' where status = 'queued';
  assert (select count(*) from public.claim_push_batch(10)) = 1, 'a reward that is there';

  -- A sign-in that ran out (not ended): what waits for it is put aside once, not kept for days.
  update public.push_outbox set status = 'queued', lease_until = null, lease_token = null where status = 'queued';
  perform private.push_enqueue(t.a(), t.ada(), 'reward', 'k2', '{"grant_id": null}', now() - interval '1 minute', now() + interval '2 days');
  update public.customer_sessions set expires_at = now() - interval '1 second' where token_hash = t.h('ada1');
  select count(*) into n from public.claim_push_batch(10);
  assert n = 0 and exists (select 1 from public.push_outbox where dedupe_key = 'k2' and status = 'skipped' and last_error = 'the sign-in ended'), 'an expired sign-in';
  assert not exists (select 1 from public.push_outbox where status = 'queued'), 'nothing left to keep calling the app about';
end $$;
rollback;

\echo '== Y17 an appointment moved away and back to the same time is reminded of again'
begin;
do $$
declare a uuid; start timestamptz := now() + interval '10 hours';
begin
  perform t.as_service();
  perform t.psess(t.a(), t.ada(), 'ada1');
  perform t.psub(t.a(), 'ada1', 1);
  a := t.pappt(t.ada(), start);
  assert private.enqueue_push_reminders() = 1;
  update public.appointments set start_time = start + interval '2 days', end_time = start + interval '2 days' + interval '1 hour' where id = a;
  assert (select count(*) from public.claim_push_batch(10)) = 0, 'nothing for the old time';
  assert (select status from public.push_outbox) = 'skipped', 'put aside while it was elsewhere';
  update public.appointments set start_time = start, end_time = start + interval '1 hour' where id = a;
  assert private.enqueue_push_reminders() = 1, 'back at the same time: wanted again';
  assert (select count(*) from public.push_outbox) = 1 and (select status = 'queued' and attempts = 0 and last_error is null from public.push_outbox);
  assert (select count(*) from public.claim_push_batch(10)) = 1, 'and it goes';
  -- A reminder that already went is not made again.
  update public.push_outbox set status = 'sent', done_at = now();
  assert private.enqueue_push_reminders() = 0, 'what was sent stays sent';
end $$;
rollback;

\echo '== Y18 a customer''s fifth phone is never the one that is dropped'
begin;
do $$
declare i int;
begin
  perform t.as_service();
  perform t.psess(t.a(), t.ada(), 'ada1');
  perform t.psess(t.a(), t.bo(), 'bo1');
  perform t.psub(t.a(), 'bo1', 20);
  update public.push_subscriptions set created_at = now() - interval '30 days' where endpoint = t.pend(20);
  for i in 1..5 loop
    perform t.psub(t.a(), 'ada1', i);
    update public.push_subscriptions set created_at = now() - ((10 - i) || ' days')::interval where endpoint = t.pend(i);
  end loop;
  assert (select count(*) from public.push_subscriptions where contact_id = t.ada()) = 5;
  -- Ada takes over the phone Bo used (older than all of hers): it stays, her oldest goes.
  perform public.save_push_subscription(t.a(), t.h('ada1'), t.pend(20), repeat('A', 87), repeat('B', 22));
  assert exists (select 1 from public.push_subscriptions where endpoint = t.pend(20) and contact_id = t.ada()), 'the phone just saved is kept';
  assert (select count(*) from public.push_subscriptions where contact_id = t.ada()) = 5 and not exists (select 1 from public.push_subscriptions where endpoint = t.pend(1)), 'her oldest went instead';
end $$;
rollback;

\echo '== Y19 reminders and rewards go before offers; the owner counts only phones that are still signed in'
begin;
do $$
declare c record; s jsonb; g uuid;
begin
  perform t.as_service();
  perform t.psess(t.a(), t.ada(), 'ada1');
  perform t.psess(t.a(), t.bo(), 'bo1');
  perform t.psub(t.a(), 'ada1', 1);
  perform t.psub(t.a(), 'bo1', 2);
  update public.push_subscriptions set offers = true, offers_at = now(), offers_wording = 'I agree' where endpoint = t.pend(1);
  insert into public.reward_grants (business_id, contact_id, code, reward_kind, reward_percent, valid_until, source_count)
  values (t.a(), t.ada(), 'RWORDER', 'percent', 10, current_date + 10, 1) returning id into g;
  -- An offer that has waited two hours, and a reward from a minute ago.
  perform private.push_enqueue(t.a(), t.ada(), 'offer', 'o1', '{"update_id": "u1", "text": "x"}', now() - interval '2 hours', now() + interval '1 day');
  update public.push_outbox set send_after = now() - interval '1 minute' where kind = 'reward';
  select * into c from public.claim_push_batch(1);
  assert c.kind = 'reward', 'the reward goes first, though the offer has waited longer: ' || coalesce(c.kind, 'nothing');
  select * into c from public.claim_push_batch(1);
  assert c.kind = 'offer', 'then the offer';

  -- The owner's count: Bo's sign-in ran out (not ended), so his phone is not counted.
  update public.customer_sessions set expires_at = now() - interval '1 second' where token_hash = t.h('bo1');
  set local role authenticated;
  perform t.as_user('0c', t.a());
  s := public.customer_app_numbers();
  reset role;
  assert s ->> 'customers_notified' = '1', s::text;
end $$;
rollback;

\echo 'customer push: all passed'
