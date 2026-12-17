\set ON_ERROR_STOP on
-- The owner's morning email (migration 20261214200000). Run after 27_today.sql (t.as_user, t.as_service, t.hint_of, t.ada/t.bo/t.cy,
-- t.newcomer; business A: owner 0c, staff 0b, customers Ada and Bo; B: owner 0f, customer Cy). Every block runs in a transaction that is
-- rolled back.
set timezone = 'UTC';

-- A time zone where it is about this hour now (a fixed offset, so that the tests never depend on the season).
create or replace function t.zone_at(p_hour integer) returns text language plpgsql as $$
declare h integer := ((p_hour - extract(hour from now() at time zone 'UTC')::integer + 36) % 24) - 12;
begin
  return 'Etc/GMT' || case when h > 0 then '-' when h < 0 then '+' else '' end || case when h = 0 then '' else abs(h)::text end;
end $$;
grant execute on all functions in schema t to public;

\echo '== D0 privileges: the app asks and claims; owners may switch it off, nothing else of it'
do $$
begin
  assert has_function_privilege('service_role', 'public.daily_summaries_due()', 'execute')
     and has_function_privilege('service_role', 'public.daily_summary(uuid)', 'execute')
     and has_function_privilege('service_role', 'public.claim_daily_summary(uuid, date)', 'execute')
     and has_function_privilege('service_role', 'public.unclaim_daily_summary(uuid, date)', 'execute')
     and has_function_privilege('service_role', 'public.verify_summary_whatsapp(uuid, text)', 'execute')
     and not has_function_privilege('authenticated', 'public.verify_summary_whatsapp(uuid, text)', 'execute')
     and not has_function_privilege('anon', 'public.verify_summary_whatsapp(uuid, text)', 'execute')
     and not has_function_privilege('authenticated', 'public.daily_summaries_due()', 'execute')
     and not has_function_privilege('authenticated', 'public.daily_summary(uuid)', 'execute')
     and not has_function_privilege('authenticated', 'public.claim_daily_summary(uuid, date)', 'execute')
     and not has_function_privilege('authenticated', 'public.unclaim_daily_summary(uuid, date)', 'execute')
     and not has_function_privilege('anon', 'public.daily_summary(uuid)', 'execute')
     and not has_function_privilege('anon', 'public.claim_daily_summary(uuid, date)', 'execute');
  assert has_column_privilege('authenticated', 'public.business_settings', 'daily_summary_enabled', 'update')
     and not has_column_privilege('authenticated', 'public.business_settings', 'daily_summary_last_on', 'update');
  -- (the owner's number is in a table of its own: the owner reads and writes the number and the switch, never the proof)
  assert has_table_privilege('authenticated', 'public.owner_summary_whatsapp', 'select')
     and has_table_privilege('authenticated', 'public.owner_summary_whatsapp', 'delete')
     and has_column_privilege('authenticated', 'public.owner_summary_whatsapp', 'phone_e164', 'update')
     and has_column_privilege('authenticated', 'public.owner_summary_whatsapp', 'enabled', 'update')
     and has_column_privilege('authenticated', 'public.owner_summary_whatsapp', 'phone_e164', 'insert')
     and not has_column_privilege('authenticated', 'public.owner_summary_whatsapp', 'verified_at', 'update')
     and not has_column_privilege('authenticated', 'public.owner_summary_whatsapp', 'verified_at', 'insert')
     and not has_column_privilege('authenticated', 'public.owner_summary_whatsapp', 'set_by', 'insert')
     and not has_column_privilege('authenticated', 'public.owner_summary_whatsapp', 'set_by', 'update')
     and not has_table_privilege('anon', 'public.owner_summary_whatsapp', 'select');
  assert not exists (select 1 from information_schema.columns where table_name = 'business_settings' and column_name like 'daily_summary_whatsapp%'), 'the number is not in the settings the team reads';
  assert exists (select 1 from pg_timezone_names where name = t.zone_at(9)) and exists (select 1 from pg_timezone_names where name = t.zone_at(3)) and exists (select 1 from pg_timezone_names where name = t.zone_at(14));
end $$;

\echo '== D1 who is due: on, between seven and noon where they are, once a day, with an owner who has come and has an address'
begin;
do $$
declare r record;
begin
  perform t.as_service();
  update public.business_members set joined_at = now() where role = 'owner';
  update public.business_settings set timezone = t.zone_at(9), daily_summary_last_on = null where business_id = t.a();
  update public.business_settings set timezone = t.zone_at(3) where business_id = t.b();
  select * into r from public.daily_summaries_due() where business_id = t.a();
  assert r.business_id is not null and r.owner_emails = array['owner@test.example'], 'A is due, to its owner only (not the staff): ' || coalesce(r.owner_emails::text, 'nobody');
  assert r.local_date = (now() at time zone t.zone_at(9))::date and r.time_zone = t.zone_at(9);
  assert not exists (select 1 from public.daily_summaries_due() where business_id = t.b()), 'B: it is three in the morning there';
  -- Too late for a "good morning": the afternoon.
  update public.business_settings set timezone = t.zone_at(14) where business_id = t.a();
  assert not exists (select 1 from public.daily_summaries_due() where business_id = t.a()), 'in the afternoon: it waits for tomorrow';
  update public.business_settings set timezone = t.zone_at(9) where business_id = t.a();
  -- One invited and never come is not written to.
  update public.business_members set joined_at = null where business_id = t.a() and role = 'owner';
  assert not exists (select 1 from public.daily_summaries_due() where business_id = t.a()), 'an owner who has not joined';
  update public.business_members set joined_at = now() where business_id = t.a() and role = 'owner';
  -- A second owner who was invited and never came is not written to, while the one who has joined is.
  insert into public.business_members (business_id, user_id, role) values (t.a(), t.u('0e'), 'owner');
  assert (select owner_emails = array['owner@test.example'] from public.daily_summaries_due() where business_id = t.a()), 'only the owner who has come: ' || (select owner_emails::text from public.daily_summaries_due() where business_id = t.a());
  update public.business_members set joined_at = now() where business_id = t.a() and user_id = t.u('0e');
  assert (select owner_emails = array['admin@test.example', 'owner@test.example'] from public.daily_summaries_due() where business_id = t.a()), 'both, once they have come';
  delete from public.business_members where business_id = t.a() and user_id = t.u('0e');
  -- Claimed for today: not again; given back: again; tomorrow: again.
  assert public.claim_daily_summary(t.a(), r.local_date), 'the day is ours';
  assert not public.claim_daily_summary(t.a(), r.local_date), 'taken already: a second run gets nothing';
  assert not exists (select 1 from public.daily_summaries_due() where business_id = t.a()), 'once a day';
  assert not public.claim_daily_summary(t.a(), r.local_date - 1), 'an earlier day is not ours either';
  assert public.unclaim_daily_summary(t.a(), r.local_date), 'given back';
  assert exists (select 1 from public.daily_summaries_due() where business_id = t.a()), 'tried again';
  assert not public.unclaim_daily_summary(t.a(), r.local_date), 'nothing to give back twice';
  assert public.claim_daily_summary(t.a(), r.local_date);
  assert not public.unclaim_daily_summary(t.a(), r.local_date - 3), 'only the day that was taken';
  update public.business_settings set daily_summary_last_on = r.local_date - 1 where business_id = t.a();
  assert exists (select 1 from public.daily_summaries_due() where business_id = t.a()), 'the next day';
  assert (select count(*) from public.daily_summaries_due() where business_id = t.a()) = 1;
  -- Off; a business that is not active; no owner address.
  update public.business_settings set daily_summary_last_on = null, daily_summary_enabled = false where business_id = t.a();
  assert not exists (select 1 from public.daily_summaries_due() where business_id = t.a()), 'off';
  update public.business_settings set daily_summary_enabled = true where business_id = t.a();
  update public.businesses set status = 'suspended' where id = t.a();
  assert not exists (select 1 from public.daily_summaries_due() where business_id = t.a()), 'a suspended business';
  update public.businesses set status = 'active' where id = t.a();
  update auth.users set email = null where id = t.u('0c');
  assert not exists (select 1 from public.daily_summaries_due() where business_id = t.a()), 'no owner address';
  update auth.users set email = 'owner@test.example' where id = t.u('0c');
  -- Nobody but the server can ask or claim.
  perform t.as_user('0c', t.a());
  assert not exists (select 1 from public.daily_summaries_due()), 'not as a member of a business';
  assert t.hint_of(format('select public.daily_summary(%L)', t.a())) = '42501:', 'not for a member';
  assert not public.claim_daily_summary(t.a(), current_date + 1), 'a member claims nothing';
end $$;
rollback;

\echo '== D2 what it says: yesterday and today in the business''s own days, only its own business'
begin;
do $$
declare tz text := t.zone_at(12); today date; mid timestamptz; r jsonb; v uuid; cat uuid; item uuid; pcat uuid; low uuid; plenty uuid;
begin
  perform t.as_service();
  update public.business_settings set timezone = tz where business_id = t.a();
  today := (now() at time zone tz)::date;
  mid := today::timestamp at time zone tz;
  cat := t.rcat('service', 'Hair D2');
  item := t.ritem(cat, 'service', 'Braids D2');
  -- Yesterday: two visits (one paid 30,000, one paid 20,000 after a 5,000 discount), one cancelled, one the day before; today's is not yesterday's.
  v := t.sale(t.ada(), mid - interval '5 hours', item, 30000);
  v := t.sale(t.bo(), mid - interval '2 hours', item, 25000);
  update public.visits set subtotal_amount = 25000, discount_amount = 5000, amount_paid = 20000 where id = v;
  v := t.sale(t.ada(), mid - interval '1 hour', item, 99999);
  update public.visits set status = 'cancelled', cancelled_at = now() where id = v;
  perform t.sale(t.ada(), mid - interval '30 hours', item, 77777);
  perform t.sale(t.bo(), mid + interval '1 minute', item, 55555);
  -- New customers: two yesterday (and another business's, and one today).
  perform t.newcomer('New One', '+237691100001'); perform t.newcomer('New Two', '+237691100002'); perform t.newcomer('New B', '+237691100003', t.b());
  update public.contacts set created_at = mid - interval '3 hours' where phone_e164 in ('+237691100001', '+237691100002', '+237691100003');
  perform t.newcomer('New Today', '+237691100004');
  -- Appointments: one no-show yesterday, two coming today (one pending), one pending in a week, one cancelled today.
  insert into public.appointments (business_id, contact_id, service_name, start_time, end_time, status) values
    (t.a(), t.ada(), 'Braids', mid - interval '4 hours', mid - interval '3 hours', 'no_show'),
    (t.a(), t.ada(), 'Braids', mid + interval '23 hours 20 minutes', mid + interval '23 hours 50 minutes', 'confirmed'),
    (t.a(), t.bo(), 'Twists', mid + interval '23 hours 52 minutes', mid + interval '23 hours 58 minutes', 'pending'),
    (t.a(), t.ada(), 'Braids', now() + interval '7 days', now() + interval '7 days 1 hour', 'pending'),
    (t.a(), t.bo(), 'Twists', mid + interval '23 hours 30 minutes', mid + interval '23 hours 40 minutes', 'cancelled');
  r := public.daily_summary(t.a());
  assert (r ->> 'day')::date = today - 1;
  assert (r ->> 'visits') = '2' and (r ->> 'paid') = '50000', 'yesterday: two visits, 30,000 + 20,000 paid: ' || r::text;
  -- (people who came for the first time yesterday: Ada came before, Bo did not; contacts made by messages or imports are not customers yet)
  assert (r ->> 'new_customers') = '1', 'one came for the first time yesterday: ' || r::text;
  assert (r ->> 'no_shows') = '1';
  assert (r ->> 'today_bookings') = '2' and r ->> 'first_booking_at' is not null, 'today: two bookings (the cancelled one is not one)';
  assert (r ->> 'to_confirm') = '2', 'two pending in the next two weeks (today, and in a week)';
  -- A package sold yesterday brings money in, net of what was given back; one sold the day before does not count.
  insert into public.customer_packages (business_id, contact_id, name, catalog_item_id, uses_total, price_paid, payment_method, sold_at, expires_on)
  values (t.a(), t.ada(), 'Five braids', item, 5, 60000, 'cash', mid - interval '6 hours', current_date + 90),
         (t.a(), t.bo(), 'Three twists', item, 3, 30000, 'cash', mid - interval '30 hours', current_date + 90);
  r := public.daily_summary(t.a());
  assert (r ->> 'packages_sold') = '1' and (r ->> 'packages_amount') = '60000', 'one package, 60,000: ' || r::text;
  update public.customer_packages set cancelled_at = now(), refunded_amount = 20000 where name = 'Five braids';
  assert (public.daily_summary(t.a()) ->> 'packages_amount') = '40000', 'net of what was given back';
  -- Messages waiting, reviews, posts, rewards, stock, WhatsApp.
  update public.conversations set unread_count = 2, last_message_at = now() - interval '1 hour' where business_id = t.a() and contact_id = t.ada();
  update public.contacts set last_customer_message_at = now() - interval '5 hours' where id = t.ada();
  r := public.daily_summary(t.a());
  assert (r ->> 'unanswered')::int = (select count(*) from public.conversations where business_id = t.a() and unread_count > 0 and not is_archived) and (r ->> 'unanswered')::int >= 1, 'those who wait: ' || r::text;
  assert (r ->> 'oldest_unanswered_at')::timestamptz <= now() - interval '4 hours', 'the oldest wait: ' || r::text;
  update public.conversations set is_archived = true where business_id = t.a() and contact_id = t.ada();
  assert (public.daily_summary(t.a()) ->> 'unanswered')::int = (r ->> 'unanswered')::int - 1, 'an archived conversation does not wait';
  update public.conversations set is_archived = false where business_id = t.a() and contact_id = t.ada();
  insert into public.reviews (business_id, contact_id, rating) values (t.a(), t.ada(), 2), (t.a(), t.bo(), 5);
  insert into public.reviews (business_id, contact_id, rating, resolved_at) values (t.a(), t.ada(), 1, now());
  assert (public.daily_summary(t.a()) ->> 'bad_reviews') = '1', 'one bad review not dealt with';
  pcat := t.rcat('product', 'Things D2');
  low := t.ritem(pcat, 'product', 'Low item');
  plenty := t.ritem(pcat, 'product', 'Plenty');
  update public.catalog_items set stock_quantity = 1, low_stock_threshold = 3 where id = low;
  update public.catalog_items set stock_quantity = 50, low_stock_threshold = 3 where id = plenty;
  assert (public.daily_summary(t.a()) ->> 'low_stock') = '1';
  -- Exactly at the limit is low too (as on the Overview).
  update public.catalog_items set stock_quantity = 3 where id = plenty;
  assert (public.daily_summary(t.a()) ->> 'low_stock') = '2', 'three left with a limit of three';
  update public.catalog_items set stock_quantity = 4 where id = plenty;
  assert (public.daily_summary(t.a()) ->> 'low_stock') = '1', 'four left is fine';
  -- WhatsApp: the Overview's own rule (Meta ended it with a reason, Meta has a message, or its access ends within a week).
  update public.business_settings set whatsapp_phone_number_id = '12345', token_status = 'unknown' where business_id = t.a();
  assert (public.daily_summary(t.a()) ->> 'whatsapp_problem') = 'false', 'a number just connected (its check not run yet) is not a problem';
  update public.business_settings set token_status = 'valid', whatsapp_access_ends_at = now() + interval '30 days' where business_id = t.a();
  assert (public.daily_summary(t.a()) ->> 'whatsapp_problem') = 'false', 'access that ends in a month';
  update public.business_settings set whatsapp_access_ends_at = now() + interval '3 days' where business_id = t.a();
  assert (public.daily_summary(t.a()) ->> 'whatsapp_problem') = 'true', 'access that ends in three days';
  update public.business_settings set whatsapp_access_ends_at = null, whatsapp_notice = 'Meta has a message' where business_id = t.a();
  assert (public.daily_summary(t.a()) ->> 'whatsapp_problem') = 'true', 'a message from Meta';
  update public.business_settings set whatsapp_notice = null, whatsapp_phone_number_id = null, whatsapp_disconnected_at = now(), whatsapp_disconnect_reason = 'Meta removed the number' where business_id = t.a();
  assert (public.daily_summary(t.a()) ->> 'whatsapp_problem') = 'true', 'Meta ended it';
  update public.business_settings set whatsapp_disconnected_at = null, whatsapp_disconnect_reason = null where business_id = t.a();
  assert (public.daily_summary(t.a()) ->> 'whatsapp_problem') = 'false', 'not connected at all is not a problem';
  -- The other business has none of it.
  r := public.daily_summary(t.b());
  assert (r ->> 'visits') = '0' and (r ->> 'paid') = '0' and (r ->> 'today_bookings') = '0' and (r ->> 'unanswered') = '0' and (r ->> 'bad_reviews') = '0' and (r ->> 'new_customers') = '0' and (r ->> 'packages_sold') = '0', 'B has only its own: ' || r::text;
  assert public.daily_summary(gen_random_uuid()) is null, 'no such business';
  update public.businesses set status = 'suspended' where id = t.a();
  assert public.daily_summary(t.a()) is null, 'a suspended business';
end $$;
rollback;

\echo '== D3 the owner''s switch: owners turn it off; staff do not; nobody sets the day'
begin;
do $$
begin
  perform t.as_service();
  assert t.team('0c', t.a(), format('update public.business_settings set daily_summary_enabled = false where business_id = %L', t.a())) = 'no error';
  assert not (select daily_summary_enabled from public.business_settings where business_id = t.a()), 'off';
  assert t.team('0c', t.a(), format('update public.business_settings set daily_summary_last_on = current_date where business_id = %L', t.a())) like '42501:%', 'not the day';
  update public.business_settings set daily_summary_enabled = true where business_id = t.a();
  perform t.team('0b', t.a(), format('update public.business_settings set daily_summary_enabled = false where business_id = %L', t.a()));
  assert (select daily_summary_enabled from public.business_settings where business_id = t.a()), 'staff cannot turn it off';
  perform t.team('0f', t.b(), format('update public.business_settings set daily_summary_enabled = false where business_id = %L', t.a()));
  assert (select daily_summary_enabled from public.business_settings where business_id = t.a()), 'nor another business''s owner';
end $$;
rollback;

\echo '== D4 the owner''s WhatsApp: a number only they can read, proved by a message from it, then switched on; to nobody else'
begin;
do $$
declare r jsonb; due record;
begin
  perform t.as_service();
  update public.business_members set joined_at = now() where role = 'owner';
  update public.business_settings set timezone = t.zone_at(9), daily_summary_last_on = null where business_id = t.a();
  -- What a number may be.
  assert t.hint_of(format('insert into public.owner_summary_whatsapp (business_id, phone_e164) values (%L, %L)', t.a(), '0237690000001')) like '23514:%', 'a number with its country code';
  -- The owner types it and switches it on; staff and another business's owner cannot.
  assert t.team('0f', t.b(), format('insert into public.owner_summary_whatsapp (business_id, phone_e164, enabled) values (%L, %L, true)', t.a(), '+237699999998')) like '42501:%', 'not another business''s owner';
  assert t.team('0b', t.a(), format('insert into public.owner_summary_whatsapp (business_id, phone_e164, enabled) values (%L, %L, true)', t.a(), '+237699999999')) like '42501:%', 'not staff';
  assert t.team('0c', t.a(), format('insert into public.owner_summary_whatsapp (business_id, phone_e164, enabled) values (%L, %L, true)', t.a(), '+237690000001')) = 'no error';
  perform t.as_service();
  assert (select phone_e164 = '+237690000001' and enabled and verified_at is null and set_by = t.u('0c') from public.owner_summary_whatsapp where business_id = t.a()), 'typed, on, not yet proved, and by whom';
  assert t.team('0c', t.a(), format('update public.owner_summary_whatsapp set verified_at = now() where business_id = %L', t.a())) like '42501:%', 'nobody proves it by hand';
  assert t.team('0c', t.a(), format('update public.owner_summary_whatsapp set set_by = %L where business_id = %L', t.u('0b'), t.a())) like '42501:%', 'nor says who typed it';
  -- Only the owner can read it: not the team, not another business.
  set local role authenticated; perform t.as_user('0b', t.a());
  assert (select count(*) from public.owner_summary_whatsapp) = 0, 'the team cannot read the owner''s number';
  assert (select count(*) from public.business_settings) >= 1 and not exists (select 1 from information_schema.columns where table_name = 'business_settings' and column_name like '%whatsapp_e164%'), 'and it is not in what they can read';
  perform t.as_user('0f', t.b());
  assert (select count(*) from public.owner_summary_whatsapp) = 0, 'nor another business';
  perform t.as_user('0c', t.a());
  assert (select count(*) from public.owner_summary_whatsapp) = 1, 'the owner reads it';
  reset role;
  perform t.as_service();
  update public.business_settings set whatsapp_phone_number_id = '12345' where business_id = t.a();
  select * into due from public.daily_summaries_due() where business_id = t.a();
  assert due.whatsapp_to is null and due.email_enabled, 'not proved yet: the email only';
  -- A message from another number proves nothing; digits that are not a number prove nothing; from that number (with or without the plus), once.
  assert public.verify_summary_whatsapp(t.a(), '237699999999') = '{"matches": false, "newly": false}'::jsonb, 'another number';
  assert public.verify_summary_whatsapp(t.a(), null) = '{"matches": false, "newly": false}'::jsonb, 'no number';
  assert public.verify_summary_whatsapp(t.a(), 'CM.237690000001') = '{"matches": false, "newly": false}'::jsonb, 'letters are not a number';
  assert public.verify_summary_whatsapp(t.a(), '237 690 00 00 01') = '{"matches": false, "newly": false}'::jsonb, 'spaces are not how WhatsApp writes one';
  assert public.verify_summary_whatsapp(t.b(), '237690000001') = '{"matches": false, "newly": false}'::jsonb, 'another business has no such number';
  assert (select verified_at is null from public.owner_summary_whatsapp where business_id = t.a());
  r := public.verify_summary_whatsapp(t.a(), '237690000001');
  assert r = '{"matches": true, "newly": true}'::jsonb, 'proved: ' || r::text;
  assert public.verify_summary_whatsapp(t.a(), '+237690000001') = '{"matches": true, "newly": false}'::jsonb, 'again: not new';
  select * into due from public.daily_summaries_due() where business_id = t.a();
  assert due.whatsapp_to = '+237690000001' and due.whatsapp_language = 'en', 'now it goes there: ' || coalesce(due.whatsapp_to, 'nowhere');
  -- The owner who typed it must still be an owner.
  update public.business_members set role = 'staff' where business_id = t.a() and user_id = t.u('0c');
  insert into public.business_members (business_id, user_id, role, joined_at) values (t.a(), t.u('0e'), 'owner', now());
  select * into due from public.daily_summaries_due() where business_id = t.a();
  assert due.business_id is not null and due.whatsapp_to is null, 'the person who typed it is not an owner any more';
  assert public.verify_summary_whatsapp(t.a(), '237690000001') = '{"matches": false, "newly": false}'::jsonb, 'nor on request: the one who typed it is not an owner';
  update public.business_members set role = 'owner' where business_id = t.a() and user_id = t.u('0c');
  assert public.verify_summary_whatsapp(t.a(), '237690000001') = '{"matches": true, "newly": false}'::jsonb, 'an owner again';
  -- Another owner who switches it off and on takes it over: they vouch for it from then.
  assert t.team('0e', t.a(), format('update public.owner_summary_whatsapp set enabled = true where business_id = %L', t.a())) = 'no error';
  perform t.as_service();
  assert (select set_by = t.u('0e') from public.owner_summary_whatsapp where business_id = t.a()), 'the owner who last changed it';
  delete from public.business_members where business_id = t.a() and user_id = t.u('0e');
  select * into due from public.daily_summaries_due() where business_id = t.a();
  assert due.business_id is not null and due.whatsapp_to is null, 'the owner who vouched for it has left: no WhatsApp, the email goes on';
  update public.owner_summary_whatsapp set set_by = t.u('0c') where business_id = t.a();
  select * into due from public.daily_summaries_due() where business_id = t.a();
  assert due.whatsapp_to = '+237690000001', 'an owner again';
  -- Off, or WhatsApp not connected: nothing on WhatsApp, though the email goes on.
  update public.owner_summary_whatsapp set enabled = false where business_id = t.a();
  select * into due from public.daily_summaries_due() where business_id = t.a();
  assert due.business_id is not null and due.whatsapp_to is null, 'off';
  update public.owner_summary_whatsapp set enabled = true where business_id = t.a();
  update public.business_settings set whatsapp_phone_number_id = null where business_id = t.a();
  select * into due from public.daily_summaries_due() where business_id = t.a();
  assert due.business_id is not null and due.whatsapp_to is null, 'WhatsApp is not connected';
  update public.business_settings set whatsapp_phone_number_id = '12345' where business_id = t.a();
  -- The email off is not WhatsApp off: still due, for WhatsApp alone.
  update public.business_settings set daily_summary_enabled = false where business_id = t.a();
  select * into due from public.daily_summaries_due() where business_id = t.a();
  assert due.business_id is not null and not due.email_enabled and due.whatsapp_to = '+237690000001', 'WhatsApp alone';
  update public.owner_summary_whatsapp set enabled = false where business_id = t.a();
  assert not exists (select 1 from public.daily_summaries_due() where business_id = t.a()), 'both off: nothing';
  update public.owner_summary_whatsapp set enabled = true where business_id = t.a();
  update public.business_settings set daily_summary_enabled = true where business_id = t.a();
  -- A new number is not proved, however the old one was.
  update public.owner_summary_whatsapp set phone_e164 = '+237690000002' where business_id = t.a();
  assert (select verified_at is null from public.owner_summary_whatsapp where business_id = t.a()), 'the proof goes with the number';
  select * into due from public.daily_summaries_due() where business_id = t.a();
  assert due.whatsapp_to is null, 'not to a number nobody proved';
  assert public.verify_summary_whatsapp(t.a(), '237690000001') = '{"matches": false, "newly": false}'::jsonb, 'the old number no longer matches';
  -- Taking it away: the owner deletes the row.
  assert t.team('0c', t.a(), format('delete from public.owner_summary_whatsapp where business_id = %L', t.a())) = 'no error';
  perform t.as_service();
  assert not exists (select 1 from public.owner_summary_whatsapp where business_id = t.a());
  -- The server only; and not for a business that is not active.
  perform t.as_user('0c', t.a());
  assert t.hint_of(format('select public.verify_summary_whatsapp(%L, %L)', t.a(), '237690000002')) = '42501:', 'not for a member';
  perform t.as_service();
  insert into public.owner_summary_whatsapp (business_id, phone_e164) values (t.a(), '+237690000003');
  update public.businesses set status = 'suspended' where id = t.a();
  assert public.verify_summary_whatsapp(t.a(), '237690000003') = '{"matches": false, "newly": false}'::jsonb, 'a suspended business';
end $$;
rollback;

\echo 'daily summary: all passed'
