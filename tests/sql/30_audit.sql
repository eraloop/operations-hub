\set ON_ERROR_STOP on
-- The record of who changed what (migration 20261214220000). Run after 29_business_kind.sql (t.as_user, t.as_service, t.hint_of, t.team; business A:
-- owner 0c, staff 0b; B: owner 0f). Every block runs in a transaction that is rolled back, and starts from an empty record.
set timezone = 'UTC';

create or replace function t.log_count() returns bigint language sql as $$ select count(*) from public.audit_log $$;
grant execute on all functions in schema t to public;

\echo '== A0 nobody writes the record by hand; owners read their own business''s, staff and others do not'
begin;
do $$
begin
  perform t.as_service();
  assert has_table_privilege('authenticated', 'public.audit_log', 'select')
     and not has_table_privilege('authenticated', 'public.audit_log', 'insert')
     and not has_table_privilege('authenticated', 'public.audit_log', 'update')
     and not has_table_privilege('authenticated', 'public.audit_log', 'delete')
     and not has_table_privilege('authenticated', 'public.audit_log', 'truncate')
     and not has_table_privilege('anon', 'public.audit_log', 'select')
     and has_table_privilege('service_role', 'public.audit_log', 'select'), 'read only for the app''s people';
  assert not has_function_privilege('authenticated', 'private.audit_change()', 'execute') and not has_function_privilege('anon', 'public.audit_people()', 'execute')
     and has_function_privilege('authenticated', 'public.audit_people()', 'execute'), 'the trigger is not callable; the list of people is for the signed in';
  delete from public.audit_log;
  insert into public.audit_log (business_id, actor_id, actor_email, entity, label, action) values
    (t.a(), t.u('0c'), 'owner@test.example', 'catalog_items', 'Braids', 'changed'),
    (t.b(), t.u('0f'), 'owner-b@test.example', 'catalog_items', 'Laptop', 'added');
  assert t.team('0c', t.a(), 'select 1') = 'no error';
  assert t.team('0c', t.a(), format('insert into public.audit_log (business_id, actor_id, entity, action) values (%L, %L, %L, %L)', t.a(), t.u('0c'), 'x', 'added')) like '42501:%', 'not even the owner writes it';
  assert t.team('0c', t.a(), 'update public.audit_log set label = ''hidden''') like '42501:%';
  assert t.team('0c', t.a(), 'delete from public.audit_log') like '42501:%', 'nor removes from it';
  perform t.as_service();
end $$;
-- (what each one sees: counted as the person, with row security)
set local role authenticated;
select t.as_user('0c', t.a());
do $$ begin assert (select count(*) from public.audit_log) = 1 and (select label from public.audit_log) = 'Braids', 'the owner of A reads A only'; end $$;
select t.as_user('0b', t.a());
do $$ begin assert (select count(*) from public.audit_log) = 0, 'staff do not read it'; end $$;
select t.as_user('0f', t.b());
do $$ begin assert (select count(*) from public.audit_log) = 1 and (select label from public.audit_log) = 'Laptop', 'the owner of B reads B only'; end $$;
reset role;
rollback;

\echo '== A1 a person adds, changes and removes: who, when, what, and the name as it was; a change shows before and after'
begin;
do $$
declare
  v_category uuid;
  v_item uuid;
  r public.audit_log;
begin
  perform t.as_service();
  delete from public.audit_log;
  perform t.as_user('0c', t.a());
  insert into public.catalog_categories (business_id, name, kind) values (t.a(), 'Audit hair', 'service') returning id into v_category;
  insert into public.catalog_items (business_id, category_id, name, price_amount, price_display, is_active) values (t.a(), v_category, 'Audit braids', 15000, 'fixed', true) returning id into v_item;
  select * into r from public.audit_log where entity = 'catalog_items' and entity_id = v_item;
  assert r.action = 'added' and r.business_id = t.a() and r.actor_id = t.u('0c') and r.actor_email = 'owner@test.example' and r.label = 'Audit braids' and r.at > now() - interval '1 minute', 'added: who and what';
  assert r.changes -> 'price_amount' = '[null, 15000]'::jsonb and r.changes -> 'name' = '[null, "Audit braids"]'::jsonb, 'what was set';
  assert not (r.changes ? 'description') and not (r.changes ? 'archived_at'), 'only what has a value, and what is watched';

  delete from public.audit_log;
  update public.catalog_items set price_amount = 18000, description = 'not watched' where id = v_item;
  select * into r from public.audit_log;
  assert (select count(*) from public.audit_log) = 1 and r.action = 'changed' and r.entity_id = v_item and r.label = 'Audit braids', 'one row for one change';
  assert r.changes = '{"price_amount": [15000, 18000]}'::jsonb, 'only what changed, before and after: ' || r.changes::text;

  delete from public.audit_log;
  update public.catalog_items set price_amount = 18000 where id = v_item;
  update public.catalog_items set description = 'still not watched', updated_at = now() where id = v_item;
  assert t.log_count() = 0, 'nothing changed, or nothing watched: nothing recorded';

  update public.catalog_items set name = 'Audit twists' where id = v_item;
  assert (select label from public.audit_log) = 'Audit twists' and (select changes from public.audit_log) = '{"name": ["Audit braids", "Audit twists"]}'::jsonb, 'named as it is after a rename; the old name is in the change';

  delete from public.audit_log;
  delete from public.catalog_items where id = v_item;
  select * into r from public.audit_log;
  assert r.action = 'removed' and r.label = 'Audit twists' and r.entity_id = v_item and r.changes -> 'price_amount' = '[18000, null]'::jsonb, 'removed: its name and what it was';
end $$;
rollback;

\echo '== A2 a different person: the other owner, the staff; the email they had then is kept even when they leave'
begin;
do $$
declare
  v_contact uuid;
  r public.audit_log;
begin
  perform t.as_service();
  delete from public.audit_log;
  insert into public.contacts (business_id, full_name, phone_e164, email) values (t.a(), 'Audit Ada', '+237699000111', 'ada@audit.example') returning id into v_contact;
  assert t.log_count() = 0, 'the system adding a customer is nobody''s doing';
  perform t.as_user('0b', t.a());
  update public.contacts set full_name = 'Audit Adaeze' where id = v_contact;
  select * into r from public.audit_log;
  assert r.actor_id = t.u('0b') and r.actor_email = 'staff@test.example' and r.entity = 'contacts' and r.label = 'Audit Adaeze' and r.changes = '{"full_name": ["Audit Ada", "Audit Adaeze"]}'::jsonb;
  -- The person leaves the platform: what they did stays, with the email they had.
  perform t.as_service();
  delete from public.business_members where user_id = t.u('0b');
  delete from auth.users where id = t.u('0b');
  select * into r from public.audit_log where entity = 'contacts';
  assert r.actor_id = t.u('0b') and r.actor_email = 'staff@test.example', 'still there, with the email they had';
end $$;
rollback;

\echo '== A3 a customer''s phone number and email are never written into the record; only that they changed'
begin;
do $$
declare
  v_contact uuid;
  r public.audit_log;
begin
  perform t.as_service();
  delete from public.audit_log;
  insert into public.contacts (business_id, full_name, phone_e164, email, marketing_opt_in) values (t.a(), 'Audit Bea', '+237699000222', 'bea@audit.example', true) returning id into v_contact;
  perform t.as_user('0b', t.a());
  update public.contacts set phone_e164 = '+237699000333', email = 'bea2@audit.example', marketing_opt_in = false, is_reseller = true where id = v_contact;
  select * into r from public.audit_log;
  assert r.changes -> 'phone_e164' = '["(private)", "(private)"]'::jsonb and r.changes -> 'email' = '["(private)", "(private)"]'::jsonb, 'said to have changed, not what it was';
  assert r.changes -> 'marketing_opt_in' = '[true, false]'::jsonb and r.changes -> 'is_reseller' = '[false, true]'::jsonb, 'consent and reseller are shown with their values';
  assert not exists (select 1 from public.audit_log where changes::text ~ '699000|audit.example' or label ~ '699000'), 'no number or address anywhere in the record';
  delete from public.audit_log;
  update public.contacts set tags = array['vip'], notes = 'private note' where id = v_contact;
  assert t.log_count() = 0, 'tags and notes are not watched';
  -- A customer known only by their WhatsApp name is named by it; one added by a person with no name at all has no label.
  update public.contacts set full_name = null, whatsapp_profile_name = 'Bea on WhatsApp', marketing_opt_in = true where id = v_contact;
  assert (select label from public.audit_log) = 'Bea on WhatsApp';
  delete from public.audit_log;
  delete from public.contacts where id = v_contact;
  select * into r from public.audit_log;
  assert r.action = 'removed' and r.label = 'Bea on WhatsApp' and not (r.changes ? 'phone_e164' and r.changes ->> 'phone_e164' ~ '\d'), 'removing a customer: one row';
end $$;
rollback;

\echo '== A4 what the system, a customer or the AI does is not recorded: no person, no row'
begin;
do $$
declare
  v_category uuid;
begin
  perform t.as_service();
  delete from public.audit_log;
  insert into public.catalog_categories (business_id, name, kind) values (t.a(), 'System made', 'service') returning id into v_category;
  update public.catalog_categories set name = 'System renamed' where id = v_category;
  update public.business_settings set business_name = 'Renamed by the system' where business_id = t.a();
  assert t.log_count() = 0, 'the service role is not a person';
  -- (a customer on the public pages: the anonymous role, no sub)
  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
  update public.catalog_categories set name = 'Anon renamed' where id = v_category;
  assert t.log_count() = 0, 'neither is someone not signed in';
  perform set_config('request.jwt.claims', '', true);
  update public.catalog_categories set name = 'No claims renamed' where id = v_category;
  assert t.log_count() = 0, 'nor a job with no sign-in at all';
end $$;
rollback;

\echo '== A5 the business settings: only what the owner chose is recorded, with long values cut short; tokens and connections are not here'
begin;
do $$
declare
  r public.audit_log;
begin
  perform t.as_service();
  delete from public.audit_log;
  perform t.as_user('0c', t.a());
  update public.business_settings set business_name = 'Salon A (new)', booking_enabled = false where business_id = t.a();
  select * into r from public.audit_log;
  assert r.entity = 'business_settings' and r.entity_id is null and r.label = 'Salon A (new)' and r.action = 'changed', 'named by the business';
  assert r.changes ->> 'booking_enabled' = '[true, false]' and r.changes -> 'business_name' ->> 0 = 'Salon A', 'before and after';
  delete from public.audit_log;
  update public.business_settings set assistant_instructions = repeat('long ', 200) where business_id = t.a();
  assert length((select changes -> 'assistant_instructions' ->> 1 from public.audit_log)) = 200, 'a long text is cut to 200 characters';
  delete from public.audit_log;
  update public.business_settings set business_hours = (select jsonb_object_agg('day' || d, jsonb_build_object('open', '08:00', 'close', '20:00', 'note', repeat('x', 200))) from generate_series(1, 14) d) where business_id = t.a();
  assert (select changes -> 'business_hours' ->> 1 from public.audit_log) = '(a long value)', 'a big structure says only that it is one';
  delete from public.audit_log;
  -- (a full week with a break each day is about 400 characters: shown whole, not as a long value)
  update public.business_settings set business_hours = (select jsonb_object_agg(d, jsonb_build_array(jsonb_build_object('open', '08:00', 'close', '12:30'), jsonb_build_object('open', '14:00', 'close', '19:30'))) from unnest(array['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']) d) where business_id = t.a();
  assert length((select changes -> 'business_hours' ->> 1 from public.audit_log)) > 300 and (select changes -> 'business_hours' -> 1 -> 'mon' -> 0 ->> 'open' from public.audit_log) = '08:00', 'ordinary opening hours, a full week, are shown whole';
  delete from public.audit_log;
  update public.business_settings set whatsapp_disconnect_reason = 'x', token_status = 'valid', health_checked_at = now(), whatsapp_connected_at = now() where business_id = t.a();
  assert t.log_count() = 0, 'connections and tokens are not part of it';
  update public.business_settings set loyalty_enabled = true, google_review_url = 'https://g.example/r' where business_id = t.a();
  assert (select count(*) from public.audit_log) = 1 and (select changes ? 'loyalty_enabled' and changes ? 'google_review_url' from public.audit_log), 'the card and the review link are';
end $$;
rollback;

\echo '== A6 the reward rules, events and packages'
begin;
do $$
declare
  v_rule uuid;
  v_event uuid;
  v_package uuid;
  r public.audit_log;
begin
  perform t.as_service();
  delete from public.audit_log;
  perform t.as_user('0c', t.a());
  insert into public.reward_rules (business_id, audience, kind, needed, reward_kind, reward_percent, active) values (t.a(), 'customers', 'visits', 3, 'percent', 10, true) returning id into v_rule;
  select * into r from public.audit_log where entity = 'reward_rules';
  assert r.action = 'added' and r.label = '10% off' and r.changes -> 'needed' = '[null, 3]'::jsonb and r.changes -> 'reward_percent' = '[null, 10]'::jsonb, 'a rule is known by what it gives: ' || coalesce(r.label, '');
  -- Headings and items are shown by name, not by id.
  delete from public.audit_log;
  perform t.as_service();
  insert into public.catalog_categories (id, business_id, name, kind) values ('f1000000-0000-4000-8000-000000000001', t.a(), 'Audit nails', 'service'), ('f1000000-0000-4000-8000-000000000002', t.a(), 'Audit hair', 'service');
  perform t.as_user('0c', t.a());
  update public.reward_rules set target_category_id = 'f1000000-0000-4000-8000-000000000001' where id = v_rule;
  update public.reward_rules set target_category_id = 'f1000000-0000-4000-8000-000000000002' where id = v_rule;
  assert (select array_agg(changes order by id) from public.audit_log) = array['{"target_category_id": [null, "Audit nails"]}', '{"target_category_id": ["Audit nails", "Audit hair"]}']::jsonb[], 'by name';
  update public.reward_rules set target_category_id = null where id = v_rule;
  delete from public.audit_log;
  delete from public.audit_log;
  update public.reward_rules set needed = 5, active = false where id = v_rule;
  assert (select changes from public.audit_log) = '{"needed": [3, 5], "active": [true, false]}'::jsonb, 'switched off is in the record';
  delete from public.audit_log;
  delete from public.reward_rules where id = v_rule;
  assert (select label from public.audit_log) = '10% off' and (select action from public.audit_log) = 'removed';
  delete from public.audit_log;
  insert into public.events (business_id, title, kind, starts_at, ends_at, status) values (t.a(), 'Open day', 'in_person', now() + interval '3 days', now() + interval '3 days 2 hours', 'draft') returning id into v_event;
  update public.events set status = 'published', capacity = 30 where id = v_event;
  assert (select count(*) from public.audit_log where entity = 'events' and label = 'Open day') = 2 and (select changes from public.audit_log where action = 'changed') = '{"status": ["draft", "published"], "capacity": [null, 30]}'::jsonb;
  delete from public.audit_log;
  insert into public.packages (business_id, name, category_id, uses, price_amount) values (t.a(), 'Five braids', 'f1000000-0000-4000-8000-000000000002', 5, 60000) returning id into v_package;
  assert (select changes -> 'category_id' from public.audit_log where entity = 'packages') = '[null, "Audit hair"]'::jsonb, 'what it covers, by name';
  update public.packages set price_amount = 55000 where id = v_package;
  assert (select count(*) from public.audit_log where entity = 'packages' and label = 'Five braids') = 2;
end $$;
rollback;

\echo '== A7 visits: a cancelled or discounted one is recorded, by the customer''s name; the ordinary running (checking in, completing) is not'
begin;
do $$
declare
  v_contact uuid;
  v_visit uuid;
  r public.audit_log;
begin
  perform t.as_service();
  delete from public.audit_log;
  insert into public.contacts (business_id, full_name, phone_e164) values (t.a(), 'Audit Cleo', '+237699000401') returning id into v_contact;
  insert into public.visits (business_id, contact_id, status) values (t.a(), v_contact, 'checked_in') returning id into v_visit;
  perform t.as_user('0b', t.a());
  update public.visits set status = 'in_progress', started_at = now(), staff_notes = 'a note' where id = v_visit;
  update public.visits set status = 'completed', completed_at = now(), amount_paid = 15000 where id = v_visit;
  assert t.log_count() = 0, 'the till is not the record''s business';
  update public.visits set discount_amount = 2000 where id = v_visit;
  select * into r from public.audit_log;
  assert r.entity = 'visits' and r.entity_id = v_visit and r.label = 'Audit Cleo' and r.actor_id = t.u('0b') and r.changes = '{"discount_amount": [0, 2000]}'::jsonb, 'a discount: by whom and for whom';
  -- What was paid corrected after the visit was completed: the money is news.
  delete from public.audit_log;
  update public.visits set amount_paid = 14000, payment_method = 'cash' where id = v_visit;
  select * into r from public.audit_log;
  assert r.changes ->> 'amount_paid' = '[15000, 14000]' and r.changes ? 'payment_method', 'a payment corrected afterwards: ' || r.changes::text;
  delete from public.audit_log;
  update public.visits set status = 'cancelled', cancelled_at = now() where id = v_visit;
  select * into r from public.audit_log;
  assert r.action = 'changed' and r.label = 'Audit Cleo' and r.changes = '{"status": ["completed", "cancelled"]}'::jsonb, 'cancelled';
  delete from public.audit_log;
  update public.visits set staff_notes = 'a later note' where id = v_visit;
  assert t.log_count() = 0, 'an already cancelled visit edited again is not news';
  -- Brought back: a cancel cannot look permanent.
  update public.visits set status = 'in_progress', cancelled_at = null where id = v_visit;
  assert (select changes from public.audit_log) = '{"status": ["cancelled", "in_progress"]}'::jsonb, 'brought back';
  delete from public.audit_log;
  -- A discount given at checkout is recorded; the checkout's own change of status is not part of it.
  update public.visits set status = 'checked_in' where id = v_visit;
  assert t.log_count() = 0, 'moving about on the floor is not news';
  update public.visits set discount_amount = 500, status = 'completed', amount_paid = 9500 where id = v_visit;
  select * into r from public.audit_log;
  assert not (r.changes ? 'status') and r.changes -> 'discount_amount' = '[2000, 500]'::jsonb, 'a discount at checkout: not its status: ' || r.changes::text;
  delete from public.audit_log;
  -- A completed visit reopened is news.
  update public.visits set status = 'in_progress' where id = v_visit;
  assert (select changes from public.audit_log) = '{"status": ["completed", "in_progress"]}'::jsonb, 'reopened';
  update public.visits set status = 'cancelled', cancelled_at = now() where id = v_visit;
  delete from public.audit_log;
  delete from public.visits where id = v_visit;
  select * into r from public.audit_log;
  assert r.action = 'removed' and r.label = 'Audit Cleo' and r.entity = 'visits', 'a visit taken out';
end $$;
rollback;

\echo '== A8 removing a customer is one thing done: their visits and appointments going with them are not a hundred rows'
begin;
do $$
declare
  v_contact uuid;
begin
  perform t.as_service();
  delete from public.audit_log;
  insert into public.contacts (business_id, full_name, phone_e164) values (t.a(), 'Audit Dee', '+237699000402') returning id into v_contact;
  insert into public.visits (business_id, contact_id, status) select t.a(), v_contact, 'completed' from generate_series(1, 5);
  insert into public.appointments (business_id, contact_id, service_name, start_time, end_time, status)
    select t.a(), v_contact, 'Braids', now() + (n || ' days')::interval, now() + (n || ' days 1 hour')::interval, 'confirmed' from generate_series(1, 3) n;
  perform t.as_user('0c', t.a());
  delete from public.contacts where id = v_contact;
  assert (select count(*) from public.audit_log) = 1 and (select entity || ':' || action || ':' || label from public.audit_log) = 'contacts:removed:Audit Dee', 'one row: ' || (select string_agg(entity || ':' || action, ', ') from public.audit_log);
  assert not exists (select 1 from public.visits where contact_id = v_contact), 'and they did go';
end $$;
rollback;

\echo '== A9 appointments: cancelled, missed, moved, removed are recorded; confirming and checking in are not'
begin;
do $$
declare
  v_contact uuid;
  v_appt uuid;
  r public.audit_log;
begin
  perform t.as_service();
  delete from public.audit_log;
  insert into public.contacts (business_id, full_name, phone_e164) values (t.a(), 'Audit Eli', '+237699000403') returning id into v_contact;
  insert into public.appointments (business_id, contact_id, service_name, start_time, end_time, status)
    values (t.a(), v_contact, 'Pedicure', '2031-03-01 10:00+00', '2031-03-01 11:00+00', 'pending') returning id into v_appt;
  perform t.as_user('0b', t.a());
  update public.appointments set status = 'confirmed' where id = v_appt;
  update public.appointments set status = 'checked_in' where id = v_appt;
  update public.appointments set notes = 'bring a towel', reminder_sent = true where id = v_appt;
  assert t.log_count() = 0, 'the ordinary running is not recorded';
  update public.appointments set start_time = '2031-03-02 14:00+00', end_time = '2031-03-02 15:00+00' where id = v_appt;
  select * into r from public.audit_log;
  assert r.entity = 'appointments' and r.label = 'Audit Eli' and r.changes = '{"start_time": ["2031-03-01T10:00:00+00:00", "2031-03-02T14:00:00+00:00"]}'::jsonb, 'moved: from when to when: ' || r.changes::text;
  delete from public.audit_log;
  update public.appointments set status = 'no_show' where id = v_appt;
  assert (select count(*) from public.audit_log) = 1, 'the visit that the appointment cancels with it is not a second thing done: ' || (select string_agg(entity || ':' || action, ', ') from public.audit_log);
  assert (select changes from public.audit_log) = '{"status": ["checked_in", "no_show"]}'::jsonb, 'missed';
  delete from public.audit_log;
  update public.appointments set status = 'cancelled' where id = v_appt;
  assert (select changes from public.audit_log) = '{"status": ["no_show", "cancelled"]}'::jsonb, 'cancelled';
  delete from public.audit_log;
  update public.appointments set status = 'confirmed' where id = v_appt;
  assert (select changes from public.audit_log) = '{"status": ["cancelled", "confirmed"]}'::jsonb, 'brought back: a cancel cannot look permanent';
  delete from public.audit_log;
  delete from public.appointments where id = v_appt;
  select * into r from public.audit_log;
  assert r.action = 'removed' and r.label = 'Audit Eli' and r.changes ->> 'service_name' is not null and r.changes -> 'service_name' ->> 0 = 'Pedicure';
end $$;
rollback;

\echo '== A10 the team: someone added, their role changed, someone removed; named by their email'
begin;
do $$
declare
  r public.audit_log;
begin
  perform t.as_service();
  delete from public.audit_log;
  insert into auth.users (id, email) values (t.u('0d'), 'new-member@test.example');
  update public.plans set team_members = null where code = 'free';
  perform t.as_user('0c', t.a());
  perform public.add_member(t.a(), t.u('0d'), 'staff');
  select * into r from public.audit_log;
  assert r.entity = 'business_members' and r.action = 'added' and r.entity_id = t.u('0d') and r.label = 'new-member@test.example' and r.actor_id = t.u('0c') and r.changes = '{"role": [null, "staff"]}'::jsonb, 'added: ' || r.changes::text;
  delete from public.audit_log;
  perform public.set_member_role(t.a(), t.u('0d'), 'owner');
  assert (select changes from public.audit_log) = '{"role": ["staff", "owner"]}'::jsonb and (select label from public.audit_log) = 'new-member@test.example', 'role changed';
  delete from public.audit_log;
  perform public.set_member_role(t.a(), t.u('0d'), 'staff');
  perform public.remove_member(t.a(), t.u('0d'));
  select * into r from public.audit_log where action = 'removed';
  assert r.entity = 'business_members' and r.label = 'new-member@test.example' and r.changes = '{"role": ["staff", null]}'::jsonb, 'removed';
  delete from public.audit_log;
  -- Accepting the invitation (a date on their own row) is not a change anyone made to the team.
  update public.business_members set joined_at = now() where business_id = t.a() and user_id = t.u('0b');
  assert t.log_count() = 0;
end $$;
rollback;

\echo '== A11 each business has its own record; the list of people is the owner''s own business only'
begin;
do $$
begin
  perform t.as_service();
  delete from public.audit_log;
  perform t.as_user('0c', t.a());
  update public.business_settings set business_name = 'Salon A 2' where business_id = t.a();
  perform t.as_user('0f', t.b());
  update public.business_settings set business_name = 'Laptops B 2' where business_id = t.b();
  perform t.as_service();
  assert (select count(*) from public.audit_log where business_id = t.a()) = 1 and (select count(*) from public.audit_log where business_id = t.b()) = 1;
  -- (an owner of A cannot change B's things: row security stops it before anything is recorded)
  assert t.team('0c', t.a(), format('update public.business_settings set business_name = ''hijack'' where business_id = %L', t.b())) = 'no error';
  perform t.as_service();
  assert (select count(*) from public.audit_log where business_id = t.b()) = 1 and (select business_name from public.business_settings where business_id = t.b()) = 'Laptops B 2', 'nothing was changed, nothing recorded';
end $$;
set local role authenticated;
select t.as_user('0c', t.a());
do $$
begin
  assert (select count(*) from public.audit_people()) = 1 and (select actor_id from public.audit_people()) = t.u('0c') and (select changes from public.audit_people()) = 1, 'owner A: their own people';
  assert (select count(*) from public.audit_log where business_id = t.b()) = 0, 'and not B''s record';
end $$;
select t.as_user('0b', t.a());
do $$ begin assert (select count(*) from public.audit_people()) = 0, 'staff are not shown the list'; end $$;
select t.as_user('0f', t.b());
do $$ begin assert (select actor_email from public.audit_people()) = 'owner-b@test.example'; end $$;
reset role;
rollback;

\echo '== A11b the feed: one request, one person, one kind of thing is one line; newest first; a page at a time; filters; the owner of this business only'
begin;
do $$
declare
  i integer;
begin
  perform t.as_service();
  delete from public.audit_log;
  -- (rows by hand, as the transactions of a real day would write them)
  for i in 1 .. 24 loop
    insert into public.audit_log (business_id, at, batch, actor_id, actor_email, entity, entity_id, label, action, changes)
    values (t.a(), now() - interval '3 hours', 1001, t.u('0c'), 'owner@test.example', 'catalog_items', gen_random_uuid(), 'Item ' || i, 'added', jsonb_build_object('name', jsonb_build_array(null, 'Item ' || i)));
  end loop;
  insert into public.audit_log (business_id, at, batch, actor_id, actor_email, entity, entity_id, label, action, changes) values
    (t.a(), now() - interval '2 hours', 1002, t.u('0c'), 'owner@test.example', 'catalog_categories', gen_random_uuid(), 'Hair', 'added', '{"name": [null, "Hair"]}'),
    (t.a(), now() - interval '1 hour', 1003, t.u('0b'), 'staff@test.example', 'contacts', gen_random_uuid(), 'Ada', 'changed', '{"full_name": ["A", "Ada"]}'),
    (t.a(), now() - interval '30 minutes', 1004, t.u('0c'), 'owner@test.example', 'catalog_items', gen_random_uuid(), 'Item 3', 'changed', '{"price_amount": [1, 2]}'),
    (t.a(), now() - interval '20 minutes', 1005, t.u('0c'), 'owner@test.example', 'catalog_items', gen_random_uuid(), 'Item 4', 'changed', '{"price_amount": [3, 4]}'),
    (t.b(), now(), 1006, t.u('0f'), 'owner-b@test.example', 'catalog_items', gen_random_uuid(), 'Laptop', 'added', '{}');
end $$;
set local role authenticated;
select t.as_user('0c', t.a());
do $$
declare
  r record;
  v_page bigint;
begin
  assert (select count(*) from public.audit_feed()) = 5, 'five lines for thirty one rows: ' || (select count(*) from public.audit_feed());
  select * into r from public.audit_feed() offset 4;
  assert r.entity = 'catalog_items' and r.action = 'added' and r.how_many = 24 and r.entity_id is null and r.changes is null and array_length(r.labels, 1) = 5, 'the price list: one line, 24 things, the first names, no single change';
  select * into r from public.audit_feed() offset 0;
  assert r.how_many = 1 and r.labels = array['Item 4'] and r.changes = '{"price_amount": [3, 4]}'::jsonb and r.entity_id is not null, 'one thing: its change in full; newest first';
  assert (select bool_and(a >= b) from (select at a, lead(at) over () b from public.audit_feed()) x where b is not null), 'newest first';
  -- A page at a time: the page after the first two lines is the other three.
  select min(last_id) into v_page from public.audit_feed(null, null, null, 2);
  assert (select count(*) from public.audit_feed(null, null, null, 2)) = 2 and (select count(*) from public.audit_feed(null, null, v_page, 50)) = 3, 'a page after a page';
  assert (select count(*) from public.audit_feed(null, null, v_page, 2)) = 2 and (select how_many from public.audit_feed(null, null, v_page, 50) order by last_id limit 1) = 24, 'the group is whole on its page';
  -- Filters: a person; an area.
  assert (select count(*) from public.audit_feed(t.u('0b'))) = 1 and (select entity from public.audit_feed(t.u('0b'))) = 'contacts';
  assert (select count(*) from public.audit_feed(null, array['catalog_items', 'catalog_categories'])) = 4 and (select count(*) from public.audit_feed(null, array['events'])) = 0;
  assert (select count(*) from public.audit_feed(null, null, null, 0)) = 1 and (select count(*) from public.audit_feed(null, null, null, 100000)) = 5, 'the page size is kept sensible';
end $$;
select t.as_user('0b', t.a());
do $$ begin assert (select count(*) from public.audit_feed()) = 0, 'staff do not read it'; end $$;
select t.as_user('0f', t.b());
do $$ begin assert (select count(*) from public.audit_feed()) = 1 and (select labels from public.audit_feed()) = array['Laptop'], 'the other business has its own'; end $$;
reset role;
do $$
begin
  perform t.as_service();
  assert not has_function_privilege('anon', 'public.audit_feed(uuid, text[], bigint, integer)', 'execute') and has_function_privilege('authenticated', 'public.audit_feed(uuid, text[], bigint, integer)', 'execute');
end $$;
rollback;

\echo '== A11c a client being deleted by the platform: nothing about it is written down (its customers'' names least of all); nor when a login is deleted'
begin;
do $$
declare
  v_contact uuid;
begin
  perform t.as_service();
  delete from public.audit_log;
  insert into public.contacts (business_id, full_name, phone_e164) values (t.a(), 'Audit Gus', '+237699000501') returning id into v_contact;
  insert into public.appointments (business_id, contact_id, service_name, start_time, end_time, status)
    select t.a(), v_contact, 'Braids', now() + (n || ' days')::interval, now() + (n || ' days 1 hour')::interval, 'confirmed' from generate_series(1, 3) n;
  update public.businesses set status = 'deleting' where id = t.a();
  delete from public.audit_log;
  -- (the platform admin works as a person)
  perform t.as_user('0e');
  perform public.clear_business(t.a());
  assert not exists (select 1 from public.contacts where business_id = t.a() and id = v_contact), 'and the customers did go';
  assert t.log_count() = 0, 'clearing a client writes nothing: ' || (select string_agg(entity || ':' || action || ':' || coalesce(label, ''), ', ') from public.audit_log);
  -- Anything else a person does inside a business being deleted is not written either.
  update public.catalog_categories set name = 'Renamed while deleting' where business_id = t.a();
  update public.business_settings set business_name = 'Gone soon' where business_id = t.a();
  assert t.log_count() = 0;
  perform public.delete_business(t.a());
  assert t.log_count() = 0, 'deleting it writes nothing either';
end $$;
rollback;
begin;
do $$
begin
  perform t.as_service();
  delete from public.audit_log;
  -- A login deleted from the platform takes its team seat with it: not a removal anyone made.
  insert into auth.users (id, email) values (t.u('0d'), 'gone-soon@test.example');
  insert into public.business_members (business_id, user_id, role) values (t.a(), t.u('0d'), 'staff');
  perform t.as_user('0e');
  delete from auth.users where id = t.u('0d');
  assert not exists (select 1 from public.business_members where user_id = t.u('0d')) and t.log_count() = 0, 'no row, no empty label';
end $$;
rollback;

\echo '== A11d money given or refused by a person: a reward approved, declined or taken back; a review or a unit taken out'
begin;
do $$
declare
  v_contact uuid;
  v_g1 uuid;
  v_g2 uuid;
  v_g3 uuid;
  r public.audit_log;
begin
  perform t.as_service();
  delete from public.audit_log;
  insert into public.contacts (business_id, full_name, phone_e164) values (t.a(), 'Audit Hana', '+237699000701') returning id into v_contact;
  insert into public.reward_grants (business_id, contact_id, code, reward_kind, reward_percent, valid_until, source_count, status) values (t.a(), v_contact, 'AUDG1', 'percent', 100, current_date + 30, 1, 'pending') returning id into v_g1;
  insert into public.reward_grants (business_id, contact_id, code, reward_kind, reward_percent, valid_until, source_count, status) values (t.a(), v_contact, 'AUDG2', 'percent', 100, current_date + 30, 1, 'pending') returning id into v_g2;
  insert into public.reward_grants (business_id, contact_id, code, reward_kind, reward_percent, valid_until, source_count) values (t.a(), v_contact, 'AUDG3', 'percent', 10, current_date + 30, 1) returning id into v_g3;
  assert t.log_count() = 0, 'the system makes rewards';
  -- A manager approves one, declines another; the owner takes back a third: each is a line, with the customer's name.
  insert into auth.users (id, email) values (t.u('0a'), 'manager@test.example');
  insert into public.business_members (business_id, user_id, role) values (t.a(), t.u('0a'), 'manager');
  perform t.as_user('0a', t.a());
  -- (approving through the function needs real friends behind the reward, which suite 25 has: here the change itself, as the function makes it)
  update public.reward_grants set status = 'available', approved_at = now(), earned_at = now() where id = v_g1;
  select * into r from public.audit_log;
  assert r.entity = 'reward_grants' and r.action = 'changed' and r.label = 'Audit Hana' and r.actor_id = t.u('0a') and r.changes -> 'status' = '["pending", "available"]'::jsonb, 'approved by the manager: ' || r.changes::text;
  delete from public.audit_log;
  perform public.decide_pending_reward(v_g2, false, 'Not a real friend');
  select * into r from public.audit_log;
  assert r.changes -> 'taken_back' = '[false, true]'::jsonb and r.changes ->> 'withdrawn_reason' is not null and r.changes -> 'status' = '["pending", "withdrawn"]'::jsonb, 'declined: ' || r.changes::text;
  delete from public.audit_log;
  perform t.as_user('0c', t.a());
  perform public.withdraw_reward_grant(v_g3, 'Given by mistake');
  assert (select count(*) from public.audit_log where entity = 'reward_grants') = 1 and (select changes -> 'taken_back' from public.audit_log) = '[false, true]'::jsonb, 'taken back by the owner';
  -- Using a reward at the till, or a reward expiring, is not a decision.
  delete from public.audit_log;
  update public.reward_grants set status = 'used', used_at = now() where id = v_g1;
  assert t.log_count() = 0, 'used at the till is not news';
  -- A review taken out.
  perform t.as_service();
  insert into public.reviews (business_id, contact_id, rating, comment) values (t.a(), v_contact, 1, 'a private remark that must not be kept');
  delete from public.audit_log;
  perform t.as_user('0a', t.a());
  delete from public.reviews where business_id = t.a() and contact_id = v_contact;
  select * into r from public.audit_log;
  assert r.entity = 'reviews' and r.action = 'removed' and r.label = 'Audit Hana' and r.changes = '{"rating": [1, null]}'::jsonb, 'a review removed: the stars, never the comment: ' || r.changes::text;
  assert not exists (select 1 from public.audit_log where changes::text like '%private remark%');
  assert exists (select 1 from pg_trigger where tgname = 'audit_delete' and tgrelid = 'public.product_units'::regclass), 'a unit taken out is watched';
end $$;
rollback;

\echo '== A12 kept 180 days, and what belongs to a business that is gone goes too; nothing else is touched'
begin;
do $$
declare
  v_removed integer;
begin
  perform t.as_service();
  delete from public.audit_log;
  insert into public.audit_log (business_id, at, actor_id, entity, action) values
    (t.a(), now() - interval '181 days', t.u('0c'), 'catalog_items', 'changed'),
    (t.a(), now() - interval '179 days', t.u('0c'), 'catalog_items', 'changed'),
    (t.b(), now() - interval '1 day', t.u('0f'), 'catalog_items', 'changed'),
    ('99999999-0000-4000-8000-000000000009', now(), t.u('0c'), 'catalog_items', 'changed');
  v_removed := private.sweep_audit();
  assert v_removed = 2 and (select count(*) from public.audit_log) = 2 and not exists (select 1 from public.audit_log where business_id = '99999999-0000-4000-8000-000000000009' or at < now() - interval '180 days'), 'the old one and the orphan';
  assert exists (select 1 from cron.job where jobname = 'hub-sweep-audit'), 'a job does it every night';
  assert private.sweep_audit() = 0, 'and again: nothing left to do';
end $$;
rollback;

\echo '== A13 a business removed does not wait for its record; the record is swept after'
begin;
do $$
declare
  v_business uuid := '99999999-0000-4000-8000-000000000008';
begin
  perform t.as_service();
  delete from public.audit_log;
  insert into public.businesses (id, name) values (v_business, 'Short lived');
  insert into public.audit_log (business_id, actor_id, entity, action) values (v_business, t.u('0c'), 'catalog_items', 'added');
  delete from public.businesses where id = v_business;
  assert (select count(*) from public.audit_log where business_id = v_business) = 1, 'the removal of a business is not blocked by its record';
  assert private.sweep_audit() = 1;
  assert (select count(*) from public.audit_log where business_id = v_business) = 0;
end $$;
rollback;

\echo '== A14 a change that fails leaves no record (a record belongs to a change that happened)'
begin;
do $$
declare
  v_category uuid;
begin
  perform t.as_service();
  delete from public.audit_log;
  insert into public.catalog_categories (business_id, name, kind) values (t.a(), 'Audit category', 'service') returning id into v_category;
  perform t.as_user('0c', t.a());
  assert t.hint_of(format('update public.catalog_categories set kind = %L where id = %L', 'not a kind', v_category)) like '%:%' and t.hint_of(format('update public.catalog_categories set kind = %L where id = %L', 'not a kind', v_category)) <> 'no error';
  assert t.log_count() = 0;
end $$;
rollback;

\echo 'audit trail: all passed'
