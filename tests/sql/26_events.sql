\set ON_ERROR_STOP on
-- Events and webinars (migration 20261214180000). Run after 25_referral_rewards.sql (t.as_user, t.as_service, t.hint_of, t.ada/t.bo/t.cy,
-- t.rcat/t.ritem/t.rule, t.sale, t.newcomer, t.friend, t.settle; business A: owner 0c, staff 0b, customers Ada and Bo; B: owner 0f, customer Cy).
-- Every block runs in a transaction that is rolled back.
set timezone = 'UTC';

-- An event of business A: published, in two days, two hours long, unless said otherwise (title, kind, location, url, starts, ends, capacity, status).
create or replace function t.ev(p_extra jsonb default '{}') returns uuid language plpgsql as $$
declare v uuid := gen_random_uuid();
begin
  insert into public.events (id, business_id, title, kind, location, online_url, starts_at, ends_at, capacity, status)
  values (v, t.a(), coalesce(p_extra ->> 'title', 'Event ' || left(v::text, 4)), coalesce(p_extra ->> 'kind', 'in_person'), coalesce(p_extra ->> 'location', 'The salon'), p_extra ->> 'url',
          coalesce((p_extra ->> 'starts')::timestamptz, now() + interval '2 days'), coalesce((p_extra ->> 'ends')::timestamptz, now() + interval '2 days 2 hours'),
          (p_extra ->> 'capacity')::int, coalesce(p_extra ->> 'status', 'published'));
  return v;
end $$;
-- An event that is going on now (it began half an hour ago): attendance can be ticked.
create or replace function t.evnow(p_extra jsonb default '{}') returns uuid language sql as $$
  select t.ev(jsonb_build_object('starts', (now() - interval '30 minutes')::text, 'ends', (now() + interval '2 hours')::text) || p_extra)
$$;
-- A sign-up by a person with a name and a number (or a customer who is signed in), through a link with a code or not.
create or replace function t.su(p_event uuid, p_name text, p_phone text, p_ref text default null) returns jsonb language sql as $$
  select public.event_sign_up(t.a(), p_event, p_name, p_phone, null, p_ref, 'page')
$$;
create or replace function t.suc(p_event uuid, p_contact uuid, p_ref text default null) returns jsonb language sql as $$
  select public.event_sign_up(t.a(), p_event, null, null, p_contact, p_ref, 'app')
$$;
-- Run a statement as one of the team (signed in for a moment): its error's code and hint, or 'no error'.
create or replace function t.team(p_who text, p_business uuid, p_sql text) returns text language plpgsql as $$
declare r text;
begin
  set local role authenticated;
  perform t.as_user(p_who, p_business);
  r := t.hint_of(p_sql);
  reset role;
  return r;
end $$;
-- The team ticks someone.
create or replace function t.tick(p_event uuid, p_contact uuid, p_status text default 'attended') returns boolean language sql as $$
  select public.set_event_attendance((select id from public.event_signups where event_id = p_event and contact_id = p_contact), p_status)
$$;
grant execute on all functions in schema t to public;

\echo '== E0 privileges: the server signs up and shows; the team ticks and adds; nobody writes sign-ups by hand; the owner writes events'
do $$
begin
  assert has_function_privilege('service_role', 'public.event_sign_up(uuid, uuid, text, text, uuid, text, text)', 'execute')
     and has_function_privilege('service_role', 'public.public_event(uuid, text, uuid)', 'execute')
     and has_function_privilege('service_role', 'public.customer_events(uuid, uuid)', 'execute')
     and not has_function_privilege('authenticated', 'public.event_sign_up(uuid, uuid, text, text, uuid, text, text)', 'execute')
     and not has_function_privilege('authenticated', 'public.public_event(uuid, text, uuid)', 'execute')
     and not has_function_privilege('authenticated', 'public.customer_events(uuid, uuid)', 'execute')
     and not has_function_privilege('anon', 'public.event_sign_up(uuid, uuid, text, text, uuid, text, text)', 'execute')
     and not has_function_privilege('anon', 'public.public_event(uuid, text, uuid)', 'execute');
  assert has_function_privilege('authenticated', 'public.set_event_attendance(uuid, text)', 'execute')
     and has_function_privilege('authenticated', 'public.add_event_attendee(uuid, uuid)', 'execute')
     and has_function_privilege('authenticated', 'public.remove_event_signup(uuid)', 'execute')
     and not has_function_privilege('anon', 'public.set_event_attendance(uuid, text)', 'execute')
     and not has_function_privilege('anon', 'public.remove_event_signup(uuid)', 'execute');
  assert has_table_privilege('authenticated', 'public.events', 'insert') and has_table_privilege('authenticated', 'public.events', 'update')
     and has_table_privilege('authenticated', 'public.event_signups', 'select')
     and not has_table_privilege('authenticated', 'public.event_signups', 'insert')
     and not has_table_privilege('authenticated', 'public.event_signups', 'update')
     and not has_table_privilege('authenticated', 'public.event_signups', 'delete')
     and not has_table_privilege('anon', 'public.events', 'select')
     and not has_table_privilege('anon', 'public.event_signups', 'select')
     and not has_function_privilege('authenticated', 'private.on_event_signup_rewards()', 'execute');
  -- (the functions made again keep to the server and the team)
  assert not has_function_privilege('anon', 'public.record_invite(uuid, text, uuid, text)', 'execute')
     and not has_function_privilege('authenticated', 'public.record_invite(uuid, text, uuid, text)', 'execute')
     and has_function_privilege('authenticated', 'public.pending_rewards()', 'execute')
     and not has_function_privilege('anon', 'public.pending_rewards()', 'execute')
     and not has_function_privilege('authenticated', 'private.referral_first_visit(uuid, timestamptz)', 'execute');
end $$;

\echo '== E1 what an event is: a title, times that make sense, a real https link, places, and an online event goes public with its link'
begin;
do $$
declare v uuid; w uuid;
begin
  perform t.as_service();
  v := t.ev('{"title":"Braiding evening"}');
  assert (select event_key ~ '^[0-9a-f]{12}$' from public.events where id = v), 'a key of twelve letters and digits';
  w := t.ev();
  assert (select event_key from public.events where id = v) <> (select event_key from public.events where id = w), 'each its own';
  assert t.hint_of(format('select t.ev(%L)', '{"title":"   "}')) like '23514:%', 'a title';
  assert t.hint_of(format('select t.ev(%L)', jsonb_build_object('title', repeat('x', 121)))) like '23514:%', 'a title of a sensible length';
  assert t.hint_of(format('select t.ev(%L)', jsonb_build_object('starts', (now() + interval '3 days')::text, 'ends', (now() + interval '2 days')::text))) like '23514:%', 'it ends after it begins';
  assert t.hint_of(format('select t.ev(%L)', jsonb_build_object('starts', (now() + interval '3 days')::text, 'ends', (now() + interval '30 days')::text))) like '23514:%', 'not for weeks';
  assert t.hint_of(format('select t.ev(%L)', '{"capacity":"0"}')) like '23514:%', 'at least one place';
  assert t.hint_of(format('select t.ev(%L)', '{"kind":"party"}')) like '23514:%', 'in person or online';
  assert t.hint_of(format('select t.ev(%L)', '{"status":"open"}')) like '23514:%', 'draft, published or cancelled';
  assert t.hint_of(format('select t.ev(%L)', '{"kind":"online","url":"http://meet.example/abc","status":"draft"}')) like '23514:%', 'the link is https';
  assert t.hint_of(format('select t.ev(%L)', '{"kind":"online","url":"https://meet.example/a b","status":"draft"}')) like '23514:%', 'no spaces in a link';
  -- An online event with no link: a draft is fine; published, it is not.
  v := t.ev('{"kind":"online","status":"draft"}');
  assert t.hint_of(format('select t.ev(%L)', '{"kind":"online"}')) like '23514:%', 'not public without its link';
  assert t.hint_of(format('update public.events set status = %L where id = %L', 'published', v)) like '23514:%', 'nor made public without it';
  update public.events set online_url = 'https://meet.example/room-1', status = 'published' where id = v;
  assert (select status = 'published' from public.events where id = v);
  assert t.hint_of(format('update public.events set online_url = null where id = %L', v)) like '23514:%', 'nor have its link taken away while public';
  -- A sign-up needs a person of the business and a way; one per person per event.
  perform t.suc(v, t.ada());
  assert t.hint_of(format('insert into public.event_signups (business_id, event_id, contact_id, via) values (%L, %L, %L, %L)', t.a(), v, t.ada(), 'staff')) like '23505:%', 'one each';
  assert t.hint_of(format('insert into public.event_signups (business_id, event_id, contact_id, via) values (%L, %L, %L, %L)', t.a(), v, t.cy(), 'staff')) like '23503:%', 'a customer of that business';
  assert t.hint_of(format('insert into public.event_signups (business_id, event_id, contact_id, via, status) values (%L, %L, %L, %L, %L)', t.a(), v, t.bo(), 'page', 'came')) like '23514:%', 'a status';
end $$;
rollback;

\echo '== E2 who writes events: the owner of that business; the team reads them; another business sees nothing'
begin;
do $$
declare v uuid;
begin
  perform t.as_service();
  v := t.ev('{"title":"Owner only"}');
  assert t.team('0b', t.a(), format('insert into public.events (business_id, title, starts_at, ends_at) values (%L, %L, now() + interval %L, now() + interval %L)', t.a(), 'By staff', '1 day', '1 day 1 hour')) like '42501:%', 'staff do not announce events';
  assert t.team('0c', t.a(), format('insert into public.events (business_id, title, starts_at, ends_at) values (%L, %L, now() + interval %L, now() + interval %L)', t.a(), 'By owner', '1 day', '1 day 1 hour')) = 'no error', 'the owner does';
  assert t.team('0f', t.b(), format('insert into public.events (business_id, title, starts_at, ends_at) values (%L, %L, now() + interval %L, now() + interval %L)', t.a(), 'Not theirs', '1 day', '1 day 1 hour')) like '42501:%', 'not for another business';
  set local role authenticated;
  perform t.as_user('0b', t.a());
  assert (select count(*) from public.events) = 2, 'staff read them (' || (select count(*) from public.events) || ')';
  assert (select count(*) from public.events where id = v and online_url is null) = 1;
  update public.events set title = 'Changed by staff' where id = v;
  assert (select title from public.events where id = v) = 'Owner only', 'staff change nothing';
  perform t.as_user('0f', t.b());
  assert (select count(*) from public.events) = 0, 'another business sees none';
  perform t.as_user('0c', t.a());
  update public.events set title = 'Changed by owner' where id = v;
  assert (select title from public.events where id = v) = 'Changed by owner';
  reset role;
end $$;
rollback;

\echo '== E3 the event page: published and cancelled ones only, the meeting link only to someone signed up'
begin;
do $$
declare pub uuid; draft uuid; gone uuid; online uuid; k text; r jsonb;
begin
  perform t.as_service();
  pub := t.ev('{"title":"Public one","description":"Come"}');
  draft := t.ev('{"status":"draft"}');
  gone := t.ev('{"status":"cancelled"}');
  online := t.ev('{"kind":"online","url":"https://meet.example/webinar"}');
  select event_key into k from public.events where id = pub;
  r := public.public_event(t.a(), k, null);
  assert r ->> 'title' = 'Public one' and r ->> 'status' = 'published' and (r ->> 'full') = 'false' and (r ->> 'signed_up') = 'false' and r ->> 'online_url' is null, 'the page: ' || r::text;
  assert public.public_event(t.a(), upper(k), null) ->> 'title' = 'Public one', 'any case';
  assert public.public_event(t.a(), (select event_key from public.events where id = draft), null) is null, 'a draft is not public';
  assert public.public_event(t.a(), (select event_key from public.events where id = gone), null) ->> 'status' = 'cancelled', 'a cancelled one says so';
  assert public.public_event(t.b(), k, null) is null, 'another business''s address';
  assert public.public_event(t.a(), 'nonexistent00', null) is null;
  assert public.public_event(t.a(), null, null) is null;
  -- The link: only once signed up.
  k := (select event_key from public.events where id = online);
  assert public.public_event(t.a(), k, null) ->> 'online_url' is null and public.public_event(t.a(), k, t.ada()) ->> 'online_url' is null, 'not before signing up';
  perform t.suc(online, t.ada());
  assert public.public_event(t.a(), k, t.ada()) ->> 'online_url' = 'https://meet.example/webinar' and (public.public_event(t.a(), k, t.ada()) ->> 'signed_up') = 'true', 'then it is shown';
  assert public.public_event(t.a(), k, t.bo()) ->> 'online_url' is null, 'not to somebody else';
  -- A business that is not active has no pages.
  update public.businesses set status = 'suspended' where id = t.a();
  assert public.public_event(t.a(), k, t.ada()) is null, 'a suspended business';
end $$;
rollback;

\echo '== E4 signing up: a new person becomes a contact, a known number is found, once only, and only while it is open'
begin;
do $$
declare e uuid; r jsonb; r2 jsonb; c uuid; old uuid; before_count int;
begin
  perform t.as_service();
  e := t.ev('{"kind":"online","url":"https://meet.example/room"}');
  r := t.su(e, '  Nina New ', '+237694000001');
  assert (r ->> 'ok') = 'true' and (r ->> 'already') = 'false' and r ->> 'online_url' = 'https://meet.example/room', 'signed up and told the link: ' || r::text;
  c := (r ->> 'contact_id')::uuid;
  assert (select full_name = 'Nina New' and phone_e164 = '+237694000001' and acquisition_source = 'event' and tags = array['Event'] and not marketing_opt_in from public.contacts where id = c), 'a new customer, from an event, with no marketing consent';
  assert (select status = 'registered' and via = 'page' and attended_at is null from public.event_signups where contact_id = c and event_id = e);
  -- Again: nothing changes.
  r2 := t.su(e, 'Nina Again', '+237694000001');
  assert (r2 ->> 'ok') = 'true' and (r2 ->> 'already') = 'true' and (r2 ->> 'contact_id')::uuid = c, 'the same person';
  assert (select count(*) from public.event_signups where event_id = e) = 1 and (select full_name from public.contacts where id = c) = 'Nina New', 'no second sign-up, no new name';
  -- A customer the business already knows, by number.
  old := t.newcomer('Old Pal', '+237694000002');
  update public.contacts set email = 'pal@example.com' where id = old;
  r := t.su(e, 'Someone Else', '+237694000002');
  assert (r ->> 'contact_id')::uuid = old, 'found by number';
  assert (select full_name = 'Old Pal' and email = 'pal@example.com' and acquisition_source is null from public.contacts where id = old), 'their name kept, and they are not relabelled as acquired by an event';
  assert (select count(*) from public.contacts where phone_e164 = '+237694000002' and business_id = t.a()) = 1, 'not a second contact';
  -- Signed in: no name or number needed; a contact of another business is refused.
  assert (t.suc(e, t.bo()) ->> 'ok') = 'true';
  assert (select via from public.event_signups where event_id = e and contact_id = t.bo()) = 'app';
  assert t.suc(e, t.cy()) = '{"ok": false, "reason": "unknown_contact"}'::jsonb, 'a customer of another business';
  -- A name and a real number are needed.
  assert t.hint_of(format('select t.su(%L, %L, %L)', e, '', '+237694000003')) = '22023:', 'a name';
  assert t.hint_of(format('select t.su(%L, %L, %L)', e, 'No Number', '12345')) = '22023:', 'a number';
  assert t.hint_of(format('select t.su(%L, %L, null)', e, 'No Number')) = '22023:', 'a number';
  assert t.hint_of(format('select public.event_sign_up(%L, %L, %L, %L, null, null, %L)', t.a(), e, 'Staff Way', '+237694000004', 'staff')) = '22023:', 'staff add people another way';
end $$;
rollback;

\echo '== E5 closed events: a draft, a cancelled one, another business''s, one that is over, one that is full'
begin;
do $$
declare draft uuid; gone uuid; over uuid; full_ uuid; other uuid; ok_ uuid; r jsonb; n int;
begin
  perform t.as_service();
  draft := t.ev('{"status":"draft"}');
  gone := t.ev('{"status":"cancelled"}');
  over := t.ev(jsonb_build_object('starts', (now() - interval '3 hours')::text, 'ends', (now() - interval '1 hour')::text));
  full_ := t.ev('{"capacity":"2"}');
  ok_ := t.ev('{"capacity":"3"}');
  assert t.su(draft, 'Dee Draft', '+237694100001') = '{"ok": false, "reason": "closed"}'::jsonb, 'a draft';
  assert t.su(gone, 'Gil Gone', '+237694100002') = '{"ok": false, "reason": "closed"}'::jsonb, 'a cancelled one';
  assert t.su(over, 'Olly Over', '+237694100003') = '{"ok": false, "reason": "over"}'::jsonb, 'one that is over';
  assert public.event_sign_up(t.b(), ok_, 'Bea Business', '+237694100004', null, null, 'page') = '{"ok": false, "reason": "closed"}'::jsonb, 'another business''s page';
  assert t.su(gen_random_uuid(), 'Nobody', '+237694100005') = '{"ok": false, "reason": "closed"}'::jsonb, 'no such event';
  assert not exists (select 1 from public.contacts where phone_e164 between '+237694100001' and '+237694100005'), 'nobody is made a contact by a closed event';
  -- A business that is not active takes none.
  update public.businesses set status = 'suspended' where id = t.a();
  assert t.su(ok_, 'Sue Suspended', '+237694100006') = '{"ok": false, "reason": "closed"}'::jsonb, 'a suspended business';
  update public.businesses set status = 'active' where id = t.a();
  -- Full: two places.
  assert (t.su(full_, 'First', '+237694100011') ->> 'ok') = 'true';
  assert (t.su(full_, 'Second', '+237694100012') ->> 'ok') = 'true';
  assert t.su(full_, 'Third', '+237694100013') = '{"ok": false, "reason": "full"}'::jsonb, 'the third is told it is full';
  assert (public.public_event(t.a(), (select event_key from public.events where id = full_), null) ->> 'full') = 'true', 'the page says full';
  assert (t.su(full_, 'First Again', '+237694100011') ->> 'already') = 'true', 'someone with a place is not told it is full';
  assert (t.suc(full_, t.ada()) ->> 'reason') = 'full', 'signed in: the same';
  -- The team may add people past the places (as a walk-in); and a place freed is given again.
  set local role authenticated; perform t.as_user('0b', t.a());
  perform public.add_event_attendee(full_, t.ada());
  reset role;
  assert (select count(*) from public.event_signups where event_id = full_) = 3, 'the team adds past the places';
  delete from public.event_signups where event_id = full_ and contact_id = t.ada();
  delete from public.event_signups where event_id = full_ and contact_id = (select id from public.contacts where phone_e164 = '+237694100012' and business_id = t.a());
  assert (t.su(full_, 'Third', '+237694100013') ->> 'ok') = 'true', 'a place freed is given';
  assert (select count(*) from public.event_signups where event_id = full_) = 2;
  -- An event with no limit.
  assert (t.su(t.ev(), 'Free For All', '+237694100020') ->> 'ok') = 'true';
end $$;
rollback;

\echo '== E6 the customer''s own list: coming, published events with whether they signed up and the link'
begin;
do $$
declare a uuid; b uuid; c uuid; gone uuid; draft uuid; over uuid; r jsonb;
begin
  perform t.as_service();
  a := t.ev('{"title":"Soon","starts":"2030-01-01T10:00:00Z","ends":"2030-01-01T12:00:00Z"}');
  b := t.ev('{"title":"Online later","kind":"online","url":"https://meet.example/later","starts":"2030-02-01T10:00:00Z","ends":"2030-02-01T12:00:00Z","capacity":"1"}');
  gone := t.ev('{"title":"Gone","status":"cancelled"}');
  draft := t.ev('{"title":"Draft","status":"draft"}');
  over := t.ev(jsonb_build_object('title', 'Over', 'starts', (now() - interval '3 hours')::text, 'ends', (now() - interval '1 hour')::text));
  perform t.suc(b, t.ada());
  r := public.customer_events(t.a(), t.ada());
  assert jsonb_array_length(r) = 2, 'published and not over: ' || r::text;
  assert r #>> '{0,title}' = 'Soon' and r #>> '{1,title}' = 'Online later', 'in the order of their dates';
  assert (r #>> '{0,signed_up}') = 'false' and r #>> '{0,online_url}' is null;
  assert (r #>> '{1,signed_up}') = 'true' and r #>> '{1,online_url}' = 'https://meet.example/later', 'their meeting link';
  r := public.customer_events(t.a(), t.bo());
  assert (r #>> '{1,signed_up}') = 'false' and r #>> '{1,online_url}' is null and (r #>> '{1,full}') = 'true', 'someone else: no link, and it is full';
  assert not (r::text like '%Draft%') and not (r::text like '%Gone%') and not (r::text like '%Over%');
  assert public.customer_events(t.b(), t.cy()) = '[]'::jsonb, 'another business has none of these';
  -- At most ten.
  for i in 1..12 loop perform t.ev(jsonb_build_object('starts', (now() + make_interval(days => 3, mins => i))::text, 'ends', (now() + make_interval(days => 3, mins => i + 60))::text)); end loop;
  assert jsonb_array_length(public.customer_events(t.a(), t.ada())) = 10, 'ten at most';
end $$;
rollback;

\echo '== E7 the team: ticks attendance (from an hour before), adds, removes; not for another business, not for a cancelled event'
begin;
do $$
declare e uuid; later uuid; gone uuid; s uuid; s2 uuid;
begin
  perform t.as_service();
  e := t.evnow();
  later := t.ev('{"starts":"2031-01-01T10:00:00Z","ends":"2031-01-01T12:00:00Z"}');
  perform t.suc(e, t.ada());
  perform t.suc(later, t.ada());
  s := (select id from public.event_signups where event_id = e and contact_id = t.ada());
  -- Staff tick.
  set local role authenticated; perform t.as_user('0b', t.a());
  assert public.set_event_attendance(s, 'attended');
  reset role;
  assert (select status = 'attended' and attended_at = now() from public.event_signups where id = s), 'attended, and when';
  assert t.team('0b', t.a(), format('select public.set_event_attendance(%L, %L)', s, 'no_show')) = 'no error';
  assert (select status = 'no_show' and attended_at is null from public.event_signups where id = s), 'a no-show has no time of coming';
  assert t.team('0b', t.a(), format('select public.set_event_attendance(%L, %L)', s, 'registered')) = 'no error';
  assert (select status = 'registered' and attended_at is null from public.event_signups where id = s);
  assert t.team('0b', t.a(), format('select public.set_event_attendance(%L, %L)', s, 'came')) = '22023:', 'a known status';
  -- Not for another business, not by someone who is not signed in.
  assert t.team('0f', t.b(), format('select public.set_event_attendance(%L, %L)', s, 'attended')) = 'P0002:', 'another business';
  assert t.team('0f', t.b(), format('select public.remove_event_signup(%L)', s)) = 'P0002:';
  assert t.team('0f', t.b(), format('select public.add_event_attendee(%L, %L)', e, t.ada())) = 'P0002:';
  assert (select status from public.event_signups where id = s) = 'registered';
  -- Too early: an event in the far future cannot have people ticked as having come (but can be left as they are).
  s2 := (select id from public.event_signups where event_id = later and contact_id = t.ada());
  assert t.team('0b', t.a(), format('select public.set_event_attendance(%L, %L)', s2, 'attended')) = '23514:too_early', 'not before it begins';
  assert t.team('0b', t.a(), format('select public.set_event_attendance(%L, %L)', s2, 'no_show')) = '23514:too_early';
  assert t.team('0b', t.a(), format('select public.set_event_attendance(%L, %L)', s2, 'registered')) = 'no error', 'back to registered is always fine';
  -- An hour before it begins is allowed.
  update public.events set starts_at = now() + interval '50 minutes', ends_at = now() + interval '3 hours' where id = later;
  assert t.team('0b', t.a(), format('select public.set_event_attendance(%L, %L)', s2, 'attended')) = 'no error', 'from an hour before';
  -- Adding: a customer of that business, once; the same sign-up if already there; the team's way.
  assert t.team('0b', t.a(), format('select public.add_event_attendee(%L, %L)', e, t.bo())) = 'no error';
  assert (select via = 'staff' from public.event_signups where event_id = e and contact_id = t.bo());
  assert public.add_event_attendee(e, t.bo()) = (select id from public.event_signups where event_id = e and contact_id = t.bo()), 'the same sign-up';
  assert (select count(*) from public.event_signups where event_id = e and contact_id = t.bo()) = 1;
  assert t.team('0b', t.a(), format('select public.add_event_attendee(%L, %L)', e, t.cy())) = 'P0002:', 'a customer of another business';
  -- Removing.
  assert t.team('0b', t.a(), format('select public.remove_event_signup(%L)', s)) = 'no error';
  assert not exists (select 1 from public.event_signups where id = s);
  assert t.hint_of(format('select public.remove_event_signup(%L)', s)) = 'P0002:', 'already gone';
  -- A cancelled event: nobody is ticked or added.
  gone := t.ev('{"status":"cancelled"}');
  assert t.hint_of(format('select public.add_event_attendee(%L, %L)', gone, t.ada())) = '23514:cancelled';
  update public.events set status = 'cancelled' where id = e;
  assert t.team('0b', t.a(), format('select public.set_event_attendance((select id from public.event_signups where event_id = %L limit 1), %L)', e, 'attended')) = '23514:cancelled', 'not for a cancelled event';
  assert t.team('0b', t.a(), format('select public.set_event_attendance((select id from public.event_signups where event_id = %L limit 1), %L)', e, 'registered')) = 'no error', 'a mistake can still be undone';
end $$;
rollback;

\echo '== E8 a friend''s link: a new person who signs up through it is recorded as brought; nobody else is'
begin;
do $$
declare e uuid; e2 uuid; code text; codebo text; neo uuid; r jsonb; visited uuid; known uuid; neo2 uuid;
begin
  perform t.as_service();
  e := t.ev();
  e2 := t.ev();
  code := public.referrer_code(t.a(), t.ada());
  codebo := public.referrer_code(t.a(), t.bo());
  -- A new person, through Ada's link.
  r := t.su(e, 'Neo Newcomer', '+237694200001', code);
  neo := (r ->> 'contact_id')::uuid;
  assert (r ->> 'ok') = 'true', 'signed up';
  assert (select referrer_id = t.ada() and via = 'event' and kind = 'invite' from public.attributions where invitee_id = neo), 'recorded as brought by Ada, by an event';
  assert not (r::text like '%' || code || '%'), 'nothing of the inviter in the answer';
  -- Brought by Ada first: Bo''s link to another event changes nothing.
  perform t.su(e2, 'Neo Newcomer', '+237694200001', codebo);
  assert (select referrer_id = t.ada() from public.attributions where invitee_id = neo), 'the first to bring them keeps them';
  -- A wrong code, a code of another business, a bad one: signed up all the same, nobody recorded.
  neo2 := (t.su(e, 'Neo Two', '+237694200002', 'ZZZZZZZZ') ->> 'contact_id')::uuid;
  assert (select count(*) from public.event_signups where contact_id = neo2) = 1 and not exists (select 1 from public.attributions where invitee_id = neo2), 'an unknown code does not stop the sign-up';
  neo2 := (t.su(e, 'Neo Three', '+237694200003', public.referrer_code(t.b(), t.cy())) ->> 'contact_id')::uuid;
  assert not exists (select 1 from public.attributions where invitee_id = neo2), 'a code of another business';
  neo2 := (t.su(e, 'Neo Four', '+237694200004', 'not a code at all!') ->> 'contact_id')::uuid;
  assert not exists (select 1 from public.attributions where invitee_id = neo2) and (select count(*) from public.event_signups where contact_id = neo2) = 1, 'garbage in the link';
  -- Not new: someone who has visited, someone known for days, someone who signed up for an event days ago.
  visited := t.newcomer('Has Visited', '+237694200005');
  insert into public.visits (business_id, contact_id, status, completed_at) values (t.a(), visited, 'completed', now() - interval '3 days');
  perform t.su(e, 'Has Visited', '+237694200005', code);
  assert not exists (select 1 from public.attributions where invitee_id = visited), 'a customer who has visited is not new';
  known := t.newcomer('Known From Events', '+237694200006');
  perform t.suc(e2, known);
  update public.event_signups set created_at = now() - interval '2 days' where contact_id = known;
  perform t.su(e, 'Known From Events', '+237694200006', code);
  assert not exists (select 1 from public.attributions where invitee_id = known), 'someone who signed up for an event before is not new';
  -- Not oneself.
  perform t.suc(e, t.ada(), code);
  assert not exists (select 1 from public.attributions where invitee_id = t.ada()), 'nobody brings themselves';
  -- Signing up again with the code does nothing new (once only).
  perform t.su(e, 'Neo Newcomer', '+237694200001', code);
  assert (select count(*) from public.attributions where referrer_id = t.ada() and kind = 'invite') = 1;
  -- The daily ceiling still holds: a customer who has brought twenty people today.
  for i in 1..19 loop
    perform t.su(e, 'Bulk ' || i, '+23769430' || lpad(i::text, 4, '0'), code);
  end loop;
  assert (select count(*) from public.attributions where referrer_id = t.ada() and kind = 'invite' and via = 'event') = 20, 'twenty through events';
  perform t.su(e, 'Bulk 20', '+237694309999', code);
  assert (select count(*) from public.attributions where referrer_id = t.ada() and kind = 'invite') = 20 and exists (select 1 from public.contacts where phone_e164 = '+237694309999'), 'the twenty-first signs up but is not counted';
  -- record_invite accepts the way only from the server; others are refused.
  assert t.hint_of(format('select public.record_invite(%L, %L, %L, %L)', t.a(), code, neo, 'carrier pigeon')) = '22023:';
end $$;
rollback;

\echo '== E9 a referral by an event: a friend ticked as attended counts like a first visit, and stops counting when un-ticked, removed or the event is deleted'
begin;
do $$
declare rule uuid; e uuid; f1 uuid; f2 uuid; g public.reward_grants; r jsonb;
begin
  perform t.as_service();
  rule := t.rule(null, 2, '{"kind":"friends","audience":"customers","percent":10,"days":30}');
  e := t.evnow('{"title":"Open evening"}');
  f1 := t.friend('Friend One', '+237695000001', t.ada());
  f2 := t.friend('Friend Two', '+237695000002', t.ada());
  perform t.suc(e, f1);
  perform t.suc(e, f2);
  perform t.settle();
  assert (select counted = 0 from private.reward_progress(t.ada()) where rule_id = rule), 'signing up is not coming';
  perform t.tick(e, f1);
  perform t.settle();
  assert (select counted = 1 and state = 'counting' from private.reward_progress(t.ada()) where rule_id = rule), 'one friend came';
  perform t.tick(e, f2);
  perform t.settle();
  select * into g from public.reward_grants where contact_id = t.ada() and rule_id = rule;
  assert g.status = 'pending' and g.source_count = 2, 'earned, and waiting for the owner: ' || coalesce(g.status, 'nothing');
  assert (select count(*) = 2 and bool_and(visit_id is null and signup_id is not null) from public.reward_grant_sources where grant_id = g.id), 'earned with the two events';
  -- The owner sees who, and what they came to.
  set local role authenticated; perform t.as_user('0c', t.a());
  r := public.pending_rewards();
  reset role;
  assert jsonb_array_length(r -> 0 -> 'friends') = 2 and r #>> '{0,friends,0,event}' = 'Open evening' and (r #>> '{0,friends,0,paid}') is null, 'the owner sees the event: ' || r::text;
  -- Un-ticked: the reward goes; ticked again: it comes back.
  perform t.tick(e, f2, 'no_show');
  perform t.settle();
  assert (select status from public.reward_grants where id = g.id) = 'withdrawn', 'one of them did not come after all';
  assert (select counted = 1 from private.reward_progress(t.ada()) where rule_id = rule);
  perform t.tick(e, f2);
  perform t.settle();
  assert (select count(*) from public.reward_grants where contact_id = t.ada() and status = 'pending') = 1, 'ticked again';
  -- "Undo" (back to just signed up) takes it back as well.
  perform t.tick(e, f2, 'registered');
  perform t.settle();
  assert (select count(*) from public.reward_grants where contact_id = t.ada() and status = 'pending') = 0, 'undone';
  perform t.tick(e, f2);
  perform t.settle();
  assert (select count(*) from public.reward_grants where contact_id = t.ada() and status = 'pending') = 1, 'ticked once more';
  -- Removed from the list: the same.
  perform public.remove_event_signup((select id from public.event_signups where event_id = e and contact_id = f2));
  perform t.settle();
  assert (select count(*) from public.reward_grants where contact_id = t.ada() and status = 'pending') = 0, 'removed from the list';
  assert (select counted = 1 from private.reward_progress(t.ada()) where rule_id = rule);
  perform t.suc(e, f2);
  perform t.tick(e, f2);
  perform t.settle();
  assert (select count(*) from public.reward_grants where contact_id = t.ada() and status = 'pending') = 1, 'back on the list';
  -- The event deleted: the reward goes with it.
  delete from public.events where id = e;
  perform t.settle();
  assert (select count(*) from public.reward_grants where contact_id = t.ada() and status = 'pending') = 0, 'an event deleted';
  assert (select counted = 0 from private.reward_progress(t.ada()) where rule_id = rule), 'nobody counts any more';
  -- The friend no longer brought by Ada (the team takes it away): their event is no longer Ada's.
  e := t.evnow();
  perform t.suc(e, f1); perform t.tick(e, f1); perform t.suc(e, f2); perform t.tick(e, f2);
  perform t.settle();
  assert (select count(*) from public.reward_grants where contact_id = t.ada() and status = 'pending') = 1;
  assert t.broughtby(f2, null, '0b');
  perform t.settle();
  assert (select count(*) from public.reward_grants where contact_id = t.ada() and status = 'pending') = 0, 'a friend who is not hers any more';
end $$;
rollback;

\echo '== E10 which things count: the earlier of a visit and an event; nothing before they were recorded or after sixty days; no events for a rule with a minimum spend'
begin;
do $$
declare cat uuid; item uuid; rule uuid; e uuid; e2 uuid; before_ uuid; late uuid; early uuid; both_ uuid; later_visit uuid; ev_first uuid; vs uuid; s uuid;
begin
  perform t.as_service();
  cat := t.rcat('service', 'Hair E10');
  item := t.ritem(cat, 'service', 'Braids E10');
  rule := t.rule(null, 9, '{"kind":"friends","audience":"customers"}');
  e := t.evnow();
  -- One who came to the event before they were recorded as brought, one recorded too long ago.
  before_ := t.friend('Before', '+237695100001', t.ada(), interval '-1 hour');
  perform t.suc(e, before_); perform t.tick(e, before_);
  -- One ticked months after an event that was long ago (the owner ticks late): not a friend who came now.
  late := t.friend('Late', '+237695100002', t.ada(), interval '120 days');
  e2 := t.ev(jsonb_build_object('starts', (now() - interval '100 days')::text, 'ends', (now() - interval '100 days' + interval '2 hours')::text));
  insert into public.event_signups (business_id, event_id, contact_id, via, status) values (t.a(), e2, late, 'staff', 'attended');
  perform t.settle();
  assert (select counted = 0 from private.reward_progress(t.ada()) where rule_id = rule), 'before they were recorded, or ticked sixty days after the event: nothing';
  -- One who signed up months before the event, and comes to it: counts (the sixty days run from the event).
  early := t.friend('Early Bird', '+237695100009', t.ada(), interval '90 days');
  perform t.suc(e, early); perform t.tick(e, early);
  perform t.settle();
  assert (select counted = 1 from private.reward_progress(t.ada()) where rule_id = rule), 'signed up long before, and came: counts';
  assert (public.customer_invites(t.a(), t.ada()) ->> 'visited') = '1', 'and is a friend who has come';
  -- One who came to the event and also made a purchase: counts once.
  both_ := t.friend('Both', '+237695100003', t.ada());
  perform t.suc(e, both_); perform t.tick(e, both_);
  vs := t.sale(both_, now() - interval '10 minutes', item, 10000);
  perform t.settle();
  assert (select counted = 2 from private.reward_progress(t.ada()) where rule_id = rule), 'a friend counts once (Early Bird, and Both)';
  assert (select count(*) from public.reward_grant_sources) = 0 and (select count(*) from public.reward_grants) = 0, 'no reward yet (needs nine): ' || (select coalesce(string_agg(status || ' ' || coalesce(source_count::text, '?'), ', '), 'none') from public.reward_grants);
  -- Which of the two it counts by: the earlier. Here the purchase (ten minutes ago) is before the event was ticked (now).
  update public.reward_rules set needed = 1 where id = rule;
  perform private.evaluate_rewards(t.ada());
  assert (select count(*) from public.reward_grants where contact_id = t.ada() and status = 'pending') = 1, 'needed one';
  assert exists (select 1 from public.reward_grant_sources s join public.reward_grants g on g.id = s.grant_id where g.contact_id = t.ada() and s.visit_id = vs), 'by the visit, which came first';
  assert not exists (select 1 from public.reward_grant_sources s join public.reward_grants g on g.id = s.grant_id where g.contact_id = t.ada() and s.signup_id is not null);
end $$;
rollback;

begin;
do $$
declare cat uuid; item uuid; rule uuid; e uuid; f uuid; fs uuid; v uuid; s uuid;
begin
  perform t.as_service();
  cat := t.rcat('service', 'Hair E10b');
  item := t.ritem(cat, 'service', 'Braids E10b');
  rule := t.rule(null, 1, '{"kind":"friends","audience":"customers"}');
  e := t.evnow();
  -- The event first, then a purchase later: counts by the event; the purchase does not make a second.
  f := t.friend('Event First', '+237695200001', t.ada());
  perform t.suc(e, f); perform t.tick(e, f);
  perform t.sale(f, now() + interval '1 hour', item, 10000);
  perform t.settle();
  assert exists (select 1 from public.reward_grant_sources s join public.reward_grants g on g.id = s.grant_id join public.event_signups es on es.id = s.signup_id where g.contact_id = t.ada() and es.contact_id = f), 'by the event, which came first';
  assert (select count(*) from public.reward_grant_sources s join public.reward_grants g on g.id = s.grant_id where g.contact_id = t.ada()) = 1, 'one friend, one source';
  -- The event un-ticked: the purchase takes its place, and the reward stands (it is earned with another thing now).
  perform t.tick(e, f, 'no_show');
  perform t.settle();
  assert (select count(*) from public.reward_grants where contact_id = t.ada() and status = 'pending') = 1, 'the purchase takes its place';
  assert (select count(*) from public.reward_grant_sources s join public.reward_grants g on g.id = s.grant_id where g.contact_id = t.ada() and g.status = 'pending' and s.visit_id is not null) = 1 and
         (select count(*) from public.reward_grants where contact_id = t.ada()) = 2, 'a new one with the visit; the first withdrawn';
end $$;
rollback;

begin;
do $$
declare rule uuid; e uuid; f uuid;
begin
  perform t.as_service();
  -- A rule that asks a minimum spend does not count events.
  rule := t.rule(null, 1, '{"kind":"friends","audience":"customers"}');
  update public.reward_rules set min_spend = 5000 where id = rule;
  e := t.evnow();
  f := t.friend('Came Only', '+237695300001', t.ada());
  perform t.suc(e, f); perform t.tick(e, f);
  perform t.settle();
  assert (select counted = 0 from private.reward_progress(t.ada()) where rule_id = rule), 'nothing is paid at an event';
  assert not exists (select 1 from public.reward_grants where contact_id = t.ada());
end $$;
rollback;

\echo '== E10c a re-tick gives back the first moment: declining a reward cannot be undone by an undo and a tick'
begin;
do $$
declare rule uuid; e uuid; f1 uuid; f2 uuid; g uuid; first_at timestamptz;
begin
  perform t.as_service();
  rule := t.rule(null, 2, '{"kind":"friends","audience":"customers","percent":10,"days":30}');
  e := t.evnow();
  f1 := t.friend('Friend One', '+237695500001', t.ada());
  f2 := t.friend('Friend Two', '+237695500002', t.ada());
  perform t.suc(e, f1); perform t.suc(e, f2);
  perform t.tick(e, f1); perform t.tick(e, f2);
  perform t.settle();
  select id into g from public.reward_grants where contact_id = t.ada() and status = 'pending';
  assert g is not null, 'waiting';
  select first_attended_at into first_at from public.event_signups where event_id = e and contact_id = f1;
  assert first_at is not null and first_at = (select attended_at from public.event_signups where event_id = e and contact_id = f1);
  -- Declined; later the team un-ticks and ticks again (another moment): the friends are not counted for a second card.
  assert t.decide(g, false, '0c', 'not enough');
  update public.event_signups set first_attended_at = first_at - interval '1 hour', attended_at = first_at - interval '1 hour' where event_id = e and contact_id in (f1, f2);
  update public.reward_grants set counted_until = first_at where id = g;
  perform t.tick(e, f1, 'registered');
  assert (select attended_at is null and first_attended_at is not null from public.event_signups where event_id = e and contact_id = f1), 'the first moment is kept when it is undone';
  perform t.tick(e, f1);
  assert (select attended_at = first_attended_at and attended_at = first_at - interval '1 hour' from public.event_signups where event_id = e and contact_id = f1), 'ticked again: the first moment is given back, not a new one';
  perform t.settle();
  assert (select counted = 0 from private.reward_progress(t.ada()) where rule_id = rule), 'declined friends are not counted again by an undo and a tick';
end $$;
rollback;

\echo '== E10d a flood of sign-ups from the page is slowed; a full event makes no contact; people the business has are never refused for the rate'
begin;
do $$
declare e uuid; e2 uuid; full_ uuid; r jsonb; before_n int; known uuid;
begin
  perform t.as_service();
  e := t.ev();
  for i in 1..40 loop
    r := t.su(e, 'Flood ' || i, '+23769660' || lpad(i::text, 4, '0'));
    assert (r ->> 'ok') = 'true', 'person ' || i;
  end loop;
  select count(*) into before_n from public.contacts where business_id = t.a();
  r := t.su(e, 'Flood 41', '+237696600041');
  assert r = '{"ok": false, "reason": "busy"}'::jsonb, 'the forty-first in ten minutes is asked to wait: ' || r::text;
  assert (select count(*) from public.contacts where business_id = t.a()) = before_n, 'and no contact was made for it';
  -- Ten minutes later, it is fine again.
  update public.event_signups set created_at = now() - interval '11 minutes' where event_id = e;
  assert (t.su(e, 'Flood 41', '+237696600041') ->> 'ok') = 'true', 'later';
  -- The team and signed-in customers are not slowed.
  for i in 1..40 loop perform public.add_event_attendee(e, t.newcomer('Walk-in ' || i, '+23769670' || lpad(i::text, 4, '0'))); end loop;
  assert (t.suc(e, t.ada()) ->> 'ok') = 'true', 'a signed-in customer';
  -- A full event makes no contact, whoever asks.
  full_ := t.ev('{"capacity":"1"}');
  assert (t.su(full_, 'Only One', '+237697000001') ->> 'ok') = 'true';
  select count(*) into before_n from public.contacts where business_id = t.a();
  assert (t.su(full_, 'Too Late', '+237697000002') ->> 'reason') = 'full';
  assert (select count(*) from public.contacts where business_id = t.a()) = before_n, 'no contact for someone told it is full';
  -- Someone the business already has, signing up again to a full event they are on: told they are in, not that it is full.
  assert (t.su(full_, 'Only One', '+237697000001') ->> 'already') = 'true';
  -- A business-wide hour: three hundred from the page.
  e2 := t.ev();
  insert into public.event_signups (business_id, event_id, contact_id, via, created_at)
  select t.a(), e2, t.newcomer('Many ' || i, '+23769680' || lpad(i::text, 4, '0')), 'page', now() - interval '30 minutes' from generate_series(1, 300) i;
  r := t.su(t.ev(), 'One Too Many', '+237696900001');
  assert r = '{"ok": false, "reason": "busy"}'::jsonb, 'three hundred in an hour for the business: ' || r::text;
end $$;
rollback;

\echo '== E10e the team''s counts are the database''s, not a list read in part'
begin;
do $$
declare e uuid; e2 uuid; r record;
begin
  perform t.as_service();
  e := t.evnow(); e2 := t.ev();
  perform t.suc(e, t.ada()); perform t.suc(e, t.bo()); perform t.suc(e2, t.ada());
  perform t.tick(e, t.ada());
  set local role authenticated; perform t.as_user('0b', t.a());
  assert (select signups = 2 and attended = 1 from public.event_counts(array[e, e2]) where event_id = e), 'two signed up, one came';
  assert (select signups = 1 and attended = 0 from public.event_counts(array[e, e2]) where event_id = e2);
  assert not exists (select 1 from public.event_counts(array[gen_random_uuid()]));
  perform t.as_user('0f', t.b());
  assert not exists (select 1 from public.event_counts(array[e, e2])), 'another business sees none of it';
  reset role;
  assert not has_function_privilege('anon', 'public.event_counts(uuid[])', 'execute');
end $$;
rollback;

\echo '== E11 what a customer and the team see of a referral: it has come when the friend attended'
begin;
do $$
declare e uuid; f uuid; code text; r jsonb;
begin
  perform t.as_service();
  e := t.evnow();
  f := t.friend('Came To It', '+237695400001', t.ada());
  assert (public.customer_invites(t.a(), t.ada()) ->> 'brought') = '1' and (public.customer_invites(t.a(), t.ada()) ->> 'visited') = '0', 'brought, not yet come';
  perform t.suc(e, f);
  assert (public.customer_invites(t.a(), t.ada()) ->> 'visited') = '0', 'signed up is not come';
  perform t.tick(e, f);
  assert (public.customer_invites(t.a(), t.ada()) ->> 'visited') = '1' and (public.customer_invites(t.a(), t.ada()) ->> 'brought') = '1', 'come';
  set local role authenticated; perform t.as_user('0b', t.a());
  r := public.contact_invites(t.ada());
  reset role;
  assert r #>> '{brought,0,first_visit_at}' is not null and r #>> '{brought,0,via}' = 'booking', 'the team sees when they first came';
  perform t.tick(e, f, 'no_show');
  assert (public.customer_invites(t.a(), t.ada()) ->> 'visited') = '0', 'not come after all';
end $$;
rollback;


\echo 'events: all passed'
