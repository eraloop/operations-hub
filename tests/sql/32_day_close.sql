\set ON_ERROR_STOP on
-- End of day: the count of the till and of Mobile Money (migration 20261215090000). Run after 31_manager.sql (t.as_user, t.as_service, t.hint_of, t.team,
-- t.ada/t.bo, t.appt; business A: owner 0c, staff 0b; B: owner 0f). The manager of A is made here (0a). Every block runs in a transaction that is
-- rolled back. Business A's time zone is Douala (one hour ahead of UTC all year), so that the edges of a day can be tried.
set timezone = 'UTC';

-- Today where A is, and a moment of a day (days from today, a time of the day) there.
create or replace function t.dc_day() returns date language sql stable as $$ select (now() at time zone 'Africa/Douala')::date $$;
create or replace function t.dc_at(p_days integer, p_time time) returns timestamptz language sql stable as $$ select ((t.dc_day() + p_days)::timestamp + p_time) at time zone 'Africa/Douala' $$;
-- A visit finished (or cancelled) at a moment, paid in some way.
create or replace function t.dc_visit(p_contact uuid, p_days integer, p_time time, p_paid integer, p_method public.visit_payment_method, p_ref text default null,
                                      p_status public.visit_status default 'completed', p_appt uuid default null)
returns uuid language sql as $$
  insert into public.visits (business_id, contact_id, status, completed_at, cancelled_at, amount_paid, payment_method, payment_reference, appointment_id)
  values (t.a(), p_contact, p_status, case when p_status = 'completed' then t.dc_at(p_days, p_time) end, case when p_status = 'cancelled' then now() end, p_paid, p_method, p_ref, p_appt)
  returning id
$$;
-- A prepaid package sold at a moment, and perhaps cancelled at another with a refund.
create or replace function t.dc_package(p_contact uuid, p_item uuid, p_price integer, p_method public.visit_payment_method, p_sold_days integer, p_sold_time time,
                                        p_cancel_days integer default null, p_refund integer default null)
returns uuid language sql as $$
  insert into public.customer_packages (business_id, contact_id, name, catalog_item_id, uses_total, price_paid, payment_method, sold_at, expires_on, cancelled_at, refunded_amount)
  values (t.a(), p_contact, 'Five braids', p_item, 5, p_price, p_method, t.dc_at(p_sold_days, p_sold_time), t.dc_day() + 60,
          case when p_cancel_days is not null then t.dc_at(p_cancel_days, '09:00') end, p_refund)
  returning id
$$;
-- A booking with a deposit: paid online (live or sandbox), or ticked as received by hand.
create or replace function t.dc_appt(p_contact uuid, p_hours integer, p_deposit integer, p_by_hand boolean default false) returns uuid language plpgsql as $$
declare v uuid := t.appt(p_contact, now() + make_interval(hours => p_hours), p_deposit);
begin
  if p_by_hand then update public.appointments set deposit_paid = true where id = v; end if;
  return v;
end $$;
create or replace function t.dc_online(p_appt uuid, p_amount integer, p_mode text, p_paid_days integer, p_trans text) returns void language sql as $$
  insert into public.appointment_deposits (business_id, appointment_id, amount, status, mode, account_ref, due_at, paid_at, fapshi_trans_id)
  values (t.a(), p_appt, p_amount, 'paid', p_mode, 'acct', now(), t.dc_at(p_paid_days, '10:00'), p_trans)
$$;
-- As one of the team (signed in for a moment): the jsonb a call answers.
create or replace function t.dc_as(p_who text, p_business uuid, p_sql text) returns jsonb language plpgsql as $$
declare r jsonb;
begin
  set local role authenticated;
  perform t.as_user(p_who, p_business);
  execute p_sql into r;
  reset role;
  return r;
end $$;
create or replace function t.dc_method(p_day jsonb, p_method text) returns jsonb language sql immutable as $$
  select m from jsonb_array_elements(p_day -> 'methods') m where m ->> 'method' = p_method
$$;
create or replace function t.dc_line(p_day jsonb, p_method text) returns jsonb language sql immutable as $$
  select l from jsonb_array_elements(p_day -> 'current' -> 'lines') l where l ->> 'method' = p_method
$$;
-- The day of the examples below: what A's takings are today (see C1) and the fixtures that make them.
create or replace function t.dc_fixtures() returns void language plpgsql as $$
declare
  v_cat uuid;
  v_item uuid;
  v_visit uuid;
  v_a1 uuid; v_a2 uuid; v_a3 uuid; v_a4 uuid;
begin
  perform t.as_service();
  update public.business_settings set timezone = 'Africa/Douala' where business_id = t.a();
  -- (what earlier suites left for A is put aside, inside this block's transaction, so that today's numbers are exactly these)
  delete from public.visits where business_id = t.a();
  delete from public.customer_packages where business_id = t.a();
  delete from public.appointment_deposits where business_id = t.a();
  insert into public.catalog_categories (business_id, name, kind) values (t.a(), 'Day close braids', 'service') returning id into v_cat;
  insert into public.catalog_items (business_id, category_id, name, price_amount, price_display) values (t.a(), v_cat, 'Day close braid', 6000, 'fixed') returning id into v_item;
  -- Today: cash, two kinds of Mobile Money, one with no way recorded, a cancelled visit and a free one that count for nothing.
  perform t.dc_visit(t.ada(), 0, '12:00', 10000, 'cash', 'C1');
  perform t.dc_visit(t.bo(), 0, '12:30', 25000, 'mtn_momo', 'MP1');
  perform t.dc_visit(t.ada(), 0, '13:00', 7000, 'orange_money');
  perform t.dc_visit(t.bo(), 0, '13:30', 99999, 'cash', null, 'cancelled');
  perform t.dc_visit(t.ada(), 0, '14:00', 3000, null);
  perform t.dc_visit(t.bo(), 0, '14:30', 0, 'cash');
  -- No amount recorded: the lines (5,000 + 3,000), less a package's share (2,000) and a discount (1,000).
  v_visit := t.dc_visit(t.ada(), 0, '15:00', null, 'cash');
  update public.visits set package_amount = 2000, discount_amount = 1000 where id = v_visit;
  insert into public.visit_items (business_id, visit_id, item_type, item_name, quantity, unit_price) values (t.a(), v_visit, 'service', 'Braids', 1, 5000), (t.a(), v_visit, 'product', 'Spray', 1, 3000);
  -- The edges of the day (where A is): half past midnight is today, ten to midnight yesterday is yesterday, the last minute is today.
  perform t.dc_visit(t.ada(), 0, '00:30', 4000, 'cash');
  perform t.dc_visit(t.bo(), -1, '23:50', 6000, 'cash');
  perform t.dc_visit(t.bo(), 0, '23:59', 2500, 'cash');
  -- Deposits paid ahead come off what is collected: online (real money) 4,000 of 10,000; by hand 3,000 of 5,000... of 2,000 (nothing to collect);
  -- a sandbox payment is nothing, the hand-ticked one stands; a deposit above the bill leaves nothing to collect.
  v_a1 := t.dc_appt(t.ada(), 30, 4000);
  perform t.dc_online(v_a1, 4000, 'live', 0, 'dc-live-1');
  perform t.dc_visit(t.ada(), 0, '16:00', 10000, 'cash', null, 'completed', v_a1);
  v_a2 := t.dc_appt(t.bo(), 31, 3000, true);
  perform t.dc_visit(t.bo(), 0, '16:30', 2000, 'cash', null, 'completed', v_a2);
  v_a3 := t.dc_appt(t.ada(), 32, 1000, true);
  perform t.dc_online(v_a3, 5000, 'sandbox', 0, 'dc-sandbox-1');
  perform t.dc_visit(t.ada(), 0, '17:00', 4000, 'cash', null, 'completed', v_a3);
  v_a4 := t.dc_appt(t.bo(), 33, 8000, true);
  perform t.dc_visit(t.bo(), 0, '17:30', 6000, 'cash', null, 'completed', v_a4);
  -- A deposit paid online yesterday is yesterday's.
  perform t.dc_online(t.dc_appt(t.bo(), 34, 2500), 2500, 'live', -1, 'dc-live-yesterday');
  -- Packages: two sold today (cash, Mobile Money); one sold yesterday and cancelled today with 5,000 given back; one sold and cancelled today.
  perform t.dc_package(t.ada(), v_item, 30000, 'cash', 0, '11:00');
  perform t.dc_package(t.bo(), v_item, 20000, 'mtn_momo', 0, '11:30');
  perform t.dc_package(t.ada(), v_item, 15000, 'cash', -1, '10:00', 0, 5000);
  perform t.dc_package(t.bo(), v_item, 12000, 'cash', 0, '08:00', 0, 12000);
end $$;
grant execute on all functions in schema t to public;

\echo '== C0 privileges: owners and managers ask and count through the functions; the tables are read, never written, by hand'
do $$
begin
  assert has_function_privilege('authenticated', 'public.day_takings(date)', 'execute')
     and has_function_privilege('authenticated', 'public.day_close_overview(integer)', 'execute')
     and has_function_privilege('authenticated', 'public.save_day_close(date, bigint, bigint, bigint, jsonb, text)', 'execute')
     and has_function_privilege('service_role', 'public.day_takings(date)', 'execute')
     and not has_function_privilege('anon', 'public.day_takings(date)', 'execute')
     and not has_function_privilege('anon', 'public.day_close_overview(integer)', 'execute')
     and not has_function_privilege('anon', 'public.save_day_close(date, bigint, bigint, bigint, jsonb, text)', 'execute');
  assert not has_function_privilege('authenticated', 'private.day_money(uuid, text, date, date)', 'execute')
     and not has_function_privilege('authenticated', 'private.day_visit_money(uuid, text, date, date)', 'execute')
     and not has_function_privilege('authenticated', 'private.day_package_money(uuid, text, date, date)', 'execute')
     and not has_function_privilege('authenticated', 'private.day_payment_rows(uuid, text, date)', 'execute')
     and not has_function_privilege('authenticated', 'private.deposit_paid_ahead(uuid)', 'execute')
     and not has_function_privilege('anon', 'private.day_money(uuid, text, date, date)', 'execute');
  assert has_table_privilege('authenticated', 'public.day_closes', 'select') and has_table_privilege('authenticated', 'public.day_close_lines', 'select')
     and not has_table_privilege('authenticated', 'public.day_closes', 'insert') and not has_table_privilege('authenticated', 'public.day_closes', 'update')
     and not has_table_privilege('authenticated', 'public.day_closes', 'delete') and not has_table_privilege('authenticated', 'public.day_close_lines', 'insert')
     and not has_table_privilege('authenticated', 'public.day_close_lines', 'update') and not has_table_privilege('authenticated', 'public.day_close_lines', 'delete')
     and not has_table_privilege('anon', 'public.day_closes', 'select') and not has_table_privilege('anon', 'public.day_close_lines', 'select');
  -- (nor the server's own key: a count is written by the function only)
  assert not has_table_privilege('service_role', 'public.day_closes', 'insert') and not has_table_privilege('service_role', 'public.day_closes', 'update')
     and not has_table_privilege('service_role', 'public.day_close_lines', 'delete');
end $$;

\echo '== C1 what the day held: collected by visits (less a deposit paid ahead), packages sold, what was given back; the edges of the day; what counts for nothing'
begin;
do $$
declare
  d jsonb;
  y jsonb;
  today date := t.dc_day();
begin
  perform t.dc_fixtures();
  d := t.dc_as('0c', t.a(), format('select public.day_takings(%L)', today));
  assert d ->> 'day' = today::text and d ->> 'time_zone' = 'Africa/Douala', d::text;
  -- Cash: visits 10,000 + 5,000 (lines less package and discount) + 4,000 (00:30) + 2,500 (23:59) + 6,000 (deposit 4,000 online off 10,000) + 0 (deposit
  -- 3,000 by hand off 2,000) + 3,000 (the sandbox payment is nothing: the 1,000 by hand off 4,000) + 0 (8,000 deposit on a 6,000 bill) = 30,500 over 6 payments;
  -- packages 30,000 + 12,000; given back 5,000 + 12,000.
  assert (t.dc_method(d, 'cash') ->> 'visits_amount')::bigint = 30500 and (t.dc_method(d, 'cash') ->> 'visits')::int = 6, 'cash visits: ' || (t.dc_method(d, 'cash'))::text;
  assert (t.dc_method(d, 'cash') ->> 'packages_amount')::bigint = 42000 and (t.dc_method(d, 'cash') ->> 'packages')::int = 2, 'cash packages';
  assert (t.dc_method(d, 'cash') ->> 'refunds_amount')::bigint = 17000 and (t.dc_method(d, 'cash') ->> 'refunds')::int = 2, 'cash refunds';
  assert (t.dc_method(d, 'cash') ->> 'takings')::bigint = 30500 + 42000 - 17000, 'cash takings';
  assert (t.dc_method(d, 'mtn_momo') ->> 'takings')::bigint = 45000 and (t.dc_method(d, 'mtn_momo') ->> 'visits')::int = 1 and (t.dc_method(d, 'mtn_momo') ->> 'packages')::int = 1, 'MTN: a visit and a package';
  assert (t.dc_method(d, 'orange_money') ->> 'takings')::bigint = 7000, 'Orange';
  assert (t.dc_method(d, 'none') ->> 'takings')::bigint = 3000, 'a visit with no way of paying recorded is said, not hidden';
  assert t.dc_method(d, 'card') is null and t.dc_method(d, 'other') is null, 'no way of paying nobody used is listed';
  -- The payments one by one: six cash visits, one MTN, one Orange, one with no way recorded; three packages; two refunds.
  assert (d ->> 'payments_total')::int = 6 + 1 + 1 + 1 + 3 + 2, 'payments: ' || (d ->> 'payments_total');
  assert jsonb_array_length(d -> 'payments') = 14, 'all listed';
  assert (select count(*) from jsonb_array_elements(d -> 'payments') p where p ->> 'kind' = 'refund') = 2 and (select count(*) from jsonb_array_elements(d -> 'payments') p where p ->> 'kind' = 'package') = 3;
  assert exists (select 1 from jsonb_array_elements(d -> 'payments') p where p ->> 'reference' = 'MP1' and p ->> 'who' = 'Bo' and (p ->> 'amount')::int = 25000 and p ->> 'method' = 'mtn_momo'), 'a payment with its reference and who';
  assert exists (select 1 from jsonb_array_elements(d -> 'payments') p where p ->> 'what' in ('Braids, Spray', 'Spray, Braids')), 'what the lines were (lines made together have no order of their own)';
  assert (select bool_and((a ->> 'at')::timestamptz <= (b ->> 'at')::timestamptz) from jsonb_array_elements(d -> 'payments') with ordinality x(a, i) join jsonb_array_elements(d -> 'payments') with ordinality y(b, j) on j = i + 1), 'in order of time';
  -- Deposits paid online that day, to the business's own Fapshi account (the sandbox one and yesterday's are not).
  assert (d -> 'online_deposits' ->> 'count')::int = 1 and (d -> 'online_deposits' ->> 'amount')::bigint = 4000, d -> 'online_deposits';
  assert d -> 'current' = 'null'::jsonb and d -> 'suggested_opening' = 'null'::jsonb and d -> 'versions' = '[]'::jsonb, 'nothing counted yet';
  -- Yesterday: the 23:50 visit, the package sold then (its refund is today's), the deposit paid online.
  y := t.dc_as('0c', t.a(), format('select public.day_takings(%L)', today - 1));
  assert (t.dc_method(y, 'cash') ->> 'takings')::bigint = 6000 + 15000 and (t.dc_method(y, 'cash') ->> 'refunds')::int = 0, 'yesterday cash: ' || (t.dc_method(y, 'cash'))::text;
  assert (y -> 'online_deposits' ->> 'count')::int = 1 and (y -> 'online_deposits' ->> 'amount')::bigint = 2500;
  assert (select count(*) from jsonb_array_elements(y -> 'methods')) = 1, 'only cash yesterday';
end $$;
rollback;

\echo '== C1b other cases: deposits that are not paid, the exact edges of the day, visits cancelled or reopened after they were finished'
begin;
do $$
declare
  today date := t.dc_day();
  d jsonb;
  v_a uuid;
  v_visit uuid;
begin
  perform t.as_service();
  update public.business_settings set timezone = 'Africa/Douala' where business_id = t.a();
  delete from public.visits where business_id = t.a();
  delete from public.customer_packages where business_id = t.a();
  delete from public.appointment_deposits where business_id = t.a();
  -- A booking with a 3,000 deposit that was asked for but never paid (late: paid after the request ended; refunded: given back): nothing was paid ahead.
  v_a := t.dc_appt(t.ada(), 40, 3000);
  insert into public.appointment_deposits (business_id, appointment_id, amount, status, mode, account_ref, due_at, paid_at, fapshi_trans_id)
  values (t.a(), v_a, 3000, 'late', 'live', 'acct', now(), now(), 'dc-late-1'), (t.a(), v_a, 2000, 'refunded', 'live', 'acct', now(), now(), 'dc-refunded-1');
  perform t.dc_visit(t.ada(), 0, '10:00', 10000, 'cash', null, 'completed', v_a);
  -- The edges, to the second (in Douala): midnight starting today, the last moment of today, midnight starting tomorrow (not today's).
  insert into public.visits (business_id, contact_id, status, completed_at, amount_paid, payment_method)
  values (t.a(), t.bo(), 'completed', t.dc_at(0, '00:00:00'), 100, 'cash'), (t.a(), t.bo(), 'completed', t.dc_at(0, '23:59:59.999'), 10, 'cash'),
         (t.a(), t.bo(), 'completed', t.dc_at(1, '00:00:00'), 1000000, 'cash'), (t.a(), t.bo(), 'completed', t.dc_at(0, '00:00:00') - interval '1 millisecond', 5000000, 'cash');
  -- A visit that was finished and then cancelled, and one that was reopened: neither is money any more.
  v_visit := t.dc_visit(t.ada(), 0, '11:00', 7777, 'cash');
  update public.visits set status = 'cancelled', cancelled_at = now() where id = v_visit;
  v_visit := t.dc_visit(t.bo(), 0, '11:30', 8888, 'cash');
  update public.visits set status = 'in_progress', completed_at = null where id = v_visit;
  d := t.dc_as('0c', t.a(), format('select public.day_takings(%L)', today));
  assert (t.dc_method(d, 'cash') ->> 'visits_amount')::bigint = 10000 + 100 + 10, 'a deposit that was not paid takes nothing off; the edges: ' || (t.dc_method(d, 'cash'))::text;
  assert (t.dc_method(d, 'cash') ->> 'visits')::int = 3;
end $$;
rollback;

\echo '== C1c how a package refund was paid: the way the owner said, else the way it was sold; only the owner says'
begin;
do $$
declare
  today date := t.dc_day();
  d jsonb;
  v_cat uuid;
  v_item uuid;
  v_p uuid;
begin
  perform t.as_service();
  update public.business_settings set timezone = 'Africa/Douala' where business_id = t.a();
  delete from public.visits where business_id = t.a();
  delete from public.customer_packages where business_id = t.a();
  insert into public.catalog_categories (business_id, name, kind) values (t.a(), 'Refund braids', 'service') returning id into v_cat;
  insert into public.catalog_items (business_id, category_id, name, price_amount, price_display) values (t.a(), v_cat, 'Refund braid', 6000, 'fixed') returning id into v_item;
  -- Sold for 30,000 in cash, cancelled today with 10,000 given back.
  v_p := t.dc_package(t.ada(), v_item, 30000, 'cash', 0, '08:00', 0, 10000);
  d := t.dc_as('0c', t.a(), format('select public.day_takings(%L)', today));
  assert (t.dc_method(d, 'cash') ->> 'takings')::bigint = 20000 and (t.dc_method(d, 'cash') ->> 'refunds_amount')::bigint = 10000, 'no word on it: the refund goes back the way it was paid: ' || (t.dc_method(d, 'cash'))::text;
  -- The owner says it was refunded by Mobile Money: cash keeps the sale, Mobile Money pays the refund.
  assert (t.dc_as('0c', t.a(), format('select to_jsonb(public.set_package_refund_method(%L, %L))', v_p, 'mtn_momo'))) = 'true'::jsonb, 'said';
  d := t.dc_as('0c', t.a(), format('select public.day_takings(%L)', today));
  assert (t.dc_method(d, 'cash') ->> 'takings')::bigint = 30000 and (t.dc_method(d, 'mtn_momo') ->> 'takings')::bigint = -10000 and (t.dc_method(d, 'mtn_momo') ->> 'refunds')::int = 1, d::text;
  -- And back to the way it was paid.
  assert (t.dc_as('0c', t.a(), format('select to_jsonb(public.set_package_refund_method(%L, null))', v_p))) = 'true'::jsonb;
  assert (t.dc_method(t.dc_as('0c', t.a(), format('select public.day_takings(%L)', today)), 'cash') ->> 'takings')::bigint = 20000;
  -- A package not cancelled has no refund to say anything about.
  perform t.dc_package(t.bo(), v_item, 5000, 'cash', 0, '09:00');
  assert (t.dc_as('0c', t.a(), format('select to_jsonb(public.set_package_refund_method(%L, %L))', (select id from public.customer_packages where price_paid = 5000 and business_id = t.a()), 'mtn_momo'))) = 'false'::jsonb, 'not cancelled: nothing said';
  -- Only the owner (a manager does not cancel, so does not say), not staff, not another business's owner.
  perform t.as_service();
  insert into auth.users (id, email) values (t.u('0a'), 'manager@test.example');
  insert into public.business_members (business_id, user_id, role) values (t.a(), t.u('0a'), 'manager');
  assert t.team('0a', t.a(), format('select public.set_package_refund_method(%L, %L)', v_p, 'cash')) like '42501:%', 'not a manager';
  assert t.team('0b', t.a(), format('select public.set_package_refund_method(%L, %L)', v_p, 'cash')) like '42501:%', 'not staff';
  assert t.team('0f', t.b(), format('select public.set_package_refund_method(%L, %L)', v_p, 'cash')) like '42501:%', 'not another business''s owner';
  assert t.team('0f', t.a(), format('select public.set_package_refund_method(%L, %L)', v_p, 'cash')) like '42501:%', 'nor naming ours';
  assert not has_function_privilege('anon', 'public.set_package_refund_method(uuid, public.visit_payment_method)', 'execute');
  -- A method only on a cancelled package.
  assert t.hint_of(format('update public.customer_packages set refund_method = %L where cancelled_at is null and business_id = %L', 'cash', t.a())) like '23514:%', 'the table says so too';
end $$;
rollback;

\echo '== C1d through the real checkout (save_staff_visit): what the team saves is what the day holds; a visit corrected the same day moves with it'
begin;
do $$
declare
  today date := t.dc_day();
  v_cat uuid;
  v_item uuid;
  v_visit uuid;
  v_lines jsonb;
  d jsonb;
begin
  perform t.as_service();
  update public.business_settings set timezone = 'Africa/Douala' where business_id = t.a();
  delete from public.visits where business_id = t.a();
  delete from public.customer_packages where business_id = t.a();
  insert into public.catalog_categories (business_id, name, kind) values (t.a(), 'Checkout braids', 'service') returning id into v_cat;
  insert into public.catalog_items (business_id, category_id, name, price_amount, price_display) values (t.a(), v_cat, 'Checkout braid', 6000, 'fixed') returning id into v_item;
  v_lines := jsonb_build_array(jsonb_build_object('catalog_item_id', v_item, 'quantity', 2));
  -- Two braids at 6,000, paid by MTN Mobile Money with a reference, saved by one of the staff.
  v_visit := (t.dc_as('0b', t.a(), format('select to_jsonb(public.save_staff_visit(null, %L, %L, %L::jsonb, null, null, null, null, %L, null, null, %L))', t.ada(), 'completed', v_lines, 'mtn_momo', 'MP-REAL')) #>> '{}')::uuid;
  d := t.dc_as('0c', t.a(), format('select public.day_takings(%L)', today));
  assert (t.dc_method(d, 'mtn_momo') ->> 'takings')::bigint = 12000 and t.dc_method(d, 'cash') is null, 'the checkout''s total, by its way of paying: ' || (d -> 'methods')::text;
  assert exists (select 1 from jsonb_array_elements(d -> 'payments') p where p ->> 'reference' = 'MP-REAL' and (p ->> 'amount')::int = 12000 and p ->> 'who' like 'Ada%' and p ->> 'what' = 'Checkout braid x2'), 'with the reference typed at checkout';
  -- Corrected the same day: it was cash, and 5,000 in all.
  perform t.dc_as('0b', t.a(), format('select to_jsonb(public.save_staff_visit(%L, %L, %L, %L::jsonb, null, null, null, null, %L, 5000, null, null))', v_visit, t.ada(), 'completed', v_lines, 'cash'));
  d := t.dc_as('0c', t.a(), format('select public.day_takings(%L)', today));
  assert (t.dc_method(d, 'cash') ->> 'takings')::bigint = 5000 and t.dc_method(d, 'mtn_momo') is null, 'the correction moved it: ' || (d -> 'methods')::text;
  -- Reopened: not money any more.
  perform t.dc_as('0b', t.a(), format('select to_jsonb(public.save_staff_visit(%L, %L, %L, %L::jsonb, null, null, null, null, null, null, null, null))', v_visit, t.ada(), 'in_progress', v_lines));
  d := t.dc_as('0c', t.a(), format('select public.day_takings(%L)', today));
  assert jsonb_array_length(d -> 'methods') = 0, 'a reopened visit is not on the day: ' || (d -> 'methods')::text;
end $$;
rollback;

\echo '== C2 who may ask: the owner and a manager, not staff, not another business; a day that makes sense'
begin;
do $$
declare
  today date := t.dc_day();
begin
  perform t.as_service();
  insert into auth.users (id, email) values (t.u('0a'), 'manager@test.example');
  insert into public.business_members (business_id, user_id, role) values (t.a(), t.u('0a'), 'manager');
  assert t.dc_as('0a', t.a(), format('select public.day_takings(%L)', today)) is not null, 'a manager asks';
  assert t.dc_as('0a', t.a(), 'select public.day_close_overview(3)') is not null;
  assert t.team('0b', t.a(), format('select public.day_takings(%L)', today)) like '42501:%', 'staff do not';
  assert t.team('0b', t.a(), 'select public.day_close_overview(3)') like '42501:%';
  assert t.team('0b', t.a(), format('select public.save_day_close(%L, 0, 0, null, %L)', today, '{"cash": 1}')) like '42501:%';
  assert t.team('0a', t.b(), format('select public.day_takings(%L)', today)) like '42501:%', 'not the manager of another business';
  assert t.team('0f', t.a(), format('select public.day_takings(%L)', today)) like '42501:%', 'nor the owner of another business, naming ours';
  assert t.team('0c', null, format('select public.day_takings(%L)', today)) like '42501:%', 'no business named';
  assert t.team('0c', t.a(), 'select public.day_takings(null)') = '22023:bad_day', 'no day';
  assert t.team('0c', t.a(), format('select public.day_takings(%L)', today + 1)) = '22023:bad_day', 'tomorrow';
  assert t.team('0c', t.a(), format('select public.day_takings(%L)', today - 731)) = '22023:bad_day', 'too long ago';
  assert t.team('0c', t.a(), format('select public.day_takings(%L)', today - 730)) = 'no error', 'two years back is still there';
  assert t.team('0c', t.a(), 'select public.day_close_overview(0)') like '22023:%' and t.team('0c', t.a(), 'select public.day_close_overview(61)') like '22023:%' and t.team('0c', t.a(), 'select public.day_close_overview(null)') like '22023:%';
  -- Another business sees its own day, and none of ours.
  perform t.as_service();
  insert into public.contacts (id, business_id, full_name, phone_e164) values ('c2000000-0000-4000-8000-0000000000d1', t.b(), 'Dee', '+237670000077');
  insert into public.visits (business_id, contact_id, status, completed_at, amount_paid, payment_method) values (t.b(), 'c2000000-0000-4000-8000-0000000000d1', 'completed', now(), 9000, 'cash');
  perform t.dc_fixtures();
  assert (t.dc_method(t.dc_as('0f', t.b(), format('select public.day_takings(%L)', (now() at time zone coalesce((select timezone from public.business_settings where business_id = t.b()), 'UTC'))::date)), 'cash') ->> 'takings')::bigint
       = (select sum(v.amount_paid) from public.visits v where v.business_id = t.b() and v.status = 'completed' and v.payment_method = 'cash'), 'B sees its own cash, and none of A''s';
  assert t.dc_method(t.dc_as('0f', t.b(), format('select public.day_takings(%L)', (now() at time zone coalesce((select timezone from public.business_settings where business_id = t.b()), 'UTC'))::date)), 'mtn_momo') is null, 'nor A''s Mobile Money';
end $$;
rollback;

\echo '== C3 counting: the server works the expected figures out; a recount is a new version; what is wrong is refused'
begin;
do $$
declare
  today date := t.dc_day();
  r jsonb;
  d jsonb;
begin
  perform t.dc_fixtures();
  -- Cash expected: 30,500 + 42,000 - 17,000 = 55,500 takings + 20,000 in the drawer this morning - 2,500 paid out = 73,000. Counted 75,000: 2,000 over.
  -- MTN 45,000 counted 45,000: right. Orange 7,000 counted 6,500: 500 short. The visit with no way recorded cannot be counted.
  r := t.dc_as('0c', t.a(), format('select public.save_day_close(%L, 20000, 2500, 50000, %L, %L)', today, '{"cash": 75000, "mtn_momo": 45000, "orange_money": 6500}', '  End of day  '));
  assert (r ->> 'version')::int = 1 and (r ->> 'difference')::bigint = 2000 + 0 - 500, r::text;
  d := t.dc_as('0c', t.a(), format('select public.day_takings(%L)', today));
  assert (d -> 'current' ->> 'version')::int = 1 and (d -> 'current' ->> 'opening_cash')::bigint = 20000 and (d -> 'current' ->> 'cash_paid_out')::bigint = 2500 and (d -> 'current' ->> 'cash_left')::bigint = 50000, d -> 'current';
  assert d -> 'current' ->> 'note' = 'End of day' and d -> 'current' ->> 'counted_by' = t.u('0c')::text, 'who counted, and the note trimmed';
  assert (t.dc_line(d, 'cash') ->> 'takings')::bigint = 55500 and (t.dc_line(d, 'cash') ->> 'expected')::bigint = 73000 and (t.dc_line(d, 'cash') ->> 'counted')::bigint = 75000, t.dc_line(d, 'cash');
  assert (t.dc_line(d, 'mtn_momo') ->> 'expected')::bigint = 45000 and (t.dc_line(d, 'mtn_momo') ->> 'counted')::bigint = 45000;
  assert (t.dc_line(d, 'orange_money') ->> 'expected')::bigint = 7000 and (t.dc_line(d, 'orange_money') ->> 'counted')::bigint = 6500;
  assert (t.dc_line(d, 'none') ->> 'takings')::bigint = 3000 and t.dc_line(d, 'none') -> 'counted' = 'null'::jsonb, 'the uncounted money is said';
  assert t.dc_line(d, 'card') is null, 'no line for a way nobody used';
  assert (d -> 'versions' -> 0 ->> 'difference')::bigint = 1500;
  assert (d -> 'versions' -> 0 ->> 'off')::int = 2 and (d -> 'versions' -> 0 ->> 'not_counted')::int = 0, 'cash over and Orange short are two ways out, not one difference of 1,500: ' || (d -> 'versions' -> 0)::text;
  -- A recount: version 2 (the browser could not have chosen it, nor the expected figures: they are worked out again).
  r := t.dc_as('0c', t.a(), format('select public.save_day_close(%L, 20000, 2500, null, %L)', today, '{"cash": 73000, "mtn_momo": 45000, "orange_money": 7000}'));
  assert (r ->> 'version')::int = 2 and (r ->> 'difference')::bigint = 0, r::text;
  d := t.dc_as('0c', t.a(), format('select public.day_takings(%L)', today));
  assert (d -> 'current' ->> 'version')::int = 2 and (d -> 'current' ->> 'cash_left')::bigint = 73000, 'nothing said about what stays: all of it';
  assert jsonb_array_length(d -> 'versions') = 2 and (d -> 'versions' -> 0 ->> 'version')::int = 2 and (d -> 'versions' -> 1 ->> 'difference')::bigint = 1500, 'both are kept, the newest first';
  perform t.as_service();
  assert (select count(*) from public.day_closes where business_id = t.a() and day = today) = 2 and (select counted from public.day_close_lines l join public.day_closes c on c.id = l.close_id where c.version = 1 and c.day = today and l.method = 'cash') = 75000, 'the first count is as it was';
  -- The same day counted by a manager too.
  insert into auth.users (id, email) values (t.u('0a'), 'manager@test.example');
  insert into public.business_members (business_id, user_id, role) values (t.a(), t.u('0a'), 'manager');
  r := t.dc_as('0a', t.a(), format('select public.save_day_close(%L, 0, 0, null, %L)', today, '{"mtn_momo": 44000}'));
  assert (r ->> 'version')::int = 3, 'a manager counts';
  d := t.dc_as('0c', t.a(), format('select public.day_takings(%L)', today));
  assert (d -> 'current' ->> 'cash_left') is null and (t.dc_line(d, 'cash') ->> 'counted') is null and (t.dc_line(d, 'cash') ->> 'takings')::bigint = 55500 and (t.dc_line(d, 'mtn_momo') ->> 'counted')::bigint = 44000, 'cash not counted: no cash left to say, the takings still shown: ' || d::text;
  assert (r ->> 'difference')::bigint = -1000, 'only what was counted is compared';
  assert (d -> 'versions' -> 0 ->> 'off')::int = 1 and (d -> 'versions' -> 0 ->> 'not_counted')::int = 2, 'one way out; cash and Orange took money and were not counted: ' || (d -> 'versions' -> 0)::text;
end $$;
rollback;

\echo '== C3b what is refused: nothing counted, a way that is not one, amounts that are not whole numbers from 0, more left in the drawer than counted, a day out of range'
begin;
do $$
declare
  today date := t.dc_day();
begin
  perform t.as_service();
  assert t.team('0c', t.a(), format('select public.save_day_close(%L, 0, 0, null, %L)', today, '{}')) = '22023:nothing_counted';
  assert t.team('0c', t.a(), format('select public.save_day_close(%L, 0, 0, null, %L)', today, '{"cash": null, "mtn_momo": null}')) = '22023:nothing_counted';
  assert t.team('0c', t.a(), format('select public.save_day_close(%L, 0, 0, null, null)', today)) = '22023:nothing_counted';
  assert t.team('0c', t.a(), format('select public.save_day_close(%L, 0, 0, null, %L)', today, '[1]')) = '22023:nothing_counted', 'not an object';
  assert t.team('0c', t.a(), format('select public.save_day_close(%L, 0, 0, null, %L)', today, '{"visa": 5}')) = '22023:bad_method';
  assert t.team('0c', t.a(), format('select public.save_day_close(%L, 0, 0, null, %L)', today, '{"none": 5}')) = '22023:bad_method', 'the uncounted money cannot be counted';
  assert t.team('0c', t.a(), format('select public.save_day_close(%L, 0, 0, null, %L)', today, '{"cash": -1}')) = '22023:bad_amount';
  assert t.team('0c', t.a(), format('select public.save_day_close(%L, 0, 0, null, %L)', today, '{"cash": 10.5}')) = '22023:bad_amount';
  assert t.team('0c', t.a(), format('select public.save_day_close(%L, 0, 0, null, %L)', today, '{"cash": "5"}')) = '22023:bad_amount';
  assert t.team('0c', t.a(), format('select public.save_day_close(%L, 0, 0, null, %L)', today, '{"cash": 100000000001}')) = '22023:bad_amount';
  assert t.team('0c', t.a(), format('select public.save_day_close(%L, -1, 0, null, %L)', today, '{"cash": 1}')) = '22023:bad_amount', 'opening';
  assert t.team('0c', t.a(), format('select public.save_day_close(%L, 0, -1, null, %L)', today, '{"cash": 1}')) = '22023:bad_amount', 'paid out';
  assert t.team('0c', t.a(), format('select public.save_day_close(%L, null, 0, null, %L)', today, '{"cash": 1}')) = '22023:bad_amount';
  assert t.team('0c', t.a(), format('select public.save_day_close(%L, 0, 0, -5, %L)', today, '{"cash": 1}')) = '22023:bad_amount', 'left';
  assert t.team('0c', t.a(), format('select public.save_day_close(%L, 0, 0, 90000, %L)', today, '{"cash": 80000}')) = '22023:left_too_much';
  assert t.team('0c', t.a(), format('select public.save_day_close(%L, 0, 0, 80000, %L)', today, '{"cash": 80000}')) = 'no error', 'all of it may stay';
  assert t.team('0c', t.a(), format('select public.save_day_close(%L, 0, 0, 0, %L)', today, '{"cash": 80000}')) = 'no error', 'or none';
  assert t.team('0c', t.a(), format('select public.save_day_close(%L, 0, 0, null, %L)', today + 1, '{"cash": 1}')) = '22023:bad_day', 'tomorrow';
  assert t.team('0c', t.a(), format('select public.save_day_close(%L, 0, 0, null, %L)', today - 91, '{"cash": 1}')) = '22023:bad_day', 'three months ago';
  assert t.team('0c', t.a(), format('select public.save_day_close(%L, 0, 0, null, %L)', today - 90, '{"cash": 1}')) = 'no error', 'the last day allowed';
  assert t.team('0c', t.a(), 'select public.save_day_close(null, 0, 0, null, ''{"cash": 1}'')') = '22023:bad_day';
  -- A way of paying left out is not counted; what is left in the drawer says nothing when the cash was not counted (even when it was typed).
  perform t.dc_as('0c', t.a(), format('select public.save_day_close(%L, 0, 0, 7000, %L)', today - 5, '{"mtn_momo": 100}'));
  assert (select cash_left from public.day_closes where day = today - 5 and business_id = t.a()) is null;
  -- The note is cut to 500 characters, and nothing in it is a problem.
  perform t.dc_as('0c', t.a(), format('select public.save_day_close(%L, 0, 0, null, %L, %L)', today - 6, '{"cash": 1}', repeat('é', 600)));
  assert (select char_length(note) from public.day_closes where day = today - 6 and business_id = t.a()) = 500;
end $$;
rollback;

\echo '== C4 the drawer carries on: tomorrow starts with what was left; the latest day that said'
begin;
do $$
declare
  today date := t.dc_day();
  d jsonb;
begin
  perform t.as_service();
  update public.business_settings set timezone = 'Africa/Douala' where business_id = t.a();
  d := t.dc_as('0c', t.a(), format('select public.day_takings(%L)', today));
  assert d -> 'suggested_opening' = 'null'::jsonb and d -> 'suggested_opening_day' = 'null'::jsonb, 'the first count: nothing to carry';
  perform t.dc_as('0c', t.a(), format('select public.save_day_close(%L, 0, 0, 30000, %L)', today - 3, '{"cash": 35000}'));
  perform t.dc_as('0c', t.a(), format('select public.save_day_close(%L, 0, 0, 40000, %L)', today - 3, '{"cash": 41000}'));
  d := t.dc_as('0c', t.a(), format('select public.day_takings(%L)', today));
  assert (d ->> 'suggested_opening')::bigint = 40000, 'the recount''s: ' || (d ->> 'suggested_opening');
  assert (d ->> 'suggested_opening_day')::date = today - 3, 'and the day it was left on is said: ' || coalesce(d ->> 'suggested_opening_day', 'none');
  -- A day later that did not count the cash does not forget it; one that did, replaces it.
  perform t.dc_as('0c', t.a(), format('select public.save_day_close(%L, 40000, 0, null, %L)', today - 2, '{"mtn_momo": 5}'));
  assert ((t.dc_as('0c', t.a(), format('select public.day_takings(%L)', today))) ->> 'suggested_opening')::bigint = 40000;
  perform t.dc_as('0c', t.a(), format('select public.save_day_close(%L, 40000, 0, 12000, %L)', today - 1, '{"cash": 12000}'));
  assert ((t.dc_as('0c', t.a(), format('select public.day_takings(%L)', today))) ->> 'suggested_opening')::bigint = 12000;
  -- It is the drawer of the day before the one asked for: asking for an earlier day gives the one before that.
  assert ((t.dc_as('0c', t.a(), format('select public.day_takings(%L)', today - 2))) ->> 'suggested_opening')::bigint = 40000;
  assert (t.dc_as('0c', t.a(), format('select public.day_takings(%L)', today - 3))) -> 'suggested_opening' = 'null'::jsonb;
  -- Another business's drawer is not ours.
  assert (t.dc_as('0f', t.b(), format('select public.day_takings(%L)', (now() at time zone coalesce((select timezone from public.business_settings where business_id = t.b()), 'UTC'))::date))) -> 'suggested_opening' = 'null'::jsonb;
end $$;
rollback;

\echo '== C5 a count is kept as it was: nobody changes or deletes it; a business or a login going takes its counts or its name off, nothing else'
begin;
do $$
declare
  today date := t.dc_day();
  v_close uuid;
  v_c uuid := 'cc000000-0000-4000-8000-0000000000c1';
begin
  perform t.dc_as('0c', t.a(), format('select public.save_day_close(%L, 100, 0, null, %L)', today, '{"cash": 100}'));
  perform t.as_service();
  select id into v_close from public.day_closes where business_id = t.a() and day = today;
  assert t.hint_of(format('update public.day_closes set note = ''changed'' where id = %L', v_close)) like '42501:%', 'not changed (even by the server)';
  assert t.hint_of(format('update public.day_close_lines set counted = 1 where close_id = %L', v_close)) like '42501:%', 'nor a line';
  assert t.hint_of(format('delete from public.day_closes where id = %L', v_close)) like '42501:%', 'not deleted';
  assert t.hint_of(format('delete from public.day_close_lines where close_id = %L', v_close)) like '42501:%', 'nor a line';
  assert t.hint_of(format('update public.day_closes set counted_by = null where id = %L', v_close)) like '42501:%', 'not even the name';
  assert t.team('0c', t.a(), format('delete from public.day_closes where id = %L', v_close)) like '42501:%' and t.team('0c', t.a(), format('update public.day_closes set note = ''x'' where id = %L', v_close)) like '42501:%', 'nor the owner';
  assert t.team('0c', t.a(), format('insert into public.day_closes (business_id, day, version) values (%L, %L, 9)', t.a(), today)) like '42501:%', 'nor a count written by hand';
  assert (select count(*) from public.day_closes where id = v_close) = 1 and (select note is null from public.day_closes where id = v_close);
  -- Something else that runs inside a trigger (one level down too) is not the foreign keys' work: it is refused as well.
  insert into public.catalog_categories (id, business_id, name, kind) values ('ca000000-0000-4000-8000-0000000000d1', t.a(), 'Sneaky', 'service');
  create function t.dc_sneak() returns trigger language plpgsql as $f$ begin delete from public.day_closes where business_id = old.business_id; return old; end $f$;
  create function t.dc_sneak2() returns trigger language plpgsql as $f$ begin update public.day_closes set counted_by = null where business_id = old.business_id; return old; end $f$;
  create trigger t_dc_sneak before delete on public.catalog_categories for each row execute function t.dc_sneak();
  assert t.hint_of('delete from public.catalog_categories where id = ''ca000000-0000-4000-8000-0000000000d1''') like '42501:%', 'a delete from another trigger is refused';
  drop trigger t_dc_sneak on public.catalog_categories;
  create trigger t_dc_sneak2 before delete on public.catalog_categories for each row execute function t.dc_sneak2();
  assert t.hint_of('delete from public.catalog_categories where id = ''ca000000-0000-4000-8000-0000000000d1''') like '42501:%', 'so is taking a name off from another trigger';
  drop trigger t_dc_sneak2 on public.catalog_categories;
  create function t.dc_sneak3() returns trigger language plpgsql as $f$ begin delete from public.day_close_lines where business_id = old.business_id; return old; end $f$;
  create trigger t_dc_sneak3 before delete on public.catalog_categories for each row execute function t.dc_sneak3();
  assert t.hint_of('delete from public.catalog_categories where id = ''ca000000-0000-4000-8000-0000000000d1''') like '42501:%', 'nor are the lines of a count taken away from another trigger';
  drop trigger t_dc_sneak3 on public.catalog_categories;
  assert (select count(*) from public.day_closes where id = v_close) = 1 and (select counted_by from public.day_closes where id = v_close) is not null and (select count(*) from public.day_close_lines where close_id = v_close) >= 1;
  -- A login that goes (its foreign key sets the name to null): the count stays.
  insert into auth.users (id, email) values (t.u('0a'), 'leaver@test.example');
  insert into public.business_members (business_id, user_id, role) values (t.a(), t.u('0a'), 'manager');
  perform t.dc_as('0a', t.a(), format('select public.save_day_close(%L, 0, 0, null, %L)', today - 1, '{"cash": 5}'));
  assert (select counted_by from public.day_closes where day = today - 1 and business_id = t.a()) = t.u('0a');
  delete from auth.users where id = t.u('0a');
  assert (select counted_by is null from public.day_closes where day = today - 1 and business_id = t.a()) and exists (select 1 from public.day_close_lines l join public.day_closes c on c.id = l.close_id where c.day = today - 1 and c.business_id = t.a()), 'the count stays, without the name';
  -- A business that is deleted takes its counts with it.
  insert into public.businesses (id, name) values (v_c, 'Salon C');
  insert into public.day_closes (business_id, day, version) values (v_c, today, 1) returning id into v_close;
  insert into public.day_close_lines (close_id, business_id, method, takings, expected, counted) values (v_close, v_c, 'cash', 0, 0, 0);
  delete from public.businesses where id = v_c;
  assert not exists (select 1 from public.day_closes where business_id = v_c) and not exists (select 1 from public.day_close_lines where business_id = v_c), 'gone with the business';
end $$;
rollback;

\echo '== C6 the last days: takings of each, counted or not, how far out; newest first'
begin;
do $$
declare
  today date := t.dc_day();
  o jsonb;
begin
  perform t.dc_fixtures();
  perform t.dc_as('0c', t.a(), format('select public.save_day_close(%L, 0, 0, null, %L)', today, '{"cash": 55000, "mtn_momo": 45000, "orange_money": 7000}'));
  perform t.dc_as('0c', t.a(), format('select public.save_day_close(%L, 0, 0, null, %L)', today - 1, '{"cash": 20000}'));
  o := t.dc_as('0c', t.a(), 'select public.day_close_overview(4)');
  assert jsonb_array_length(o) = 4 and (o -> 0 ->> 'day') = today::text and (o -> 3 ->> 'day') = (today - 3)::text, 'four days, newest first: ' || o::text;
  -- Today: cash 55,500 + MTN 45,000 + Orange 7,000 + 3,000 with no way recorded = 110,500 over 14 payments; cash counted 55,000: 500 short.
  assert (o -> 0 ->> 'takings')::bigint = 110500 and (o -> 0 ->> 'payments')::int = 14 and (o -> 0 ->> 'version')::int = 1 and (o -> 0 ->> 'difference')::bigint = -500, o -> 0;
  -- Yesterday: 6,000 + 15,000 counted 20,000.
  assert (o -> 1 ->> 'takings')::bigint = 21000 and (o -> 1 ->> 'difference')::bigint = -1000 and (o -> 1 ->> 'counted_by') = t.u('0c')::text, o -> 1;
  -- A day with nothing: no count, no difference.
  assert (o -> 2 ->> 'takings')::bigint = 0 and o -> 2 -> 'version' = 'null'::jsonb and o -> 2 -> 'difference' = 'null'::jsonb, o -> 2;
  -- How each came out: today one way (cash) is 500 short, nothing was left uncounted, and nothing changed since.
  assert (o -> 0 ->> 'off')::int = 1 and (o -> 0 ->> 'not_counted')::int = 0 and (o -> 0 ->> 'changed')::boolean = false, o -> 0;
  assert (o -> 1 ->> 'off')::int = 1 and (o -> 1 ->> 'not_counted')::int = 0 and (o -> 1 ->> 'changed')::boolean = false, o -> 1;
  assert (o -> 2 ->> 'off')::int = 0 and (o -> 2 ->> 'not_counted')::int = 0 and (o -> 2 ->> 'changed')::boolean = false, 'a day with nothing and no count: nothing to say';
  -- A visit finished after the count: the takings are not what they were.
  perform t.dc_visit(t.ada(), 0, '19:00', 1500, 'cash');
  assert (t.dc_as('0c', t.a(), 'select public.day_close_overview(2)') -> 0 ->> 'changed')::boolean = true, 'changed since it was counted';
  -- Counting only Orange Money while cash and MTN took money: matches, but two ways were not counted (and it is not "matches").
  perform t.dc_as('0c', t.a(), format('select public.save_day_close(%L, 0, 0, null, %L)', today, '{"orange_money": 7000}'));
  o := t.dc_as('0c', t.a(), 'select public.day_close_overview(2)');
  assert (o -> 0 ->> 'version')::int = 2 and (o -> 0 ->> 'difference')::bigint = 0 and (o -> 0 ->> 'off')::int = 0 and (o -> 0 ->> 'not_counted')::int = 2 and (o -> 0 ->> 'changed')::boolean = false, o -> 0;
  -- Cash short and Mobile Money over (a payment split between them): two ways out, not a difference of nothing.
  perform t.dc_as('0c', t.a(), format('select public.save_day_close(%L, 0, 0, null, %L)', today, '{"cash": 52000, "mtn_momo": 50000, "orange_money": 7000}'));
  o := t.dc_as('0c', t.a(), 'select public.day_close_overview(2)');
  assert (o -> 0 ->> 'difference')::bigint = 0 and (o -> 0 ->> 'off')::int = 2, 'the differences cancel each other out in a sum; the count says two ways are out: ' || (o -> 0)::text;
  -- Recounted: the latest is shown.
  perform t.dc_as('0c', t.a(), format('select public.save_day_close(%L, 0, 0, null, %L)', today - 1, '{"cash": 21000}'));
  assert ((t.dc_as('0c', t.a(), 'select public.day_close_overview(2)')) -> 1 ->> 'version')::int = 2 and ((t.dc_as('0c', t.a(), 'select public.day_close_overview(2)')) -> 1 ->> 'difference')::bigint = 0;
  -- Another business's overview is its own.
  assert (t.dc_as('0f', t.b(), 'select public.day_close_overview(2)')) -> 0 -> 'version' = 'null'::jsonb;
  assert ((t.dc_as('0f', t.b(), 'select public.day_close_overview(2)')) -> 0 ->> 'takings')::bigint
       = coalesce((select sum(v.amount_paid) from public.visits v where v.business_id = t.b() and v.status = 'completed'
                    and (v.completed_at at time zone coalesce((select timezone from public.business_settings where business_id = t.b()), 'UTC'))::date = (now() at time zone coalesce((select timezone from public.business_settings where business_id = t.b()), 'UTC'))::date), 0), 'B''s takings are B''s, whatever A took';
end $$;
rollback;

\echo '== C7 who reads the tables: owners and managers of the business, nobody else'
begin;
do $$
declare
  today date := t.dc_day();
  n integer;
begin
  perform t.as_service();
  insert into auth.users (id, email) values (t.u('0a'), 'manager@test.example');
  insert into public.business_members (business_id, user_id, role) values (t.a(), t.u('0a'), 'manager');
  perform t.dc_as('0c', t.a(), format('select public.save_day_close(%L, 0, 0, null, %L)', today, '{"cash": 5}'));
  perform t.dc_as('0f', t.b(), format('select public.save_day_close(%L, 0, 0, null, %L)', (now() at time zone coalesce((select timezone from public.business_settings where business_id = t.b()), 'UTC'))::date, '{"cash": 7}'));
  set local role authenticated;
  perform t.as_user('0c', t.a());
  select count(*) into n from public.day_closes; assert n = 1, 'the owner reads A''s: ' || n;
  select count(*) into n from public.day_close_lines; assert n >= 1, 'and its lines';
  perform t.as_user('0a', t.a());
  select count(*) into n from public.day_closes; assert n = 1, 'the manager too';
  perform t.as_user('0b', t.a());
  select count(*) into n from public.day_closes; assert n = 0, 'staff see none';
  select count(*) into n from public.day_close_lines; assert n = 0;
  perform t.as_user('0f', t.b());
  select count(*) into n from public.day_closes; assert n = 1, 'the other business reads its own only';
  select count(*) into n from public.day_closes where business_id = t.a(); assert n = 0;
  reset role;
end $$;
rollback;

\echo 'all passed'
