\set ON_ERROR_STOP on
-- The waitlist (migration 20261210130000). Run after 01_assistant.sql (t.u, t.a, t.b, t.as_user, t.as_service).
-- Its own business C: open 09:00-12:00 every day, 60-minute slots, one chair, 60 minutes' lead time.
set timezone = 'UTC';

create or replace function t.c() returns uuid language sql immutable as $$ select 'c3000000-0000-4000-8000-000000000003'::uuid $$;
create or replace function t.w(p text) returns uuid language sql immutable as $$ select ('c3c00000-0000-4000-8000-0000000000' || p)::uuid $$;
-- The day two days ahead (UTC), and a time on it.
create or replace function t.d(p_plus integer default 2) returns date language sql stable as $$ select (now() at time zone 'UTC')::date + p_plus $$;
create or replace function t.at(p_hour integer, p_plus integer default 2) returns timestamptz language sql stable as $$
  select (t.d(p_plus) + make_time(p_hour, 0, 0)) at time zone 'UTC'
$$;
create or replace function t.book(p_contact uuid, p_hour integer, p_plus integer default 2, p_status public.appointment_status default 'confirmed') returns uuid language sql as $$
  insert into public.appointments (business_id, contact_id, service_name, start_time, end_time, status)
  values (t.c(), p_contact, 'Braids', t.at(p_hour, p_plus), t.at(p_hour, p_plus) + interval '60 minutes', p_status)
  returning id;
$$;
create or replace function t.entry(p_contact uuid, p_plus integer default 2) returns public.waitlist_entries language sql as $$
  select * from public.waitlist_entries where contact_id = p_contact and day = t.d(p_plus) order by created_at desc limit 1
$$;
create or replace function t.queued(p_plus integer default 2) returns boolean language sql as $$
  select exists (select 1 from public.waitlist_checks where business_id = t.c() and day = t.d(p_plus) and due_at <= now())
$$;
grant execute on all functions in schema t to public;

insert into public.businesses (id, name) values (t.c(), 'Salon C');
insert into public.business_members (business_id, user_id, role) values (t.c(), t.u('0c'), 'owner'), (t.c(), t.u('0b'), 'staff');
update public.business_settings
   set timezone = 'UTC', booking_enabled = true, booking_auto_confirm = false, booking_lead_minutes = 60, booking_horizon_days = 30,
       booking_capacity = 1, waitlist_enabled = true, waitlist_offer_minutes = 20
 where business_id = t.c();
insert into public.availability_rules (business_id, day_of_week, start_time, end_time, slot_duration_mins)
select t.c(), d, '09:00', '12:00', 60 from generate_series(0, 6) d;
insert into public.contacts (id, business_id, full_name, phone_e164) values
  (t.w('01'), t.c(), 'Ama', '+237690000001'),
  (t.w('02'), t.c(), 'Bea', '+237690000002'),
  (t.w('03'), t.c(), 'Cat', '+237690000003'),
  (t.w('04'), t.c(), 'Dee', '+237690000004'),
  (t.w('05'), t.c(), 'Eve', '+237690000005'),
  (t.w('06'), t.c(), 'Fay', '+237690000006'),
  (t.w('07'), t.c(), 'Gil', '+237690000007'),
  (t.w('08'), t.c(), 'Hal', '+237690000008');
insert into public.catalog_categories (id, business_id, name) values (t.w('c1'), t.c(), 'Hair');
insert into public.catalog_items (id, business_id, category_id, item_type, name, duration_mins, price_amount, price_display, deposit_amount)
values (t.w('a1'), t.c(), t.w('c1'), 'service', 'Braids', 60, 15000, 'fixed', 5000);
-- Day 2 is full: three bookings of other customers.
select t.book(t.w('06'), 9), t.book(t.w('07'), 10), t.book(t.w('08'), 11);

\echo '== W0 privileges, the offer message, the job'
do $$
begin
  assert has_table_privilege('authenticated', 'public.waitlist_entries', 'select')
     and not has_table_privilege('authenticated', 'public.waitlist_entries', 'insert')
     and not has_table_privilege('authenticated', 'public.waitlist_entries', 'update')
     and not has_table_privilege('authenticated', 'public.waitlist_entries', 'delete'), 'entries are written through the functions';
  assert not has_table_privilege('authenticated', 'public.waitlist_checks', 'select') and not has_table_privilege('anon', 'public.waitlist_entries', 'select');
  assert has_column_privilege('authenticated', 'public.business_settings', 'waitlist_enabled', 'update')
     and has_column_privilege('authenticated', 'public.business_settings', 'waitlist_offer_minutes', 'update');
  assert has_function_privilege('authenticated', 'public.join_waitlist(uuid, date, uuid, text, text, text)', 'execute')
     and has_function_privilege('authenticated', 'public.leave_waitlist(uuid)', 'execute')
     and not has_function_privilege('anon', 'public.join_waitlist(uuid, date, uuid, text, text, text)', 'execute');
  assert not has_function_privilege('authenticated', 'public.book_waitlist_offer(uuid, uuid, timestamptz)', 'execute')
     and not has_function_privilege('authenticated', 'public.decline_waitlist_offer(uuid, uuid, timestamptz, boolean)', 'execute')
     and not has_function_privilege('authenticated', 'public.offer_waitlist_slot(uuid, timestamptz, timestamptz)', 'execute')
     and not has_function_privilege('authenticated', 'public.claim_waitlist_days(integer)', 'execute')
     and not has_function_privilege('authenticated', 'public.open_days(date, integer, uuid, integer)', 'execute');
  assert has_function_privilege('service_role', 'public.book_waitlist_offer(uuid, uuid, timestamptz)', 'execute')
     and has_function_privilege('service_role', 'public.open_days(date, integer, uuid, integer)', 'execute');
  assert not has_function_privilege('authenticated', 'private.pass_waitlist_offer(public.waitlist_entries)', 'execute')
     and not has_function_privilege('service_role', 'private.check_waitlist_days(uuid)', 'execute');
  assert exists (select 1 from cron.job where jobname = 'hub-waitlist' and command like '%/api/jobs/waitlist%' and command like '%w.day <%');
  assert (select count(*) from public.businesses b where not exists (
            select 1 from public.appointment_messages m where m.business_id = b.id and m.event = 'waitlist_offer')) = 0,
         'every business has the waitlist offer message, new ones too';
  assert (select count(*) from public.appointment_messages where business_id = t.c()) = 4;
end $$;

\echo '== W1 joining: one wait per day and service, closed and far days, three days at most, the switch'
begin;
set local role service_role;
do $$
declare r public.waitlist_entries; again public.waitlist_entries;
begin
  perform t.as_service();
  delete from public.waitlist_checks;
  r := public.join_waitlist(t.w('01'), t.d(), t.w('a1'), null, 'morning', 'whatsapp');
  assert (r.status, r.service_name, r.duration_mins, r.part_of_day, r.source, r.business_id) = ('waiting'::text, 'Braids'::text, 60, 'morning'::text, 'whatsapp'::text, t.c()), r::text;
  assert t.queued(), 'a new wait is looked at at once';
  again := public.join_waitlist(t.w('01'), t.d(), t.w('a1'), null, 'any', 'assistant');
  assert again.id = r.id and again.part_of_day = 'any' and again.source = 'whatsapp', 'the same wait, its part of the day updated';
  -- Another service the same day is another wait; a name without the catalog too.
  assert (public.join_waitlist(t.w('01'), t.d(), null, 'Nails', 'any', 'whatsapp')).id <> r.id;
  begin
    perform public.join_waitlist(t.w('01'), t.d(40), null, null, 'any', 'whatsapp');
    raise exception 'beyond the booking window';
  exception when check_violation then
    declare h text; begin get stacked diagnostics h = pg_exception_hint; assert h = 'day_out_of_range', h; end;
  end;
  begin
    perform public.join_waitlist(t.w('01'), t.d(-1), null, null, 'any', 'whatsapp');
    raise exception 'a day gone';
  exception when check_violation then null;
  end;
  insert into public.blocked_dates (business_id, start_date, end_date, reason) values (t.c(), t.d(5), t.d(5), 'Holiday');
  begin
    perform public.join_waitlist(t.w('01'), t.d(5), null, null, 'any', 'whatsapp');
    raise exception 'a closed day';
  exception when check_violation then
    declare h text; begin get stacked diagnostics h = pg_exception_hint; assert h = 'closed', h; end;
  end;
  perform public.join_waitlist(t.w('01'), t.d(3), null, null, 'any', 'whatsapp');
  -- A wait for a day gone (not expired yet by the job) does not count.
  insert into public.waitlist_entries (business_id, contact_id, day, source) values (t.c(), t.w('01'), t.d(-1), 'whatsapp');
  begin
    perform public.join_waitlist(t.w('01'), t.d(4), null, null, 'any', 'whatsapp');
    raise exception 'a fourth wait';
  exception when check_violation then
    declare h text; begin get stacked diagnostics h = pg_exception_hint; assert h = 'too_many', h; end;
  end;
  begin
    perform public.join_waitlist(t.w('02'), t.d(), t.w('a1'), null, 'dusk', 'whatsapp');
    raise exception 'a part of the day';
  exception when invalid_parameter_value then null;
  end;
  begin
    perform public.join_waitlist(t.w('02'), t.d(), null, null, 'any', 'web');
    raise exception 'a source';
  exception when invalid_parameter_value then null;
  end;
  update public.business_settings set waitlist_enabled = false where business_id = t.c();
  begin
    perform public.join_waitlist(t.w('02'), t.d(), null, null, 'any', 'whatsapp');
    raise exception 'the waitlist is off';
  exception when check_violation then
    declare h text; begin get stacked diagnostics h = pg_exception_hint; assert h = 'waitlist_off', h; end;
  end;
  update public.business_settings set waitlist_enabled = true where business_id = t.c();
  update public.businesses set status = 'suspended' where id = t.c();
  begin
    perform public.join_waitlist(t.w('02'), t.d(), null, null, 'any', 'whatsapp');
    raise exception 'a suspended business';
  exception when check_violation then null;
  end;
  update public.businesses set status = 'active' where id = t.c();
end $$;
reset role;
set local role authenticated;
do $$
declare r public.waitlist_entries;
begin
  perform t.as_user('0b', t.c());
  r := public.join_waitlist(t.w('02'), t.d(), t.w('a1'), null, 'afternoon', 'staff');
  assert r.source = 'staff' and r.created_by = t.u('0b');
  assert (select count(*) from public.waitlist_entries where business_id = t.c()) = 5, 'members see their waitlist';
  begin
    perform public.join_waitlist(t.w('03'), t.d(), null, null, 'any', 'whatsapp');
    raise exception 'members add as the team';
  exception when insufficient_privilege then null;
  end;
  begin
    update public.waitlist_entries set status = 'booked' where id = r.id;
    raise exception 'members write entries';
  exception when insufficient_privilege then null;
  end;
  perform t.as_user('0f', t.b());
  assert not exists (select 1 from public.waitlist_entries), 'another business sees nothing';
  begin
    perform public.join_waitlist(t.w('03'), t.d(), null, null, 'any', 'staff');
    raise exception 'another business''s customer';
  exception when no_data_found then null;
  end;
  begin
    perform public.leave_waitlist(r.id);
    raise exception 'another business''s entry';
  exception when no_data_found then null;
  end;
end $$;
rollback;

\echo '== W2 a booking that frees its time queues its day, when someone waits'
begin;
set local role service_role;
do $$
declare v_appt uuid; v_other uuid;
begin
  perform t.as_service();
  perform public.join_waitlist(t.w('01'), t.d(), null, null, 'any', 'whatsapp');
  delete from public.waitlist_checks;
  v_appt := (select id from public.appointments where contact_id = t.w('07') and start_time = t.at(10));
  update public.appointments set status = 'confirmed' where id = v_appt;
  assert not t.queued(), 'nothing changed';
  v_other := t.book(t.w('05'), 10, 3, 'pending');
  update public.appointments set status = 'confirmed' where id = v_other;
  assert not t.queued(3), 'confirming frees nothing (and nobody waits on day 3)';
  update public.appointments set status = 'cancelled' where id = v_other;
  assert not t.queued(3), 'nobody waits on day 3';
  update public.appointments set status = 'cancelled' where id = v_appt;
  assert t.queued(), 'a cancelled booking frees its time';
  delete from public.waitlist_checks;
  update public.appointments set start_time = t.at(9, 3), end_time = t.at(9, 3) + interval '60 minutes'
   where contact_id = t.w('08') and start_time = t.at(11);
  assert t.queued(), 'a booking moved away frees its time';
  delete from public.waitlist_checks;
  delete from public.appointments where contact_id = t.w('06') and start_time = t.at(9);
  assert t.queued(), 'a deleted booking frees its time';
end $$;
rollback;

\echo '== W3 open days; opening hours, closed dates, chairs or the switch changed: the waiting days are looked at'
begin;
set local role service_role;
do $$
begin
  perform t.as_service();
  insert into public.blocked_dates (business_id, start_date, end_date, reason) values (t.c(), t.d(4), t.d(5), 'Away');
  assert (select array_agg(day order by day) from public.open_days(t.d(), 6, t.c())) = array[t.d(), t.d(3), t.d(6), t.d(7)], 'closed dates are not open days';
  -- Today counts while its last start (11:00) is still after the lead time (an hour).
  assert exists (select 1 from public.open_days(t.d(0), 1, t.c())) = (t.at(11, 0) >= now() + interval '60 minutes'), 'today, until its times are over';
  update public.availability_rules set is_active = false where business_id = t.c() and day_of_week = extract(dow from t.d(3));
  assert not exists (select 1 from public.open_days(t.d(3), 1, t.c())), 'a weekday without hours';
  begin
    perform public.join_waitlist(t.w('01'), t.d(3), null, null, 'any', 'whatsapp');
    raise exception 'a day without hours';
  exception when check_violation then null;
  end;
  update public.availability_rules set is_active = true where business_id = t.c();

  perform public.join_waitlist(t.w('01'), t.d(), null, null, 'any', 'whatsapp');
  delete from public.waitlist_checks;
  insert into public.availability_rules (business_id, day_of_week, start_time, end_time, slot_duration_mins)
  values (t.c(), extract(dow from t.d())::int, '14:00', '16:00', 60);
  assert t.queued(), 'new opening hours';
  delete from public.waitlist_checks;
  delete from public.blocked_dates where business_id = t.c();
  assert t.queued(), 'a closed date removed';
  delete from public.waitlist_checks;
  update public.business_settings set booking_lead_minutes = 120 where business_id = t.c();
  assert not t.queued(), 'a longer lead time frees nothing';
  update public.business_settings set booking_lead_minutes = 60, booking_capacity = 2 where business_id = t.c();
  assert t.queued(), 'a shorter lead time, or a second chair';
  delete from public.waitlist_checks;
  update public.business_settings set waitlist_enabled = false where business_id = t.c();
  update public.business_settings set waitlist_enabled = true where business_id = t.c();
  assert t.queued(), 'the waitlist turned on again';
end $$;
rollback;

\echo '== W4 claiming: due days once (two-minute hold), offers not taken pass on, days over end'
begin;
set local role service_role;
do $$
declare r public.waitlist_entries; n integer; v_lease timestamptz;
begin
  perform t.as_service();
  r := public.join_waitlist(t.w('01'), t.d(), null, null, 'any', 'whatsapp');
  select c.lease into v_lease from public.claim_waitlist_days(30) c where c.business_id = t.c() and c.day = t.d();
  assert v_lease > now() + interval '100 seconds' and v_lease = (select due_at from public.waitlist_checks where business_id = t.c() and day = t.d());
  assert (select count(*) from public.claim_waitlist_days(30) c where c.business_id = t.c()) = 0, 'held by the first run';
  -- A time freed while the run looks at the day: the run's "checked" does not wipe it.
  update public.appointments set status = 'cancelled' where contact_id = t.w('07') and start_time = t.at(10);
  perform public.waitlist_day_checked(t.c(), t.d(), v_lease);
  assert t.queued(), 'queued again meanwhile: still due';
  select c.lease into v_lease from public.claim_waitlist_days(30) c where c.business_id = t.c() and c.day = t.d();
  assert v_lease is not null, 'claimed by the next run';

  -- An offer whose time is up: back to waiting, that time not offered again, the day due.
  update public.waitlist_entries set status = 'offered', offer_start = t.at(10), offer_end = t.at(11), offer_expires_at = now() - interval '1 second' where id = r.id;
  update public.waitlist_checks set due_at = now() + interval '1 hour' where business_id = t.c() and day = t.d();
  select count(*), max(c.lease) into n, v_lease from public.claim_waitlist_days(30) c where c.business_id = t.c() and c.day = t.d();
  assert n = 1, 'the day comes back at once';
  r := t.entry(t.w('01'));
  assert r.status = 'waiting' and r.declined_starts = array[t.at(10)] and r.offer_start is null and r.turn_at = now(), r::text;
  -- Someone who joined after them but has not had a turn yet now goes first (the job's order: turn_at, created_at).
  insert into public.waitlist_entries (business_id, contact_id, day, source, created_at, turn_at)
  values (t.c(), t.w('03'), t.d(), 'whatsapp', now() - interval '30 minutes', now() - interval '30 minutes');
  update public.waitlist_entries set created_at = now() - interval '1 hour' where id = r.id;
  assert (select array_agg(contact_id order by turn_at, created_at, id) from public.waitlist_entries
           where business_id = t.c() and day = t.d() and status = 'waiting') = array[t.w('03'), t.w('01')], 'the one who let it pass goes behind';

  -- A day over: its waits end, its check goes.
  insert into public.waitlist_entries (business_id, contact_id, day, source) values (t.c(), t.w('02'), t.d(-1), 'staff');
  insert into public.waitlist_checks (business_id, day, due_at) values (t.c(), t.d(-1), now() + interval '1 hour');
  perform public.claim_waitlist_days(30);
  assert (t.entry(t.w('02'), -1)).status = 'expired';
  assert not exists (select 1 from public.waitlist_checks where day = t.d(-1));

  -- Done with a day: the check goes (another run's lease changes nothing), or waits for the offer out to end.
  perform public.waitlist_day_checked(t.c(), t.d(), v_lease - interval '1 second');
  assert exists (select 1 from public.waitlist_checks where business_id = t.c() and day = t.d());
  perform public.waitlist_day_checked(t.c(), t.d(), v_lease);
  assert not exists (select 1 from public.waitlist_checks where business_id = t.c() and day = t.d());
end $$;
reset role;
set local role authenticated;
do $$
begin
  perform t.as_user('0c', t.c());
  begin
    perform public.claim_waitlist_days(30);
    raise exception 'members claim';
  exception when insufficient_privilege then null;
  end;
end $$;
rollback;

\echo '== W5 offers: one at a time per day, not too close, only while the waitlist is on'
begin;
set local role service_role;
do $$
declare a public.waitlist_entries; b public.waitlist_entries; until timestamptz; v_lease timestamptz;
begin
  perform t.as_service();
  a := public.join_waitlist(t.w('01'), t.d(), t.w('a1'), null, 'any', 'whatsapp');
  b := public.join_waitlist(t.w('02'), t.d(), t.w('a1'), null, 'any', 'whatsapp');
  a := public.offer_waitlist_slot(a.id, t.at(10), t.at(11));
  assert a.status = 'offered' and a.offers = 1 and a.offer_expires_at between now() + interval '19 minutes' and now() + interval '21 minutes', a::text;
  begin
    perform public.offer_waitlist_slot(b.id, t.at(11), t.at(12));
    raise exception 'two offers on a day';
  exception when unique_violation then null;
  end;
  begin
    perform public.offer_waitlist_slot(a.id, t.at(10), t.at(11));
    raise exception 'offered twice';
  exception when no_data_found then null;
  end;
  select c.lease into v_lease from public.claim_waitlist_days(30) c where c.business_id = t.c() and c.day = t.d();
  perform public.waitlist_day_checked(t.c(), t.d(), v_lease);
  select due_at into until from public.waitlist_checks where business_id = t.c() and day = t.d();
  assert until = a.offer_expires_at, 'the day waits for the offer to end';

  -- Today, an hour and two minutes away (the lead time is an hour): too close.
  -- (The day the offered times fall on: late in the evening that is tomorrow.)
  insert into public.waitlist_entries (business_id, contact_id, day, source)
  values (t.c(), t.w('03'), ((now() + interval '70 minutes') at time zone 'UTC')::date, 'whatsapp') returning * into b;
  begin
    perform public.offer_waitlist_slot(b.id, now() + interval '62 minutes', now() + interval '122 minutes');
    raise exception 'too close';
  exception when check_violation then null;
  end;
  -- The lead time caps the offer.
  b := public.offer_waitlist_slot(b.id, now() + interval '70 minutes', now() + interval '130 minutes');
  assert b.offer_expires_at between now() + interval '9 minutes' and now() + interval '11 minutes', b::text;
end $$;
rollback;
begin;
set local role service_role;
do $$
declare b public.waitlist_entries;
begin
  perform t.as_service();
  b := public.join_waitlist(t.w('04'), t.d(3), null, null, 'any', 'whatsapp');
  update public.business_settings set waitlist_enabled = false where business_id = t.c();
  begin
    perform public.offer_waitlist_slot(b.id, t.at(10, 3), t.at(11, 3));
    raise exception 'offers with the waitlist off';
  exception when check_violation then null;
  end;
end $$;
rollback;

\echo '== W6 taking the offer: the time shown on the button, still free, no other booking; their other waits end'
begin;
set local role service_role;
do $$
declare a public.waitlist_entries; other public.waitlist_entries; r record; v_appt public.appointments;
begin
  perform t.as_service();
  -- The 10:00 booking is cancelled: a time is free.
  update public.appointments set status = 'cancelled' where contact_id = t.w('07') and start_time = t.at(10);
  a := public.join_waitlist(t.w('01'), t.d(), t.w('a1'), null, 'any', 'whatsapp');
  other := public.join_waitlist(t.w('01'), t.d(3), null, null, 'any', 'whatsapp');
  perform public.join_waitlist(t.w('02'), t.d(), null, null, 'any', 'whatsapp');
  a := public.offer_waitlist_slot(a.id, t.at(10), t.at(11));

  select * into r from public.book_waitlist_offer(a.id, t.w('01'), t.at(9));
  assert r.outcome = 'ended' and r.appointment_id is null, 'a tap on an older offer books nothing';
  assert (t.entry(t.w('01'))).status = 'offered';
  select * into r from public.book_waitlist_offer(a.id, t.w('02'), t.at(10));
  assert r.outcome = 'gone', 'someone else''s offer';

  delete from public.waitlist_checks;
  select * into r from public.book_waitlist_offer(a.id, t.w('01'), t.at(10));
  assert r.outcome = 'booked' and r.status = 'pending' and r.start_time = t.at(10) and r.end_time = t.at(11), r::text;
  select * into v_appt from public.appointments where id = r.appointment_id;
  assert (v_appt.contact_id, v_appt.catalog_item_id, v_appt.service_name, v_appt.quoted_price, v_appt.deposit_amount, v_appt.source::text, v_appt.acquisition_source)
       = (t.w('01'), t.w('a1'), 'Braids'::text, 15000, 5000, 'whatsapp'::text, 'waitlist'::text), v_appt::text;
  a := t.entry(t.w('01'));
  assert a.status = 'booked' and a.appointment_id = r.appointment_id and a.offer_expires_at is null;
  assert (select status from public.waitlist_entries where id = other.id) = 'cancelled', 'one booking at a time: their other waits end';
  assert t.queued(), 'the day is looked at again for the next one';
  select * into r from public.book_waitlist_offer(a.id, t.w('01'), t.at(10));
  assert r.outcome = 'already_booked' and r.appointment_id = a.appointment_id, 'a second tap: the booking it made';
  update public.waitlist_entries set status = 'expired' where id = other.id;
  select * into r from public.book_waitlist_offer(other.id, t.w('01'), t.at(10, 3));
  assert r.outcome = 'gone', 'not on the list any more';
end $$;
rollback;

\echo '== W7 taken meanwhile, or booked elsewhere meanwhile: the time passes on (kept, not rolled back)'
begin;
set local role service_role;
do $$
declare a public.waitlist_entries; r record;
begin
  perform t.as_service();
  update public.appointments set status = 'cancelled' where contact_id = t.w('07') and start_time = t.at(10);
  a := public.join_waitlist(t.w('01'), t.d(), null, null, 'any', 'whatsapp');
  a := public.offer_waitlist_slot(a.id, t.at(10), t.at(11));
  perform t.book(t.w('05'), 10); -- someone else books it first
  delete from public.waitlist_checks;
  select * into r from public.book_waitlist_offer(a.id, t.w('01'), t.at(10));
  assert r.outcome = 'taken' and r.appointment_id is null;
end $$;
-- Outside the function's transaction: what it noted stays.
do $$
declare a public.waitlist_entries;
begin
  a := t.entry(t.w('01'));
  assert a.status = 'waiting' and a.declined_starts = array[t.at(10)] and a.offer_start is null, a::text;
  assert t.queued(), 'looked at again';
end $$;
rollback;
begin;
set local role service_role;
do $$
declare a public.waitlist_entries; r record;
begin
  perform t.as_service();
  update public.appointments set status = 'cancelled' where contact_id = t.w('07') and start_time = t.at(10);
  a := public.join_waitlist(t.w('03'), t.d(), null, null, 'any', 'whatsapp');
  a := public.offer_waitlist_slot(a.id, t.at(10), t.at(11));
  perform t.book(t.w('03'), 9, 6); -- they booked another day meanwhile
  select * into r from public.book_waitlist_offer(a.id, t.w('03'), t.at(10));
  assert r.outcome = 'has_booking';
  a := t.entry(t.w('03'));
  assert a.status = 'waiting' and a.declined_starts = array[t.at(10)], a::text;
  assert (select count(*) from public.appointments where contact_id = t.w('03')) = 1;
end $$;
rollback;

\echo '== W8 a booking that wins the race at the insert: taken, the wait kept'
begin;
create or replace function t.refuse_waitlist_booking() returns trigger language plpgsql as $$
begin
  if new.acquisition_source = 'waitlist' then
    raise exception 'That time slot is already full' using errcode = 'exclusion_violation';
  end if;
  return new;
end;
$$;
create trigger t_refuse before insert on public.appointments for each row execute function t.refuse_waitlist_booking();
set local role service_role;
do $$
declare a public.waitlist_entries; r record;
begin
  perform t.as_service();
  update public.appointments set status = 'cancelled' where contact_id = t.w('07') and start_time = t.at(10);
  a := public.join_waitlist(t.w('01'), t.d(), null, null, 'any', 'whatsapp');
  a := public.offer_waitlist_slot(a.id, t.at(10), t.at(11));
  select * into r from public.book_waitlist_offer(a.id, t.w('01'), t.at(10));
  assert r.outcome = 'taken', r::text;
  a := t.entry(t.w('01'));
  assert a.status = 'waiting' and a.declined_starts = array[t.at(10)], a::text;
  assert not exists (select 1 from public.appointments where contact_id = t.w('01'));
end $$;
rollback;

\echo '== W9 not this time (the offer shown), leaving, a tap on an older offer'
begin;
set local role service_role;
do $$
declare a public.waitlist_entries;
begin
  perform t.as_service();
  a := public.join_waitlist(t.w('01'), t.d(), null, null, 'any', 'whatsapp');
  assert public.decline_waitlist_offer(a.id, t.w('01'), t.at(10), false) = 'ended', 'nothing offered';
  a := public.offer_waitlist_slot(a.id, t.at(10), t.at(11));
  assert public.decline_waitlist_offer(a.id, t.w('01'), t.at(9), false) = 'ended', 'an older offer';
  assert (t.entry(t.w('01'))).status = 'offered';
  assert public.decline_waitlist_offer(a.id, t.w('02'), t.at(10), false) = 'gone', 'someone else''s';
  delete from public.waitlist_checks;
  update public.waitlist_entries set turn_at = now() - interval '1 day' where id = a.id;
  assert public.decline_waitlist_offer(a.id, t.w('01'), t.at(10), false) = 'passed';
  assert (t.entry(t.w('01'))).turn_at = now(), 'behind the others now';
  a := t.entry(t.w('01'));
  assert a.status = 'waiting' and a.declined_starts = array[t.at(10)];
  assert t.queued(), 'the time goes to the next one';
  assert public.decline_waitlist_offer(a.id, t.w('01'), null, true) = 'left';
  assert (t.entry(t.w('01'))).status = 'cancelled';
  assert public.decline_waitlist_offer(a.id, t.w('01'), null, true) = 'gone';
end $$;
rollback;

\echo '== W10 the team takes someone off (an offer out goes to the next one); the offer not sent'
begin;
set local role service_role;
do $$
declare a public.waitlist_entries;
begin
  perform t.as_service();
  a := public.join_waitlist(t.w('01'), t.d(), null, null, 'any', 'whatsapp');
  a := public.offer_waitlist_slot(a.id, t.at(10), t.at(11));
  perform public.waitlist_offer_not_sent(a.id, 'the customer has not written in the last 24 hours');
  a := t.entry(t.w('01'));
  assert a.status = 'waiting' and a.declined_starts = '{}' and a.offers = 0 and a.last_error like 'the customer has not written%', 'not a time let pass, not an offer: ' || a::text;
  a := public.offer_waitlist_slot(a.id, t.at(11), t.at(12));
  assert a.last_error is null;
  delete from public.waitlist_checks;
  perform set_config('t.entry', a.id::text, true);
end $$;
reset role;
set local role authenticated;
do $$
begin
  perform t.as_user('0b', t.c());
  assert public.leave_waitlist(current_setting('t.entry')::uuid);
  assert not public.leave_waitlist(current_setting('t.entry')::uuid), 'off the list already';
end $$;
reset role;
do $$
begin
  assert (t.entry(t.w('01'))).status = 'cancelled';
  assert t.queued(), 'the time offered goes to the next one';
end $$;
rollback;

\echo '== W11 members cannot run the server''s steps'
begin;
set local role authenticated;
do $$
declare a uuid;
begin
  perform t.as_user('0c', t.c());
  a := (public.join_waitlist(t.w('01'), t.d(), null, null, 'any', 'staff')).id;
  begin
    perform public.offer_waitlist_slot(a, t.at(10), t.at(11));
    raise exception 'members offer';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.book_waitlist_offer(a, t.w('01'), t.at(10));
    raise exception 'members book offers';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.open_days(t.d(), 3, t.c());
    raise exception 'members read open days';
  exception when insufficient_privilege then null;
  end;
end $$;
rollback;

\echo '== W12 a service too long for the day''s hours: not an open day; services outside the catalogue by name'
begin;
set local role service_role;
do $$
declare nails uuid; pedi uuid;
begin
  perform t.as_service();
  insert into public.catalog_items (id, business_id, category_id, item_type, name, duration_mins, price_amount, price_display)
  values (t.w('a2'), t.c(), t.w('c1'), 'service', 'Long braids', 240, 40000, 'fixed');
  assert not exists (select 1 from public.open_days(t.d(), 1, t.c(), 240)), 'four hours do not fit 09:00-12:00';
  assert exists (select 1 from public.open_days(t.d(), 1, t.c(), 180)), 'three hours do';
  assert exists (select 1 from public.open_days(t.d(), 1, t.c())), 'the day''s own slots';
  begin
    perform public.join_waitlist(t.w('01'), t.d(), t.w('a2'), null, 'any', 'whatsapp');
    raise exception 'a service that never fits';
  exception when check_violation then
    declare h text; begin get stacked diagnostics h = pg_exception_hint; assert h = 'closed', h; end;
  end;
  nails := (public.join_waitlist(t.w('01'), t.d(), null, 'Nails', 'any', 'whatsapp')).id;
  pedi := (public.join_waitlist(t.w('01'), t.d(), null, 'Pedicure', 'any', 'whatsapp')).id;
  assert nails <> pedi, 'two services, two waits';
  assert (public.join_waitlist(t.w('01'), t.d(), null, ' nails ', 'morning', 'whatsapp')).id = nails, 'the same service, any case';
  begin
    insert into public.waitlist_entries (business_id, contact_id, day, service_name, source) values (t.c(), t.w('01'), t.d(), 'NAILS', 'staff');
    raise exception 'a second wait for the same service';
  exception when unique_violation then null;
  end;
end $$;
rollback;

\echo '== W13 joining: one booking at a time; the assistant only where it books; a new part of the day looked at; one service by name'
begin;
set local role service_role;
do $$
declare a public.waitlist_entries; h text;
begin
  perform t.as_service();
  perform t.book(t.w('05'), 10, 6);
  begin
    perform public.join_waitlist(t.w('05'), t.d(), null, null, 'any', 'staff');
    raise exception 'a customer with a booking';
  exception when check_violation then
    get stacked diagnostics h = pg_exception_hint; assert h = 'has_booking', h;
  end;
  update public.business_settings set assistant_can_book = false where business_id = t.c();
  begin
    perform public.join_waitlist(t.w('01'), t.d(), null, null, 'any', 'assistant');
    raise exception 'the assistant may not book here';
  exception when check_violation then
    get stacked diagnostics h = pg_exception_hint; assert h = 'booking_off', h;
  end;
  update public.business_settings set assistant_can_book = true where business_id = t.c();
  a := public.join_waitlist(t.w('01'), t.d(), t.w('a1'), null, 'morning', 'assistant');
  delete from public.waitlist_checks;
  assert (public.join_waitlist(t.w('01'), t.d(), null, ' braids ', 'afternoon', 'whatsapp')).id = a.id, 'the catalogue service and its name are one';
  assert (t.entry(t.w('01'))).part_of_day = 'afternoon';
  assert t.queued(), 'another part of the day: looked at again';
  -- Its catalogue item deleted: the wait stays, by name.
  delete from public.catalog_items where id = t.w('a1');
  assert (t.entry(t.w('01'))).catalog_item_id is null and (t.entry(t.w('01'))).service_name = 'Braids';
end $$;
rollback;

\echo '== W14 looked at again: the customer''s booking ends, a started one finishes early, the business is back, the template ready, the customer writes'
begin;
set local role service_role;
do $$
declare v_appt uuid;
begin
  perform t.as_service();
  perform public.join_waitlist(t.w('01'), t.d(), null, null, 'any', 'whatsapp');
  perform public.join_waitlist(t.w('01'), t.d(3), null, null, 'any', 'whatsapp');
  -- Booked elsewhere afterwards (by the team): passed over while it is ahead.
  v_appt := t.book(t.w('01'), 9, 6);
  delete from public.waitlist_checks;
  update public.appointments set status = 'cancelled' where id = v_appt;
  assert t.queued() and t.queued(3), 'their days, once their booking is cancelled';
  delete from public.waitlist_checks;
  v_appt := t.book(t.w('01'), 9, 6);
  update public.appointments set status = 'confirmed' where id = v_appt;
  assert not t.queued(), 'still ahead';
  delete from public.appointments where id = v_appt;
  assert t.queued(3), 'or deleted';

  -- A visit that started and finishes early frees the rest of its time.
  delete from public.waitlist_checks;
  insert into public.appointments (business_id, contact_id, service_name, start_time, end_time, status)
  values (t.c(), t.w('04'), 'Long braids', greatest(date_trunc('day', now()), now() - interval '1 hour'), now() + interval '5 hours', 'in_progress')
  returning id into v_appt;
  insert into public.waitlist_entries (business_id, contact_id, day, source) values (t.c(), t.w('02'), (now() at time zone 'UTC')::date, 'staff');
  update public.appointments set status = 'completed' where id = v_appt;
  assert exists (select 1 from public.waitlist_checks where business_id = t.c() and day = (now() at time zone 'UTC')::date), 'today, looked at again';

  -- The business back from suspension.
  delete from public.waitlist_checks;
  update public.businesses set status = 'suspended' where id = t.c();
  update public.businesses set status = 'active' where id = t.c();
  assert t.queued() and t.queued(3);

  -- An offer that could not reach them: they write, or their consent changes.
  delete from public.waitlist_checks;
  update public.waitlist_entries set last_error = 'the customer has not written in the last 24 hours' where contact_id = t.w('01') and day = t.d(3);
  update public.contacts set full_name = 'Ama B.' where id = t.w('01');
  assert not t.queued(3), 'other changes to the contact do nothing';
  update public.contacts set last_customer_message_at = now() where id = t.w('01');
  assert t.queued(3) and not t.queued(), 'only the days an offer could not reach';
end $$;
rollback;
begin;
-- The template (its status is written by the server's sync).
do $$
declare v_tpl uuid;
begin
  perform t.as_service();
  perform public.join_waitlist(t.w('01'), t.d(), null, null, 'any', 'whatsapp');
  insert into public.whatsapp_templates (business_id, meta_template_id, name, language, category, status, components_json, variables)
  values (t.c(), 'meta-wl-1', 'hub_waitlist_offer', 'en', 'utility', 'pending', '[]', '[]') returning id into v_tpl;
  update public.appointment_messages set template_id = v_tpl, is_active = false where business_id = t.c() and event = 'waitlist_offer';
  delete from public.waitlist_checks;
  update public.appointment_messages set is_active = true where business_id = t.c() and event = 'waitlist_offer';
  assert t.queued(), 'switched on';
  delete from public.waitlist_checks;
  update public.whatsapp_templates set status = 'approved' where id = v_tpl;
  assert t.queued(), 'approved by Meta';
  delete from public.waitlist_checks;
  update public.whatsapp_templates set status = 'approved', last_synced_at = now() where id = v_tpl;
  assert not t.queued(), 'approved already';
end $$;
rollback;

\echo '== W15 offers: never a time they let pass, only on their day; booked for the slot''s length now'
begin;
set local role service_role;
do $$
declare a public.waitlist_entries; r record;
begin
  perform t.as_service();
  update public.appointments set status = 'cancelled' where contact_id = t.w('07') and start_time = t.at(10);
  a := public.join_waitlist(t.w('01'), t.d(), null, null, 'any', 'whatsapp');
  update public.waitlist_entries set declined_starts = array[t.at(9)] where id = a.id;
  begin
    perform public.offer_waitlist_slot(a.id, t.at(9), t.at(10));
    raise exception 'a time they let pass';
  exception when check_violation then null;
  end;
  begin
    perform public.offer_waitlist_slot(a.id, t.at(10, 3), t.at(11, 3));
    raise exception 'another day';
  exception when check_violation then null;
  end;
  a := public.offer_waitlist_slot(a.id, t.at(10), t.at(10) + interval '15 minutes');
  select * into r from public.book_waitlist_offer(a.id, t.w('01'), t.at(10));
  assert r.outcome = 'booked' and r.end_time = t.at(11), 'the slot''s own end: ' || r::text;
end $$;
rollback;

\echo 'waitlist: all passed'
