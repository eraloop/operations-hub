\set ON_ERROR_STOP on
-- Stylists: a calendar for each person who does the work, and their share (migration 20261217100000). Run after 43_past_payments.sql (the helpers of
-- 35_owes.sql: business O in UTC with owner 0c, manager 0a and staff 0b, t.ow_ask, t.ow_do, t.ow_nameless, t.ow_visit; B's owner 0f). Every block runs in a
-- transaction that is rolled back. The days are ten days ahead and more, so every time is still to come.
set timezone = 'UTC';

-- A day ahead; the time on it.
create or replace function t.sy_day(p_plus integer default 10) returns date language sql stable as $$ select (now() at time zone 'UTC')::date + p_plus $$;
create or replace function t.sy_at(p_hour integer, p_minute integer default 0, p_plus integer default 10) returns timestamptz language sql stable as $$
  select (t.sy_day(p_plus) + make_time(p_hour, p_minute, 0))::timestamp at time zone 'UTC'
$$;
-- How many days ahead is the next one of that weekday (0 is Sunday), ten days ahead or more.
create or replace function t.sy_dow(p_dow integer) returns integer language sql stable as $$
  select 10 + ((p_dow - extract(dow from t.sy_day(10))::integer + 7) % 7)
$$;
-- A stylist, added by one of the team (the owner by default): their id.
create or replace function t.sy_add(p_name text, p_user uuid default null, p_own boolean default false, p_hours jsonb default null, p_who text default '0c') returns uuid language plpgsql as $$
declare r jsonb;
begin
  r := t.ow_ask(p_who, format('select public.save_stylist(null, %L, %L, %L, %L)', p_name, p_user, p_own, p_hours));
  if r ? 'error' then raise exception 'sy_add: %', r ->> 'error'; end if;
  return (r ->> 'id')::uuid;
end $$;
-- A booking of O (the server books): its stylist (none given: null), a customer of its own (a customer has one booking at a time).
create or replace function t.sy_book(p_start timestamptz, p_mins integer default 60, p_stylist uuid default null, p_status public.appointment_status default 'confirmed') returns uuid language plpgsql as $$
declare v uuid := gen_random_uuid();
begin
  insert into public.appointments (id, business_id, contact_id, start_time, end_time, status, source, stylist_id)
  values (v, t.ow(), t.ow_nameless('Customer ' || left(v::text, 6)), p_start, p_start + make_interval(mins => p_mins), p_status, 'manual', p_stylist);
  return v;
end $$;
-- The same, booked by one of the team: 'no error' or the code and hint (the booking's id is then in t.sy_last()).
create or replace function t.sy_team_book(p_who text, p_start timestamptz, p_mins integer default 60, p_stylist uuid default null) returns text language plpgsql as $$
declare c uuid := t.ow_nameless('Customer ' || left(gen_random_uuid()::text, 6)); r text;
begin
  r := t.ow_do(p_who, format('insert into public.appointments (contact_id, start_time, end_time, status, source, stylist_id) values (%L, %L, %L, ''confirmed'', ''manual'', %L)',
                             c, p_start, p_start + make_interval(mins => p_mins), p_stylist));
  perform set_config('t.sy_last', coalesce((select id::text from public.appointments where contact_id = c), ''), true);
  return r;
end $$;
create or replace function t.sy_last() returns uuid language sql as $$ select nullif(current_setting('t.sy_last', true), '')::uuid $$;
-- Who has it.
create or replace function t.sy_who(p_appointment uuid) returns text language sql as $$
  select coalesce((select st.name from public.stylists st where st.id = a.stylist_id), 'nobody') from public.appointments a where a.id = p_appointment
$$;
-- Is this time offered (by anyone, or by that stylist)?
create or replace function t.sy_has(p_hour integer, p_plus integer default 10, p_stylist uuid default null) returns boolean language sql as $$
  select exists (select 1 from public.available_slots(t.sy_day(p_plus), 1, null, t.ow(), null, p_stylist) s where s.slot_start = t.sy_at(p_hour, 0, p_plus))
$$;
create or replace function t.sy_offered(p_plus integer default 10, p_stylist uuid default null) returns integer language sql as $$
  select count(*)::integer from public.available_slots(t.sy_day(p_plus), 1, null, t.ow(), null, p_stylist)
$$;
-- O takes bookings every day from 09:00 to 17:00, an hour each, one at a time.
create or replace function t.sy_open() returns void language plpgsql as $$
begin
  insert into public.availability_rules (business_id, day_of_week, start_time, end_time, slot_duration_mins, buffer_mins)
  select t.ow(), d, '09:00', '17:00', 60, 0 from generate_series(0, 6) d;
  update public.business_settings set booking_lead_minutes = 0, booking_capacity = 1, waitlist_enabled = false where business_id = t.ow();
end $$;
grant execute on all functions in schema t to public;

\echo '== S0 privileges and the triggers'
do $$
declare tbl text;
begin
  foreach tbl in array array['stylists', 'stylist_hours', 'stylist_days_off', 'stylist_rates'] loop
    assert (select relrowsecurity from pg_class where oid = ('public.' || tbl)::regclass), tbl || ': row level security';
    assert has_table_privilege('authenticated', 'public.' || tbl, 'select')
       and not has_table_privilege('authenticated', 'public.' || tbl, 'insert')
       and not has_table_privilege('authenticated', 'public.' || tbl, 'update')
       and not has_table_privilege('authenticated', 'public.' || tbl, 'delete')
       and not has_table_privilege('anon', 'public.' || tbl, 'select'), tbl || ': read, never written directly';
  end loop;
  assert has_column_privilege('authenticated', 'public.appointments', 'stylist_id', 'insert') and has_column_privilege('authenticated', 'public.appointments', 'stylist_id', 'update'), 'a booking is given its stylist by the team';
  assert not has_column_privilege('authenticated', 'public.visits', 'stylist_id', 'update') and not has_column_privilege('authenticated', 'public.visits', 'stylist_id', 'insert'), 'a visit only through set_visit_stylist';
  assert has_function_privilege('authenticated', 'public.save_stylist(uuid, text, uuid, boolean, jsonb)', 'execute')
     and has_function_privilege('authenticated', 'public.archive_stylist(uuid, boolean)', 'execute')
     and has_function_privilege('authenticated', 'public.add_stylist_day_off(uuid, date, date, text)', 'execute')
     and has_function_privilege('authenticated', 'public.remove_stylist_day_off(uuid)', 'execute')
     and has_function_privilege('authenticated', 'public.set_stylist_rate(uuid, numeric)', 'execute')
     and has_function_privilege('authenticated', 'public.set_visit_stylist(uuid, uuid)', 'execute')
     and has_function_privilege('authenticated', 'public.stylist_commission(date)', 'execute');
  assert not has_function_privilege('anon', 'public.save_stylist(uuid, text, uuid, boolean, jsonb)', 'execute')
     and not has_function_privilege('anon', 'public.archive_stylist(uuid, boolean)', 'execute')
     and not has_function_privilege('anon', 'public.add_stylist_day_off(uuid, date, date, text)', 'execute')
     and not has_function_privilege('anon', 'public.remove_stylist_day_off(uuid)', 'execute')
     and not has_function_privilege('anon', 'public.set_stylist_rate(uuid, numeric)', 'execute')
     and not has_function_privilege('anon', 'public.set_visit_stylist(uuid, uuid)', 'execute')
     and not has_function_privilege('anon', 'public.stylist_commission(date)', 'execute')
     and not has_function_privilege('anon', 'private.stylist_works(uuid, timestamptz, timestamptz)', 'execute');
  assert has_function_privilege('service_role', 'public.public_booking_stylists(text)', 'execute')
     and has_function_privilege('service_role', 'public.public_booking_slots(text, date, integer, integer, uuid)', 'execute')
     and has_function_privilege('service_role', 'public.submit_public_booking(text, text, text, timestamptz, uuid, text, text, boolean, text, uuid)', 'execute')
     and not has_function_privilege('authenticated', 'public.public_booking_stylists(text)', 'execute')
     and not has_function_privilege('anon', 'public.public_booking_slots(text, date, integer, integer, uuid)', 'execute')
     and not has_function_privilege('authenticated', 'public.submit_public_booking(text, text, text, timestamptz, uuid, text, text, boolean, text, uuid)', 'execute');
  assert not exists (select 1 from pg_proc where oid::regprocedure::text in ('available_slots(date,integer,uuid,uuid,integer)', 'public_booking_slots(text,date,integer,integer)',
                                                                           'submit_public_booking(text,text,text,timestamp with time zone,uuid,text,text,boolean,text)')), 'the older shapes are gone';
  assert exists (select 1 from pg_trigger where tgrelid = 'public.appointments'::regclass and tgname = 'appointments_enforce_capacity' and tgenabled = 'O');
  assert exists (select 1 from pg_trigger where tgrelid = 'public.appointments'::regclass and tgname = 'appointments_sync_visit' and tgenabled = 'O');
end $$;

\echo '== S1 who may add a stylist, and what a name or a login may be'
begin;
do $$
declare a uuid; b uuid; r jsonb;
begin
  perform t.as_service();
  perform t.sy_open();
  assert t.ow_do('0b', 'select public.save_stylist(null, ''Ama'')') = '42501:manager_only', 'staff do not';
  assert t.ow_do('0f', 'select public.save_stylist(null, ''Ama'')') like '42501:%', 'nor somebody from another business';
  assert not exists (select 1 from public.stylists), 'and nothing was added';

  r := t.ow_ask('0a', 'select public.save_stylist(null, ''  Ama  '', null, false, null)');
  assert not (r ? 'error') and r ->> 'chairs_raised_to' is null, 'a manager does; one stylist, one chair already';
  a := (r ->> 'id')::uuid;
  assert (select name from public.stylists where id = a) = 'Ama', 'the name is trimmed';
  assert exists (select 1 from public.audit_log where entity = 'stylists' and entity_id = a and action = 'added' and label = 'Ama'), 'it shows under Activity';

  -- the second raises the chairs to two, so that the people are what limits the bookings
  r := t.ow_ask('0c', 'select public.save_stylist(null, ''Beatrice'')');
  b := (r ->> 'id')::uuid;
  assert (r ->> 'chairs_raised_to')::integer = 2 and (select booking_capacity from public.business_settings where business_id = t.ow()) = 2;
  -- but never lowered: the owner may have more chairs than stylists
  update public.business_settings set booking_capacity = 5 where business_id = t.ow();
  r := t.ow_ask('0c', 'select public.save_stylist(null, ''Carine'')');
  assert r ->> 'chairs_raised_to' is null and (select booking_capacity from public.business_settings where business_id = t.ow()) = 5;

  assert t.ow_do('0c', 'select public.save_stylist(null, ''   '')') = '22023:bad_name';
  assert t.ow_do('0c', format('select public.save_stylist(null, %L)', repeat('x', 61))) = 'no error', 'a long name is cut to sixty';
  assert (select max(char_length(name)) from public.stylists) = 60;
  assert t.ow_do('0c', 'select public.save_stylist(null, '' ama '')') = '23505:name_taken', 'a name once, whatever its case';
  assert t.ow_do('0c', format('select public.save_stylist(%L, ''Beatrice'')', a)) = '23505:name_taken', 'also when it is changed to another''s';
  assert t.ow_do('0c', format('select public.save_stylist(%L, ''Ama Nkolo'')', a)) = 'no error';
  assert (select name from public.stylists where id = a) = 'Ama Nkolo';

  -- a login: one of the team, and one stylist each
  assert t.ow_do('0c', format('select public.save_stylist(null, ''Dora'', %L)', t.u('0f'))) = '22023:bad_member', 'not somebody else''s staff';
  assert t.ow_do('0c', format('select public.save_stylist(%L, ''Beatrice'', %L)', b, t.u('0b'))) = 'no error';
  assert (select user_id from public.stylists where id = b) = t.u('0b');
  assert t.ow_do('0c', format('select public.save_stylist(null, ''Dora'', %L)', t.u('0b'))) = '23505:person_taken';
  assert t.ow_do('0c', format('select public.save_stylist(%L, ''Beatrice'', null)', b)) = 'no error';
  assert (select user_id from public.stylists where id = b) is null, 'and taken off again';

  assert t.ow_do('0c', format('select public.save_stylist(%L, ''Nobody'')', gen_random_uuid())) = 'P0002:gone';
  assert t.ow_do('0f', format('select public.save_stylist(%L, ''Mine'')', a), t.b()) = 'P0002:gone', 'and not another business''s';

  -- at most thirty at a time
  insert into public.stylists (business_id, name)
  select t.ow(), 'Filler ' || g from generate_series(1, 30 - (select count(*) from public.stylists where business_id = t.ow() and archived_at is null)::integer) g;
  assert t.ow_do('0c', 'select public.save_stylist(null, ''One too many'')') = '23514:too_many';
end $$;
rollback;

\echo '== S2 the hours a stylist keeps, and what is wrong with them'
begin;
do $$
declare a uuid; b uuid; mon integer := t.sy_dow(1); tue integer := t.sy_dow(2);
begin
  perform t.as_service();
  perform t.sy_open();
  a := t.sy_add('Ama', null, true, '[{"day_of_week":1,"start_time":"09:00","end_time":"12:00"},{"day_of_week":1,"start_time":"14:00","end_time":"17:00"}]');
  b := t.sy_add('Beatrice');
  assert (select count(*) from public.stylist_hours where stylist_id = a) = 2;

  assert private.stylist_works(a, t.sy_at(9, 0, mon), t.sy_at(10, 0, mon)) and private.stylist_works(a, t.sy_at(11, 0, mon), t.sy_at(12, 0, mon)), 'inside a window, its end included';
  assert not private.stylist_works(a, t.sy_at(12, 0, mon), t.sy_at(13, 0, mon)), 'the gap between';
  assert not private.stylist_works(a, t.sy_at(11, 30, mon), t.sy_at(12, 30, mon)), 'not half in';
  assert private.stylist_works(a, t.sy_at(14, 0, mon), t.sy_at(15, 0, mon));
  assert not private.stylist_works(a, t.sy_at(9, 0, tue), t.sy_at(10, 0, tue)), 'a day with no window is a day off';
  assert private.stylist_works(b, t.sy_at(20, 0, tue), t.sy_at(21, 0, tue)), 'one who keeps no hours works whenever the business takes bookings';
  assert not private.stylist_works(gen_random_uuid(), t.sy_at(10, 0, mon), t.sy_at(11, 0, mon)), 'nobody is nobody';

  -- the hours are the business's own time
  update public.business_settings set timezone = 'Africa/Douala' where business_id = t.ow();   -- an hour ahead of UTC
  assert private.stylist_works(a, t.sy_at(8, 0, mon), t.sy_at(9, 0, mon)), '09:00 to 10:00 in Douala';
  assert private.stylist_works(a, t.sy_at(8, 30, mon), t.sy_at(9, 30, mon)), '09:30 to 10:30 in Douala';
  assert not private.stylist_works(a, t.sy_at(7, 0, mon), t.sy_at(8, 0, mon)), '08:00 in Douala';
  update public.business_settings set timezone = 'UTC' where business_id = t.ow();

  -- what is wrong with hours
  assert t.ow_do('0c', format('select public.save_stylist(%L, ''Ama'', null, true, %L)', a, '[{"day_of_week":1,"start_time":"09:00","end_time":"12:00"},{"day_of_week":1,"start_time":"11:00","end_time":"13:00"}]')) = '22023:bad_hours', 'two that overlap';
  assert t.ow_do('0c', format('select public.save_stylist(%L, ''Ama'', null, true, %L)', a, '[{"day_of_week":1,"start_time":"12:00","end_time":"12:00"}]')) = '22023:bad_hours', 'an end after its start';
  assert t.ow_do('0c', format('select public.save_stylist(%L, ''Ama'', null, true, %L)', a, '[{"day_of_week":7,"start_time":"09:00","end_time":"12:00"}]')) = '22023:bad_hours', 'a weekday';
  assert t.ow_do('0c', format('select public.save_stylist(%L, ''Ama'', null, true, %L)', a, '[{"day_of_week":1,"start_time":"nine","end_time":"12:00"}]')) = '22023:bad_hours', 'a time';
  assert t.ow_do('0c', format('select public.save_stylist(%L, ''Ama'', null, true, %L)', a, '{"day_of_week":1}')) = '22023:bad_hours', 'a list';
  assert t.ow_do('0c', format('select public.save_stylist(%L, ''Ama'', null, true, %L)', a,
    '[{"day_of_week":1,"start_time":"06:00","end_time":"07:00"},{"day_of_week":1,"start_time":"08:00","end_time":"09:00"},{"day_of_week":1,"start_time":"10:00","end_time":"11:00"},{"day_of_week":1,"start_time":"12:00","end_time":"13:00"},{"day_of_week":1,"start_time":"14:00","end_time":"15:00"}]')) = '22023:bad_hours', 'at most four in a day';
  assert (select count(*) from public.stylist_hours where stylist_id = a) = 2, 'none of that changed her hours';

  -- no hours given: kept; an empty list: no day at all
  assert t.ow_do('0c', format('select public.save_stylist(%L, ''Ama'', null, true)', a)) = 'no error';
  assert (select count(*) from public.stylist_hours where stylist_id = a) = 2;
  assert t.ow_do('0c', format('select public.save_stylist(%L, ''Ama'', null, true, ''[]'')', a)) = 'no error';
  assert (select count(*) from public.stylist_hours where stylist_id = a) = 0;
  assert not private.stylist_works(a, t.sy_at(10, 0, mon), t.sy_at(11, 0, mon)), 'keeping her own hours, with none: she works no day';
  assert t.ow_do('0c', format('select public.save_stylist(%L, ''Ama'', null, false)', a)) = 'no error';
  assert private.stylist_works(a, t.sy_at(10, 0, mon), t.sy_at(11, 0, mon)), 'not keeping them: all the business''s';
end $$;
rollback;

\echo '== S3 days off'
begin;
do $$
declare a uuid; d integer := t.sy_dow(3); n integer; off uuid;
begin
  perform t.as_service();
  perform t.sy_open();
  a := t.sy_add('Ama');
  perform t.sy_book(t.sy_at(10, 0, d), 60, a);
  perform t.sy_book(t.sy_at(10, 0, d + 7), 60, a);
  assert private.stylist_works(a, t.sy_at(10, 0, d), t.sy_at(11, 0, d));

  assert t.ow_do('0b', format('select public.add_stylist_day_off(%L, %L, %L)', a, t.sy_day(d), t.sy_day(d))) = '42501:manager_only';
  assert t.ow_do('0c', format('select public.add_stylist_day_off(%L, %L, %L)', a, t.sy_day(-1), t.sy_day(d))) = '22023:bad_dates', 'from today';
  assert t.ow_do('0c', format('select public.add_stylist_day_off(%L, %L, %L)', a, t.sy_day(d), t.sy_day(d - 1))) = '22023:bad_dates', 'not backwards';
  assert t.ow_do('0c', format('select public.add_stylist_day_off(%L, %L, %L)', a, t.sy_day(0), t.sy_day(400))) = '22023:bad_dates', 'not more than a year';
  assert t.ow_do('0c', format('select public.add_stylist_day_off(%L, %L, %L)', gen_random_uuid(), t.sy_day(d), t.sy_day(d))) = 'P0002:gone';

  n := (t.ow_ask('0a', format('select public.add_stylist_day_off(%L, %L, %L, ''Leave'')', a, t.sy_day(d), t.sy_day(d + 3))))::text::integer;
  assert n = 1, 'one booking of hers is in those days, and it stays';
  assert (select count(*) from public.appointments where stylist_id = a) = 2;
  assert not private.stylist_works(a, t.sy_at(10, 0, d), t.sy_at(11, 0, d)) and not private.stylist_works(a, t.sy_at(10, 0, d + 3), t.sy_at(11, 0, d + 3)), 'she does not work in them';
  assert private.stylist_works(a, t.sy_at(10, 0, d + 4), t.sy_at(11, 0, d + 4)) and private.stylist_works(a, t.sy_at(10, 0, d - 1), t.sy_at(11, 0, d - 1)), 'and does the days around';
  select id into off from public.stylist_days_off where stylist_id = a;
  assert t.ow_do('0b', format('select public.remove_stylist_day_off(%L)', off)) = '42501:manager_only';
  assert t.ow_do('0f', format('select public.remove_stylist_day_off(%L)', off), t.b()) = 'no error';
  assert exists (select 1 from public.stylist_days_off where id = off), 'another business removes nothing of ours';
  assert t.ow_do('0a', format('select public.remove_stylist_day_off(%L)', off)) = 'no error';
  assert private.stylist_works(a, t.sy_at(10, 0, d), t.sy_at(11, 0, d));
end $$;
rollback;

\echo '== S4 the times a business offers: nothing changes without stylists, and with them somebody must be free'
begin;
do $$
declare a uuid; b uuid; mon integer := t.sy_dow(1); tue integer := t.sy_dow(2);
begin
  perform t.as_service();
  perform t.sy_open();
  -- no stylists: as always (8 hours, one chair)
  assert t.sy_offered(mon) = 8 and t.sy_has(10, mon);
  perform t.sy_book(t.sy_at(10, 0, mon));
  assert not t.sy_has(10, mon) and t.sy_offered(mon) = 7, 'the one chair is taken';
  assert t.sy_offered(mon, gen_random_uuid()) = 0, 'a business without stylists has none to ask for';
  delete from public.appointments where business_id = t.ow();

  -- with two: Ama keeps the mornings of Mondays, Beatrice all the hours
  a := t.sy_add('Ama', null, true, '[{"day_of_week":1,"start_time":"09:00","end_time":"13:00"}]');
  b := t.sy_add('Beatrice');
  assert (select booking_capacity from public.business_settings where business_id = t.ow()) = 2;
  assert t.sy_offered(mon) = 8 and t.sy_offered(tue) = 8, 'Beatrice works every time, so every time is offered';
  assert t.sy_offered(mon, a) = 4 and t.sy_has(12, mon, a) and not t.sy_has(13, mon, a), 'Ama: Monday morning';
  assert t.sy_offered(tue, a) = 0, 'and not Tuesday';
  assert t.sy_offered(mon, b) = 8;

  -- Ama has 10:00: Beatrice can still be asked, Ama cannot; anyone is still offered it
  perform t.sy_book(t.sy_at(10, 0, mon), 60, a);
  assert not t.sy_has(10, mon, a) and t.sy_has(10, mon, b) and t.sy_has(10, mon), 'one is busy, the other is free';
  perform t.sy_book(t.sy_at(10, 0, mon), 60, b);
  assert not t.sy_has(10, mon), 'both are busy (and both chairs are taken)';
  assert t.sy_has(11, mon) and t.sy_has(11, mon, a) and t.sy_has(11, mon, b);
  -- an hour is an hour: 10:30 to 11:30 would meet theirs
  assert t.sy_offered(mon) = 7;

  -- the afternoon is Beatrice's alone, so with her busy nothing is offered then
  perform t.sy_book(t.sy_at(15, 0, mon), 60, b);
  assert not t.sy_has(15, mon) and t.sy_has(14, mon) and t.sy_has(16, mon), 'only Beatrice works then, and she has it';
  assert t.sy_offered(mon, a) = 3, 'Ama: 09, 11 and 12';

  -- a cancelled booking gives the time back
  update public.appointments set status = 'cancelled' where stylist_id = b and start_time = t.sy_at(15, 0, mon);
  assert t.sy_has(15, mon);

  -- a day off
  insert into public.stylist_days_off (business_id, stylist_id, start_date, end_date) values (t.ow(), b, t.sy_day(tue), t.sy_day(tue));
  assert t.sy_offered(tue) = 0 and t.sy_offered(tue, b) = 0, 'Beatrice is off and Ama does not work Tuesdays';
  -- a stylist of another business, or one let go, is nobody to ask for
  assert t.sy_offered(mon, t.u('0f')) = 0;
  update public.stylists set archived_at = now() where id = b;
  assert t.sy_offered(mon, b) = 0 and t.sy_offered(mon) = 3 and not t.sy_has(15, mon), 'a stylist who has gone offers nothing; Ama has 09, 11 and 12 left';
end $$;
rollback;

\echo '== S5 a booking is given the first free stylist who works then, and a stylist has one booking at a time'
begin;
do $$
declare a uuid; b uuid; x uuid; y uuid; z uuid; mon integer := t.sy_dow(1);
begin
  perform t.as_service();
  perform t.sy_open();
  x := t.sy_book(t.sy_at(9, 0, mon));
  assert t.sy_who(x) = 'nobody' and (select assigned_to from public.appointments where id = x) is null, 'a business without stylists gives none';
  update public.appointments set status = 'cancelled' where id = x;

  a := t.sy_add('Ama', null, true, '[{"day_of_week":1,"start_time":"09:00","end_time":"13:00"}]');
  b := t.sy_add('Beatrice');
  update public.business_settings set booking_capacity = 5 where business_id = t.ow();

  -- Ama has 09:00: the next goes to the one with fewer bookings that day
  x := t.sy_book(t.sy_at(9, 0, mon), 60, a);
  y := t.sy_book(t.sy_at(11, 0, mon));
  assert t.sy_who(y) = 'Beatrice', 'the fewest bookings that day';
  -- only Beatrice works in the afternoon, though Ama has fewer bookings then
  z := t.sy_book(t.sy_at(13, 0, mon));
  assert t.sy_who(z) = 'Beatrice', 'the one who works then';
  -- a tie: the first of the list
  y := t.sy_book(t.sy_at(10, 0, mon + 7));
  assert t.sy_who(y) = 'Ama', 'the first of the list';

  -- nobody free: 09:00 has Ama's; Beatrice takes the next; the third finds none
  y := t.sy_book(t.sy_at(9, 0, mon));
  assert t.sy_who(y) = 'Beatrice';
  assert t.hint_of(format('select t.sy_book(%L)', t.sy_at(9, 0, mon))) = '23P01:', 'both are busy: the time is full';
  assert t.hint_of(format('select t.sy_book(%L, 60, %L)', t.sy_at(9, 30, mon), a)) = '23P01:stylist_busy', 'one stylist, two bookings at once: never';
  assert t.hint_of(format('select t.sy_book(%L, 60, %L)', t.sy_at(10, 0, mon), a)) = 'no error', 'the hour after is hers to take';
  -- a booking that is cancelled, or never came, frees her
  update public.appointments set status = 'no_show' where id = x;
  assert t.hint_of(format('select t.sy_book(%L, 60, %L)', t.sy_at(9, 0, mon + 14), a)) = 'no error';
  assert t.hint_of(format('select t.sy_book(%L, 60, %L)', t.sy_at(9, 0, mon), a)) = 'no error', '09:00 again, hers since the no-show';
end $$;
rollback;

\echo '== S5b the team books any time, the server only when somebody works'
begin;
do $$
declare a uuid; b uuid; mon integer := t.sy_dow(1); mornings jsonb := '[{"day_of_week":1,"start_time":"09:00","end_time":"13:00"}]';
begin
  perform t.as_service();
  perform t.sy_open();
  a := t.sy_add('Ama', null, true, mornings);
  b := t.sy_add('Beatrice', null, true, mornings);
  assert t.hint_of(format('select t.sy_book(%L)', t.sy_at(15, 0, mon))) = '23P01:', 'the server: nobody works then';
  assert t.sy_team_book('0b', t.sy_at(15, 0, mon)) = 'no error', 'staff may book any time';
  assert t.sy_who(t.sy_last()) = 'Ama', 'and are given a stylist all the same (the first of the list)';
  assert t.sy_team_book('0b', t.sy_at(15, 0, mon), 60, a) = '23P01:stylist_busy', 'staff choosing Ama while she has it';
  assert t.sy_team_book('0b', t.sy_at(15, 0, mon), 60, b) = 'no error';
  assert t.sy_who(t.sy_last()) = 'Beatrice', 'choosing the other: she does not work then, and it is allowed';
  assert t.sy_team_book('0b', t.sy_at(15, 0, mon)) = '23P01:', 'both busy: full, for staff too';
end $$;
rollback;

\echo '== S5c a booking and its login are the same person'
begin;
do $$
declare a uuid; b uuid; x uuid; y uuid; mon integer := t.sy_dow(1);
begin
  perform t.as_service();
  perform t.sy_open();
  a := t.sy_add('Ama', t.u('0b'));
  b := t.sy_add('Beatrice');
  update public.business_settings set booking_capacity = 5 where business_id = t.ow();
  x := t.sy_book(t.sy_at(10, 0, mon), 60, a);
  assert (select assigned_to from public.appointments where id = x) = t.u('0b'), 'with a login: the booking is the login''s';
  y := t.sy_book(t.sy_at(10, 0, mon), 60, b);
  assert (select assigned_to from public.appointments where id = y) is null, 'without one: nobody''s';
  -- a booking that only names the login gets the stylist
  y := gen_random_uuid();
  insert into public.appointments (id, business_id, contact_id, start_time, end_time, status, source, assigned_to)
  values (y, t.ow(), t.ow_nameless('Eve'), t.sy_at(12, 0, mon), t.sy_at(13, 0, mon), 'confirmed', 'manual', t.u('0b'));
  assert t.sy_who(y) = 'Ama';
  -- and not twice at once, by either name
  assert t.hint_of(format('select t.sy_book(%L, 60, %L)', t.sy_at(12, 0, mon), a)) = '23P01:stylist_busy';
  -- a stylist given with another login: the login follows the stylist
  update public.appointments set assigned_to = t.u('0c'), stylist_id = b where id = y;
  assert (select assigned_to from public.appointments where id = y) is null and t.sy_who(y) = 'Beatrice';
end $$;
rollback;

\echo '== S5d a stylist who has been let go keeps their bookings and is given no more'
begin;
do $$
declare a uuid; b uuid; x uuid; r jsonb; mon integer := t.sy_dow(1);
begin
  perform t.as_service();
  perform t.sy_open();
  a := t.sy_add('Ama');
  b := t.sy_add('Beatrice');
  x := t.sy_book(t.sy_at(10, 0, mon), 60, b);
  perform t.sy_book(t.sy_at(11, 0, mon), 60, b);
  assert t.ow_do('0b', format('select public.archive_stylist(%L, true)', b)) = '42501:manager_only';
  r := t.ow_ask('0a', format('select public.archive_stylist(%L, true)', b));
  assert (r ->> 'upcoming')::integer = 2, 'two bookings to come stay with her';
  assert (select count(*) from public.appointments where stylist_id = b) = 2;
  assert t.hint_of(format('select t.sy_book(%L, 60, %L)', t.sy_at(12, 0, mon), b)) = '23514:stylist_gone', 'no new booking';
  assert t.sy_who(t.sy_book(t.sy_at(10, 0, mon))) = 'Ama', 'and none is given to her';
  update public.appointments set status = 'checked_in' where id = x;
  assert (select status from public.appointments where id = x) = 'checked_in' and t.sy_who(x) = 'Beatrice', 'her old booking goes on';
  assert exists (select 1 from public.audit_log where entity = 'stylists' and entity_id = b and action = 'changed' and changes ? 'archived_at'), 'letting her go shows under Activity';
  -- her name is free again, and she can come back
  assert t.ow_do('0c', 'select public.save_stylist(null, ''Beatrice'')') = 'no error';
  assert t.ow_do('0c', format('select public.archive_stylist(%L, false)', b)) = '23505:name_taken', 'but not beside another of the same name';
  assert t.ow_do('0c', format('select public.save_stylist(%L, ''Beatrice'')', b)) = '23514:archived', 'and an old one is not edited';
  assert t.ow_do('0c', format('select public.archive_stylist(%L, true)', gen_random_uuid())) = 'P0002:gone';
end $$;
rollback;

\echo '== S6 a booking moved by the server keeps its stylist when they can take the new time, and is given another when not; the team is told'
begin;
do $$
declare a uuid; b uuid; x uuid; y uuid; z uuid; mon integer := t.sy_dow(1);
begin
  perform t.as_service();
  perform t.sy_open();
  a := t.sy_add('Ama');
  b := t.sy_add('Beatrice');
  x := t.sy_book(t.sy_at(10, 0, mon), 60, a);
  y := t.sy_book(t.sy_at(12, 0, mon), 60, a);

  -- to a time Ama has: Beatrice is given it
  update public.appointments set start_time = t.sy_at(12, 0, mon), end_time = t.sy_at(13, 0, mon) where id = x;
  assert t.sy_who(x) = 'Beatrice' and t.sy_who(y) = 'Ama', 'the server moved it';
  -- to a time she is free: she keeps it
  update public.appointments set start_time = t.sy_at(14, 0, mon), end_time = t.sy_at(15, 0, mon) where id = y;
  assert t.sy_who(y) = 'Ama';
  -- the team moving one to a time its stylist has: told, and it stays where it was
  z := t.sy_book(t.sy_at(16, 0, mon), 60, a);
  assert t.ow_do('0b', format('update public.appointments set start_time = %L, end_time = %L where id = %L', t.sy_at(14, 0, mon), t.sy_at(15, 0, mon), z)) = '23P01:stylist_busy';
  assert (select start_time from public.appointments where id = z) = t.sy_at(16, 0, mon);
  -- the team changing the stylist of one: to a free one
  assert t.ow_do('0b', format('update public.appointments set stylist_id = %L where id = %L', b, z)) = 'no error';
  assert t.sy_who(z) = 'Beatrice';
  -- to nobody: the first free one is given (the one with fewer that day, Ama)
  assert t.ow_do('0b', format('update public.appointments set stylist_id = null where id = %L', z)) = 'no error';
  assert t.sy_who(z) in ('Ama', 'Beatrice');
  -- a stylist of another business: not a thing
  assert t.ow_do('0b', format('update public.appointments set stylist_id = %L where id = %L', gen_random_uuid(), z)) like '23503:%', 'not a stylist at all';
end $$;
rollback;

\echo '== S6b a booking made before there were stylists goes on without one, and is given one when it is moved'
begin;
do $$
declare a uuid; x uuid; y uuid; mon integer := t.sy_dow(1);
begin
  perform t.as_service();
  perform t.sy_open();
  update public.business_settings set booking_capacity = 3 where business_id = t.ow();
  x := t.sy_book(t.sy_at(10, 0, mon));
  a := t.sy_add('Ama');
  assert t.sy_who(x) = 'nobody';
  update public.appointments set status = 'checked_in' where id = x;
  assert t.sy_who(x) = 'nobody' and (select status from public.appointments where id = x) = 'checked_in', 'it goes on as it was';
  y := t.sy_book(t.sy_at(11, 0, mon));
  update public.appointments set start_time = t.sy_at(13, 0, mon), end_time = t.sy_at(14, 0, mon) where id = y;
  assert t.sy_who(y) = 'Ama';
  update public.appointments set start_time = t.sy_at(15, 0, mon), end_time = t.sy_at(16, 0, mon) where id = x;
  assert t.sy_who(x) = 'Ama', 'moved: it is given one';
end $$;
rollback;

\echo '== S7 a visit carries its stylist, and who may change it'
begin;
do $$
declare a uuid; b uuid; f uuid; x uuid; v uuid; w uuid; c uuid; mon integer := t.sy_dow(1);
begin
  perform t.as_service();
  perform t.sy_open();
  a := t.sy_add('Ama');
  b := t.sy_add('Beatrice', t.u('0b'));
  insert into public.stylists (business_id, name) values (t.b(), 'Foreign') returning id into f;

  -- the visit made from a booking
  x := t.sy_book(t.sy_at(10, 0, mon), 60, a);
  update public.appointments set status = 'checked_in' where id = x;
  v := (select id from public.visits where appointment_id = x);
  assert (select stylist_id from public.visits where id = v) = a, 'the visit made from the booking has its stylist';
  assert (select served_by from public.visits where id = v) is null, 'a stylist without a login: nobody';

  -- the team says who does the work
  assert t.ow_do('0b', format('update public.visits set stylist_id = %L where id = %L', b, v)) like '42501:%', 'not by hand';
  assert t.ow_do('0b', format('select public.set_visit_stylist(%L, %L)', v, b)) = 'no error';
  assert (select stylist_id from public.visits where id = v) = b and (select served_by from public.visits where id = v) = t.u('0b'), 'her login serves it';
  assert t.ow_do('0b', format('select public.set_visit_stylist(%L, %L)', v, f)) = '22023:bad_stylist', 'not another business''s';
  assert t.ow_do('0b', format('select public.set_visit_stylist(%L, %L)', v, gen_random_uuid())) = '22023:bad_stylist';
  assert t.ow_do('0f', format('select public.set_visit_stylist(%L, %L)', v, a), t.b()) = 'P0002:gone', 'nor somebody else''s visit';
  assert t.ow_do('0b', format('select public.set_visit_stylist(%L, null)', v)) = 'no error';
  assert (select stylist_id from public.visits where id = v) is null and (select served_by from public.visits where id = v) = t.u('0b'), 'nobody: the login that served stays';
  assert not exists (select 1 from public.audit_log where entity = 'visits' and entity_id = v), 'an open visit is not news';

  -- a finished sale: today it is anybody's; from an earlier day the owner's
  c := t.ow_nameless('Brigitte');
  w := t.ow_visit(c, 20000, 20000, '0 seconds');
  assert t.ow_do('0b', format('select public.set_visit_stylist(%L, %L)', w, a)) = 'no error';
  assert (select stylist_id from public.visits where id = w) = a, 'today';
  assert exists (select 1 from public.audit_log where entity = 'visits' and entity_id = w and changes ? 'stylist'), 'but a finished sale''s is written down';
  w := t.ow_visit(t.ow_nameless('Carole'), 20000, 20000, '3 days');
  update public.visits set stylist_id = a where id = w;
  assert t.ow_do('0b', format('select public.set_visit_stylist(%L, %L)', w, b)) = '42501:owner_changes_past_sales', 'earlier days: staff';
  assert t.ow_do('0a', format('select public.set_visit_stylist(%L, %L)', w, b)) = '42501:owner_changes_past_sales', 'a manager';
  assert (select stylist_id from public.visits where id = w) = a;
  assert t.ow_do('0a', format('select public.set_visit_stylist(%L, %L)', w, a)) = 'no error', 'the same one: nothing to change';
  assert t.ow_do('0c', format('select public.set_visit_stylist(%L, %L)', w, b)) = 'no error';
  assert (select stylist_id from public.visits where id = w) = b, 'the owner';
  -- a stylist let go still has their visits
  update public.stylists set archived_at = now() where id = a;
  assert t.ow_do('0c', format('select public.set_visit_stylist(%L, %L)', w, a)) = '22023:bad_stylist', 'but is not given another';
end $$;
rollback;

-- The row of the report that is about this stylist.
create or replace function t.sy_row(p_report jsonb, p_name text) returns jsonb language sql as $$
  select r from jsonb_array_elements(p_report -> 'rows') r where r ->> 'name' = p_name
$$;
-- A finished visit of O, of a stylist (null: nobody): a service of that price, and what was sold with it.
create or replace function t.sy_sale(p_stylist uuid, p_service integer, p_product integer default 0, p_discount integer default 0, p_when timestamptz default now(), p_status public.visit_status default 'completed') returns uuid language plpgsql as $$
declare v uuid := gen_random_uuid(); c uuid := t.ow_nameless('Buyer ' || left(gen_random_uuid()::text, 6));
begin
  insert into public.visits (id, business_id, contact_id, status, checked_in_at, completed_at, first_completed_at, amount_paid, payment_method, stylist_id)
  values (v, t.ow(), c, p_status, p_when, case when p_status = 'completed' then p_when end, case when p_status = 'completed' then p_when end, p_service + p_product - p_discount, 'cash', p_stylist);
  insert into public.visit_items (business_id, visit_id, item_type, item_name, unit_price) values (t.ow(), v, 'service', 'Braids', p_service);
  if p_product > 0 then
    insert into public.visit_items (business_id, visit_id, item_type, item_name, unit_price) values (t.ow(), v, 'product', 'Oil', p_product);
  end if;
  if p_discount > 0 then
    update public.visits set discount_amount = p_discount where id = v;
  end if;
  return v;
end $$;
grant execute on all functions in schema t to public;

\echo '== S8 what the stylists did in a month, and their share'
begin;
do $$
declare a uuid; b uuid; r jsonb; row jsonb; m date := date_trunc('month', (now() at time zone 'UTC'))::date;
begin
  perform t.as_service();
  perform t.sy_open();
  a := t.sy_add('Ama');
  b := t.sy_add('Beatrice');
  perform t.sy_add('Carine');
  assert t.ow_do('0a', format('select public.set_stylist_rate(%L, 40)', a)) = 'no error';
  assert t.ow_do('0a', format('select public.set_stylist_rate(%L, 50)', b)) = 'no error';

  -- Ama: 20000 of services, and 10000 of services and 5000 of products with 1500 off (the services' part of the 13500 paid is 9000)
  perform t.sy_sale(a, 20000);
  perform t.sy_sale(a, 10000, 5000, 1500);
  perform t.sy_sale(b, 30000);
  perform t.sy_sale(null, 8000);
  perform t.sy_sale(a, 99999, 0, 0, now(), 'cancelled');

  assert t.ow_do('0b', format('select public.stylist_commission(%L)', m)) = '42501:manager_only', 'staff do not see it';
  assert t.ow_do('0f', format('select public.stylist_commission(%L)', m)) like '42501:%', 'nor another business''s owner';
  assert t.ow_do('0a', format('select public.stylist_commission(%L)', m)) = 'no error';
  r := t.ow_ask('0a', format('select public.stylist_commission(%L)', m));
  assert r ->> 'month' = m::text;
  row := t.sy_row(r, 'Ama');
  assert (row ->> 'visits')::integer = 2 and (row ->> 'services')::bigint = 29000, 'Ama: 20000 and 9000';
  assert (row ->> 'percent')::numeric = 40 and (row ->> 'commission')::bigint = 11600, 'at 40 percent';
  assert not (row ->> 'changed')::boolean and not (row ->> 'archived')::boolean;
  row := t.sy_row(r, 'Beatrice');
  assert (row ->> 'visits')::integer = 1 and (row ->> 'services')::bigint = 30000 and (row ->> 'commission')::bigint = 15000;
  row := t.sy_row(r, 'Carine');
  assert (row ->> 'visits')::integer = 0 and (row ->> 'commission')::bigint = 0 and row -> 'percent' = 'null'::jsonb, 'one who did nothing, with no share set';
  assert (r -> 'none' ->> 'visits')::integer = 1 and (r -> 'none' ->> 'services')::bigint = 8000, 'what nobody did';
  assert jsonb_array_length(r -> 'rows') = 3;

  -- a stylist let go is in the report when they did something
  update public.stylists set archived_at = now() where id = b;
  update public.stylists set archived_at = now() where name = 'Carine';
  r := t.ow_ask('0a', format('select public.stylist_commission(%L)', m));
  assert jsonb_array_length(r -> 'rows') = 2 and (t.sy_row(r, 'Beatrice') ->> 'archived')::boolean, 'Beatrice did, Carine did not';
  update public.stylists set archived_at = null where id = b;
  update public.stylists set archived_at = null where name = 'Carine';

  -- which month: a month of the last two years, and its first day
  assert t.ow_do('0a', format('select public.stylist_commission(%L)', (m + interval '1 month')::date)) = '22023:bad_month';
  assert t.ow_do('0a', format('select public.stylist_commission(%L)', m + 3)) = '22023:bad_month', 'the first day of it';
  assert t.ow_do('0a', format('select public.stylist_commission(%L)', (m - interval '30 months')::date)) = '22023:bad_month';
  assert t.ow_do('0a', 'select public.stylist_commission(null)') = '22023:bad_month';
  assert (t.ow_ask('0a', format('select public.stylist_commission(%L)', (m - interval '1 month')::date)) -> 'none' ->> 'visits')::integer = 0, 'last month: nothing yet';
end $$;
rollback;

\echo '== S8b the share is the one that held on the day, and a change never moves a month that is over'
begin;
do $$
declare a uuid; r jsonb; row jsonb; old date; today date := (now() at time zone 'UTC')::date;
begin
  perform t.as_service();
  perform t.sy_open();
  a := t.sy_add('Ama');
  old := date_trunc('month', (now() at time zone 'UTC') - interval '40 days')::date;

  -- the first share holds for everything before it, too
  assert t.ow_do('0a', format('select public.set_stylist_rate(%L, 30)', a)) = 'no error';
  assert (select from_day from public.stylist_rates where stylist_id = a) = date '2000-01-01';
  perform t.sy_sale(a, 10000, 0, 0, (old + 2)::timestamp at time zone 'UTC' + interval '12 hours');
  perform t.sy_sale(a, 10000, 0, 0, (old + 20)::timestamp at time zone 'UTC' + interval '12 hours');
  r := t.ow_ask('0a', format('select public.stylist_commission(%L)', old));
  row := t.sy_row(r, 'Ama');
  assert (row ->> 'commission')::bigint = 6000 and (row ->> 'percent')::numeric = 30 and not (row ->> 'changed')::boolean, '30 percent of 20000';

  -- from a day in that month on: 40
  insert into public.stylist_rates (business_id, stylist_id, from_day, percent) values (t.ow(), a, old + 10, 40);
  r := t.ow_ask('0a', format('select public.stylist_commission(%L)', old));
  row := t.sy_row(r, 'Ama');
  assert (row ->> 'commission')::bigint = 7000 and (row ->> 'percent')::numeric = 40 and (row ->> 'changed')::boolean, '30 percent of the first, 40 of the second; changed in the month';

  -- a change now holds from today: that month is as it was
  assert t.ow_do('0a', format('select public.set_stylist_rate(%L, 60)', a)) = 'no error';
  assert (select count(*) from public.stylist_rates where stylist_id = a) = 3 and (select max(from_day) from public.stylist_rates where stylist_id = a) = today;
  assert (t.sy_row(t.ow_ask('0a', format('select public.stylist_commission(%L)', old)), 'Ama') ->> 'commission')::bigint = 7000, 'last month does not move';
  perform t.sy_sale(a, 10000);
  assert (t.sy_row(t.ow_ask('0a', format('select public.stylist_commission(%L)', date_trunc('month', today)::date)), 'Ama') ->> 'commission')::bigint = 6000, 'this month: 60 percent';
  -- twice in a day: the day's share is replaced, not added
  assert t.ow_do('0a', format('select public.set_stylist_rate(%L, 70)', a)) = 'no error';
  assert (select count(*) from public.stylist_rates where stylist_id = a) = 3;
  assert t.ow_do('0a', format('select public.set_stylist_rate(%L, 70)', a)) = 'no error';
  assert (select count(*) from public.stylist_rates where stylist_id = a) = 3, 'the same again: nothing';
  assert (select count(*) from public.audit_log where entity = 'stylists' and entity_id = a and changes ? 'commission') = 3, 'each change shows under Activity';
  assert (select changes -> 'commission' from public.audit_log where entity = 'stylists' and entity_id = a and changes ? 'commission' order by id desc limit 1) = '["60.00", "70.00"]'::jsonb;
end $$;
rollback;

\echo '== S8c who sees what a stylist is paid'
begin;
do $$
declare a uuid;
begin
  perform t.as_service();
  a := t.sy_add('Ama');
  assert t.ow_do('0b', format('select public.set_stylist_rate(%L, 40)', a)) = '42501:manager_only';
  assert t.ow_do('0a', format('select public.set_stylist_rate(%L, 101)', a)) = '22023:bad_percent';
  assert t.ow_do('0a', format('select public.set_stylist_rate(%L, -1)', a)) = '22023:bad_percent';
  assert t.ow_do('0a', format('select public.set_stylist_rate(%L, null)', a)) = '22023:bad_percent';
  assert t.ow_do('0a', format('select public.set_stylist_rate(%L, 40)', gen_random_uuid())) = 'P0002:gone';
  assert t.ow_do('0f', format('select public.set_stylist_rate(%L, 40)', a), t.b()) = 'P0002:gone', 'not another business''s stylist';
  assert t.ow_do('0a', format('select public.set_stylist_rate(%L, 40.555)', a)) = 'no error';
  assert (select percent from public.stylist_rates where stylist_id = a) = 40.56;
  assert (t.ow_ask('0a', 'select to_jsonb(count(*)) from public.stylist_rates'))::text::integer = 1 and (t.ow_ask('0c', 'select to_jsonb(count(*)) from public.stylist_rates'))::text::integer = 1;
  assert (t.ow_ask('0b', 'select to_jsonb(count(*)) from public.stylist_rates'))::text::integer = 0, 'staff read none of it';
  assert (t.ow_ask('0b', 'select to_jsonb(count(*)) from public.stylists'))::text::integer = 1, 'but who the stylists are';
  assert (t.ow_ask('0f', 'select to_jsonb(count(*)) from public.stylists', t.b()))::text::integer = 0, 'and nobody from another business';
end $$;
rollback;

\echo '== S9 the online page: who can be chosen, their times, and a booking with them'
begin;
do $$
declare a uuid; b uuid; f uuid; r jsonb; mon integer := t.sy_dow(1); n integer; appt uuid;
begin
  perform t.as_service();
  perform t.sy_open();
  update public.business_settings set checkin_slug = 'salon-s', web_booking_enabled = true, booking_auto_confirm = true, booking_horizon_days = 90 where business_id = t.ow();
  assert public.public_booking_stylists('salon-s') = '[]'::jsonb, 'none yet';
  a := t.sy_add('Ama', null, true, '[{"day_of_week":1,"start_time":"09:00","end_time":"13:00"}]');
  b := t.sy_add('Beatrice');
  insert into public.stylists (business_id, name) values (t.b(), 'Foreign') returning id into f;
  update public.business_settings set booking_capacity = 5 where business_id = t.ow();

  r := public.public_booking_stylists('Salon-S');
  assert jsonb_array_length(r) = 2 and r -> 0 ->> 'name' = 'Ama' and r -> 1 ->> 'name' = 'Beatrice' and r -> 0 ->> 'id' = a::text, 'in the order of the list';
  assert not (r -> 0 ? 'user_id') and not (r -> 0 ? 'commission'), 'names only';
  assert public.public_booking_stylists('nowhere') = '[]'::jsonb;
  update public.stylists set archived_at = now() where id = b;
  assert jsonb_array_length(public.public_booking_stylists('salon-s')) = 1, 'not the ones who have gone';
  update public.stylists set archived_at = null where id = b;

  -- the times: anyone's, or the one chosen
  assert jsonb_array_length(public.public_booking_slots('salon-s', t.sy_day(mon), 1)) = 8;
  assert jsonb_array_length(public.public_booking_slots('salon-s', t.sy_day(mon), 1, null, a)) = 4, 'Ama''s mornings';
  assert jsonb_array_length(public.public_booking_slots('salon-s', t.sy_day(mon), 1, null, f)) = 0, 'nobody of another business';

  -- a booking with Ama
  r := public.submit_public_booking(p_slug => 'salon-s', p_full_name => 'Eve Mbarga', p_phone_e164 => '+237699000111', p_slot_start => t.sy_at(10, 0, mon), p_stylist_id => a);
  appt := (r ->> 'appointment_id')::uuid;
  assert t.sy_who(appt) = 'Ama' and r ->> 'stylist' = 'Ama';
  -- the same time with her again: just taken; with anyone: Beatrice
  assert t.hint_of(format('select public.submit_public_booking(p_slug => ''salon-s'', p_full_name => ''Fanny'', p_phone_e164 => ''+237699000112'', p_slot_start => %L, p_stylist_id => %L)', t.sy_at(10, 0, mon), a)) = '23P01:', 'she is busy then';
  r := public.submit_public_booking(p_slug => 'salon-s', p_full_name => 'Fanny Tchoua', p_phone_e164 => '+237699000112', p_slot_start => t.sy_at(10, 0, mon));
  assert r ->> 'stylist' = 'Beatrice', 'anyone: the one who is free';
  assert t.hint_of(format('select public.submit_public_booking(p_slug => ''salon-s'', p_full_name => ''Gaby'', p_phone_e164 => ''+237699000113'', p_slot_start => %L, p_stylist_id => %L)', t.sy_at(11, 0, mon), f)) = '22023:', 'another business''s stylist';
  assert t.hint_of(format('select public.submit_public_booking(p_slug => ''salon-s'', p_full_name => ''Gaby'', p_phone_e164 => ''+237699000113'', p_slot_start => %L, p_stylist_id => %L)', t.sy_at(15, 0, mon), a)) = '23P01:', 'a time she does not work';
  update public.stylists set archived_at = now() where id = b;
  assert t.hint_of(format('select public.submit_public_booking(p_slug => ''salon-s'', p_full_name => ''Gaby'', p_phone_e164 => ''+237699000113'', p_slot_start => %L, p_stylist_id => %L)', t.sy_at(11, 0, mon), b)) = '22023:', 'one who has gone';
  -- without the stylist's id the page of a business with no stylists is what it was
  delete from public.appointments where business_id = t.ow();
  delete from public.stylists where business_id = t.ow();
  assert jsonb_array_length(public.public_booking_slots('salon-s', t.sy_day(mon), 1)) = 8;
  r := public.submit_public_booking(p_slug => 'salon-s', p_full_name => 'Hana Biya', p_phone_e164 => '+237699000114', p_slot_start => t.sy_at(10, 0, mon));
  assert r ->> 'stylist' is null and t.sy_who((r ->> 'appointment_id')::uuid) = 'nobody';
end $$;
rollback;

\echo '== S10 the days to wait for, and the waiting list looking again'
begin;
do $$
declare a uuid; b uuid; mon integer := t.sy_dow(1); tue integer := t.sy_dow(2); days date[];
begin
  perform t.as_service();
  perform t.sy_open();
  assert (select count(*) from public.open_days(t.sy_day(mon), 7, t.ow())) = 7, 'no stylists: all the business''s days';
  a := t.sy_add('Ama', null, true, '[{"day_of_week":1,"start_time":"09:00","end_time":"13:00"}]');
  select array_agg(day order by day) into days from public.open_days(t.sy_day(mon), 7, t.ow());
  assert days = array[t.sy_day(mon)], 'only Ama, who works Mondays: Mondays';
  b := t.sy_add('Beatrice');
  assert (select count(*) from public.open_days(t.sy_day(mon), 7, t.ow())) = 7, 'Beatrice works every day';
  insert into public.stylist_days_off (business_id, stylist_id, start_date, end_date) values (t.ow(), b, t.sy_day(tue), t.sy_day(tue));
  select array_agg(day order by day) into days from public.open_days(t.sy_day(mon), 7, t.ow());
  assert not (t.sy_day(tue) = any (days)) and cardinality(days) = 6, 'Tuesday: Beatrice is off and Ama does not work it';
  update public.stylists set archived_at = now() where id = b;
  assert (select count(*) from public.open_days(t.sy_day(mon), 7, t.ow())) = 1, 'a stylist who has gone does not count';
  update public.stylists set archived_at = now() where id = a;
  assert (select count(*) from public.open_days(t.sy_day(mon), 7, t.ow())) = 7, 'none left: the business''s own days';

  -- a change of who works looks at the days people wait for
  insert into public.contacts (id, business_id, full_name, whatsapp_user_id) values ('c0000000-0000-4000-8000-000000000044', t.ow(), 'Waiting', 'CM.sy44');
  insert into public.waitlist_entries (business_id, contact_id, day, part_of_day, status, source) values (t.ow(), 'c0000000-0000-4000-8000-000000000044', t.sy_day(mon), 'any', 'waiting', 'staff');
  delete from public.waitlist_checks where business_id = t.ow();
  update public.stylists set archived_at = null where id = a;
  assert exists (select 1 from public.waitlist_checks where business_id = t.ow() and day = t.sy_day(mon)), 'a stylist coming back';
  delete from public.waitlist_checks where business_id = t.ow();
  assert t.ow_do('0c', format('select public.save_stylist(%L, ''Ama'', null, true, %L)', a, '[{"day_of_week":2,"start_time":"09:00","end_time":"12:00"}]')) = 'no error';
  assert exists (select 1 from public.waitlist_checks where business_id = t.ow() and day = t.sy_day(mon)), 'other hours';
  delete from public.waitlist_checks where business_id = t.ow();
  delete from public.stylist_days_off where stylist_id = b;
  assert exists (select 1 from public.waitlist_checks where business_id = t.ow() and day = t.sy_day(mon)), 'a day off taken back';
end $$;
rollback;
\echo '44_stylists: all passed'
