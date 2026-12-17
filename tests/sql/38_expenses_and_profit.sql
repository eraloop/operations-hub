\set ON_ERROR_STOP on
-- Expenses and profit (migration 20261216170000). Run after 37_post_kit.sql (the helpers of 35_owes.sql: its business O in UTC with owner 0c,
-- manager 0a and staff 0b, t.ow_ask, t.ow_do, t.ow_today; business B with owner 0f). Every block runs in a transaction that is rolled back.
set timezone = 'UTC';

-- A catalog item of O.
create or replace function t.ex_item(p_name text, p_type public.catalog_item_type default 'product', p_tracked boolean default false, p_business uuid default null) returns uuid language plpgsql as $$
declare v uuid := gen_random_uuid(); c uuid := gen_random_uuid(); b uuid := coalesce(p_business, t.ow());
begin
  insert into public.catalog_categories (id, business_id, name, kind) values (c, b, p_name || ' heading', p_type::text::public.catalog_kind);
  insert into public.catalog_items (id, business_id, category_id, item_type, name, tracked_by_unit) values (v, b, c, p_type, p_name, p_tracked);
  return v;
end $$;
-- A visit of O finished at this moment, with no lines yet; t.ex_line adds them, t.ex_done finishes it.
create or replace function t.ex_visit(p_contact uuid) returns uuid language plpgsql as $$
declare v uuid := gen_random_uuid();
begin
  insert into public.visits (id, business_id, contact_id, status) values (v, t.ow(), p_contact, 'checked_in');
  return v;
end $$;
create or replace function t.ex_line(p_visit uuid, p_item uuid, p_price integer, p_quantity integer default 1, p_unit uuid default null, p_name text default null) returns void language sql as $$
  insert into public.visit_items (business_id, visit_id, catalog_item_id, product_unit_id, item_type, item_name, unit_price, quantity)
  select t.ow(), p_visit, p_item, p_unit, coalesce((select ci.item_type from public.catalog_items ci where ci.id = p_item), 'product'),
         coalesce(p_name, (select ci.name from public.catalog_items ci where ci.id = p_item)), p_price, p_quantity;
$$;
create or replace function t.ex_done(p_visit uuid, p_at timestamptz, p_paid integer default null) returns void language sql as $$
  update public.visits set status = 'completed', completed_at = p_at, amount_paid = p_paid, payment_method = 'cash' where id = p_visit;
$$;
create or replace function t.ex_add(p_amount integer, p_category text default 'transport', p_from text default 'drawer', p_day date default null, p_who text default '0a') returns text language sql as $$
  select t.ow_do(p_who, format('select public.add_expense(%L, %L, %L, %L)', p_amount, p_category, p_from, p_day))
$$;
create or replace function t.ex_cost(p_item uuid, p_amount integer, p_always boolean default false, p_who text default '0a') returns text language sql as $$
  select t.ow_do(p_who, format('select public.set_product_cost(%L, %L, %L)', p_item, p_amount, p_always))
$$;
create or replace function t.ex_month(p_month date default null, p_who text default '0c') returns jsonb language sql as $$
  select t.ow_ask(p_who, format('select public.profit_month(%L)', coalesce(p_month, date_trunc('month', now())::date)))
$$;
-- How many rows of a table one of the team can read.
create or replace function t.ex_sees(p_who text, p_table text) returns integer language sql as $$
  select (t.ow_ask(p_who, format('select to_jsonb(count(*)) from public.%I', p_table)) #>> '{}')::integer
$$;
grant execute on all functions in schema t to public;

\echo '== X0 privileges: owners and managers read, staff see none of it, and everything is written through the functions'
do $$
declare tab text; col text;
begin
  -- the planner's estimates can be asked for through the API and are made from every business's rows: none are kept of these
  foreach col in array array['expenses.note', 'expenses.amount', 'expenses.category', 'expenses.paid_from', 'product_costs.amount', 'unit_costs.amount', 'day_closes.cash_paid_out', 'day_closes.paid_out_expenses'] loop
    assert (select coalesce(a.attstattarget, -1) from pg_attribute a where a.attrelid = ('public.' || split_part(col, '.', 1))::regclass and a.attname = split_part(col, '.', 2)) = 0, col || ' has no statistics';
  end loop;
  foreach tab in array array['expenses', 'product_costs', 'unit_costs'] loop
    assert (select relrowsecurity from pg_class where oid = ('public.' || tab)::regclass), tab || ': row level security is on';
    assert has_table_privilege('authenticated', 'public.' || tab, 'select')
       and not has_table_privilege('authenticated', 'public.' || tab, 'insert')
       and not has_table_privilege('authenticated', 'public.' || tab, 'update')
       and not has_table_privilege('authenticated', 'public.' || tab, 'delete')
       and not has_table_privilege('anon', 'public.' || tab, 'select'), tab;
  end loop;
  assert has_function_privilege('authenticated', 'public.add_expense(integer, text, text, date, text, uuid)', 'execute')
     and has_function_privilege('authenticated', 'public.set_expense_removed(uuid, boolean)', 'execute')
     and has_function_privilege('authenticated', 'public.set_product_cost(uuid, integer, boolean)', 'execute')
     and has_function_privilege('authenticated', 'public.set_unit_cost(uuid, integer)', 'execute')
     and has_function_privilege('authenticated', 'public.profit_month(date)', 'execute')
     and has_function_privilege('authenticated', 'public.day_drawer(date)', 'execute')
     and has_function_privilege('authenticated', 'public.save_day_count(date, bigint, bigint, bigint, jsonb, text)', 'execute');
  assert not has_function_privilege('anon', 'public.save_day_count(date, bigint, bigint, bigint, jsonb, text)', 'execute')
     and not has_function_privilege('authenticated', 'private.keep_day_count(uuid, date, bigint, bigint, bigint, bigint, jsonb, text)', 'execute')
     and not has_function_privilege('anon', 'private.keep_day_count(uuid, date, bigint, bigint, bigint, bigint, jsonb, text)', 'execute');
  assert not has_function_privilege('anon', 'public.add_expense(integer, text, text, date, text, uuid)', 'execute')
     and not has_function_privilege('anon', 'public.set_expense_removed(uuid, boolean)', 'execute')
     and not has_function_privilege('anon', 'public.set_product_cost(uuid, integer, boolean)', 'execute')
     and not has_function_privilege('anon', 'public.set_unit_cost(uuid, integer)', 'execute')
     and not has_function_privilege('anon', 'public.profit_month(date)', 'execute')
     and not has_function_privilege('anon', 'public.day_drawer(date)', 'execute');
  assert not has_function_privilege('authenticated', 'private.product_cost_on(uuid, date)', 'execute')
     and not has_function_privilege('authenticated', 'private.profit_figures(uuid, text, date, date)', 'execute')
     and not has_function_privilege('authenticated', 'private.profit_without_cost(uuid, text, date, date)', 'execute')
     and not has_function_privilege('authenticated', 'private.drawer_expenses(uuid, date)', 'execute');
end $$;

begin;
do $$
declare item uuid; laptop uuid; unit uuid := gen_random_uuid();
begin
  perform t.as_service();
  item := t.ex_item('Phone case');
  laptop := t.ex_item('Laptop', 'product', true);
  insert into public.product_units (id, business_id, catalog_item_id, serial) values (unit, t.ow(), laptop, 'X0-1');
  assert t.ex_add(2000) = 'no error';
  assert t.ex_cost(item, 700) = 'no error';
  assert t.ow_do('0a', format('select public.set_unit_cost(%L, 90000)', unit)) = 'no error';
  assert t.ex_sees('0c', 'expenses') = 1 and t.ex_sees('0c', 'product_costs') = 1 and t.ex_sees('0c', 'unit_costs') = 1, 'the owner';
  assert t.ex_sees('0a', 'expenses') = 1 and t.ex_sees('0a', 'product_costs') = 1 and t.ex_sees('0a', 'unit_costs') = 1, 'a manager';
  assert t.ex_sees('0b', 'expenses') = 0 and t.ex_sees('0b', 'product_costs') = 0 and t.ex_sees('0b', 'unit_costs') = 0, 'staff see neither wages nor margins';
  assert (t.ow_ask('0f', 'select to_jsonb(count(*)) from public.expenses', t.b()) #>> '{}')::int = 0, 'another business sees nothing';
  assert (t.ow_ask('0f', 'select to_jsonb(count(*)) from public.product_costs', t.b()) #>> '{}')::int = 0;
  assert (t.ow_ask('0f', 'select to_jsonb(count(*)) from public.unit_costs', t.b()) #>> '{}')::int = 0;
  assert t.ow_do('0c', format('insert into public.expenses (business_id, day, amount, category, paid_from) values (%L, current_date, 5, ''rent'', ''cash'')', t.ow())) like '42501:%', 'not by hand, even the owner';
  assert t.ow_do('0c', format('update public.product_costs set amount = 1 where catalog_item_id = %L', item)) like '42501:%';
  assert t.ow_do('0c', format('delete from public.unit_costs where unit_id = %L', unit)) like '42501:%';
end $$;
rollback;

\echo '== X1 writing an expense down'
begin;
do $$
declare r jsonb; press uuid := gen_random_uuid(); e public.expenses;
begin
  perform t.as_service();
  assert t.ex_add(2000, 'transport', 'drawer', null, '0b') = '42501:manager_only', 'not staff';
  assert t.ex_add(2000, 'transport', 'drawer', null, '0f') like '42501:%', 'not somebody from another business';
  assert t.ex_add(0) = '22023:bad_amount';
  assert t.ex_add(null) = '22023:bad_amount';
  assert t.ex_add(-5) = '22023:bad_amount';
  assert t.ex_add(1000000001) = '22023:bad_amount';
  assert t.ex_add(2000, 'bribes') = '22023:bad_category';
  assert t.ex_add(2000, null) = '22023:bad_category';
  assert t.ex_add(2000, 'rent', 'under the mattress') = '22023:bad_paid_from';
  assert t.ex_add(2000, 'rent', null) = '22023:bad_paid_from';
  assert t.ex_add(2000, 'rent', 'cash', t.ow_today() + 1) = '22023:bad_day';
  assert t.ex_add(2000, 'rent', 'cash', t.ow_today() - 731) = '22023:bad_day';
  assert not exists (select 1 from public.expenses where business_id = t.ow()), 'nothing was written by any of those';

  r := t.ow_ask('0a', format('select to_jsonb(public.add_expense(2500, ''transport'', ''drawer'', null, ''   taxi to the market  '', %L))', press));
  select * into e from public.expenses where business_id = t.ow();
  assert r = to_jsonb(e.id), 'it says which one it kept';
  assert e.day = t.ow_today() and e.amount = 2500 and e.category = 'transport' and e.paid_from = 'drawer' and e.note = 'taxi to the market'
     and e.recorded_by = t.u('0a') and e.voided_at is null, 'today, as typed';
  r := t.ow_ask('0a', format('select to_jsonb(public.add_expense(2500, ''transport'', ''drawer'', null, ''taxi to the market'', %L))', press));
  assert r = to_jsonb(e.id), 'the same press again is the same expense';
  assert (select count(*) from public.expenses where business_id = t.ow()) = 1;
  assert t.ow_do('0a', format('select public.add_expense(25000, ''transport'', ''drawer'', null, ''taxi to the market'', %L)', press)) = '23505:already_saved', 'the answer was lost and the amount changed: not passed over';
  assert t.ow_do('0a', format('select public.add_expense(2500, ''rent'', ''drawer'', null, ''taxi to the market'', %L)', press)) = '23505:already_saved', 'what for';
  assert t.ow_do('0a', format('select public.add_expense(2500, ''transport'', ''mtn_momo'', null, ''taxi to the market'', %L)', press)) = '23505:already_saved', 'how it was paid';
  assert t.ow_do('0a', format('select public.add_expense(2500, ''transport'', ''drawer'', %L, ''taxi to the market'', %L)', t.ow_today() - 1, press)) = '23505:already_saved', 'the day';
  assert t.ow_do('0a', format('select public.add_expense(2500, ''transport'', ''drawer'', null, null, %L)', press)) = '23505:already_saved', 'the note';
  assert (select (count(*), sum(amount)) from public.expenses where business_id = t.ow()) = (1::bigint, 2500::bigint), 'and nothing of them was kept';
  assert t.ow_do('0a', format('select public.set_expense_removed(%L, true)', e.id)) = 'no error';
  assert t.ow_do('0a', format('select public.add_expense(2500, ''transport'', ''drawer'', null, ''taxi to the market'', %L)', press)) = '23505:already_saved', 'nor called saved when it has been removed since';
  assert t.ow_do('0a', format('select public.set_expense_removed(%L, false)', e.id)) = 'no error';
  assert t.ex_add(2500) = 'no error' and t.ex_add(2500) = 'no error';
  assert (select count(*) from public.expenses where business_id = t.ow()) = 3, 'two without a press id are two expenses';

  assert t.ex_add(150000, 'rent', 'bank_transfer', t.ow_today() - 730, '0c') = 'no error', 'the owner, as far back as two years';
  assert t.ow_do('0c', 'select public.add_expense(900, ''other'', ''mtn_momo'', null, ''    '')') = 'no error';
  assert (select note from public.expenses where business_id = t.ow() and amount = 900) is null, 'a note of spaces is no note';
  assert t.ow_do('0c', format('select public.add_expense(901, ''other'', ''mtn_momo'', null, %L)', repeat('x', 300))) = 'no error';
  assert (select char_length(note) from public.expenses where business_id = t.ow() and amount = 901) = 200, 'a long note is cut';
end $$;
rollback;

\echo '== X2 the day of an expense is the business''s own'
begin;
do $$
declare far date;
begin
  perform t.as_service();
  update public.business_settings set timezone = 'Pacific/Kiritimati' where business_id = t.ow();
  far := (now() at time zone 'Pacific/Kiritimati')::date;
  assert t.ex_add(1000, 'phone', 'cash') = 'no error';
  assert (select day from public.expenses where business_id = t.ow()) = far, 'today there';
  assert t.ex_add(1000, 'phone', 'cash', far + 1) = '22023:bad_day';
end $$;
rollback;

\echo '== X3 an expense is taken off and put back by the owner or a manager, and Activity says who did what'
begin;
do $$
declare v uuid; e public.expenses; a public.audit_log;
begin
  perform t.as_service();
  delete from public.audit_log where business_id = t.ow();
  v := (t.ow_ask('0a', 'select to_jsonb(public.add_expense(120000, ''wages'', ''mtn_momo'', null, ''Grace''))') #>> '{}')::uuid;
  select * into a from public.audit_log where business_id = t.ow() and entity = 'expenses';
  assert a.action = 'added' and a.actor_id = t.u('0a') and a.label = 'Grace' and a.entity_id = v, 'who wrote it down';
  assert a.changes = jsonb_build_object('category', jsonb_build_array(null, 'wages'), 'amount', jsonb_build_array(null, 120000),
                                        'paid_from', jsonb_build_array(null, 'mtn_momo'), 'day', jsonb_build_array(null, t.ow_today())), a.changes::text;

  assert t.ow_do('0b', format('select public.set_expense_removed(%L, true)', v)) = '42501:manager_only';
  assert t.ow_do('0f', format('select public.set_expense_removed(%L, true)', v), t.b()) = 'P0002:gone', 'another business''s owner does not find it';
  assert t.ow_do('0c', format('select public.set_expense_removed(%L, true)', gen_random_uuid())) = 'P0002:gone';
  assert t.ow_do('0c', format('select public.set_expense_removed(%L, false)', v)) = 'no error', 'putting back what was never taken off changes nothing';
  assert (select count(*) from public.audit_log where business_id = t.ow() and entity = 'expenses') = 1;

  assert t.ow_do('0c', format('select public.set_expense_removed(%L, true)', v)) = 'no error';
  select * into e from public.expenses where id = v;
  assert e.voided_at is not null and e.voided_by = t.u('0c'), 'taken off, and kept';
  select * into a from public.audit_log where business_id = t.ow() and entity = 'expenses' and action = 'removed';
  assert a.actor_id = t.u('0c') and a.label = 'Grace' and a.entity_id = v, 'who took it off';
  assert a.changes -> 'amount' = jsonb_build_array(120000, null) and a.changes -> 'category' = jsonb_build_array('wages', null), 'and what it was: ' || a.changes::text;
  assert t.ow_do('0a', format('select public.set_expense_removed(%L, true)', v)) = 'no error', 'again: nothing';
  assert (select voided_by from public.expenses where id = v) = t.u('0c');
  assert (select count(*) from public.audit_log where business_id = t.ow() and entity = 'expenses') = 2;

  assert t.ow_do('0a', format('select public.set_expense_removed(%L, false)', v)) = 'no error';
  select * into e from public.expenses where id = v;
  assert e.voided_at is null and e.voided_by is null, 'put back';
  assert (select count(*) from public.audit_log where business_id = t.ow() and entity = 'expenses' and action = 'added') = 2, 'putting it back is written down too';
end $$;
rollback;

\echo '== X4 what a product costs: the first price holds for the past, a new price from today, a correction for everything'
begin;
do $$
declare item uuid; svc uuid; theirs uuid; today date := t.ow_today();
begin
  perform t.as_service();
  item := t.ex_item('Phone case');
  svc := t.ex_item('Braids', 'service');
  theirs := t.ex_item('Their case', 'product', false, t.b());
  assert t.ex_cost(item, 700, false, '0b') = '42501:manager_only', 'not staff';
  assert t.ex_cost(item, 700, false, '0f') like '42501:%';
  assert t.ex_cost(theirs, 700) = 'P0002:gone', 'not another business''s product';
  assert t.ex_cost(svc, 700) = 'P0002:gone', 'a service has no cost price';
  assert t.ex_cost(gen_random_uuid(), 700) = 'P0002:gone';
  assert t.ex_cost(item, -1) = '22023:bad_amount';
  assert t.ex_cost(item, 100000001) = '22023:bad_amount';
  assert not exists (select 1 from public.product_costs where business_id in (t.ow(), t.b()));
  assert private.product_cost_on(item, today) is null, 'nobody has said';

  assert t.ex_cost(item, 700) = 'no error';
  assert (select (from_day, amount, set_by) from public.product_costs where catalog_item_id = item) = (date '2000-01-01', 700, t.u('0a'));
  assert private.product_cost_on(item, today - 400) = 700 and private.product_cost_on(item, today) = 700, 'the first price is for the past too';

  assert t.ex_cost(item, 700) = 'no error';
  assert (select count(*) from public.product_costs where catalog_item_id = item) = 1, 'the same price again adds nothing';
  assert t.ex_cost(item, 900, false, '0c') = 'no error';
  assert private.product_cost_on(item, today - 1) = 700 and private.product_cost_on(item, today) = 900, 'a new price is from today';
  assert t.ex_cost(item, 950) = 'no error';
  assert (select count(*) from public.product_costs where catalog_item_id = item) = 2 and private.product_cost_on(item, today) = 950, 'changed again the same day: still one line for today';
  assert private.product_cost_on(item, today - 1) = 700;

  assert t.ex_cost(item, 800, true) = 'no error';
  assert (select count(*) from public.product_costs where catalog_item_id = item) = 1, 'it was always 800';
  assert private.product_cost_on(item, today - 400) = 800 and private.product_cost_on(item, today) = 800;
  assert t.ex_cost(item, 0, true) = 'no error';
  assert private.product_cost_on(item, today) = 0, 'costing nothing is something said';

  -- taken off: from today, and the sales before keep what it cost then; a price typed afterwards is not a first price
  assert t.ex_cost(item, 700, true) = 'no error';
  assert t.ex_cost(item, 900) = 'no error';
  assert t.ex_cost(item, null) = 'no error';
  assert private.product_cost_on(item, today) is null and private.product_cost_on(item, today - 40) = 700, 'no price from today, the past as it was';
  assert t.ex_cost(item, 1500) = 'no error';
  assert private.product_cost_on(item, today) = 1500 and private.product_cost_on(item, today - 40) = 700, 'typed again: from today too';
  -- "it was never right"
  assert t.ex_cost(item, null, true) = 'no error';
  assert not exists (select 1 from public.product_costs where catalog_item_id = item), 'as if there had never been one';
  assert t.ex_cost(item, null) = 'no error';
  assert not exists (select 1 from public.product_costs where catalog_item_id = item), 'nothing to take off: nothing written';
end $$;
rollback;

\echo '== X5 what a unit cost'
begin;
do $$
declare laptop uuid; unit uuid := gen_random_uuid(); theirs uuid; other uuid := gen_random_uuid();
begin
  perform t.as_service();
  laptop := t.ex_item('Laptop', 'product', true);
  insert into public.product_units (id, business_id, catalog_item_id, serial) values (unit, t.ow(), laptop, 'X5-1');
  theirs := t.ex_item('Their laptop', 'product', true, t.b());
  insert into public.product_units (id, business_id, catalog_item_id, serial) values (other, t.b(), theirs, 'X5-2');
  assert t.ow_do('0b', format('select public.set_unit_cost(%L, 90000)', unit)) = '42501:manager_only';
  assert t.ow_do('0a', format('select public.set_unit_cost(%L, 90000)', other)) = 'P0002:gone';
  assert t.ow_do('0a', format('select public.set_unit_cost(%L, -1)', unit)) = '22023:bad_amount';
  assert not exists (select 1 from public.unit_costs where business_id in (t.ow(), t.b()));
  assert t.ow_do('0a', format('select public.set_unit_cost(%L, 90000)', unit)) = 'no error';
  assert t.ow_do('0c', format('select public.set_unit_cost(%L, 85000)', unit)) = 'no error';
  assert (select (amount, set_by) from public.unit_costs where unit_id = unit) = (85000, t.u('0c'));
  assert t.ow_do('0c', format('select public.set_unit_cost(%L, null)', unit)) = 'no error';
  assert not exists (select 1 from public.unit_costs where unit_id = unit);
end $$;
rollback;

\echo '== X6 an empty month is all noughts'
begin;
do $$
declare r jsonb;
begin
  perform t.as_service();
  r := t.ex_month();
  assert r -> 'now' = '{"visits": 0, "visit_count": 0, "packages": 0, "refunds": 0, "sales": 0, "unpaid": 0, "cost": 0, "let_go": 0, "expenses": 0, "categories": [], "profit": 0}'::jsonb, r::text;
  assert r -> 'without_cost' = '{"products": 0, "quantity": 0, "amount": 0, "items": []}'::jsonb, r::text;
  assert (r ->> 'month')::date = date_trunc('month', now())::date and (r ->> 'today')::date = t.ow_today() and r ->> 'time_zone' = 'UTC';
end $$;
rollback;

\echo '== X7 a month added up: sales with what is owed, what the products cost, the expenses that count, what was let go'
begin;
do $$
declare
  ada uuid; bea uuid; item uuid; svc uuid; laptop uuid; unit uuid := gen_random_uuid(); v uuid; owing uuid; pkg uuid := gen_random_uuid();
  first date := date_trunc('month', now())::date;
  r jsonb; f jsonb;
begin
  perform t.as_service();
  ada := t.newcomer('Ada Buys', '+237699500001', t.ow());
  bea := t.newcomer('Bea Buys', '+237699500002', t.ow());
  item := t.ex_item('Phone case');
  svc := t.ex_item('Braids', 'service');
  laptop := t.ex_item('Laptop', 'product', true);
  insert into public.product_units (id, business_id, catalog_item_id, serial) values (unit, t.ow(), laptop, 'X7-1');
  assert t.ex_cost(item, 700) = 'no error';
  assert t.ow_do('0a', format('select public.set_unit_cost(%L, 180000)', unit)) = 'no error';

  -- braids and two cases, paid in full: 15,000 + 2 x 2,000
  v := t.ex_visit(ada);
  perform t.ex_line(v, svc, 15000);
  perform t.ex_line(v, item, 2000, 2);
  perform t.ex_done(v, now(), 19000);
  -- a laptop, 250,000: 200,000 paid, 50,000 owed, of which 20,000 has been paid since
  owing := t.ex_visit(bea);
  perform t.ex_line(owing, laptop, 250000, 1, unit);
  perform t.ex_done(owing, now(), 200000);
  assert t.ow_set(owing, 50000) = 'no error';
  assert t.ow_pay(bea, 20000) = 'no error';
  -- one with no amount typed: its lines less the discount
  v := t.ex_visit(ada);
  perform t.ex_line(v, svc, 10000);
  update public.visits set discount_amount = 1500 where id = v;
  perform t.ex_done(v, now());
  -- one that was cancelled counts for nothing
  v := t.ex_visit(ada);
  perform t.ex_line(v, item, 99999);
  update public.visits set status = 'cancelled' where id = v;
  -- a package sold, and one sold and given back in part
  insert into public.customer_packages (business_id, contact_id, name, catalog_item_id, uses_total, price_paid, payment_method, expires_on)
  values (t.ow(), ada, 'Five braids', svc, 5, 60000, 'cash', t.ow_today() + 90);
  insert into public.customer_packages (id, business_id, contact_id, name, catalog_item_id, uses_total, price_paid, payment_method, expires_on, cancelled_at, refunded_amount)
  values (pkg, t.ow(), bea, 'Three braids', svc, 3, 40000, 'cash', t.ow_today() + 90, now(), 25000);
  -- expenses: rent and two taxis count; stock and the owner's own money do not; one taken off does not
  assert t.ex_add(100000, 'rent', 'bank_transfer') = 'no error';
  assert t.ex_add(2500) = 'no error';
  assert t.ex_add(1500) = 'no error';
  assert t.ex_add(400000, 'stock', 'mtn_momo') = 'no error';
  assert t.ex_add(30000, 'owner') = 'no error';
  assert t.ex_add(77777, 'other') = 'no error';
  assert t.ow_do('0a', format('select public.set_expense_removed(%L, true)', (select id from public.expenses where amount = 77777 and business_id = t.ow()))) = 'no error';
  -- an old debt out of the notebook is not a sale; letting part of it go is a loss
  assert t.ow_add(ada, 12000, t.ow_today()) = 'no error';
  assert t.ow_do('0c', format('select public.forgive_owed(%L, 5000)', ada)) = 'no error';
  -- somebody else's business is nothing to do with it
  insert into public.expenses (business_id, day, amount, category, paid_from) values (t.b(), t.ow_today(), 999999, 'rent', 'cash');

  r := t.ex_month();
  f := r -> 'now';
  assert (f ->> 'visit_count')::int = 3, f::text;
  assert (f ->> 'visits')::bigint = 19000 + 250000 + 8500, 'what was collected, what was left owing, and a visit with no amount typed: ' || f::text;
  assert (f ->> 'packages')::bigint = 100000 and (f ->> 'refunds')::bigint = 25000, f::text;
  assert (f ->> 'sales')::bigint = 277500 + 75000, f::text;
  assert (f ->> 'unpaid')::bigint = 30000, 'of the visits'' debts, what is still to pay: ' || f::text;
  assert (f ->> 'cost')::bigint = 2 * 700 + 180000, f::text;
  assert (f ->> 'let_go')::bigint = 5000, f::text;
  assert (f ->> 'expenses')::bigint = 104000, f::text;
  assert f -> 'categories' = '[{"category": "stock", "amount": 400000}, {"category": "rent", "amount": 100000}, {"category": "owner", "amount": 30000}, {"category": "transport", "amount": 4000}]'::jsonb, f::text;
  assert (f ->> 'profit')::bigint = 352500 - 181400 - 104000 - 5000, f::text;
  assert r -> 'without_cost' ->> 'products' = '0', 'every product sold has a cost: ' || r::text;

  -- the manager sees the same, staff nothing
  assert t.ex_month(null, '0a') = r;
  assert t.ex_month(null, '0b') ->> 'error' = '42501:manager_only';
  assert t.ow_ask('0f', format('select public.profit_month(%L)', first), t.b()) -> 'now' ->> 'expenses' = '999999', 'and the other business sees its own';
end $$;
rollback;

\echo '== X8 last month stays last month: its sales, its expenses, and the cost price of then'
begin;
do $$
declare
  ada uuid; item uuid; v uuid;
  first date := date_trunc('month', now())::date;
  last_first date := (date_trunc('month', now()) - interval '1 month')::date;
  r jsonb;
begin
  perform t.as_service();
  ada := t.newcomer('Ada Buys', '+237699500001', t.ow());
  item := t.ex_item('Phone case');
  -- it cost 700 until the middle of last month, 900 since
  insert into public.product_costs (business_id, catalog_item_id, amount, from_day) values (t.ow(), item, 700, date '2000-01-01'), (t.ow(), item, 900, last_first + 14);
  v := t.ex_visit(ada);
  perform t.ex_line(v, item, 2000);
  perform t.ex_done(v, (last_first + 13)::timestamp + interval '23 hours', 2000);
  v := t.ex_visit(ada);
  perform t.ex_line(v, item, 2000, 3);
  perform t.ex_done(v, (last_first + 14)::timestamp + interval '1 minute', 6000);
  v := t.ex_visit(ada);
  perform t.ex_line(v, item, 2500);
  perform t.ex_done(v, first::timestamp, 2500);
  insert into public.expenses (business_id, day, amount, category, paid_from) values
    (t.ow(), last_first, 1000, 'transport', 'cash'), (t.ow(), first - 1, 2000, 'transport', 'cash'), (t.ow(), first, 4000, 'transport', 'cash'), (t.ow(), last_first - 1, 8000, 'transport', 'cash');

  r := t.ex_month();
  assert (r -> 'now' ->> 'sales')::int = 2500 and (r -> 'now' ->> 'cost')::int = 900 and (r -> 'now' ->> 'expenses')::int = 4000, 'this month: ' || r::text;
  assert (r -> 'before' ->> 'sales')::int = 8000 and (r -> 'before' ->> 'cost')::int = 700 + 3 * 900 and (r -> 'before' ->> 'expenses')::int = 3000, 'the month before: ' || r::text;
  assert (r -> 'before' ->> 'profit')::int = 8000 - 3400 - 3000, r::text;
  r := t.ex_month(last_first);
  assert (r -> 'now' ->> 'profit')::int = 1600, 'asked for by itself, the same: ' || r::text;
  assert (r -> 'before' ->> 'expenses')::int = 8000, r::text;
end $$;
rollback;

\echo '== X9 a month begins at midnight where the business is'
begin;
do $$
declare
  ada uuid; v uuid;
  first date := date_trunc('month', now() at time zone 'Africa/Douala')::date;
  r jsonb;
begin
  perform t.as_service();
  update public.business_settings set timezone = 'Africa/Douala' where business_id = t.ow();
  ada := t.newcomer('Ada Buys', '+237699500001', t.ow());
  v := t.ex_visit(ada);
  perform t.ex_done(v, (first::timestamp + interval '10 minutes') at time zone 'Africa/Douala', 5000);
  v := t.ex_visit(ada);
  perform t.ex_done(v, (first::timestamp - interval '10 minutes') at time zone 'Africa/Douala', 3000);
  r := t.ow_ask('0c', format('select public.profit_month(%L)', first));
  assert (r -> 'now' ->> 'sales')::int = 5000 and (r -> 'before' ->> 'sales')::int = 3000, r::text;
end $$;
rollback;

\echo '== X10 products sold that nobody has said the cost of'
begin;
do $$
declare
  ada uuid; item uuid; charger uuid; svc uuid; laptop uuid; u1 uuid := gen_random_uuid(); u2 uuid := gen_random_uuid(); v uuid; r jsonb; i integer;
begin
  perform t.as_service();
  ada := t.newcomer('Ada Buys', '+237699500001', t.ow());
  item := t.ex_item('Phone case');
  charger := t.ex_item('Charger');
  svc := t.ex_item('Braids', 'service');
  laptop := t.ex_item('Laptop', 'product', true);
  insert into public.product_units (id, business_id, catalog_item_id, serial) values (u1, t.ow(), laptop, 'X10-1'), (u2, t.ow(), laptop, 'X10-2');
  assert t.ex_cost(charger, 1200) = 'no error';
  assert t.ow_do('0a', format('select public.set_unit_cost(%L, 180000)', u1)) = 'no error';
  v := t.ex_visit(ada);
  perform t.ex_line(v, svc, 15000);
  perform t.ex_line(v, item, 2000, 2);
  perform t.ex_line(v, charger, 3000);
  perform t.ex_line(v, laptop, 250000, 1, u1);
  perform t.ex_line(v, laptop, 260000, 1, u2);
  perform t.ex_line(v, null, 500, 4, null, 'Loose sweets');
  perform t.ex_done(v, now());
  v := t.ex_visit(ada);
  perform t.ex_line(v, item, 1500);
  perform t.ex_done(v, now());
  -- not finished: not sold
  v := t.ex_visit(ada);
  perform t.ex_line(v, item, 88888);
  r := t.ex_month() -> 'without_cost';
  assert r = jsonb_build_object('products', 3, 'quantity', 8, 'amount', 267500, 'items', jsonb_build_array(
    jsonb_build_object('item_id', laptop, 'name', 'Laptop', 'quantity', 1, 'amount', 260000),
    jsonb_build_object('item_id', item, 'name', 'Phone case', 'quantity', 3, 'amount', 5500),
    jsonb_build_object('item_id', null, 'name', 'Loose sweets', 'quantity', 4, 'amount', 2000))), r::text;
  -- a price for the laptop as a product covers the unit nobody priced
  assert t.ex_cost(laptop, 200000) = 'no error';
  r := t.ex_month();
  assert r -> 'without_cost' ->> 'products' = '2', r::text;
  assert (r -> 'now' ->> 'cost')::bigint = 1200 + 180000 + 200000, 'the unit''s own cost comes first: ' || r::text;
  -- at most eight are listed, and all are counted
  for i in 1 .. 9 loop
    v := t.ex_visit(ada);
    perform t.ex_line(v, null, 100 + i, 1, null, 'Thing ' || i);
    perform t.ex_done(v, now());
  end loop;
  r := t.ex_month() -> 'without_cost';
  assert (r ->> 'products')::int = 11 and jsonb_array_length(r -> 'items') = 8, r::text;
end $$;
rollback;

\echo '== X11 the months that can be asked for'
begin;
do $$
declare first date := date_trunc('month', now())::date;
begin
  perform t.as_service();
  assert t.ow_ask('0c', 'select public.profit_month(null)') ->> 'error' = '22023:bad_month';
  assert t.ex_month(first + 1) ->> 'error' = '22023:bad_month', 'a month is asked for by its first day';
  assert t.ex_month((first + interval '1 month')::date) ->> 'error' = '22023:bad_month', 'not one that has not begun';
  assert t.ex_month((first - interval '24 months')::date) ->> 'error' = '22023:bad_month';
  assert t.ex_month((first - interval '23 months')::date) ->> 'error' is null, 'as far back as two years';
  assert t.ow_ask('0f', format('select public.profit_month(%L)', first)) ->> 'error' = '42501:manager_only', 'not as a business that is not theirs';
end $$;
rollback;

\echo '== X12 End of day takes off what was paid from the drawer by itself'
begin;
do $$
declare ada uuid; v uuid; r jsonb; today date := t.ow_today(); taxi uuid;
begin
  perform t.as_service();
  ada := t.newcomer('Ada Buys', '+237699500001', t.ow());
  v := t.ex_visit(ada);
  perform t.ex_done(v, now(), 40000);
  taxi := (t.ow_ask('0a', 'select to_jsonb(public.add_expense(2500, ''transport'', ''drawer'', null, ''taxi''))') #>> '{}')::uuid;
  assert t.ex_add(6000, 'supplies', 'drawer') = 'no error';
  assert t.ex_add(100000, 'rent', 'bank_transfer') = 'no error';
  assert t.ex_add(9999, 'supplies', 'cash') = 'no error';
  assert t.ex_add(1111, 'transport', 'drawer', today - 1) = 'no error';

  r := t.ow_ask('0a', format('select public.day_drawer(%L)', today));
  assert (r ->> 'total')::int = 8500 and r -> 'counted' = 'null'::jsonb and jsonb_array_length(r -> 'lines') = 2, 'today''s, from the drawer only: ' || r::text;
  assert exists (select 1 from jsonb_array_elements(r -> 'lines') l where l = jsonb_build_object('id', taxi, 'category', 'transport', 'note', 'taxi', 'amount', 2500)), r::text;
  assert t.ow_ask('0b', format('select public.day_drawer(%L)', today)) ->> 'error' like '42501:%', 'not staff';
  assert t.ow_ask('0a', format('select public.day_drawer(%L)', today + 1)) ->> 'error' = '22023:bad_day';

  -- the drawer began with 10,000, took 40,000, paid 8,500 written down and 1,500 besides
  assert t.ow_do('0b', format('select public.save_day_count(%L, 10000, 1500, null, ''{"cash": 40000}'')', today)) like '42501:%', 'staff do not count';
  assert t.ow_do('0a', format('select public.save_day_count(%L, 10000, -1, null, ''{"cash": 40000}'')', today)) = '22023:bad_amount';
  assert t.ow_do('0a', format('select public.save_day_count(%L, 10000, null, null, ''{"cash": 40000}'')', today)) = '22023:bad_amount';
  assert t.ow_do('0a', format('select public.save_day_count(%L, 10000, 0, null, ''{"cash": 40000}'')', today + 1)) = '22023:bad_day';
  r := t.ow_ask('0a', format('select public.save_day_count(%L, 10000, 1500, null, ''{"cash": 40000}'')', today));
  assert (r ->> 'difference')::int = 0, 'it matches: ' || r::text;
  assert (select (opening_cash, cash_paid_out, paid_out_expenses) from public.day_closes where business_id = t.ow() and version = 1) = (10000::bigint, 10000::bigint, 8500::bigint);
  assert (select expected from public.day_close_lines where business_id = t.ow() and method = 'cash') = 40000;
  r := t.ow_ask('0a', format('select public.day_drawer(%L)', today));
  assert (r ->> 'counted')::int = 8500, r::text;
  r := t.ow_ask('0a', 'select public.day_close_overview(1)');
  assert (r -> 0 ->> 'changed')::boolean = false, r::text;

  -- the taxi was not paid after all: the day has changed since it was counted
  assert t.ow_do('0a', format('select public.set_expense_removed(%L, true)', taxi)) = 'no error';
  r := t.ow_ask('0a', format('select public.day_drawer(%L)', today));
  assert (r ->> 'total')::int = 6000 and (r ->> 'counted')::int = 8500, r::text;
  r := t.ow_ask('0a', 'select public.day_close_overview(1)');
  assert (r -> 0 ->> 'changed')::boolean = true, 'and the list of days says so: ' || r::text;
  r := t.ow_ask('0a', format('select public.save_day_count(%L, 10000, 1500, null, ''{"cash": 40000}'')', today));
  assert (r ->> 'difference')::int = -2500, 'counted again, the same cash is 2,500 short: ' || r::text;
  assert (select (cash_paid_out, paid_out_expenses) from public.day_closes where business_id = t.ow() and version = 2) = (7500::bigint, 6000::bigint);
  -- the app from before this change sends everything that was taken out, as it always did: nothing is added to it
  r := t.ow_ask('0a', format('select public.save_day_close(%L, 10000, 7500, null, ''{"cash": 42500}'')', today));
  assert (r ->> 'version')::int = 3 and (r ->> 'difference')::int = 0, 'the old call keeps its meaning: ' || r::text;
  assert (select (cash_paid_out, paid_out_expenses) from public.day_closes where business_id = t.ow() and version = 3) = (7500::bigint, 6000::bigint);
  r := t.ow_ask('0a', 'select public.day_close_overview(2)');
  assert (r -> 0 ->> 'changed')::boolean = false, r::text;
  assert (r -> 1 ->> 'changed')::boolean = false, 'a day nobody counted has nothing to have changed from';
end $$;
rollback;

\echo '== X13 a day with nothing written down counts as it always did'
begin;
do $$
declare r jsonb; today date := t.ow_today();
begin
  perform t.as_service();
  r := t.ow_ask('0c', format('select public.save_day_close(%L, 20000, 3000, null, ''{"cash": 17000}'')', today));
  assert (r ->> 'difference')::int = 0, r::text;
  assert (select (cash_paid_out, paid_out_expenses) from public.day_closes where business_id = t.ow() and version = 1) = (3000::bigint, 0::bigint);
  r := t.ow_ask('0c', format('select public.save_day_count(%L, 20000, 3000, null, ''{"cash": 17000}'')', today));
  assert (r ->> 'difference')::int = 0, r::text;
  assert (select (cash_paid_out, paid_out_expenses) from public.day_closes where business_id = t.ow() and version = 2) = (3000::bigint, 0::bigint);
  assert t.ow_do('0c', format('select public.save_day_close(%L, 20000, -1, null, ''{"cash": 17000}'')', today)) = '22023:bad_amount';
end $$;
rollback;

\echo '== X14 a finished visit opened again and finished once more stays the sale it was'
begin;
do $$
declare
  ada uuid; item uuid; v uuid; r jsonb;
  first date := date_trunc('month', now())::date;
  last_first date := (date_trunc('month', now()) - interval '1 month')::date;
  sold_at timestamptz := (date_trunc('month', now()) - interval '1 month' + interval '4 days 10 hours');
begin
  perform t.as_service();
  ada := t.newcomer('Ada Buys', '+237699500001', t.ow());
  item := t.ex_item('Phone case');
  insert into public.product_costs (business_id, catalog_item_id, amount, from_day) values (t.ow(), item, 700, date '2000-01-01'), (t.ow(), item, 900, first);
  v := t.ex_visit(ada);
  perform t.ex_line(v, item, 2000, 100);
  perform t.ex_done(v, sold_at, 200000);
  assert (select first_completed_at from public.visits where id = v) is null, 'never opened again';
  r := t.ex_month(last_first);
  assert (r -> 'now' ->> 'sales')::int = 200000 and (r -> 'now' ->> 'cost')::int = 70000, r::text;

  update public.visits set status = 'in_progress' where id = v;
  assert (select (completed_at, first_completed_at) from public.visits where id = v) = (null::timestamptz, sold_at), 'opened again: when it had been finished is kept';
  assert (t.ex_month(last_first) -> 'now' ->> 'sales')::int = 0, 'while it is open it is no sale';
  update public.visits set status = 'completed' where id = v;
  assert (select completed_at = now() and first_completed_at = sold_at from public.visits where id = v);
  r := t.ex_month();
  assert (r -> 'before' ->> 'sales')::int = 200000 and (r -> 'before' ->> 'cost')::int = 70000, 'last month, at the cost price of then: ' || r::text;
  assert (r -> 'now' ->> 'sales')::int = 0 and (r -> 'now' ->> 'cost')::int = 0, 'and not this month too: ' || r::text;

  -- a second time round, still the first day
  update public.visits set status = 'checked_in' where id = v;
  update public.visits set status = 'completed' where id = v;
  assert (select first_completed_at from public.visits where id = v) = sold_at;

  -- opened again and cancelled: nothing
  update public.visits set status = 'cancelled' where id = v;
  r := t.ex_month();
  assert (r -> 'before' ->> 'sales')::int = 0 and (r -> 'now' ->> 'sales')::int = 0, r::text;

  -- the warning about missing cost prices goes by the same day
  v := t.ex_visit(ada);
  perform t.ex_line(v, null, 500, 1, null, 'Loose sweets');
  perform t.ex_done(v, sold_at, 500);
  update public.visits set status = 'in_progress' where id = v;
  update public.visits set status = 'completed' where id = v;
  assert t.ex_month() -> 'without_cost' ->> 'products' = '0', 'not this month''s';
  assert t.ex_month(last_first) -> 'without_cost' ->> 'products' = '1';
end $$;
rollback;

\echo '== X15 an amount put up when the rest was paid is not a second sale'
begin;
do $$
declare ada uuid; bea uuid; svc uuid; v uuid; r jsonb;
begin
  perform t.as_service();
  ada := t.newcomer('Ada Buys', '+237699500001', t.ow());
  svc := t.ex_item('Braids', 'service');
  v := t.ex_visit(ada);
  perform t.ex_line(v, svc, 250000);
  perform t.ex_done(v, now(), 200000);
  assert t.ow_set(v, 50000) = 'no error';
  assert (t.ex_month() -> 'now' ->> 'sales')::int = 250000;
  update public.visits set amount_paid = 230000 where id = v;
  assert (t.ex_month() -> 'now' ->> 'sales')::int = 250000, 'owing on top, up to the bill';
  update public.visits set amount_paid = 250000 where id = v;
  assert (t.ex_month() -> 'now' ->> 'sales')::int = 250000, 'the bill once';
  update public.visits set amount_paid = 260000 where id = v;
  assert (t.ex_month() -> 'now' ->> 'sales')::int = 260000, 'more collected than the bill is what was collected';
  update public.visits set amount_paid = 230000, discount_amount = 10000 where id = v;
  assert (t.ex_month() -> 'now' ->> 'sales')::int = 240000, 'the bill is after the discount';

  -- with a line nobody put a price on there is no bill to stop at
  bea := t.newcomer('Bea Buys', '+237699500002', t.ow());
  v := t.ex_visit(bea);
  perform t.ex_line(v, svc, 10000);
  perform t.ex_line(v, null, null, 1, null, 'Extra length');
  perform t.ex_done(v, now(), 10000);
  assert t.ow_set(v, 5000) = 'no error';
  assert (t.ex_month() -> 'now' ->> 'sales')::int = 240000 + 15000;
end $$;
rollback;

\echo '== X16 a product or a unit that goes takes its cost price with it'
begin;
do $$
declare item uuid; laptop uuid; unit uuid := gen_random_uuid();
begin
  perform t.as_service();
  item := t.ex_item('Phone case');
  laptop := t.ex_item('Laptop', 'product', true);
  insert into public.product_units (id, business_id, catalog_item_id, serial) values (unit, t.ow(), laptop, 'X14-1');
  assert t.ex_cost(item, 700) = 'no error';
  assert t.ow_do('0a', format('select public.set_unit_cost(%L, 90000)', unit)) = 'no error';
  delete from public.catalog_items where id = item;
  delete from public.product_units where id = unit;
  assert not exists (select 1 from public.product_costs where catalog_item_id = item);
  assert not exists (select 1 from public.unit_costs where unit_id = unit);
end $$;
rollback;

\echo 'expenses and profit: all passed'
