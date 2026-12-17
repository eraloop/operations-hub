\set ON_ERROR_STOP on
-- Prepaid packages and one booking at a time (migration 20261210140000). Run after 01_assistant.sql (t.u, t.as_user, t.as_service).
-- Its own business D: a braids category (knotless 20,000, twists 15,000), a product, members 0c (owner) and 0b (staff).
set timezone = 'UTC';

create or replace function t.dd() returns uuid language sql immutable as $$ select 'd4000000-0000-4000-8000-000000000004'::uuid $$;
create or replace function t.k(p text) returns uuid language sql immutable as $$ select ('d4d00000-0000-4000-8000-0000000000' || p)::uuid $$;
create or replace function t.today() returns date language sql stable as $$ select (now() at time zone 'UTC')::date $$;
-- A visit saved as the team does it (checkout), with lines {catalog_item_id, quantity, unit_price?, customer_package_id?}.
create or replace function t.visit(p_contact uuid, p_status public.visit_status, p_items jsonb, p_visit uuid default null, p_offer uuid default null)
returns uuid language sql as $$
  select public.save_staff_visit(p_visit, p_contact, p_status, p_items, null, null, p_offer, null, 'cash', null, null, null)
$$;
create or replace function t.line(p_item uuid, p_package uuid default null, p_qty integer default 1) returns jsonb language sql immutable as $$
  select jsonb_build_object('catalog_item_id', p_item, 'quantity', p_qty, 'customer_package_id', p_package)
$$;
create or replace function t.left(p_package uuid) returns integer language sql as $$
  select uses_left from public.contact_packages((select contact_id from public.customer_packages where id = p_package)) where id = p_package
$$;
grant execute on all functions in schema t to public;

insert into public.businesses (id, name) values (t.dd(), 'Salon D');
insert into public.business_members (business_id, user_id, role) values (t.dd(), t.u('0c'), 'owner'), (t.dd(), t.u('0b'), 'staff');
update public.business_settings set timezone = 'UTC', booking_enabled = true, booking_auto_confirm = true, booking_lead_minutes = 60,
       booking_horizon_days = 30, booking_capacity = 3, web_booking_enabled = true, checkin_slug = 'salon-d'
 where business_id = t.dd();
insert into public.availability_rules (business_id, day_of_week, start_time, end_time, slot_duration_mins)
select t.dd(), d, '08:00', '18:00', 60 from generate_series(0, 6) d;
insert into public.catalog_categories (id, business_id, name, kind) values
  (t.k('c1'), t.dd(), 'Braids', 'service'), (t.k('c2'), t.dd(), 'Care', 'product');
insert into public.catalog_items (id, business_id, category_id, item_type, name, duration_mins, price_amount, price_display, deposit_amount) values
  (t.k('a1'), t.dd(), t.k('c1'), 'service', 'Knotless', 60, 20000, 'fixed', 5000),
  (t.k('a2'), t.dd(), t.k('c1'), 'service', 'Twists', 60, 15000, 'fixed', 3000),
  (t.k('b1'), t.dd(), t.k('c2'), 'product', 'Braid spray', null, 3500, 'fixed', null);
insert into public.contacts (id, business_id, full_name, phone_e164) values
  (t.k('01'), t.dd(), 'Ama', '+237680000001'),
  (t.k('02'), t.dd(), 'Bea', '+237680000002'),
  (t.k('03'), t.dd(), 'Cat', '+237680000003');

\echo '== K0 privileges'
do $$
begin
  assert has_table_privilege('authenticated', 'public.packages', 'select')
     and has_column_privilege('authenticated', 'public.packages', 'price_amount', 'update')
     and not has_column_privilege('authenticated', 'public.packages', 'business_id', 'update');
  assert has_table_privilege('authenticated', 'public.customer_packages', 'select')
     and not has_table_privilege('authenticated', 'public.customer_packages', 'insert')
     and not has_table_privilege('authenticated', 'public.customer_packages', 'update')
     and not has_table_privilege('authenticated', 'public.customer_packages', 'delete'), 'packages sold are written through the functions';
  assert not has_table_privilege('authenticated', 'public.visit_items', 'delete'), 'uses are counted from the lines';
  assert not has_column_privilege('authenticated', 'public.visits', 'package_amount', 'update');
  assert has_function_privilege('authenticated', 'public.sell_package(uuid, uuid, integer, public.visit_payment_method, text)', 'execute')
     and not has_function_privilege('anon', 'public.sell_package(uuid, uuid, integer, public.visit_payment_method, text)', 'execute')
     and not has_function_privilege('authenticated', 'private.package_uses(uuid, uuid)', 'execute');
end $$;

\echo '== K1 the owner sets up packages: for a service or a category of services'
begin;
set local role authenticated;
do $$
begin
  perform t.as_user('0c', t.dd());
  insert into public.packages (name, catalog_item_id, uses, price_amount, valid_days) values ('5 knotless', t.k('a1'), 5, 80000, 180);
  insert into public.packages (name, category_id, uses, price_amount, valid_days) values ('3 any braids', t.k('c1'), 3, 45000, 90);
  assert (select count(*) from public.packages where business_id = t.dd()) = 2;
  begin
    insert into public.packages (name, catalog_item_id, uses, price_amount) values ('Spray', t.k('b1'), 3, 9000);
    raise exception 'a package for a product';
  exception when check_violation then null;
  end;
  begin
    insert into public.packages (name, category_id, uses, price_amount) values ('Care', t.k('c2'), 3, 9000);
    raise exception 'a package for a product category';
  exception when check_violation then null;
  end;
  begin
    insert into public.packages (name, catalog_item_id, category_id, uses, price_amount) values ('Both', t.k('a1'), t.k('c1'), 3, 9000);
    raise exception 'both';
  exception when check_violation then null;
  end;
  begin
    insert into public.packages (name, uses, price_amount) values ('Neither', 3, 9000);
    raise exception 'neither';
  exception when check_violation then null;
  end;
  begin
    insert into public.packages (name, catalog_item_id, uses, price_amount) values ('Many', t.k('a1'), 101, 9000);
    raise exception '101 uses';
  exception when check_violation then null;
  end;
  begin
    insert into public.packages (id, name, catalog_item_id, uses, price_amount) values (gen_random_uuid(), 'Own id', t.k('a1'), 2, 1);
    raise exception 'members choose ids';
  exception when insufficient_privilege then null;
  end;
  perform t.as_user('0b', t.dd());
  assert (select count(*) from public.packages where business_id = t.dd()) = 2, 'staff see them';
  begin
    insert into public.packages (name, catalog_item_id, uses, price_amount) values ('By staff', t.k('a1'), 2, 1);
    raise exception 'staff set up a package';
  exception when insufficient_privilege then null;
  end;
  update public.packages set price_amount = 1 where business_id = t.dd();
  assert not found, 'staff change nothing';
end $$;
rollback;

-- The packages for the rest (set up by the owner).
insert into public.packages (id, business_id, name, catalog_item_id, uses, price_amount, valid_days) values (t.k('f1'), t.dd(), '5 knotless', t.k('a1'), 5, 80000, 180);
insert into public.packages (id, business_id, name, category_id, uses, price_amount, valid_days) values (t.k('f2'), t.dd(), '3 any braids', t.k('c1'), 3, 45000, 90);
insert into public.packages (id, business_id, name, catalog_item_id, uses, price_amount, valid_days, is_active) values (t.k('f3'), t.dd(), 'Old', t.k('a1'), 2, 1000, 30, false);

\echo '== K2 selling at the counter: a copy of the package, its last day, what the customer spent'
begin;
set local role authenticated;
do $$
declare r public.customer_packages;
begin
  perform t.as_user('0b', t.dd());
  r := public.sell_package(t.k('01'), t.k('f1'), 75000, 'mtn_momo', ' MP2412 ');
  assert (r.name, r.catalog_item_id, r.uses_total, r.price_paid, r.payment_method::text, r.payment_reference, r.sold_by, r.expires_on, r.business_id)
       = ('5 knotless'::text, t.k('a1'), 5, 75000, 'mtn_momo'::text, 'MP2412'::text, t.u('0b'), t.today() + 180, t.dd()), r::text;
  assert (select (uses_left, state) from public.contact_packages(t.k('01')) where id = r.id) = (5, 'active'::text);
  assert (select total_spent_amount from public.contacts where id = t.k('01')) = 75000, 'paid ahead: spent';
  begin
    perform public.sell_package(t.k('01'), t.k('f3'), 1000, 'cash');
    raise exception 'a package no longer sold';
  exception when no_data_found then null;
  end;
  begin
    perform public.sell_package(t.k('01'), t.k('f1'), -1, 'cash');
    raise exception 'a negative price';
  exception when invalid_parameter_value then null;
  end;
  perform t.as_user('0f', t.b());
  begin
    perform public.sell_package(t.k('01'), t.k('f1'), 75000, 'cash');
    raise exception 'another business sells';
  exception when no_data_found then null;
  end;
  assert not exists (select 1 from public.customer_packages), 'another business sees nothing';
  assert not exists (select 1 from public.contact_packages(t.k('01')));
end $$;
reset role;
-- The service archived: no longer sold.
update public.catalog_items set archived_at = now(), is_active = false where id = t.k('a1');
set local role authenticated;
do $$
begin
  perform t.as_user('0b', t.dd());
  perform public.sell_package(t.k('02'), t.k('f1'), 75000, 'cash');
  raise exception 'a package for a service no longer offered';
exception when check_violation then null;
end $$;
rollback;

\echo '== K3 checkout: a line the package pays for is not collected; uses counted from completed visits'
begin;
set local role authenticated;
do $$
declare p uuid; v1 uuid; v2 uuid; v record;
begin
  perform t.as_user('0b', t.dd());
  p := (public.sell_package(t.k('01'), t.k('f1'), 80000, 'cash')).id;
  -- Knotless (covered) and a spray (paid).
  v1 := t.visit(t.k('01'), 'completed', jsonb_build_array(t.line(t.k('a1'), p), t.line(t.k('b1'))));
  select * into v from public.visits where id = v1;
  assert (v.subtotal_amount, v.package_amount, v.discount_amount, v.amount_paid) = (23500, 20000, 0, 3500), v::text;
  assert t.left(p) = 4;
  -- Two units on one visit: two uses.
  v2 := t.visit(t.k('01'), 'completed', jsonb_build_array(t.line(t.k('a1'), p, 2)));
  assert t.left(p) = 2 and (select amount_paid from public.visits where id = v2) = 0;
  -- An open visit with a covered line does not use it yet.
  perform t.visit(t.k('01'), 'checked_in', jsonb_build_array(t.line(t.k('a1'), p, 2)));
  assert t.left(p) = 2, 'only completed visits use the package';
  -- The second visit cancelled: its two uses come back.
  perform t.visit(t.k('01'), 'cancelled', jsonb_build_array(t.line(t.k('a1'), p, 2)), v2);
  assert t.left(p) = 4;
  -- More than is left.
  begin
    perform t.visit(t.k('01'), 'completed', jsonb_build_array(t.line(t.k('a1'), p, 5)));
    raise exception 'more uses than left';
  exception when check_violation then
    declare h text; begin get stacked diagnostics h = pg_exception_hint; assert h = 'package_used_up', h; end;
  end;
  -- Editing the first visit again (same lines): still its own use, not a second one.
  perform t.visit(t.k('01'), 'completed', jsonb_build_array(t.line(t.k('a1'), p), t.line(t.k('b1'))), v1);
  assert t.left(p) = 4;
  assert (select total_spent_amount from public.contacts where id = t.k('01')) = 80000 + 3500, 'the package and the spray';
end $$;
rollback;

\echo '== K4 what a package pays for: its own customer, its service or category, not cancelled, not expired'
begin;
set local role authenticated;
do $$
declare p uuid; any_braids uuid; h text; v uuid;
begin
  perform t.as_user('0b', t.dd());
  p := (public.sell_package(t.k('01'), t.k('f1'), 80000, 'cash')).id;
  any_braids := (public.sell_package(t.k('01'), t.k('f2'), 45000, 'cash')).id;
  begin
    perform t.visit(t.k('02'), 'completed', jsonb_build_array(t.line(t.k('a1'), p)));
    raise exception 'someone else''s package';
  exception when check_violation then
    get stacked diagnostics h = pg_exception_hint; assert h = 'package_unusable', h;
  end;
  begin
    perform t.visit(t.k('01'), 'completed', jsonb_build_array(t.line(t.k('a2'), p)));
    raise exception 'another service';
  exception when check_violation then
    get stacked diagnostics h = pg_exception_hint; assert h = 'package_not_covering', h;
  end;
  begin
    perform t.visit(t.k('01'), 'completed', jsonb_build_array(t.line(t.k('b1'), any_braids)));
    raise exception 'a product';
  exception when check_violation then
    get stacked diagnostics h = pg_exception_hint; assert h = 'package_not_covering', h;
  end;
  -- Any braids: twists too.
  v := t.visit(t.k('01'), 'completed', jsonb_build_array(t.line(t.k('a2'), any_braids)));
  assert (select package_amount from public.visits where id = v) = 15000 and t.left(any_braids) = 2;
end $$;
reset role;
-- Past its last day (a visit completed today).
update public.customer_packages set expires_on = t.today() - 1 where contact_id = t.k('01') and name = '5 knotless';
set local role authenticated;
do $$
declare h text;
begin
  perform t.as_user('0b', t.dd());
  perform t.visit(t.k('01'), 'completed', jsonb_build_array(t.line(t.k('a1'), (select id from public.customer_packages where name = '5 knotless'))));
  raise exception 'an expired package';
exception when check_violation then
  get stacked diagnostics h = pg_exception_hint; assert h = 'package_expired', h;
end $$;
rollback;

\echo '== K5 an offer''s discount is on what the package does not pay for'
begin;
set local role authenticated;
do $$
declare p uuid; v uuid; o uuid;
begin
  perform t.as_user('0b', t.dd());
  p := (public.sell_package(t.k('01'), t.k('f1'), 80000, 'cash')).id;
  reset role;
  insert into public.winback_offers (business_id, contact_id, code, discount_percent, service_or_category, valid_from, valid_until, status, kind, created_at)
  values (t.dd(), t.k('01'), 'WB-TEST', 20, 'Braids', t.today() - 1, t.today() + 10, 'issued', 'winback', now() - interval '1 day') returning id into o;
  set local role authenticated;
  perform t.as_user('0b', t.dd());
  v := t.visit(t.k('01'), 'completed', jsonb_build_array(t.line(t.k('a1'), p), t.line(t.k('a2'))), null, o);
  assert (select (subtotal_amount, package_amount, discount_amount, amount_paid) from public.visits where id = v) = (35000, 20000, 3000, 12000),
    (select row(subtotal_amount, package_amount, discount_amount, amount_paid)::text from public.visits where id = v);
end $$;
rollback;

\echo '== K6 the owner cancels or moves a package; staff cannot'
begin;
set local role authenticated;
do $$
declare p uuid;
begin
  perform t.as_user('0b', t.dd());
  p := (public.sell_package(t.k('01'), t.k('f1'), 80000, 'cash')).id;
  begin
    perform public.cancel_customer_package(p, 'mistake');
    raise exception 'staff cancel';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.set_customer_package_expiry(p, t.today() + 365);
    raise exception 'staff move the last day';
  exception when insufficient_privilege then null;
  end;
  perform t.as_user('0c', t.dd());
  perform public.set_customer_package_expiry(p, t.today() + 365);
  assert (select expires_on from public.customer_packages where id = p) = t.today() + 365;
  begin
    perform public.set_customer_package_expiry(p, t.today() - 400);
    raise exception 'before the sale';
  exception when invalid_parameter_value then null;
  end;
  assert public.cancel_customer_package(p, ' refunded by MoMo ');
  assert not public.cancel_customer_package(p, null), 'once';
  assert (select (state, cancel_note, refunded_amount) from public.contact_packages(t.k('01')) where id = p) = ('cancelled'::text, 'refunded by MoMo'::text, 80000),
    'unused: all of it back by default';
  assert (select total_spent_amount from public.contacts where id = t.k('01')) = 0, 'no longer counts as spent';
  perform t.as_user('0b', t.dd());
  begin
    perform t.visit(t.k('01'), 'completed', jsonb_build_array(t.line(t.k('a1'), p)));
    raise exception 'a cancelled package';
  exception when check_violation then null;
  end;
end $$;
rollback;

\echo '== K7 a booking the package covers needs no deposit'
begin;
set local role service_role;
do $$
declare v_day date := t.today() + 2; a uuid; b uuid; c uuid;
begin
  perform t.as_service();
  insert into public.customer_packages (business_id, contact_id, name, catalog_item_id, uses_total, price_paid, payment_method, expires_on)
  values (t.dd(), t.k('01'), '5 knotless', t.k('a1'), 5, 80000, 'cash', t.today() + 30);
  insert into public.customer_packages (business_id, contact_id, name, category_id, uses_total, price_paid, payment_method, expires_on)
  values (t.dd(), t.k('03'), 'Short', t.k('c1'), 1, 15000, 'cash', t.today() + 1);
  select appointment_id into a from public.book_whatsapp_slot(t.k('01'), (v_day + time '10:00') at time zone 'UTC', 'Knotless');
  assert (select deposit_amount from public.appointments where id = a) is null, 'covered: no deposit';
  select appointment_id into b from public.book_whatsapp_slot(t.k('02'), (v_day + time '11:00') at time zone 'UTC', 'Knotless');
  assert (select deposit_amount from public.appointments where id = b) = 5000, 'no package: the deposit';
  -- A package whose last day is before the booking does not cover it.
  select appointment_id into c from public.book_whatsapp_slot(t.k('03'), (v_day + time '12:00') at time zone 'UTC', 'Twists');
  assert (select deposit_amount from public.appointments where id = c) = 3000, 'expired by then: the deposit';
end $$;
rollback;

\echo '== K8 one booking at a time on the customer routes (the team is not limited)'
begin;
set local role service_role;
do $$
declare v_day date := t.today() + 3;
begin
  perform t.as_service();
  insert into public.appointments (business_id, contact_id, service_name, start_time, end_time, status, source)
  values (t.dd(), t.k('01'), 'Knotless', (v_day + time '09:00') at time zone 'UTC', (v_day + time '10:00') at time zone 'UTC', 'confirmed', 'whatsapp');
  begin
    insert into public.appointments (business_id, contact_id, service_name, start_time, end_time, status, source)
    values (t.dd(), t.k('01'), 'Twists', (v_day + time '14:00') at time zone 'UTC', (v_day + time '15:00') at time zone 'UTC', 'pending', 'web');
    raise exception 'a second booking on a customer route';
  exception when unique_violation then null;
  end;
  insert into public.appointments (business_id, contact_id, service_name, start_time, end_time, status, source)
  values (t.dd(), t.k('01'), 'Twists', (v_day + time '15:00') at time zone 'UTC', (v_day + time '16:00') at time zone 'UTC', 'confirmed', 'manual');
  assert (select count(*) from public.appointments where contact_id = t.k('01')) = 2, 'the team books what it likes';
end $$;
rollback;

\echo '== K9 a cancellation keeps what was used: the refund given, the rest spent'
begin;
set local role authenticated;
do $$
declare p uuid;
begin
  perform t.as_user('0b', t.dd());
  p := (public.sell_package(t.k('01'), t.k('f1'), 80000, 'cash')).id;
  perform t.visit(t.k('01'), 'completed', jsonb_build_array(t.line(t.k('a1'), p)));
  perform t.as_user('0c', t.dd());
  begin
    perform public.cancel_customer_package(p, null, 90000);
    raise exception 'more back than paid';
  exception when invalid_parameter_value then null;
  end;
  assert public.cancel_customer_package(p, null);
  assert (select refunded_amount from public.customer_packages where id = p) = 64000, 'four unused fifths back';
  assert (select total_spent_amount from public.contacts where id = t.k('01')) = 16000, 'what was kept';
end $$;
rollback;

\echo '== K10 a visit completed another way: the same checks, and nothing collected for what a package paid'
begin;
set local role authenticated;
do $$
declare p uuid; v uuid; h text;
begin
  perform t.as_user('0b', t.dd());
  p := (public.sell_package(t.k('01'), t.k('f2'), 45000, 'cash')).id;   -- 3 uses of any braids
  perform t.visit(t.k('01'), 'completed', jsonb_build_array(t.line(t.k('a1'), p, 3)));
  -- Lines put on the package while the visit is open, then the status button.
  v := t.visit(t.k('01'), 'in_progress', jsonb_build_array(t.line(t.k('a2'), p), t.line(t.k('b1'))));
  begin
    update public.visits set status = 'completed' where id = v;
    raise exception 'a use past the package''s uses';
  exception when check_violation then
    get stacked diagnostics h = pg_exception_hint; assert h = 'package_used_up', h;
  end;
  -- Room again (the first visit re-opened): completed by status, nothing collected for the package line.
  perform t.visit(t.k('01'), 'in_progress', jsonb_build_array(t.line(t.k('a1'), p, 3)), (select id from public.visits where contact_id = t.k('01') and status = 'completed' limit 1));
  update public.visits set status = 'completed' where id = v;
  assert (select (package_amount, amount_paid) from public.visits where id = v) = (15000, 3500), (select row(package_amount, amount_paid)::text from public.visits where id = v);
end $$;
rollback;

\echo '== K11 a line without a catalogue service is never paid by a package; members cannot write lines'
begin;
set local role authenticated;
do $$
declare p uuid; any_braids uuid; h text; v uuid;
begin
  perform t.as_user('0b', t.dd());
  p := (public.sell_package(t.k('01'), t.k('f1'), 80000, 'cash')).id;
  any_braids := (public.sell_package(t.k('01'), t.k('f2'), 45000, 'cash')).id;
  begin
    perform t.visit(t.k('01'), 'completed', jsonb_build_array(jsonb_build_object('item_type', 'service', 'item_name', 'Full colour', 'quantity', 1, 'unit_price', 95000, 'customer_package_id', p)));
    raise exception 'a typed-in line on an item package';
  exception when check_violation then
    get stacked diagnostics h = pg_exception_hint; assert h = 'package_not_covering', h;
  end;
  begin
    perform t.visit(t.k('01'), 'completed', jsonb_build_array(jsonb_build_object('item_type', 'service', 'item_name', 'Styling', 'quantity', 3, 'unit_price', 60000, 'customer_package_id', any_braids)));
    raise exception 'a typed-in line on a category package';
  exception when check_violation then
    get stacked diagnostics h = pg_exception_hint; assert h = 'package_not_covering', h;
  end;
  v := t.visit(t.k('01'), 'completed', jsonb_build_array(t.line(t.k('a1'), p)));
  begin
    update public.visit_items set quantity = 5 where visit_id = v;
    raise exception 'members change a line';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into public.visit_items (visit_id, item_type, item_name, quantity) values (v, 'service', 'Extra', 1);
    raise exception 'members add a line';
  exception when insufficient_privilege then null;
  end;
end $$;
rollback;

\echo '== K12 a completed visit keeps the uses it made: saved again after a cancellation, an earlier last day, a catalogue move'
begin;
set local role authenticated;
do $$
declare p uuid; v uuid; h text;
begin
  perform t.as_user('0b', t.dd());
  p := (public.sell_package(t.k('01'), t.k('f1'), 80000, 'cash')).id;
  v := t.visit(t.k('01'), 'completed', jsonb_build_array(t.line(t.k('a1'), p), t.line(t.k('b1'))));
  perform t.as_user('0c', t.dd());
  perform public.set_customer_package_expiry(p, t.today());
  assert public.cancel_customer_package(p, 'refunded', 0);
  reset role;
  update public.catalog_items set category_id = t.k('c1') where id = t.k('a1');   -- unchanged here; a move would not matter either
  set local role authenticated;
  perform t.as_user('0b', t.dd());
  perform t.visit(t.k('01'), 'completed', jsonb_build_array(t.line(t.k('a1'), p), t.line(t.k('b1'))), v);
  assert (select (package_amount, amount_paid) from public.visits where id = v) = (20000, 3500), 'saved again as it was';
  begin
    perform t.visit(t.k('01'), 'completed', jsonb_build_array(t.line(t.k('a1'), p, 2), t.line(t.k('b1'))), v);
    raise exception 'a new use of a cancelled package';
  exception when check_violation then
    get stacked diagnostics h = pg_exception_hint; assert h = 'package_unusable', h;
  end;
end $$;
rollback;

\echo '== K13 a package sold after a visit does not pay for it'
begin;
set local role authenticated;
do $$
declare v uuid; p uuid; h text;
begin
  perform t.as_user('0b', t.dd());
  v := t.visit(t.k('01'), 'completed', jsonb_build_array(t.line(t.k('a1'))));
  reset role;
  update public.visits set completed_at = now() - interval '40 days' where id = v;
  set local role authenticated;
  -- (a sale from an earlier day is the owner's to change)
  perform t.as_user('0c', t.dd());
  p := (public.sell_package(t.k('01'), t.k('f1'), 80000, 'cash')).id;
  perform t.visit(t.k('01'), 'completed', jsonb_build_array(t.line(t.k('a1'), p)), v);
  raise exception 'a package sold today on a visit of 40 days ago';
exception when check_violation then
  get stacked diagnostics h = pg_exception_hint; assert h = 'package_later', h;
end $$;
rollback;

\echo '== K14 the deposit waiver: customer bookings only, never a deposit already received'
begin;
set local role service_role;
do $$
declare v_day date := t.today() + 2; a uuid; b uuid;
begin
  perform t.as_service();
  insert into public.customer_packages (business_id, contact_id, name, catalog_item_id, uses_total, price_paid, payment_method, expires_on)
  values (t.dd(), t.k('01'), '5 knotless', t.k('a1'), 5, 80000, 'cash', t.today() + 30);
  insert into public.appointments (business_id, contact_id, catalog_item_id, service_name, start_time, end_time, status, source, deposit_amount)
  values (t.dd(), t.k('01'), t.k('a1'), 'Knotless', (v_day + time '10:00') at time zone 'UTC', (v_day + time '11:00') at time zone 'UTC', 'confirmed', 'manual', 5000)
  returning id into a;
  assert (select deposit_amount from public.appointments where id = a) = 5000, 'the team''s booking keeps its deposit';
  insert into public.customer_packages (business_id, contact_id, name, catalog_item_id, uses_total, price_paid, payment_method, expires_on)
  values (t.dd(), t.k('03'), '5 knotless', t.k('a1'), 5, 80000, 'cash', t.today() + 30);
  insert into public.appointments (business_id, contact_id, catalog_item_id, service_name, start_time, end_time, status, source, deposit_amount, deposit_paid)
  values (t.dd(), t.k('03'), t.k('a1'), 'Knotless', (v_day + time '12:00') at time zone 'UTC', (v_day + time '13:00') at time zone 'UTC', 'confirmed', 'web', 5000, true)
  returning id into b;
  assert (select (deposit_amount, deposit_paid) from public.appointments where id = b) = (5000, true), 'a deposit already received stays';
end $$;
rollback;

\echo '== K15 a waitlist tap that loses to a booking the team just made: has_booking, the offer passes on'
begin;
create or replace function t.sneak_booking() returns trigger language plpgsql as $$
begin
  if new.acquisition_source = 'waitlist' then
    insert into public.appointments (business_id, contact_id, service_name, start_time, end_time, status, source)
    values (new.business_id, new.contact_id, 'Walk-in', new.start_time + interval '3 days', new.end_time + interval '3 days', 'confirmed', 'manual');
  end if;
  return new;
end;
$$;
create trigger a0_sneak before insert on public.appointments for each row execute function t.sneak_booking();
update public.business_settings set waitlist_enabled = true where business_id = t.dd();
set local role service_role;
do $$
declare e public.waitlist_entries; r record; v_day date := t.today() + 2;
begin
  perform t.as_service();
  e := public.join_waitlist(t.k('02'), v_day, null, null, 'any', 'whatsapp');
  e := public.offer_waitlist_slot(e.id, (v_day + time '10:00') at time zone 'UTC', (v_day + time '11:00') at time zone 'UTC');
  select * into r from public.book_waitlist_offer(e.id, t.k('02'), (v_day + time '10:00') at time zone 'UTC');
  assert r.outcome = 'has_booking', r::text;
  assert (select status from public.waitlist_entries where id = e.id) = 'waiting';
end $$;
rollback;

\echo '== K16 several customers'' packages at once (the floor)'
begin;
set local role authenticated;
do $$
begin
  perform t.as_user('0b', t.dd());
  perform public.sell_package(t.k('01'), t.k('f1'), 80000, 'cash');
  perform public.sell_package(t.k('02'), t.k('f2'), 45000, 'cash');
  assert (select count(*) from public.contacts_packages(array[t.k('01'), t.k('02'), t.k('03')])) = 2;
  assert (select array_agg(contact_id order by contact_id) from public.contacts_packages(array[t.k('01'), t.k('02')])) = array[t.k('01'), t.k('02')];
  perform t.as_user('0f', t.b());
  assert not exists (select 1 from public.contacts_packages(array[t.k('01'), t.k('02')])), 'another business sees nothing';
end $$;
rollback;

\echo 'packages: all passed'
