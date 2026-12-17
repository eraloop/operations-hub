\set ON_ERROR_STOP on
-- A month that is over is the owner's to change: its expenses, what its sales had cost, and what was let off in it; and so is the time zone, which
-- says when it is over (migration 20261216220000). Run
-- after 41_past_sales.sql (the helpers of 35_owes.sql: business O in UTC with owner 0c, manager 0a and staff 0b, t.ow_visit, t.ow_ask, t.ow_do,
-- t.ow_add, t.ow_nameless; t.ex_* of 38; business B with owner 0f). Every block runs in a transaction that is rolled back.
set timezone = 'UTC';

-- The first day of this month, and a moment in the middle of last month.
create or replace function t.pm_first() returns date language sql stable as $$ select date_trunc('month', now() at time zone 'UTC')::date $$;
create or replace function t.pm_last() returns timestamptz language sql stable as $$ select ((t.pm_first() - 15)::timestamp + interval '12 hours') at time zone 'UTC' $$;
-- An expense of O, written down long ago by the manager (or by p_by) for p_day.
create or replace function t.pm_expense(p_day date, p_amount integer default 5000, p_by text default '0a', p_ago interval default '2 days') returns uuid language plpgsql as $$
declare v uuid := gen_random_uuid();
begin
  insert into public.expenses (id, business_id, day, amount, category, paid_from, recorded_by, created_at)
  values (v, t.ow(), p_day, p_amount, 'rent', 'cash', t.u(p_by), now() - p_ago);
  return v;
end $$;
create or replace function t.pm_remove(p_who text, p_id uuid, p_removed boolean default true) returns text language sql as $$
  select t.ow_do(p_who, format('select public.set_expense_removed(%L, %L)', p_id, p_removed))
$$;
-- A sale of one product by O, finished at p_at (the middle of last month unless said), with the unit when it is sold one by one.
create or replace function t.pm_sale(p_item uuid, p_at timestamptz default null, p_unit uuid default null) returns uuid language plpgsql as $$
declare v uuid; c uuid;
begin
  c := t.ow_nameless('Buyer');
  v := t.ex_visit(c);
  perform t.ex_line(v, p_item, 20000, 1, p_unit);
  perform t.ex_done(v, coalesce(p_at, t.pm_last()), 20000);
  return v;
end $$;
-- What the owner's profit page says the products sold cost, in the month that holds p_at.
create or replace function t.pm_cost_of(p_at timestamptz) returns bigint language sql as $$
  select (t.ex_month(date_trunc('month', p_at at time zone 'UTC')::date) #>> '{now,cost}')::bigint
$$;
create or replace function t.pm_unit_cost(p_who text, p_unit uuid, p_amount integer) returns text language sql as $$
  select t.ow_do(p_who, format('select public.set_unit_cost(%L, %L)', p_unit, p_amount))
$$;
-- A line of a customer's account: let off p_amount at p_at.
create or replace function t.pm_let_off(p_contact uuid, p_amount integer, p_at timestamptz) returns uuid language plpgsql as $$
declare v uuid := gen_random_uuid();
begin
  insert into public.owed_entries (id, business_id, contact_id, kind, amount, at, settle_at, created_at, recorded_by)
  values (v, t.ow(), p_contact, 'forgiven', p_amount, p_at, p_at, p_at, t.u('0a'));
  return v;
end $$;
create or replace function t.pm_undo(p_who text, p_entry uuid) returns text language sql as $$
  select t.ow_do(p_who, format('select public.undo_owed_entry(%L)', p_entry))
$$;
grant execute on all functions in schema t to public;

\echo '== M0 privileges and triggers'
do $$
declare f text;
begin
  foreach f in array array['private.month_start(uuid)', 'private.past_months_are_the_owners(uuid)', 'private.expense_past_month()', 'private.let_off_past_month()', 'private.settings_timezone_guard()'] loop
    assert not has_function_privilege('authenticated', f, 'execute') and not has_function_privilege('anon', f, 'execute'), f;
  end loop;
  assert exists (select 1 from pg_trigger where tgrelid = 'public.expenses'::regclass and tgname = 'expenses_past_month' and tgenabled = 'O');
  assert exists (select 1 from pg_trigger where tgrelid = 'public.owed_entries'::regclass and tgname = 'owed_entries_past_month' and tgenabled = 'O');
  assert exists (select 1 from pg_trigger where tgrelid = 'public.business_settings'::regclass and tgname = 'settings_timezone_guard' and tgenabled = 'O');
  -- the two that were written again are still the team's to call, and nobody else's
  foreach f in array array['public.set_product_cost(uuid, integer, boolean)', 'public.set_unit_cost(uuid, integer)'] loop
    assert has_function_privilege('authenticated', f, 'execute') and not has_function_privilege('anon', f, 'execute'), f;
  end loop;
end $$;

\echo '== M1 taking an expense out of a month that is over: not a manager, the owner'
begin;
do $$
declare old_one uuid; older uuid; this_one uuid; before jsonb; logged bigint;
begin
  perform t.as_service();
  old_one := t.pm_expense(t.pm_first() - 1);
  older := t.pm_expense(t.pm_first() - 400);
  this_one := t.pm_expense(t.pm_first(), 7000);
  before := t.ex_month((t.pm_first() - interval '1 month')::date);
  select count(*) into logged from public.audit_log where business_id = t.ow() and entity = 'expenses' and action = 'removed';

  assert t.pm_remove('0a', old_one) = '42501:owner_changes_past_months', 'the last day of last month';
  assert t.pm_remove('0a', older) = '42501:owner_changes_past_months', 'a year and more ago';
  assert t.pm_remove('0b', old_one) = '42501:manager_only', 'staff are told what they were always told';
  assert t.pm_remove('0f', old_one) like '42501:%', 'nor somebody from another business';
  assert not exists (select 1 from public.expenses where id in (old_one, older) and voided_at is not null), 'both are still there';
  assert t.ex_month((t.pm_first() - interval '1 month')::date) = before, 'and last month says what it said';
  assert (select count(*) from public.audit_log where business_id = t.ow() and entity = 'expenses' and action = 'removed') = logged, 'nothing under Activity for a refusal';

  assert t.pm_remove('0a', this_one) = 'no error', 'the first day of this month is still a manager''s';
  assert t.pm_remove('0a', this_one, false) = 'no error', 'and to put back';
  assert t.pm_remove('0c', old_one) = 'no error', 'the owner';
  assert exists (select 1 from public.expenses where id = old_one and voided_by = t.u('0c'));
end $$;
rollback;

\echo '== M2 putting one back into a month that is over is the owner''s too'
begin;
do $$
declare e uuid;
begin
  perform t.as_service();
  e := t.pm_expense(t.pm_first() - 10);
  assert t.pm_remove('0c', e) = 'no error';
  assert t.pm_remove('0a', e, false) = '42501:owner_changes_past_months', 'what the owner took out stays out';
  assert exists (select 1 from public.expenses where id = e and voided_at is not null);
  assert t.pm_remove('0a', e) = 'no error', 'asking for what is so already changes nothing, and is not refused';
  assert t.pm_remove('0c', e, false) = 'no error', 'the owner';
  assert exists (select 1 from public.expenses where id = e and voided_at is null);
  assert t.pm_remove('0a', e, false) = 'no error', 'likewise';
end $$;
rollback;

\echo '== M3 a late bill typed wrong is still the manager''s to take off, for an hour'
begin;
do $$
declare e uuid; theirs uuid; stale uuid;
begin
  perform t.as_service();
  assert t.ex_add(30000, 'utilities', 'cash', t.pm_first() - 3) = 'no error', 'writing down a bill for last month is a manager''s, as before';
  select id into e from public.expenses where business_id = t.ow() and amount = 30000;
  assert t.pm_remove('0a', e) = 'no error', 'wrote it down just now';
  assert t.pm_remove('0a', e, false) = 'no error', 'took it off just now';

  theirs := t.pm_expense(t.pm_first() - 3, 5000, '0c', '5 minutes');
  assert t.pm_remove('0a', theirs) = '42501:owner_changes_past_months', 'somebody else wrote it down just now';

  stale := t.pm_expense(t.pm_first() - 3, 5000, '0a', '61 minutes');
  assert t.pm_remove('0a', stale) = '42501:owner_changes_past_months', 'more than an hour ago';

  assert t.pm_remove('0a', e) = 'no error';
  update public.expenses set voided_at = now() - interval '61 minutes' where id = e;
  assert t.pm_remove('0a', e, false) = '42501:owner_changes_past_months', 'took it off more than an hour ago';
end $$;
rollback;

\echo '== M4 the month is the business''s own'
begin;
do $$
begin
  perform t.as_service();
  update public.business_settings set timezone = 'Etc/GMT-14' where business_id = t.ow();
  assert private.month_start(t.ow()) = date_trunc('month', now() at time zone 'Etc/GMT-14')::date;
  update public.business_settings set timezone = 'Etc/GMT+12' where business_id = t.ow();
  assert private.month_start(t.ow()) = date_trunc('month', now() at time zone 'Etc/GMT+12')::date;
end $$;
rollback;

\echo '== M5 “it was always this”, said by a manager, stops at the first of this month'
begin;
do $$
declare cream uuid;
begin
  perform t.as_service();
  cream := t.ex_item('Cream');
  assert t.ex_cost(cream, 4000, false, '0c') = 'no error';
  perform t.pm_sale(cream);
  perform t.pm_sale(cream, now());
  assert t.pm_cost_of(t.pm_last()) = 4000 and t.pm_cost_of(now()) = 4000, 'both months at 4,000';

  assert t.ex_cost(cream, 1000, true) = 'no error', 'a manager says it was always 1,000';
  assert t.pm_cost_of(t.pm_last()) = 4000, 'last month keeps 4,000';
  assert t.pm_cost_of(now()) = 1000, 'this month is corrected';
  assert (select array_agg(from_day::text || '=' || coalesce(amount::text, 'none') order by from_day) from public.product_costs where catalog_item_id = cream)
       = array['2000-01-01=4000', t.pm_first()::text || '=1000'];

  assert t.ex_cost(cream, 1500, true) = 'no error', 'and again';
  assert t.pm_cost_of(t.pm_last()) = 4000 and t.pm_cost_of(now()) = 1500;
  assert (select count(*) from public.product_costs where catalog_item_id = cream) = 2;

  assert t.ex_cost(cream, 4000, true) = 'no error', 'back to what it was';
  assert (select array_agg(from_day::text) from public.product_costs where catalog_item_id = cream) = array['2000-01-01'], 'no line is left that says nothing';

  assert t.ex_cost(cream, 1000, true, '0c') = 'no error', 'the owner says it';
  assert t.pm_cost_of(t.pm_last()) = 1000 and t.pm_cost_of(now()) = 1000, 'and it is every month';
  assert (select array_agg(from_day::text) from public.product_costs where catalog_item_id = cream) = array['2000-01-01'];
end $$;
rollback;

\echo '== M6 “it was never right”, said by a manager, takes it off this month only'
begin;
do $$
declare cream uuid;
begin
  perform t.as_service();
  cream := t.ex_item('Cream');
  assert t.ex_cost(cream, 4000, false, '0c') = 'no error';
  perform t.pm_sale(cream);
  perform t.pm_sale(cream, now());

  assert t.ex_cost(cream, null, true) = 'no error';
  assert t.pm_cost_of(t.pm_last()) = 4000, 'last month keeps 4,000';
  assert t.pm_cost_of(now()) = 0, 'this month has none';

  assert t.ex_cost(cream, null, true, '0c') = 'no error', 'the owner';
  assert t.pm_cost_of(t.pm_last()) = 0;
  assert not exists (select 1 from public.product_costs where catalog_item_id = cream);
end $$;
rollback;

\echo '== M7 a first cost price given by a manager does not reach back into a month that is over'
begin;
do $$
declare oil uuid; wig uuid; soap uuid;
begin
  perform t.as_service();
  oil := t.ex_item('Oil');
  perform t.pm_sale(oil);
  perform t.pm_sale(oil, now());
  assert t.ex_cost(oil, 2500) = 'no error';
  assert t.pm_cost_of(t.pm_last()) = 0, 'last month stays without';
  assert t.pm_cost_of(now()) = 2500, 'this month has it';
  assert (select array_agg(from_day::text || '=' || amount) from public.product_costs where catalog_item_id = oil) = array[t.pm_first()::text || '=2500'];

  -- the owner gives it to the earlier sales
  assert t.ex_cost(oil, 2500, true, '0c') = 'no error';
  assert t.pm_cost_of(t.pm_last()) = 2500 and t.pm_cost_of(now()) = 2500;

  -- given by the owner first, it is for all of them, as before
  wig := t.ex_item('Wig');
  perform t.pm_sale(wig);
  assert t.ex_cost(wig, 9000, false, '0c') = 'no error';
  assert t.pm_cost_of(t.pm_last()) = 2500 + 9000;

  -- nothing of it sold before this month: a manager's first price holds for everything, as before
  soap := t.ex_item('Soap');
  perform t.pm_sale(soap, now());
  assert t.ex_cost(soap, 300) = 'no error';
  assert (select array_agg(from_day::text) from public.product_costs where catalog_item_id = soap) = array['2000-01-01'];
end $$;
rollback;

\echo '== M8 a manager''s new price from today is what it was'
begin;
do $$
declare cream uuid;
begin
  perform t.as_service();
  cream := t.ex_item('Cream');
  assert t.ex_cost(cream, 4000, false, '0c') = 'no error';
  perform t.pm_sale(cream);
  assert t.ex_cost(cream, 6000) = 'no error';
  assert t.pm_cost_of(t.pm_last()) = 4000;
  assert exists (select 1 from public.product_costs where catalog_item_id = cream and from_day = t.ow_today() and amount = 6000);
end $$;
rollback;

\echo '== M9 which sales hold a manager back: one that is open again, not one that was cancelled, not somebody else''s product'
begin;
do $$
declare reopened uuid; dropped uuid; other uuid; v uuid;
begin
  perform t.as_service();
  reopened := t.ex_item('Reopened');
  v := t.pm_sale(reopened);
  update public.visits set status = 'in_progress' where id = v;
  assert exists (select 1 from public.visits where id = v and completed_at is null and first_completed_at is not null);
  assert t.ex_cost(reopened, 700) = 'no error';
  assert (select from_day from public.product_costs where catalog_item_id = reopened) = t.pm_first(), 'it is last month''s sale still';

  dropped := t.ex_item('Dropped');
  v := t.pm_sale(dropped);
  update public.visits set status = 'cancelled' where id = v;
  assert t.ex_cost(dropped, 700) = 'no error';
  assert (select from_day from public.product_costs where catalog_item_id = dropped) = date '2000-01-01', 'a cancelled sale is in no month';

  -- another product's old sales are no matter
  other := t.ex_item('Other');
  assert t.ex_cost(other, 700) = 'no error';
  assert (select from_day from public.product_costs where catalog_item_id = other) = date '2000-01-01';
end $$;
rollback;

\echo '== M10 the cost price of a unit that sold in a month that is over'
begin;
do $$
declare laptop uuid; sold uuid := gen_random_uuid(); plain uuid := gen_random_uuid(); fresh uuid := gen_random_uuid(); shelf uuid := gen_random_uuid();
begin
  perform t.as_service();
  laptop := t.ex_item('Laptop', 'product', true);
  insert into public.product_units (id, business_id, catalog_item_id, serial) values
    (sold, t.ow(), laptop, 'M10-1'), (plain, t.ow(), laptop, 'M10-2'), (fresh, t.ow(), laptop, 'M10-3'), (shelf, t.ow(), laptop, 'M10-4');
  assert t.pm_unit_cost('0a', sold, 90000) = 'no error', 'while it is in stock';
  perform t.pm_sale(laptop, null, sold);
  perform t.pm_sale(laptop, null, plain);
  perform t.pm_sale(laptop, now(), fresh);
  assert t.pm_cost_of(t.pm_last()) = 90000;

  assert t.pm_unit_cost('0a', sold, 1000) = '42501:owner_changes_past_months', 'not lowered';
  assert t.pm_unit_cost('0a', sold, 500000) = '42501:owner_changes_past_months', 'nor raised';
  assert t.pm_unit_cost('0a', sold, null) = '42501:owner_changes_past_months', 'nor taken off';
  assert t.pm_unit_cost('0a', plain, 80000) = '42501:owner_changes_past_months', 'nor given to one that sold without';
  assert t.pm_unit_cost('0b', sold, 1000) = '42501:manager_only';
  assert t.pm_cost_of(t.pm_last()) = 90000, 'last month says what it said';

  assert t.pm_unit_cost('0a', sold, 90000) = 'no error', 'saving what is kept already is not a change';
  assert t.pm_unit_cost('0a', plain, null) = 'no error', 'nor is taking off what is not there';
  assert t.pm_unit_cost('0a', fresh, 70000) = 'no error', 'one that sold this month is a manager''s';
  assert t.pm_unit_cost('0a', fresh, null) = 'no error';
  assert t.pm_unit_cost('0a', shelf, 60000) = 'no error', 'and one still in stock';

  assert t.pm_unit_cost('0c', sold, 85000) = 'no error', 'the owner';
  assert t.pm_unit_cost('0c', plain, 80000) = 'no error';
  assert t.pm_cost_of(t.pm_last()) = 165000;
  assert t.pm_unit_cost('0c', plain, null) = 'no error';
end $$;
rollback;

\echo '== M11 undoing what was let off in a month that is over: not a manager, the owner'
begin;
do $$
declare c uuid; old_one uuid; edge uuid; this_one uuid; before jsonb;
begin
  perform t.as_service();
  c := t.ow_nameless('Mireille');
  assert t.ow_add(c, 100000, t.pm_first() - 200) = 'no error';
  old_one := t.pm_let_off(c, 30000, t.pm_last());
  edge := t.pm_let_off(c, 10000, (t.pm_first()::timestamp at time zone 'UTC') - interval '1 second');
  this_one := t.pm_let_off(c, 5000, t.pm_first()::timestamp at time zone 'UTC');
  before := t.ex_month((t.pm_first() - interval '1 month')::date);
  assert (before #>> '{now,let_go}')::int = 40000;

  assert t.pm_undo('0a', old_one) = '42501:owner_changes_past_months';
  assert t.pm_undo('0a', edge) = '42501:owner_changes_past_months', 'the last second of last month';
  assert t.pm_undo('0b', old_one) = '42501:manager_only';
  assert t.pm_undo('0f', old_one) like '42501:%' or t.pm_undo('0f', old_one) like 'P0002:%', 'nor somebody from another business';
  assert not exists (select 1 from public.owed_entries where id in (old_one, edge) and voided_at is not null);
  assert t.ex_month((t.pm_first() - interval '1 month')::date) = before, 'last month says what it said';
  assert private.owed_balance(t.ow(), c) = 55000;

  assert t.pm_undo('0a', this_one) = 'no error', 'the first moment of this month is still a manager''s';
  assert t.pm_undo('0c', old_one) = 'no error', 'the owner';
  assert private.owed_balance(t.ow(), c) = 90000;
  assert t.pm_undo('0a', old_one) = 'no error', 'undone already: nothing is changed, and nothing refused';
end $$;
rollback;

\echo '== M12 only let-offs go by the month: a debt typed in by mistake long ago is a manager''s to undo as before (payments go by the day: 43)'
begin;
do $$
declare c uuid; debt uuid;
begin
  perform t.as_service();
  c := t.ow_nameless('Paul');
  assert t.ow_add(c, 20000, t.pm_first() - 100) = 'no error';
  select id into debt from public.owed_entries where contact_id = c and kind = 'owed';
  assert t.pm_undo('0a', debt) = 'no error';
end $$;
rollback;

\echo '== M13 a customer who was let off last month is not deleted out from under the month (the rule of 40)'
begin;
do $$
declare c uuid;
begin
  perform t.as_service();
  c := t.ow_nameless('Grace');
  perform t.pm_let_off(c, 30000, t.pm_last());
  assert t.ow_do('0a', format('delete from public.contacts where id = %L', c)) = '42501:owner_deletes_buyers';
  assert (t.ex_month((t.pm_first() - interval '1 month')::date) #>> '{now,let_go}')::int = 30000;
end $$;
rollback;

\echo '== M14 the server''s own work is not asked'
begin;
do $$
declare e uuid; c uuid; l uuid;
begin
  perform t.as_service();
  e := t.pm_expense(t.pm_first() - 40);
  update public.expenses set voided_at = now() where id = e;
  c := t.ow_nameless('Jean');
  l := t.pm_let_off(c, 30000, t.pm_last());
  update public.owed_entries set voided_at = now(), voided_why = 'undone' where id = l;
end $$;
rollback;

\echo '== M15 the time zone, which says when a month is over, is the owner''s: nobody moves it to get last month back'
begin;
do $$
declare c uuid; l uuid;
  zone text := 'update public.business_settings set timezone = %L where business_id = %L';
begin
  perform t.as_service();
  c := t.ow_nameless('Esther');
  l := t.pm_let_off(c, 30000, (t.pm_first()::timestamp at time zone 'UTC') - interval '2 hours');
  assert t.pm_undo('0a', l) = '42501:owner_changes_past_months';

  -- fourteen hours ahead, those two hours before midnight would be this month
  assert t.ow_do('0a', format(zone, 'Pacific/Kiritimati', t.ow())) = '42501:owner_changes_time_zone', 'not a manager';
  assert t.ow_do('0a', format(zone, 'Etc/GMT+12', t.ow())) = '42501:owner_changes_time_zone', 'nor the other way';
  perform t.ow_do('0b', format(zone, 'Etc/GMT+12', t.ow()));
  assert (select timezone from public.business_settings where business_id = t.ow()) = 'UTC', 'nor staff';
  assert t.pm_undo('0a', l) = '42501:owner_changes_past_months';

  assert t.ow_do('0a', format('update public.business_settings set timezone = ''UTC'', business_name = ''Shop O'' where business_id = %L', t.ow())) = 'no error', 'a manager still saves the profile, the zone as it is';
  assert t.ow_do('0c', format(zone, 'Africa/Douala', t.ow())) = 'no error', 'the owner';
  assert (select timezone from public.business_settings where business_id = t.ow()) = 'Africa/Douala';

  perform t.as_service();
  update public.business_settings set timezone = 'UTC' where business_id = t.ow();
  -- a platform admin, adding a client: they are no member of the new business
  insert into public.platform_admins (user_id) values (t.u('0a')) on conflict do nothing;
  assert t.ow_do('0a', 'select public.create_business(''A new client'', null, ''Africa/Lagos'', ''NG'')') = 'no error';
  assert exists (select 1 from public.business_settings s join public.businesses b on b.id = s.business_id where b.name = 'A new client' and s.timezone = 'Africa/Lagos');
end $$;
rollback;

\echo '42_past_months: all passed'
