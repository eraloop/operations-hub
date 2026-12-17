\set ON_ERROR_STOP on
-- What customers owe (migration 20261216120000). Run after 34_send_list.sql (t.as_user, t.as_service, t.u, t.a/t.b, t.hint_of, t.team,
-- t.newcomer; owner 0c, staff 0b, B's owner 0f). Its own business O (UTC) with a manager 0a. Every block runs in a transaction that is rolled
-- back. (now() is the same all through a transaction, so debts that must be in an order are given different days.)
set timezone = 'UTC';

create or replace function t.ow() returns uuid language sql immutable as $$ select 'a6000000-0000-4000-8000-0000000000a6'::uuid $$;
-- A visit of O that ended this long ago: a bill, and what was paid of it at the time (in cash).
create or replace function t.ow_visit(p_contact uuid, p_bill integer, p_paid integer, p_ago interval default '0 seconds', p_status public.visit_status default 'completed') returns uuid language plpgsql as $$
declare v uuid := gen_random_uuid(); v_at timestamptz := now() - p_ago;
begin
  insert into public.visits (id, business_id, contact_id, status, checked_in_at, completed_at, amount_paid, payment_method)
  values (v, t.ow(), p_contact, p_status, v_at, case when p_status = 'completed' then v_at end, p_paid, 'cash');
  insert into public.visit_items (business_id, visit_id, item_type, item_name, unit_price) values (t.ow(), v, 'service', 'Braids', p_bill);
  return v;
end $$;
-- What one of the team gets back from a call: its JSON, or the error's code and hint as {"error": "..."}.
create or replace function t.ow_ask(p_who text, p_sql text, p_business uuid default null) returns jsonb language plpgsql as $$
declare r jsonb; v_hint text;
begin
  set local role authenticated;
  perform t.as_user(p_who, coalesce(p_business, t.ow()));
  begin
    execute p_sql into r;
  exception when others then
    get stacked diagnostics v_hint = pg_exception_hint;
    r := jsonb_build_object('error', sqlstate || ':' || coalesce(v_hint, ''));
  end;
  reset role;
  return r;
end $$;
-- The same for a call that changes something: 'no error', or the code and hint.
create or replace function t.ow_do(p_who text, p_sql text, p_business uuid default null) returns text language sql as $$
  select t.team(p_who, coalesce(p_business, t.ow()), p_sql)
$$;
create or replace function t.ow_set(p_visit uuid, p_amount integer, p_who text default '0b', p_due date default null) returns text language sql as $$
  select t.ow_do(p_who, format('select public.set_visit_owed(%L, %L, %L)', p_visit, p_amount, p_due))
$$;
create or replace function t.ow_pay(p_contact uuid, p_amount integer, p_method text default 'cash', p_who text default '0b', p_request uuid default null) returns text language sql as $$
  select t.ow_do(p_who, format('select public.record_owed_payment(%L, %L, %L::public.visit_payment_method, null, %L)', p_contact, p_amount, p_method, p_request))
$$;
create or replace function t.ow_add(p_contact uuid, p_amount integer, p_since date default null, p_due date default null, p_who text default '0b') returns text language sql as $$
  select t.ow_do(p_who, format('select public.add_owed(%L, %L, null, %L, %L)', p_contact, p_amount, p_since, p_due))
$$;
create or replace function t.ow_bal(p_contact uuid) returns bigint language sql as $$
  select private.owed_balance(t.ow(), p_contact)
$$;
create or replace function t.ow_today() returns date language sql stable as $$ select (now() at time zone 'UTC')::date $$;
-- A customer known only by their WhatsApp username: no phone number.
create or replace function t.ow_nameless(p_name text) returns uuid language plpgsql as $$
declare v uuid := gen_random_uuid();
begin
  insert into public.contacts (id, business_id, full_name, whatsapp_user_id) values (v, t.ow(), p_name, 'CM.' || replace(v::text, '-', ''));
  return v;
end $$;
grant execute on all functions in schema t to public;

insert into auth.users (id, email) values (t.u('0a'), 'manager@test.example') on conflict do nothing;
insert into public.businesses (id, name) values (t.ow(), 'Shop O');
insert into public.business_members (business_id, user_id, role) values (t.ow(), t.u('0c'), 'owner'), (t.ow(), t.u('0b'), 'staff'), (t.ow(), t.u('0a'), 'manager');
update public.business_settings set timezone = 'UTC', customer_language = 'en', business_name = 'Shop O' where business_id = t.ow();

\echo '== O0 privileges: the team reads, and writes only through the functions'
do $$
begin
  assert (select relrowsecurity from pg_class where oid = 'public.owed_entries'::regclass), 'row level security is on';
  assert has_table_privilege('authenticated', 'public.owed_entries', 'select')
     and not has_table_privilege('authenticated', 'public.owed_entries', 'insert')
     and not has_table_privilege('authenticated', 'public.owed_entries', 'update')
     and not has_table_privilege('authenticated', 'public.owed_entries', 'delete')
     and not has_table_privilege('anon', 'public.owed_entries', 'select');
  assert has_function_privilege('authenticated', 'public.set_visit_owed(uuid, integer, date, boolean)', 'execute')
     and has_function_privilege('authenticated', 'public.add_owed(uuid, integer, text, date, date, uuid)', 'execute')
     and has_function_privilege('authenticated', 'public.record_owed_payment(uuid, integer, public.visit_payment_method, text, uuid)', 'execute')
     and has_function_privilege('authenticated', 'public.forgive_owed(uuid, integer, text, uuid)', 'execute')
     and has_function_privilege('authenticated', 'public.undo_owed_entry(uuid)', 'execute')
     and has_function_privilege('authenticated', 'public.owed_overview(integer)', 'execute')
     and has_function_privilege('authenticated', 'public.contact_owed(uuid)', 'execute')
     and has_function_privilege('authenticated', 'public.visits_owed(uuid[])', 'execute');
  assert not has_function_privilege('anon', 'public.set_visit_owed(uuid, integer, date, boolean)', 'execute')
     and not has_function_privilege('anon', 'public.add_owed(uuid, integer, text, date, date, uuid)', 'execute')
     and not has_function_privilege('anon', 'public.record_owed_payment(uuid, integer, public.visit_payment_method, text, uuid)', 'execute')
     and not has_function_privilege('anon', 'public.forgive_owed(uuid, integer, text, uuid)', 'execute')
     and not has_function_privilege('anon', 'public.undo_owed_entry(uuid)', 'execute')
     and not has_function_privilege('anon', 'public.owed_overview(integer)', 'execute')
     and not has_function_privilege('anon', 'public.contact_owed(uuid)', 'execute')
     and not has_function_privilege('anon', 'public.visits_owed(uuid[])', 'execute');
  assert not has_function_privilege('authenticated', 'private.owed_balance(uuid, uuid)', 'execute')
     and not has_function_privilege('authenticated', 'private.owed_open(uuid, uuid)', 'execute')
     and not has_function_privilege('authenticated', 'private.day_owed_money(uuid, text, date, date)', 'execute');
end $$;

\echo '== O1 a visit leaves something owing: it is owed, and it is not money in yet'
begin;
do $$
declare ada uuid; v uuid; r jsonb; e public.owed_entries;
begin
  perform t.as_service();
  ada := t.newcomer('Ada Owes', '+237699400001', t.ow());
  v := t.ow_visit(ada, 15000, 10000);
  assert t.ow_bal(ada) = 0, 'paying less than the bill is not by itself a debt';
  r := t.ow_ask('0b', format('select to_jsonb(public.set_visit_owed(%L, 5000, null))', v));
  assert r = '5000'::jsonb, 'staff write it down, and hear what the customer owes in all: ' || r::text;
  select * into e from public.owed_entries where visit_id = v;
  assert e.kind = 'owed' and e.amount = 5000 and e.contact_id = ada and e.business_id = t.ow() and e.recorded_by = t.u('0b') and e.voided_at is null, 'the line';
  assert e.at = (select completed_at from public.visits where id = v), 'owed since the visit';
  assert (select amount_paid from public.visits where id = v) = 10000, 'the visit still says what was collected';
  assert (select total_spent_amount from public.contacts where id = ada) = 10000, 'what they spent is what they paid';
  r := t.ow_ask('0c', format('select public.day_takings(%L)', t.ow_today()));
  assert jsonb_array_length(r -> 'methods') = 1 and (r -> 'methods' -> 0 ->> 'takings')::int = 10000, 'End of day expects the 10,000 only: ' || (r -> 'methods')::text;
  assert (r -> 'methods' -> 0 ->> 'owed_amount')::int = 0 and (r -> 'methods' -> 0 ->> 'owed')::int = 0, 'nothing paid back yet';
end $$;
rollback;

\echo '== O2 what a visit can be said to leave owing'
begin;
do $$
declare ada uuid; v uuid; open_v uuid; other uuid; other_v uuid;
begin
  perform t.as_service();
  ada := t.newcomer('Ada Owes', '+237699400001', t.ow());
  -- (a sale of three days ago: what it left owing is the owner's to write, 41_past_sales.sql)
  v := t.ow_visit(ada, 15000, 10000, interval '3 days');
  open_v := t.ow_visit(ada, 15000, null, '0 seconds', 'checked_in');
  other := t.newcomer('Bea Elsewhere', '+237699400002', t.b());
  insert into public.visits (business_id, contact_id, status, completed_at) values (t.b(), other, 'completed', now()) returning id into other_v;
  assert t.ow_set(v, -1) = '22023:bad_amount';
  assert t.ow_set(v, 1000000001) = '22023:bad_amount';
  assert t.ow_set(other_v, 5000) = 'P0002:visit_gone', 'another business''s visit';
  assert t.ow_set(gen_random_uuid(), 5000) = 'P0002:visit_gone';
  assert t.ow_set(open_v, 5000) = '23514:visit_not_completed', 'a visit that is not finished owes nothing yet';
  assert t.ow_set(open_v, 0) = 'no error', 'saying it owes nothing is fine';
  assert t.ow_set(v, 5000, '0f') like '42501:%', 'not somebody from another business';
  assert t.ow_set(v, 5000, '0b', t.ow_today() - 4) = '22023:bad_due', 'a day to pay by before the visit';
  assert t.ow_set(v, 5000, '0b', t.ow_today() + 1096) = '22023:bad_due', 'a day to pay by years away';
  assert not exists (select 1 from public.owed_entries where business_id = t.ow()), 'nothing was written by any of those';
  assert t.ow_set(v, 5000, '0c', t.ow_today() - 3) = 'no error', 'the day of the visit itself';
  assert (select due_on from public.owed_entries where visit_id = v) = t.ow_today() - 3;
  assert t.ow_set(v, 6000, '0c', t.ow_today() - 3) = 'no error', 'the same day again, though it has passed';
  assert t.ow_set(v, 6000, '0c', t.ow_today() + 1095) = 'no error';
  assert t.ow_set(v, 6000, '0c', null) = 'no error';
  assert (select due_on from public.owed_entries where visit_id = v) is null, 'the day can be taken away';
  assert (select count(*) from public.owed_entries where visit_id = v) = 1, 'one line for a visit, however often it is saved';
end $$;
rollback;

\echo '== O3 lowering what a visit left owing is for the owner and managers, except a slip put right within the hour by whoever made it'
begin;
do $$
declare ada uuid; v uuid;
begin
  perform t.as_service();
  ada := t.newcomer('Ada Owes', '+237699400001', t.ow());
  v := t.ow_visit(ada, 15000, 10000);
  assert t.ow_set(v, 5000) = 'no error';
  assert t.ow_set(v, 4000) = 'no error', 'the person who wrote it, within the hour';
  update public.owed_entries set created_at = now() - interval '61 minutes' where visit_id = v;
  assert t.ow_set(v, 3000) = '42501:manager_only', 'not after the hour';
  assert t.ow_set(v, 0) = '42501:manager_only', 'nor take it away';
  assert t.ow_set(v, null) = '42501:manager_only', 'however that is said';
  assert t.ow_bal(ada) = 4000;
  assert t.ow_set(v, 4500) = 'no error', 'raising it is anybody''s';
  update public.owed_entries set created_at = now(), recorded_by = t.u('0c') where visit_id = v;
  assert t.ow_set(v, 3000) = '42501:manager_only', 'not a line somebody else wrote, however new';
  assert t.ow_set(v, 3000, '0a') = 'no error', 'a manager';
  assert t.ow_set(v, 0, '0c') = 'no error', 'the owner';
  assert t.ow_bal(ada) = 0 and (select voided_why from public.owed_entries where visit_id = v) = 'changed', 'taken away, and kept as a line that no longer counts';
  assert (select voided_by from public.owed_entries where visit_id = v) = t.u('0c');
  update public.owed_entries set created_at = now() - interval '9 days' where visit_id = v;
  assert t.ow_set(v, 2000) = 'no error', 'owed again';
  assert (select (amount, voided_at is null, recorded_by, created_at = now()) from public.owed_entries where visit_id = v) = (2000, true, t.u('0b'), true), 'the line is whoever wrote it now, as of now';
end $$;
rollback;

\echo '== O4 paying: never more than is owed, once for one press, and it is money in by the way it was paid'
begin;
do $$
declare ada uuid; v uuid; r jsonb; press uuid := gen_random_uuid();
begin
  perform t.as_service();
  ada := t.newcomer('Ada Owes', '+237699400001', t.ow());
  v := t.ow_visit(ada, 15000, 10000, interval '2 days');
  assert t.ow_pay(ada, 1000) = '23514:nothing_owed', 'nobody pays a debt they do not have';
  assert t.ow_set(v, 5000, '0c') = 'no error';
  assert t.ow_pay(ada, 5001) = '23514:too_much';
  assert t.ow_pay(ada, 0) = '22023:bad_amount';
  assert t.ow_pay(ada, null) = '22023:bad_amount';
  assert t.ow_do('0b', format('select public.record_owed_payment(%L, 1000, null)', ada)) = '22023:bad_method';
  assert t.ow_pay(ada, 1000, 'cash', '0f') like '42501:%', 'not somebody from another business';
  assert t.ow_pay(gen_random_uuid(), 1000) = 'P0002:contact_gone';
  assert t.ow_bal(ada) = 5000;
  r := t.ow_ask('0b', format('select to_jsonb(public.record_owed_payment(%L, 2000, ''mtn_momo'', ''  TX-77  '', %L))', ada, press));
  assert r = '3000'::jsonb, 'what they owe afterwards: ' || r::text;
  r := t.ow_ask('0b', format('select to_jsonb(public.record_owed_payment(%L, 2000, ''mtn_momo'', ''TX-77'', %L))', ada, press));
  assert r = '3000'::jsonb, 'the same press again records nothing';
  assert (select count(*) from public.owed_entries where kind = 'paid' and business_id = t.ow()) = 1;
  assert (select (method::text, reference, recorded_by) from public.owed_entries where kind = 'paid' and business_id = t.ow()) = ('mtn_momo'::text, 'TX-77'::text, t.u('0b'));
  assert (select total_spent_amount from public.contacts where id = ada) = 12000, 'what they spent now includes it';
  r := t.ow_ask('0c', format('select public.day_takings(%L)', t.ow_today()));
  assert jsonb_array_length(r -> 'methods') = 1, 'the visit was two days ago: only the payment is today''s';
  assert r -> 'methods' -> 0 = jsonb_build_object('method', 'mtn_momo', 'visits', 0, 'visits_amount', 0, 'packages', 0, 'packages_amount', 0, 'owed', 1, 'owed_amount', 2000, 'refunds', 0, 'refunds_amount', 0, 'takings', 2000), (r -> 'methods')::text;
  assert jsonb_array_length(r -> 'payments') = 1 and r -> 'payments' -> 0 ->> 'kind' = 'owed' and r -> 'payments' -> 0 ->> 'who' = 'Ada Owes' and r -> 'payments' -> 0 ->> 'reference' = 'TX-77', (r -> 'payments')::text;
  assert (r ->> 'payments_total')::int = 1;
  assert t.ow_pay(ada, 3000, 'cash') = 'no error';
  assert t.ow_bal(ada) = 0;
  assert t.ow_pay(ada, 1) = '23514:nothing_owed';
  assert (select total_spent_amount from public.contacts where id = ada) = 15000;
end $$;
rollback;

\echo '== O5 the money counts on the day it is paid, in the business''s own time, and the count of a day expects it'
begin;
do $$
declare ada uuid; r jsonb; today date;
begin
  perform t.as_service();
  update public.business_settings set timezone = 'Africa/Douala' where business_id = t.ow();
  today := (now() at time zone 'Africa/Douala')::date;
  ada := t.newcomer('Ada Owes', '+237699400001', t.ow());
  assert t.ow_add(ada, 20000, today - 30) = 'no error';
  insert into public.owed_entries (business_id, contact_id, kind, amount, method, at) values
    (t.ow(), ada, 'paid', 1000, 'cash', ((today - 1)::timestamp + interval '23 hours 30 minutes') at time zone 'Africa/Douala'),
    (t.ow(), ada, 'paid', 2000, 'cash', (today::timestamp + interval '30 minutes') at time zone 'Africa/Douala'),
    (t.ow(), ada, 'paid', 4000, 'orange_money', (today::timestamp + interval '31 minutes') at time zone 'Africa/Douala');
  r := t.ow_ask('0a', format('select public.day_takings(%L)', today - 1));
  assert jsonb_array_length(r -> 'methods') = 1 and (r -> 'methods' -> 0 ->> 'takings')::int = 1000, 'yesterday, at half past eleven at night';
  r := t.ow_ask('0a', format('select public.day_takings(%L)', today));
  assert (select jsonb_object_agg(m ->> 'method', (m ->> 'takings')::int) from jsonb_array_elements(r -> 'methods') m) = '{"cash": 2000, "orange_money": 4000}'::jsonb, 'today, from half past midnight: ' || (r -> 'methods')::text;
  r := t.ow_ask('0a', 'select public.day_close_overview(2)');
  assert (r -> 0 ->> 'takings')::int = 6000 and (r -> 0 ->> 'payments')::int = 2 and (r -> 1 ->> 'takings')::int = 1000, 'the list of days: ' || r::text;
  r := t.ow_ask('0a', format('select public.save_day_close(%L, 500, 0, null, ''{"cash": 2500, "orange_money": 4000}'')', today));
  assert (r ->> 'difference')::int = 0, 'the drawer and the statement match with the payments in: ' || r::text;
  assert (select jsonb_object_agg(l.method, l.expected) from public.day_close_lines l where l.business_id = t.ow()) = '{"cash": 2500, "orange_money": 4000}'::jsonb;
  update public.owed_entries set voided_at = now(), voided_why = 'undone' where business_id = t.ow() and amount = 4000;
  r := t.ow_ask('0a', format('select public.day_takings(%L)', today));
  assert jsonb_array_length(r -> 'methods') = 1 and (r -> 'methods' -> 0 ->> 'takings')::int = 2000, 'an undone payment is not money in';
end $$;
rollback;

\echo '== O6 a payment settles the oldest debt first'
begin;
do $$
declare ada uuid; bo uuid; v uuid; r jsonb;
begin
  perform t.as_service();
  ada := t.newcomer('Ada Owes', '+237699400001', t.ow());
  bo := t.newcomer('Bo Owes', '+237699400002', t.ow());
  assert t.ow_add(ada, 4000, t.ow_today() - 10) = 'no error';
  v := t.ow_visit(ada, 9000, 3000, interval '2 days');
  assert t.ow_set(v, 6000, '0c', t.ow_today() + 5) = 'no error';
  -- somebody else's payments are nothing to do with it
  assert t.ow_add(bo, 90000, t.ow_today() - 20) = 'no error';
  assert t.ow_pay(bo, 50000) = 'no error';
  r := t.ow_ask('0b', format('select to_jsonb(x) from public.visits_owed(array[%L::uuid]) x', v));
  assert r = jsonb_build_object('visit_id', v, 'amount', 6000, 'due_on', t.ow_today() + 5, 'left_to_pay', 6000), r::text;
  assert t.ow_pay(ada, 3000) = 'no error';
  assert (t.ow_ask('0b', format('select to_jsonb(x) from public.visits_owed(array[%L::uuid]) x', v)) ->> 'left_to_pay')::int = 6000, '3,000 went to the older 4,000';
  r := t.ow_ask('0b', 'select public.owed_overview()') -> 'items';
  assert (select i ->> 'since' from jsonb_array_elements(r) i where i ->> 'name' = 'Ada Owes')::date = t.ow_today() - 10, 'still owing from ten days ago';
  assert t.ow_pay(ada, 2500) = 'no error';
  assert (t.ow_ask('0b', format('select to_jsonb(x) from public.visits_owed(array[%L::uuid]) x', v)) ->> 'left_to_pay')::int = 4500, 'the rest went to the visit';
  r := t.ow_ask('0b', 'select public.owed_overview()') -> 'items';
  assert (select i ->> 'since' from jsonb_array_elements(r) i where i ->> 'name' = 'Ada Owes')::date = t.ow_today() - 2, 'now owing since the visit';
  assert t.ow_pay(ada, 4500) = 'no error';
  assert (t.ow_ask('0b', format('select to_jsonb(x) from public.visits_owed(array[%L::uuid]) x', v)) ->> 'left_to_pay')::int = 0;
  assert t.ow_ask('0b', format('select coalesce(jsonb_agg(x), ''[]'') from public.visits_owed(array[%L::uuid]) x', v), t.b()) ->> 'error' like '42501:%', 'not asked as another business';
  assert t.ow_ask('0f', format('select coalesce(jsonb_agg(x), ''[]'') from public.visits_owed(array[%L::uuid]) x', v), t.b()) = '[]'::jsonb, 'another business is told nothing about the visit';
end $$;
rollback;

\echo '== O7 a debt out of the notebook'
begin;
do $$
declare ada uuid; other uuid; r jsonb; press uuid := gen_random_uuid(); e public.owed_entries;
begin
  perform t.as_service();
  ada := t.newcomer('Ada Owes', '+237699400001', t.ow());
  other := t.newcomer('Bea Elsewhere', '+237699400002', t.b());
  assert t.ow_add(ada, 0) = '22023:bad_amount';
  assert t.ow_add(ada, null) = '22023:bad_amount';
  assert t.ow_add(ada, 1000000001) = '22023:bad_amount';
  assert t.ow_add(other, 1000) = 'P0002:contact_gone';
  assert t.ow_add(ada, 1000, t.ow_today() + 1) = '22023:bad_since';
  assert t.ow_add(ada, 1000, t.ow_today() - 3661) = '22023:bad_since';
  assert t.ow_add(ada, 1000, t.ow_today() - 5, t.ow_today() - 6) = '22023:bad_due';
  assert t.ow_add(ada, 1000, null, t.ow_today() + 1096) = '22023:bad_due';
  assert t.ow_add(ada, 1000, null, null, '0f') like '42501:%';
  assert not exists (select 1 from public.owed_entries where business_id = t.ow());
  r := t.ow_ask('0b', format('select to_jsonb(public.add_owed(%L, 7500, ''   two bags of rice  '', %L, %L, %L))', ada, t.ow_today() - 40, t.ow_today() + 3, press));
  assert r = '7500'::jsonb, r::text;
  r := t.ow_ask('0b', format('select to_jsonb(public.add_owed(%L, 7500, ''two bags of rice'', %L, %L, %L))', ada, t.ow_today() - 40, t.ow_today() + 3, press));
  assert r = '7500'::jsonb, 'the same press again records nothing';
  select * into e from public.owed_entries where business_id = t.ow();
  assert e.note = 'two bags of rice' and e.due_on = t.ow_today() + 3 and e.visit_id is null and e.recorded_by = t.u('0b');
  assert (e.at at time zone 'UTC')::date = t.ow_today() - 40, 'since the day said';
  assert t.ow_add(ada, 500) = 'no error';
  assert (select at from public.owed_entries where business_id = t.ow() and amount = 500) = now(), 'no day said: now';
end $$;
rollback;

\echo '== O8 letting a debt go is for the owner and managers'
begin;
do $$
declare ada uuid; r jsonb; press uuid := gen_random_uuid();
begin
  perform t.as_service();
  ada := t.newcomer('Ada Owes', '+237699400001', t.ow());
  assert t.ow_do('0c', format('select public.forgive_owed(%L, 100)', ada)) = '23514:nothing_owed';
  assert t.ow_add(ada, 8000, t.ow_today() - 3) = 'no error';
  assert t.ow_do('0b', format('select public.forgive_owed(%L, 100)', ada)) = '42501:manager_only';
  assert t.ow_do('0f', format('select public.forgive_owed(%L, 100)', ada)) = '42501:manager_only', 'nor the owner of another business';
  assert t.ow_do('0c', format('select public.forgive_owed(%L, 8001)', ada)) = '23514:too_much';
  assert t.ow_do('0c', format('select public.forgive_owed(%L, 0)', ada)) = '22023:bad_amount';
  assert t.ow_do('0c', format('select public.forgive_owed(%L, null)', ada)) = '22023:bad_amount';
  assert t.ow_do('0c', format('select public.forgive_owed(%L, 100)', gen_random_uuid())) = 'P0002:contact_gone';
  r := t.ow_ask('0a', format('select to_jsonb(public.forgive_owed(%L, 3000, ''a good customer'', %L))', ada, press));
  assert r = '5000'::jsonb, r::text;
  r := t.ow_ask('0a', format('select to_jsonb(public.forgive_owed(%L, 3000, ''a good customer'', %L))', ada, press));
  assert r = '5000'::jsonb, 'the same press again records nothing';
  assert (select total_spent_amount from public.contacts where id = ada) = 0, 'what was let go was not spent';
  r := t.ow_ask('0c', format('select public.day_takings(%L)', t.ow_today()));
  assert r -> 'methods' = '[]'::jsonb, 'and is not money in';
end $$;
rollback;

\echo '== O9 a line written by mistake is undone by the owner or a manager'
begin;
do $$
declare ada uuid; bea uuid; v uuid; debt uuid; visit_line uuid; paid uuid; theirs uuid; r jsonb;
begin
  perform t.as_service();
  ada := t.newcomer('Ada Owes', '+237699400001', t.ow());
  bea := t.newcomer('Bea Elsewhere', '+237699400002', t.b());
  insert into public.owed_entries (business_id, contact_id, kind, amount) values (t.b(), bea, 'owed', 999) returning id into theirs;
  assert t.ow_add(ada, 6000, t.ow_today() - 9) = 'no error';
  select id into debt from public.owed_entries where business_id = t.ow();
  v := t.ow_visit(ada, 5000, 3000, interval '1 day');
  assert t.ow_set(v, 2000, '0c') = 'no error';
  select id into visit_line from public.owed_entries where visit_id = v;
  assert t.ow_pay(ada, 7000) = 'no error';
  select id into paid from public.owed_entries where business_id = t.ow() and kind = 'paid';
  assert t.ow_bal(ada) = 1000;
  assert t.ow_do('0b', format('select public.undo_owed_entry(%L)', paid)) = '42501:manager_only', 'staff cannot make a payment disappear';
  assert t.ow_do('0c', format('select public.undo_owed_entry(%L)', theirs)) = 'P0002:entry_gone', 'another business''s line';
  assert t.ow_do('0c', format('select public.undo_owed_entry(%L)', gen_random_uuid())) = 'P0002:entry_gone';
  assert t.ow_do('0c', format('select public.undo_owed_entry(%L)', visit_line)) = '23514:from_visit', 'a visit''s debt is changed on the visit';
  assert t.ow_do('0c', format('select public.undo_owed_entry(%L)', debt)) = '23514:paid_already', 'they have paid more than would be owed without it';
  r := t.ow_ask('0a', format('select to_jsonb(public.undo_owed_entry(%L))', paid));
  assert r = '8000'::jsonb, 'the payment undone: they owe it again';
  assert (select (voided_why, voided_by) from public.owed_entries where id = paid) = ('undone'::text, t.u('0a'));
  assert (select total_spent_amount from public.contacts where id = ada) = 3000, 'and it is no longer spent';
  r := t.ow_ask('0a', format('select to_jsonb(public.undo_owed_entry(%L))', paid));
  assert r = '8000'::jsonb, 'undoing it twice is nothing';
  assert t.ow_do('0c', format('select public.undo_owed_entry(%L)', debt)) = 'no error', 'now the debt can go';
  assert t.ow_bal(ada) = 2000;
  assert t.ow_set(v, 0, '0c') = 'no error';
  assert t.ow_bal(ada) = 0;
end $$;
rollback;

\echo '== O10 a visit that stops being completed stops owing, unless part was paid; completed again, it owes again'
begin;
do $$
declare ada uuid; v uuid; plain uuid;
begin
  -- (sales of yesterday, so the owner moves them: an earlier day's sale is theirs to change, 41_past_sales.sql)
  perform t.as_service();
  ada := t.newcomer('Ada Owes', '+237699400001', t.ow());
  v := t.ow_visit(ada, 15000, 10000, interval '1 day');
  plain := t.ow_visit(ada, 3000, 3000, interval '1 day');
  assert t.ow_set(v, 5000, '0c') = 'no error';
  assert t.ow_do('0c', format('update public.visits set status = ''cancelled'' where id = %L', v)) = 'no error';
  assert t.ow_bal(ada) = 0 and (select voided_why from public.owed_entries where visit_id = v) = 'visit', 'cancelled: nothing owed';
  assert t.ow_do('0c', format('update public.visits set status = ''completed'' where id = %L', v)) = 'no error';
  assert t.ow_bal(ada) = 5000, 'completed again: owed again';
  assert (select at = (select completed_at from public.visits where id = v) from public.owed_entries where visit_id = v), 'since the visit''s end as it is now';
  assert t.ow_do('0c', format('update public.visits set status = ''in_progress'' where id = %L', v)) = 'no error';
  assert t.ow_bal(ada) = 0, 'reopened: nothing owed';
  assert t.ow_do('0c', format('update public.visits set status = ''completed'' where id = %L', v)) = 'no error';
  assert t.ow_pay(ada, 2000) = 'no error';
  assert t.ow_do('0c', format('update public.visits set status = ''cancelled'' where id = %L', v)) = '23514:owed_paid', 'part was paid: the cancel is refused';
  assert (select status from public.visits where id = v) = 'completed' and t.ow_bal(ada) = 3000, 'and nothing moved';
  assert t.ow_do('0c', format('update public.visits set status = ''cancelled'' where id = %L', plain)) = 'no error', 'a visit that owes nothing is not held';
  -- a debt taken away by hand does not come back with the visit
  assert t.ow_add(ada, 9000, t.ow_today() - 30) = 'no error';
  assert t.ow_set(v, 0, '0c') = '23514:paid_already', 'the 2,000 paid for it stays with it, whatever older debt is typed in';
  assert t.ow_do('0c', format('select public.undo_owed_entry(%L)', (select id from public.owed_entries where contact_id = ada and kind = 'paid'))) = 'no error';
  assert t.ow_set(v, 0, '0c') = 'no error';
  assert t.ow_do('0c', format('update public.visits set status = ''cancelled'' where id = %L', v)) = 'no error';
  assert t.ow_do('0c', format('update public.visits set status = ''completed'' where id = %L', v)) = 'no error';
  assert (select voided_why from public.owed_entries where visit_id = v) = 'changed', 'what the owner took away stays away';
end $$;
rollback;

\echo '== O11 the checkout''s own save: editing a visit keeps what it owes; cancelling from the editor drops it'
begin;
do $$
declare ada uuid; r jsonb; v uuid;
begin
  perform t.as_service();
  ada := t.newcomer('Ada Owes', '+237699400001', t.ow());
  r := t.ow_ask('0b', format($q$select to_jsonb(public.save_staff_visit(null, %L, 'completed', '[{"item_type":"service","item_name":"Braids","quantity":1,"unit_price":10000}]', null, null, null, null, 'cash', 4000, 0, null))$q$, ada));
  v := (r #>> '{}')::uuid;
  assert t.ow_set(v, 6000) = 'no error';
  r := t.ow_ask('0b', format($q$select to_jsonb(public.save_staff_visit(%L, %L, 'completed', '[{"item_type":"service","item_name":"Braids","quantity":1,"unit_price":10000}]', 'a note', null, null, null, 'cash', 4000, 0, null))$q$, v, ada));
  assert t.ow_bal(ada) = 6000, 'saved again: still owed, once';
  r := t.ow_ask('0b', format($q$select to_jsonb(public.save_staff_visit(%L, %L, 'cancelled', '[]'))$q$, v, ada));
  assert r ->> 'error' is null and t.ow_bal(ada) = 0, 'cancelled from the editor: ' || r::text;
end $$;
rollback;

\echo '== O12 removing a visit, a customer, a business'
begin;
do $$
declare ada uuid; bo uuid; v uuid; w uuid;
begin
  perform t.as_service();
  ada := t.newcomer('Ada Owes', '+237699400001', t.ow());
  bo := t.newcomer('Bo Owes', '+237699400002', t.ow());
  v := t.ow_visit(ada, 15000, 10000, interval '1 day');
  w := t.ow_visit(bo, 8000, 1000, interval '1 day');
  assert t.ow_set(v, 5000, '0c') = 'no error';
  assert t.ow_set(w, 7000, '0c') = 'no error';
  assert t.ow_do('0c', format('delete from public.visits where id = %L', v)) like '42501:%', 'the team does not delete visits, not even the owner';
  assert t.ow_pay(bo, 2000) = 'no error';
  assert t.hint_of(format('delete from public.visits where id = %L', w)) = '23514:owed_paid', 'not once part was paid';
  assert t.hint_of(format('delete from public.visits where id = %L', v)) = 'no error', 'with nothing paid';
  assert t.ow_bal(ada) = 0 and not exists (select 1 from public.owed_entries where visit_id = v), 'the debt went with it';
  -- a customer who is removed takes their whole account with them, paid or not
  delete from public.contacts where id = bo;
  assert not exists (select 1 from public.owed_entries where contact_id = bo);
  assert not exists (select 1 from public.visits where id = w);
  -- and so does a business
  v := t.ow_visit(ada, 15000, 10000, interval '1 day');
  assert t.ow_set(v, 5000, '0c') = 'no error';
  assert t.ow_pay(ada, 1000) = 'no error';
  update public.businesses set status = 'deleting' where id = t.ow();
  delete from public.visits where id = v;
  assert not exists (select 1 from public.owed_entries where visit_id = v);
end $$;
rollback;

\echo '== O13 who owes: the list, its order, and who sees the total'
begin;
do $$
declare ada uuid; bo uuid; cy uuid; dee uuid; r jsonb;
begin
  perform t.as_service();
  ada := t.newcomer('Ada Late', '+237699400001', t.ow());
  bo := t.newcomer('Bo Longest', '+237699400002', t.ow());
  cy := t.ow_nameless('Cy Recent');
  dee := t.newcomer('Dee Settled', '+237699400004', t.ow());
  assert t.ow_add(ada, 5000, t.ow_today() - 10, t.ow_today() - 1) = 'no error';
  assert t.ow_add(bo, 7000, t.ow_today() - 90) = 'no error';
  assert t.ow_add(cy, 3000, t.ow_today() - 2, t.ow_today()) = 'no error';
  assert t.ow_add(dee, 2000, t.ow_today() - 50) = 'no error';
  assert t.ow_pay(dee, 2000) = 'no error';
  assert t.ow_pay(bo, 1000) = 'no error';
  r := t.ow_ask('0c', 'select public.owed_overview()');
  assert (r ->> 'people')::int = 3 and (r ->> 'total')::int = 14000 and (r ->> 'manager')::boolean and (r ->> 'today')::date = t.ow_today(), r::text;
  assert (select array_agg(i ->> 'name' order by ord) from jsonb_array_elements(r -> 'items') with ordinality x(i, ord)) = array['Ada Late', 'Bo Longest', 'Cy Recent'], 'past their day first, then the oldest; a day that is today has not passed: ' || (r -> 'items')::text;
  assert r -> 'items' -> 1 = jsonb_build_object('contact_id', bo, 'name', 'Bo Longest', 'phone', '+237699400002', 'balance', 6000, 'due_now', 6000, 'since', t.ow_today() - 90, 'due_on', null, 'last_paid', t.ow_today()), (r -> 'items' -> 1)::text;
  assert r -> 'items' -> 0 ->> 'last_paid' is null and (r -> 'items' -> 0 ->> 'due_on')::date = t.ow_today() - 1;
  assert r -> 'items' -> 2 ->> 'phone' is null;
  r := t.ow_ask('0b', 'select public.owed_overview()');
  assert (r ->> 'people')::int = 3 and r -> 'total' = 'null'::jsonb and not (r ->> 'manager')::boolean, 'staff see who owes, not the sum of it';
  r := t.ow_ask('0a', 'select public.owed_overview(1)');
  assert (r ->> 'people')::int = 3 and (r ->> 'total')::int = 14000 and jsonb_array_length(r -> 'items') = 1, 'the limit cuts the list, not the counts';
  r := t.ow_ask('0f', 'select public.owed_overview()', t.b());
  assert (r ->> 'people')::int = 0 and r -> 'items' = '[]'::jsonb, 'another business has its own';
  assert t.ow_ask('0f', 'select public.owed_overview()') ->> 'error' like '42501:%';
end $$;
rollback;

\echo '== O14 one customer''s account'
begin;
do $$
declare ada uuid; bea uuid; v uuid; r jsonb; paid uuid;
begin
  perform t.as_service();
  ada := t.newcomer('Ada Owes', '+237699400001', t.ow());
  bea := t.newcomer('Bea Elsewhere', '+237699400002', t.b());
  r := t.ow_ask('0b', format('select public.contact_owed(%L)', ada));
  assert r = jsonb_build_object('today', t.ow_today(), 'manager', false, 'balance', 0, 'due_now', 0, 'due_on', null, 'entries', '[]'::jsonb), r::text;
  assert t.ow_ask('0b', format('select public.contact_owed(%L)', bea)) ->> 'error' = 'P0002:contact_gone';
  assert t.ow_add(ada, 4000, t.ow_today() - 20, t.ow_today() - 10) = 'no error';
  v := t.ow_visit(ada, 9000, 3000, interval '5 days');
  assert t.ow_set(v, 6000, '0c', t.ow_today() + 7) = 'no error';
  r := t.ow_ask('0c', format('select public.contact_owed(%L)', ada));
  assert (r ->> 'balance')::int = 10000 and (r ->> 'manager')::boolean and (r ->> 'due_on')::date = t.ow_today() - 10, 'the earliest day said for what is unpaid';
  assert t.ow_pay(ada, 4000, 'orange_money') = 'no error';
  r := t.ow_ask('0b', format('select public.contact_owed(%L)', ada));
  assert (r ->> 'balance')::int = 6000 and (r ->> 'due_on')::date = t.ow_today() + 7, 'the first debt is settled: its day no longer counts';
  assert jsonb_array_length(r -> 'entries') = 3;
  assert r -> 'entries' -> 0 ->> 'kind' = 'paid' and r -> 'entries' -> 0 ->> 'method' = 'orange_money' and (r -> 'entries' -> 0 ->> 'day')::date = t.ow_today(), 'newest first';
  assert r -> 'entries' -> 1 ->> 'what' = 'Braids' and r -> 'entries' -> 1 ->> 'visit_id' = v::text and (r -> 'entries' -> 1 ->> 'amount')::int = 6000;
  assert r -> 'entries' -> 2 ->> 'kind' = 'owed' and (r -> 'entries' -> 2 ->> 'day')::date = t.ow_today() - 20 and r -> 'entries' -> 2 -> 'visit_id' = 'null'::jsonb;
  select id into paid from public.owed_entries where kind = 'paid' and contact_id = ada;
  assert t.ow_do('0c', format('select public.undo_owed_entry(%L)', paid)) = 'no error';
  r := t.ow_ask('0b', format('select public.contact_owed(%L)', ada));
  assert jsonb_array_length(r -> 'entries') = 3 and r -> 'entries' -> 0 ->> 'voided' = 'undone' and (r ->> 'balance')::int = 10000, 'an undone line is still seen';
  -- the team of another business reads none of the lines
  assert t.ow_ask('0f', 'select to_jsonb(count(*)) from public.owed_entries', t.b()) = '0'::jsonb;
  assert t.ow_ask('0b', format('select to_jsonb(count(*)) from public.owed_entries where contact_id = %L', ada)) = '3'::jsonb;
end $$;
rollback;

\echo '== O15 To send today: a reminder once the day has come, for what has come due, once a week'
begin;
do $$
declare ada uuid; bo uuid; cy uuid; dee uuid; eve uuid; fay uuid; r jsonb; key text;
begin
  perform t.as_service();
  ada := t.newcomer('Ada Due', '+237699400001', t.ow());
  bo := t.newcomer('Bo Week', '+237699400002', t.ow());
  cy := t.newcomer('Cy Sixdays', '+237699400003', t.ow());
  dee := t.newcomer('Dee Later', '+237699400004', t.ow());
  eve := t.ow_nameless('Eve Nophone');
  fay := t.newcomer('Fay Settled', '+237699400006', t.ow());
  assert t.ow_add(ada, 5000, t.ow_today() - 3, t.ow_today() - 1) = 'no error';
  assert t.ow_add(ada, 9000, t.ow_today() - 2, t.ow_today() + 30) = 'no error';
  assert t.ow_add(bo, 7000, t.ow_today() - 7) = 'no error';
  assert t.ow_add(cy, 3000, t.ow_today() - 6) = 'no error';
  assert t.ow_add(dee, 2000, t.ow_today() - 40, t.ow_today() + 1) = 'no error';
  assert t.ow_add(eve, 2500, t.ow_today() - 40) = 'no error';
  assert t.ow_add(fay, 1500, t.ow_today() - 40) = 'no error';
  assert t.ow_pay(fay, 1500) = 'no error';
  r := t.ow_ask('0b', 'select public.send_list()') -> 'owes';
  assert (r ->> 'total')::int = 2, r::text;
  assert (select array_agg(i ->> 'name' order by ord) from jsonb_array_elements(r -> 'items') with ordinality x(i, ord)) = array['Ada Due', 'Bo Week'], 'the day said has come; or a week has gone by, to the day, with no day said: ' || r::text;
  key := ada::text || ':' || to_char(t.ow_today() - 1, 'YYYYMMDD');
  assert r -> 'items' -> 0 = jsonb_build_object('key', key, 'contact_id', ada, 'name', 'Ada Due', 'phone', '+237699400001', 'amount', 5000, 'due_on', t.ow_today() - 1), 'what has come due, not the 9,000 for next month: ' || (r -> 'items' -> 0)::text;
  assert r -> 'items' -> 1 -> 'due_on' = 'null'::jsonb and (r -> 'items' -> 1 ->> 'amount')::int = 7000;
  -- part paid: the reminder is for the rest
  assert t.ow_pay(ada, 2000) = 'no error';
  r := t.ow_ask('0b', 'select public.send_list()') -> 'owes';
  assert (r -> 'items' -> 0 ->> 'amount')::int = 3000, r::text;
  -- sent: not again for a week
  assert t.ow_do('0b', format('select public.mark_send_done(''owes'', %L, ''sent'')', key)) = 'no error';
  r := t.ow_ask('0b', 'select public.send_list()') -> 'owes';
  assert (r ->> 'total')::int = 1 and r -> 'items' -> 0 ->> 'name' = 'Bo Week', 'handled';
  update public.send_list_done set done_at = now() - interval '6 days 23 hours' where business_id = t.ow();
  assert (t.ow_ask('0b', 'select public.send_list()') -> 'owes' ->> 'total')::int = 1, 'still within the week';
  update public.send_list_done set done_at = now() - interval '7 days 1 hour' where business_id = t.ow();
  assert (t.ow_ask('0b', 'select public.send_list()') -> 'owes' ->> 'total')::int = 2, 'a week on and still owed: again';
  -- not now counts as handled too, and starts the week again
  assert t.ow_do('0b', format('select public.mark_send_done(''owes'', %L, ''skipped'')', key)) = 'no error';
  assert (t.ow_ask('0b', 'select public.send_list()') -> 'owes' ->> 'total')::int = 1;
  -- somebody who owes nothing is not on the list to be handled
  assert t.ow_do('0b', format('select public.mark_send_done(''owes'', %L, ''sent'')', fay::text || ':20261216')) = 'P0002:';
  assert t.ow_do('0f', format('select public.mark_send_done(''owes'', %L, ''sent'')', key), t.b()) = 'P0002:', 'nor another business''s customer';
end $$;
rollback;

\echo '== O16 the morning email knows what customers paid back yesterday'
begin;
do $$
declare ada uuid; r jsonb; mid timestamptz := t.ow_today()::timestamp at time zone 'UTC';
begin
  perform t.as_service();
  ada := t.newcomer('Ada Owes', '+237699400001', t.ow());
  assert t.ow_add(ada, 20000, t.ow_today() - 30) = 'no error';
  insert into public.owed_entries (business_id, contact_id, kind, amount, method, at, voided_at, voided_why) values
    (t.ow(), ada, 'paid', 1500, 'cash', mid - interval '2 hours', null, null),
    (t.ow(), ada, 'paid', 2500, 'mtn_momo', mid - interval '23 hours', null, null),
    (t.ow(), ada, 'paid', 4000, 'cash', mid - interval '25 hours', null, null),
    (t.ow(), ada, 'paid', 8000, 'cash', mid + interval '1 second', null, null),
    (t.ow(), ada, 'paid', 700, 'cash', mid - interval '3 hours', now(), 'undone');
  insert into public.owed_entries (business_id, contact_id, kind, amount, at) values (t.ow(), ada, 'forgiven', 900, mid - interval '3 hours');
  perform t.as_service();
  r := public.daily_summary(t.ow());
  assert (r ->> 'owed_paid')::int = 4000, 'yesterday''s payments that count: ' || r::text;
end $$;
rollback;

\echo '== O17 the owner sees in Activity who let a debt go or undid a line; a payment is ordinary business'
begin;
do $$
declare ada uuid; v uuid; paid uuid;
begin
  perform t.as_service();
  ada := t.newcomer('Ada Owes', '+237699400001', t.ow());
  v := t.ow_visit(ada, 15000, 10000, interval '1 day');
  delete from public.audit_log where business_id = t.ow();
  assert t.ow_set(v, 5000, '0c') = 'no error';
  assert t.ow_pay(ada, 1000) = 'no error';
  assert not exists (select 1 from public.audit_log where business_id = t.ow() and entity = 'owed_entries'), 'writing a debt down and taking a payment';
  assert t.ow_do('0a', format('select public.forgive_owed(%L, 1500)', ada)) = 'no error';
  assert (select (actor_id, action, label, changes -> 'amount' ->> 1) from public.audit_log where business_id = t.ow() and entity = 'owed_entries') = (t.u('0a'), 'added'::text, 'Ada Owes'::text, '1500'::text), 'let go';
  delete from public.audit_log where business_id = t.ow();
  assert t.ow_set(v, 4000, '0c') = 'no error';
  assert (select (action, changes -> 'amount') from public.audit_log where business_id = t.ow() and entity = 'owed_entries') = ('changed'::text, '[5000, 4000]'::jsonb), 'a visit''s debt lowered';
  delete from public.audit_log where business_id = t.ow();
  assert t.ow_set(v, 4500, '0c') = 'no error';
  assert not exists (select 1 from public.audit_log where business_id = t.ow() and entity = 'owed_entries'), 'raising it is not news';
  select id into paid from public.owed_entries where kind = 'paid' and contact_id = ada;
  assert t.ow_do('0c', format('select public.undo_owed_entry(%L)', paid)) = 'no error';
  assert (select (action, changes -> 'voided_why' ->> 1) from public.audit_log where business_id = t.ow() and entity = 'owed_entries') = ('changed'::text, 'undone'::text), 'a payment undone';
end $$;
rollback;

\echo '== O18 a visit that is reopened shows what it will owe again, and a checkout can ask first whether a change is allowed'
begin;
do $$
declare ada uuid; v uuid; r jsonb;
begin
  perform t.as_service();
  ada := t.newcomer('Ada Owes', '+237699400001', t.ow());
  v := t.ow_visit(ada, 10000, 4000);
  assert t.ow_set(v, 6000) = 'no error';
  -- (long after the counter slip hour)
  update public.owed_entries set created_at = now() - interval '2 hours' where visit_id = v;
  update public.visits set status = 'in_progress' where id = v;
  assert t.ow_bal(ada) = 0, 'reopened: not owed for now';
  r := t.ow_ask('0b', format('select to_jsonb(x) from public.visits_owed(array[%L::uuid]) x', v));
  assert r ->> 'amount' = '6000' and r ->> 'left_to_pay' = '6000', 'but the checkout is shown it: ' || coalesce(r::text, 'nothing');
  assert t.ow_ask('0f', format('select coalesce(jsonb_agg(x), ''[]'') from public.visits_owed(array[%L::uuid]) x', v), t.b()) = '[]'::jsonb, 'and nobody else';
  -- asking first
  assert t.ow_do('0b', format('select public.set_visit_owed(%L, 0, null, true)', v)) = '42501:manager_only', 'staff could not take it off once it is back';
  assert t.ow_do('0b', format('select public.set_visit_owed(%L, 2000, null, true)', v)) = '42501:manager_only', 'nor lower it';
  assert t.ow_do('0b', format('select public.set_visit_owed(%L, 6000, null, true)', v)) = 'no error', 'leaving it is fine';
  assert t.ow_do('0b', format('select public.set_visit_owed(%L, 7000, null, true)', v)) = 'no error', 'raising it is fine';
  assert t.ow_do('0a', format('select public.set_visit_owed(%L, 0, null, true)', v)) = 'no error', 'a manager could take it off';
  assert t.ow_do('0b', format('select public.set_visit_owed(%L, 6000, %L, true)', v, t.ow_today() - 400)) = '22023:bad_due', 'a day to pay by long ago';
  assert t.ow_do('0b', format('select public.set_visit_owed(%L, -1, null, true)', v)) = '22023:bad_amount';
  assert (select (amount, voided_why, due_on is null) from public.owed_entries where visit_id = v) = (6000, 'visit'::text, true), 'asking wrote nothing';
  assert t.ow_bal(ada) = 0;
  -- without asking, an open visit still cannot be made to owe
  assert t.ow_set(v, 7000) = '23514:visit_not_completed';
  -- completed again: it owes again, and the change that was asked about can be made
  update public.visits set status = 'completed' where id = v;
  assert t.ow_bal(ada) = 6000, 'back';
  assert t.ow_set(v, 0, '0a') = 'no error';
  assert t.ow_bal(ada) = 0, 'paid in full the second time: nothing owed';
  r := t.ow_ask('0b', format('select coalesce(jsonb_agg(x), ''[]'') from public.visits_owed(array[%L::uuid]) x', v));
  assert r = '[]'::jsonb, 'taken off: not shown';

  -- a cancelled visit is not one that will owe again
  v := t.ow_visit(ada, 10000, 4000);
  assert t.ow_set(v, 6000) = 'no error';
  update public.visits set status = 'cancelled' where id = v;
  r := t.ow_ask('0b', format('select coalesce(jsonb_agg(x), ''[]'') from public.visits_owed(array[%L::uuid]) x', v));
  assert r = '[]'::jsonb, 'cancelled: ' || r::text;

  -- asking about less than they have already paid towards it
  v := t.ow_visit(ada, 10000, 4000);
  assert t.ow_set(v, 6000) = 'no error';
  assert t.ow_pay(ada, 2000) = 'no error';
  assert t.ow_do('0c', format('select public.set_visit_owed(%L, 1000, null, true)', v)) = '23514:paid_already';
  assert t.ow_do('0c', format('select public.set_visit_owed(%L, 2000, null, true)', v)) = 'no error';
  assert t.ow_bal(ada) = 4000, 'and nothing moved';
end $$;
rollback;

\echo '== O19 what was paid off stays paid off: it cannot be cancelled, lowered or undone while another debt stands, and a later line takes nothing from it'
begin;
do $$
declare ada uuid; bo uuid; a uuid; b uuid; hand uuid; key uuid; r jsonb;
begin
  perform t.as_service();
  ada := t.newcomer('Ada Owes', '+237699400001', t.ow());
  a := t.ow_visit(ada, 10000, 0, interval '40 days');
  assert t.ow_set(a, 10000, '0c') = 'no error';
  assert t.ow_pay(ada, 10000) = 'no error';
  b := t.ow_visit(ada, 10000, 0, interval '1 day');
  assert t.ow_set(b, 10000, '0c') = 'no error';
  assert t.ow_bal(ada) = 10000, 'she owes for B only';
  assert t.ow_do('0c', format('update public.visits set status = ''cancelled'' where id = %L', a)) = '23514:owed_paid', 'A was paid off: cancelling it would hand its payment to B';
  assert t.ow_do('0c', format('update public.visits set status = ''in_progress'' where id = %L', a)) = '23514:owed_paid', 'nor reopened';
  assert t.ow_set(a, 0, '0c') = '23514:paid_already', 'nor taken off, even by the owner';
  assert t.ow_set(a, 9999, '0c') = '23514:paid_already', 'nor lowered';
  assert t.ow_do('0c', format('select public.set_visit_owed(%L, 0, null, true)', a)) = '23514:paid_already', 'and a checkout that asks first hears it';
  assert t.hint_of(format('delete from public.visits where id = %L', a)) = '23514:owed_paid', 'nor removed';
  assert t.ow_bal(ada) = 10000, 'B is still owed, all of it';
  -- B has had nothing paid towards it: it can go
  assert t.ow_do('0c', format('update public.visits set status = ''cancelled'' where id = %L', b)) = 'no error';
  assert t.ow_bal(ada) = 0;

  -- the same for a debt from the notebook
  bo := t.newcomer('Bo Owes', '+237699400002', t.ow());
  assert t.ow_add(bo, 4000, t.ow_today() - 30) = 'no error';
  select id into hand from public.owed_entries where contact_id = bo and kind = 'owed';
  assert t.ow_pay(bo, 4000) = 'no error';
  assert t.ow_add(bo, 7000) = 'no error';
  assert t.ow_do('0c', format('select public.undo_owed_entry(%L)', hand)) = '23514:paid_already', 'a paid-off line is not undone from under its payment';
  assert t.ow_bal(bo) = 7000;

  -- an older debt typed in later does not take the payment of a visit that was paid off
  delete from public.owed_entries where contact_id = ada;
  update public.visits set status = 'completed' where id = b;
  assert t.ow_set(b, 10000, '0c') = 'no error';
  assert t.ow_pay(ada, 10000) = 'no error';
  key := (t.ow_ask('0b', format('select to_jsonb(public.visit_receipt_link(%L))', b)) #>> '{}')::uuid;
  perform t.as_service();
  assert (public.public_receipt(key) ->> 'left_to_pay')::int = 0, 'B is paid off';
  assert t.ow_add(ada, 20000, t.ow_today() - 30) = 'no error';
  perform t.as_service();
  assert (public.public_receipt(key) ->> 'left_to_pay')::int = 0, 'and stays paid off when last month''s debt is typed in';
  r := t.ow_ask('0b', format('select public.owed_overview()')) -> 'items';
  assert (select (i ->> 'balance')::int from jsonb_array_elements(r) i where i ->> 'name' = 'Ada Owes') = 20000, r::text;
  assert (select i ->> 'since' from jsonb_array_elements(r) i where i ->> 'name' = 'Ada Owes')::date = t.ow_today() - 30, 'it is still owed since last month';
  -- nor does a visit from before the payment, written down as owing afterwards
  a := t.ow_visit(ada, 6000, 0, interval '50 days');
  assert t.ow_set(a, 6000, '0c') = 'no error';
  perform t.as_service();
  assert (public.public_receipt(key) ->> 'left_to_pay')::int = 0, 'an older visit marked as owing afterwards';
end $$;
rollback;

\echo '== O20 a reminder is for what has come due'
begin;
do $$
declare ada uuid; r jsonb;
begin
  perform t.as_service();
  ada := t.newcomer('Ada Owes', '+237699400001', t.ow());
  assert t.ow_add(ada, 5000, t.ow_today() - 10, t.ow_today() - 6) = 'no error';
  assert t.ow_add(ada, 50000, t.ow_today(), t.ow_today() + 30) = 'no error';
  r := t.ow_ask('0b', 'select public.owed_overview()') -> 'items' -> 0;
  assert (r ->> 'balance')::int = 55000 and (r ->> 'due_now')::int = 5000, r::text;
  r := t.ow_ask('0b', format('select public.contact_owed(%L)', ada));
  assert (r ->> 'balance')::int = 55000 and (r ->> 'due_now')::int = 5000, r::text;
  assert t.ow_pay(ada, 5000) = 'no error';
  r := t.ow_ask('0b', format('select public.contact_owed(%L)', ada));
  assert (r ->> 'balance')::int = 50000 and (r ->> 'due_now')::int = 0, 'nothing has come due: ' || r::text;
  -- no day said: it can be asked for
  assert t.ow_add(ada, 1500) = 'no error';
  r := t.ow_ask('0b', format('select public.contact_owed(%L)', ada));
  assert (r ->> 'due_now')::int = 1500, r::text;
end $$;
rollback;

\echo 'owes: all passed'
