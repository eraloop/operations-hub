\set ON_ERROR_STOP on
-- Stock by unit (migration 20261210160000). Run after 09_aftercare.sql (t.u, t.as_user, t.as_service, t.visit, t.line, t.hint_of).
-- Its own business L (Africa/Douala): laptops tracked by unit (EliteBook 180,000 with 90 days of warranty, ThinkPad),
-- a laptop bag counted the usual way, a repair service; owner 0c and staff 0b; B's owner is 0f.
set timezone = 'UTC';

create or replace function t.ll() returns uuid language sql immutable as $$ select 'c7000000-0000-4000-8000-000000000007'::uuid $$;
create or replace function t.l(p text) returns uuid language sql immutable as $$ select ('c7c00000-0000-4000-8000-0000000000' || p)::uuid $$;
create or replace function t.lday() returns date language sql stable as $$ select (now() at time zone 'Africa/Douala')::date $$;
-- A unit line (one unit, optionally at a price).
create or replace function t.uline(p_item uuid, p_unit uuid, p_price integer default null) returns jsonb language sql immutable as $$
  select jsonb_build_object('catalog_item_id', p_item, 'product_unit_id', p_unit, 'quantity', 1, 'unit_price', p_price)
$$;
create or replace function t.stock(p_item uuid) returns integer language sql stable as $$ select stock_quantity from public.catalog_items where id = p_item $$;
grant execute on all functions in schema t to public;

insert into public.businesses (id, name) values (t.ll(), 'Laptops L');
insert into public.business_members (business_id, user_id, role) values (t.ll(), t.u('0c'), 'owner'), (t.ll(), t.u('0b'), 'staff');
update public.business_settings set timezone = 'Africa/Douala', customer_language = 'en', business_name = 'Laptops L' where business_id = t.ll();
insert into public.catalog_categories (id, business_id, name, kind) values
  (t.l('c1'), t.ll(), 'Laptops', 'product'), (t.l('c2'), t.ll(), 'Repairs', 'service');
insert into public.catalog_items (id, business_id, category_id, item_type, name, price_amount, price_display, tracked_by_unit, warranty_days, stock_quantity, duration_mins) values
  (t.l('a1'), t.ll(), t.l('c1'), 'product', 'HP EliteBook 840 G5', 180000, 'fixed', true, 90, null, null),
  (t.l('a2'), t.ll(), t.l('c1'), 'product', 'Lenovo ThinkPad T480', 150000, 'from', true, null, null, null),
  (t.l('a3'), t.ll(), t.l('c1'), 'product', 'Laptop bag', 8000, 'fixed', false, null, 10, null),
  (t.l('a4'), t.ll(), t.l('c2'), 'service', 'Diagnosis', 5000, 'fixed', false, null, null, 30);
insert into public.contacts (id, business_id, full_name, phone_e164) values
  (t.l('01'), t.ll(), 'Kofi', '+237670000101'),
  (t.l('02'), t.ll(), 'Lina', '+237670000102');

\echo '== U0 privileges; a product tracked by unit starts with none in stock'
do $$
begin
  assert has_table_privilege('authenticated', 'public.product_units', 'select')
     and has_table_privilege('authenticated', 'public.product_units', 'delete')
     and has_column_privilege('authenticated', 'public.product_units', 'serial', 'insert')
     and has_column_privilege('authenticated', 'public.product_units', 'withdrawn', 'update')
     and not has_column_privilege('authenticated', 'public.product_units', 'business_id', 'insert')
     and not has_column_privilege('authenticated', 'public.product_units', 'sold_at', 'update')
     and not has_column_privilege('authenticated', 'public.product_units', 'sold_visit_id', 'insert')
     and not has_column_privilege('authenticated', 'public.product_units', 'created_by', 'insert');
  assert not has_table_privilege('anon', 'public.product_units', 'select');
  assert not has_function_privilege('authenticated', 'private.sync_visit_units()', 'execute')
     and not has_function_privilege('authenticated', 'private.units_for_sale(uuid)', 'execute');
  assert (select stock_quantity = 0 and not in_stock from public.catalog_items where id = t.l('a1')), 'tracked by unit: none yet';
  assert (select stock_quantity = 10 and in_stock from public.catalog_items where id = t.l('a3')), 'the bag is counted as before';
  begin
    update public.catalog_items set tracked_by_unit = true where id = t.l('a4');
    raise exception 'a service tracked by unit';
  exception when check_violation then null;
  end;
end $$;

\echo '== U1 the team adds units; the stock count follows; serials are unique; staff cannot sell or delete'
begin;
set local role authenticated;
do $$
declare v uuid;
begin
  perform t.as_user('0b', t.ll());
  insert into public.product_units (catalog_item_id, serial, grade, battery_health, specs, price_amount)
  values (t.l('a1'), ' 5CG1234XYZ ', 'a', 92, ' i7-8650U   16 GB  512 GB SSD ', 185000) returning id into v;
  assert (select serial = '5CG1234XYZ' and specs = 'i7-8650U 16 GB 512 GB SSD' and status = 'available' and created_by = t.u('0b')
            and business_id = t.ll() from public.product_units where id = v), 'trimmed, the business''s, by the staff member';
  insert into public.product_units (catalog_item_id, serial, grade) values (t.l('a1'), '5CG999', 'b'), (t.l('a1'), null, 'c');
  assert t.stock(t.l('a1')) = 3 and (select in_stock from public.catalog_items where id = t.l('a1'));
  begin
    insert into public.product_units (catalog_item_id, serial) values (t.l('a1'), '5cg1234xyz');
    raise exception 'the same serial';
  exception when unique_violation then null;
  end;
  begin
    insert into public.product_units (catalog_item_id, serial) values (t.l('a3'), 'BAG1');
    raise exception 'a unit of a product counted the usual way';
  exception when check_violation then null;
  end;
  begin
    insert into public.product_units (catalog_item_id, grade) values (t.l('a1'), 'z');
    raise exception 'grade z';
  exception when check_violation then null;
  end;
  begin
    insert into public.product_units (catalog_item_id, battery_health) values (t.l('a1'), 101);
    raise exception 'battery over 100';
  exception when check_violation then null;
  end;
  -- Kept back: not for sale, not counted.
  update public.product_units set withdrawn = true where serial = '5CG999';
  assert t.stock(t.l('a1')) = 2;
  -- The count is the database's: an edit of the stock or "in stock" does not change it.
  perform t.as_user('0c', t.ll());
  update public.catalog_items set stock_quantity = 50, in_stock = false where id = t.l('a1');
  assert t.stock(t.l('a1')) = 2 and (select in_stock from public.catalog_items where id = t.l('a1'));
  perform t.as_user('0b', t.ll());
  begin
    update public.product_units set sold_at = now() where id = v;
    raise exception 'staff wrote a sale';
  exception when insufficient_privilege then null;
  end;
  delete from public.product_units where id = v;
  assert not found, 'staff delete nothing';
  perform t.as_user('0f', t.b());
  assert not exists (select 1 from public.product_units where business_id = t.ll()), 'another business sees none';
  begin
    insert into public.product_units (catalog_item_id, serial) values (t.l('a1'), 'X1');
    raise exception 'added to another business';
  exception when insufficient_privilege or foreign_key_violation or check_violation then null;
  end;
  -- The owner deletes one never sold.
  perform t.as_user('0c', t.ll());
  delete from public.product_units where id = v;
  assert found and t.stock(t.l('a1')) = 1;
end $$;
rollback;

-- Units for the rest: three EliteBooks (one kept back), two ThinkPads.
insert into public.product_units (id, business_id, catalog_item_id, serial, grade, battery_health, specs, price_amount, withdrawn) values
  (t.l('d1'), t.ll(), t.l('a1'), 'EB-001', 'a', 92, 'i7 · 16 GB · 512 GB', 185000, false),
  (t.l('d2'), t.ll(), t.l('a1'), 'EB-002', 'b', 81, 'i5 · 8 GB · 256 GB', null, false),
  (t.l('d3'), t.ll(), t.l('a1'), 'EB-003', 'c', 60, 'i5 · 8 GB · 256 GB', null, true),
  (t.l('d4'), t.ll(), t.l('a2'), 'TP-001', 'a', 95, 'i5 · 16 GB · 512 GB', 160000, false),
  (t.l('d5'), t.ll(), t.l('a2'), 'TP-002', 'new', 100, 'i7 · 32 GB · 1 TB', 240000, false);

\echo '== U2 a checkout sells a unit: to the customer, at its price, with its warranty; the stock follows'
begin;
set local role authenticated;
do $$
declare v uuid; r public.product_units;
begin
  perform t.as_user('0b', t.ll());
  assert t.stock(t.l('a1')) = 2 and t.stock(t.l('a2')) = 2;
  v := t.visit(t.l('01'), 'completed', jsonb_build_array(t.uline(t.l('a1'), t.l('d1')), t.line(t.l('a3'))));
  assert (select quantity = 1 and unit_price = 185000 and product_unit_id = t.l('d1') from public.visit_items where visit_id = v and catalog_item_id = t.l('a1')),
    'one unit, at its own price';
  select * into r from public.product_units where id = t.l('d1');
  assert r.status = 'sold' and r.sold_visit_id = v and r.sold_contact_id = t.l('01') and r.sold_price = 185000
     and r.warranty_until = t.lday() + 90 and r.sold_at is not null, r::text;
  assert t.stock(t.l('a1')) = 1 and t.stock(t.l('a3')) = 9, 'the unit and the bag';
  -- No price on the unit: the product's; a price typed at checkout wins.
  v := t.visit(t.l('02'), 'completed', jsonb_build_array(t.uline(t.l('a1'), t.l('d2')), t.uline(t.l('a2'), t.l('d4'), 155000)));
  assert (select array_agg(unit_price order by unit_price) from public.visit_items where visit_id = v) = array[155000, 180000];
  assert (select sold_price from public.product_units where id = t.l('d4')) = 155000;
  assert (select warranty_until is null from public.product_units where id = t.l('d4')), 'no warranty on the ThinkPad';
  assert t.stock(t.l('a1')) = 0 and not (select in_stock from public.catalog_items where id = t.l('a1'));
  -- A quantity asked for a unit line is one.
  v := t.visit(t.l('01'), 'checked_in', jsonb_build_array(jsonb_build_object('catalog_item_id', t.l('a2'), 'product_unit_id', t.l('d5'), 'quantity', 3)));
  assert (select quantity from public.visit_items where visit_id = v) = 1;
end $$;
rollback;

\echo '== U3 refusals: another product''s unit, sold, kept back, twice, or none for a product tracked by unit'
begin;
set local role authenticated;
do $$
declare v uuid;
begin
  perform t.as_user('0b', t.ll());
  v := t.visit(t.l('01'), 'completed', jsonb_build_array(t.uline(t.l('a1'), t.l('d1'))));
  assert t.hint_of(format('select t.visit(%L::uuid, %L::public.visit_status, %L::jsonb)', t.l('02'), 'completed', jsonb_build_array(t.uline(t.l('a1'), t.l('d1'))))) = '23514:unit_sold';
  -- An open visit never takes one sold elsewhere (one it had already, it keeps until it is completed: U10).
  assert t.hint_of(format('select t.visit(%L::uuid, %L::public.visit_status, %L::jsonb)', t.l('02'), 'checked_in', jsonb_build_array(t.uline(t.l('a1'), t.l('d1'))))) = '23514:unit_sold';
  assert t.hint_of(format('select t.visit(%L::uuid, %L::public.visit_status, %L::jsonb)', t.l('02'), 'completed', jsonb_build_array(t.uline(t.l('a2'), t.l('d2'))))) = '23514:unit_mismatch';
  assert t.hint_of(format('select t.visit(%L::uuid, %L::public.visit_status, %L::jsonb)', t.l('02'), 'completed', jsonb_build_array(t.uline(t.l('a1'), t.l('d3'))))) = '23514:unit_withdrawn';
  assert t.hint_of(format('select t.visit(%L::uuid, %L::public.visit_status, %L::jsonb)', t.l('02'), 'completed', jsonb_build_array(t.uline(t.l('a1'), t.l('d2')), t.uline(t.l('a1'), t.l('d2'))))) = '23514:unit_twice';
  assert t.hint_of(format('select t.visit(%L::uuid, %L::public.visit_status, %L::jsonb)', t.l('02'), 'completed', jsonb_build_array(t.line(t.l('a1'))))) = '23514:unit_required';
  -- Not completed yet: the unit can be chosen later.
  v := t.visit(t.l('02'), 'checked_in', jsonb_build_array(t.line(t.l('a1'))));
  -- Completed by the floor's status button without a unit: refused too.
  assert t.hint_of(format('update public.visits set status = %L where id = %L', 'completed', v)) = '23514:unit_required';
  -- Another business's unit (and product): left out, untouched.
  perform t.as_user('0c', t.ee());
  v := t.visit(t.e('01'), 'completed', jsonb_build_array(t.uline(t.l('a1'), t.l('d2')), jsonb_build_object('item_name', 'Typed', 'product_unit_id', t.l('d2'))));
  assert (select count(*) from public.visit_items where visit_id = v) = 1 and (select product_unit_id is null from public.visit_items where visit_id = v),
    'no unit of another business on a line';
  set local role postgres;
  assert (select status from public.product_units where id = t.l('d2')) = 'available';
end $$;
rollback;

\echo '== U4 given back: the line removed, the visit reopened; sold again by the status button; a deleted customer''s sale stays'
begin;
set local role authenticated;
do $$
declare v uuid;
begin
  perform t.as_user('0b', t.ll());
  v := t.visit(t.l('01'), 'completed', jsonb_build_array(t.uline(t.l('a1'), t.l('d1')), t.line(t.l('a3'))));
  assert t.stock(t.l('a1')) = 1;
  -- Saved again without it: back for sale.
  perform t.visit(t.l('01'), 'completed', jsonb_build_array(t.line(t.l('a3'))), v);
  assert (select status = 'available' and sold_visit_id is null and sold_price is null and warranty_until is null from public.product_units where id = t.l('d1'));
  assert t.stock(t.l('a1')) = 2 and t.stock(t.l('a3')) = 9;
  -- Sold again, then reopened (in progress): back.
  perform t.visit(t.l('01'), 'completed', jsonb_build_array(t.uline(t.l('a1'), t.l('d1'))), v);
  assert (select status from public.product_units where id = t.l('d1')) = 'sold';
  perform t.visit(t.l('01'), 'in_progress', jsonb_build_array(t.uline(t.l('a1'), t.l('d1'))), v);
  assert (select status from public.product_units where id = t.l('d1')) = 'available' and t.stock(t.l('a1')) = 2;
  -- Completed by the status button: sold.
  update public.visits set status = 'completed' where id = v;
  assert (select status = 'sold' and sold_visit_id = v from public.product_units where id = t.l('d1')) and t.stock(t.l('a1')) = 1;
  -- Back to in progress by the button: given back.
  update public.visits set status = 'in_progress' where id = v;
  assert (select status from public.product_units where id = t.l('d1')) = 'available';
  update public.visits set status = 'completed' where id = v;
end $$;
-- The customer deleted (their visits with them): the unit stays sold, nobody's.
set local role postgres;
delete from public.contacts where id = t.l('01');
do $$
begin
  assert (select status = 'sold' and sold_visit_id is null and sold_contact_id is null and sold_price = 185000 from public.product_units where id = t.l('d1')), 'a sale stays a sale';
  assert t.stock(t.l('a1')) = 1;
end $$;
rollback;

\echo '== U5 a unit on a visit cannot be deleted; a sold one cannot change product; the owner deletes only unsold ones'
begin;
set local role authenticated;
do $$
declare v uuid;
begin
  perform t.as_user('0b', t.ll());
  v := t.visit(t.l('01'), 'checked_in', jsonb_build_array(t.uline(t.l('a2'), t.l('d5'))));
  perform t.visit(t.l('02'), 'completed', jsonb_build_array(t.uline(t.l('a1'), t.l('d2'))));
  perform t.as_user('0c', t.ll());
  begin
    delete from public.product_units where id = t.l('d5');
    raise exception 'deleted a unit on a visit';
  -- (Postgres 17 calls a blocked delete a foreign-key violation, 18 a restrict violation.)
  exception when restrict_violation or foreign_key_violation then null;
  end;
  delete from public.product_units where id = t.l('d2');
  assert not found, 'a sold one is never deleted';
  begin
    update public.product_units set catalog_item_id = t.l('a2') where id = t.l('d2');
    raise exception 'a sold unit moved';
  exception when check_violation then null;
  end;
  -- One not sold moves (a typo), and both products count again.
  update public.product_units set catalog_item_id = t.l('a2') where id = t.l('d1');
  assert t.stock(t.l('a1')) = 0 and t.stock(t.l('a2')) = 3, format('%s / %s', t.stock(t.l('a1')), t.stock(t.l('a2')));
end $$;
rollback;

\echo '== U6 switching tracking: on counts the units; off keeps the count to edit, never with units unsold'
begin;
set local role authenticated;
do $$
begin
  perform t.as_user('0c', t.ll());
  assert t.hint_of(format('update public.catalog_items set tracked_by_unit = false where id = %L', t.l('a2'))) = '23514:has_units';
  update public.catalog_items set tracked_by_unit = true where id = t.l('a3');
  assert t.stock(t.l('a3')) = 0, 'no units yet';
  update public.catalog_items set tracked_by_unit = false where id = t.l('a3');
  update public.catalog_items set stock_quantity = 7, in_stock = true where id = t.l('a3');
  assert t.stock(t.l('a3')) = 7;
end $$;
rollback;

\echo '== U8 a sale keeps its day and warranty; what it was sold as only the owner corrects; untracked later, its sales still work'
begin;
set local role authenticated;
do $$
declare v uuid; v_until date;
begin
  perform t.as_user('0b', t.ll());
  v := t.visit(t.l('01'), 'completed', jsonb_build_array(t.uline(t.l('a1'), t.l('d1'))));
  v_until := (select warranty_until from public.product_units where id = t.l('d1'));
  assert v_until = t.lday() + 90;
  -- The product's warranty changed, then the visit touched (a receipt resent) and saved again: the sale's stays.
  perform t.as_user('0c', t.ll());
  update public.catalog_items set warranty_days = 30 where id = t.l('a1');
  update public.visits set receipt_sent_at = now() where id = v;
  perform t.visit(t.l('01'), 'completed', jsonb_build_array(t.uline(t.l('a1'), t.l('d1'), 170000)), v);
  assert (select warranty_until = v_until and sold_price = 170000 from public.product_units where id = t.l('d1')), 'kept; the price follows the line';
  -- Staff: notes and photos, not what it was sold as; never kept back.
  perform t.as_user('0b', t.ll());
  update public.product_units set notes = 'Charger replaced' where id = t.l('d1');
  assert t.hint_of(format('update public.product_units set serial = %L where id = %L', 'SWAPPED-999', t.l('d1'))) = '23514:unit_sold_locked';
  assert t.hint_of(format('update public.product_units set battery_health = 10 where id = %L', t.l('d1'))) = '23514:unit_sold_locked';
  assert t.hint_of(format('update public.product_units set withdrawn = true where id = %L', t.l('d1'))) = '23514:unit_sold';
  -- The owner corrects a typo.
  perform t.as_user('0c', t.ll());
  update public.product_units set serial = 'EB-001A' where id = t.l('d1');
  assert (select serial from public.product_units where id = t.l('d1')) = 'EB-001A';
  -- Photos: https links only.
  perform t.as_user('0b', t.ll());
  assert t.hint_of(format('update public.product_units set image_urls = %L where id = %L', array['javascript:alert(1)'], t.l('d4'))) like '23514:%';
  -- A product with units (sold ones too) stays tracked by unit.
  perform t.visit(t.l('02'), 'completed', jsonb_build_array(t.uline(t.l('a1'), t.l('d2'))));
  perform t.as_user('0c', t.ll());
  assert t.hint_of(format('update public.catalog_items set tracked_by_unit = false where id = %L', t.l('a1'))) = '23514:has_units';
  -- Its sales are edited, cancelled; a customer deleted keeps the sale.
  perform t.as_user('0b', t.ll());
  update public.visits set staff_notes = 'Paid in two parts', receipt_sent_at = now() where id = v;
  perform t.visit(t.l('01'), 'cancelled', jsonb_build_array(t.uline(t.l('a1'), t.l('d1'))), v);
  assert (select status from public.product_units where id = t.l('d1')) = 'available', 'given back';
  perform t.as_user('0c', t.ll());
  delete from public.contacts where id = t.l('02');
  assert (select status = 'sold' and sold_contact_id is null from public.product_units where id = t.l('d2'));
end $$;
rollback;

\echo '== U9 tracking turned on later: sales made before stay as they were; a unit moved is not sold by the status button; serials trimmed'
begin;
set local role authenticated;
do $$
declare v uuid; w uuid;
begin
  perform t.as_user('0b', t.ll());
  -- The bag sold before it was tracked by unit.
  v := t.visit(t.l('01'), 'completed', jsonb_build_array(t.line(t.l('a3'), null, 2)));
  perform t.as_user('0c', t.ll());
  update public.catalog_items set tracked_by_unit = true where id = t.l('a3');
  perform t.as_user('0b', t.ll());
  update public.visits set staff_notes = 'Old sale', receipt_sent_at = now() where id = v;
  perform t.visit(t.l('01'), 'completed', jsonb_build_array(t.line(t.l('a3'), null, 2)), v);
  -- But not one more without its unit.
  assert t.hint_of(format('select t.visit(%L::uuid, %L::public.visit_status, %L::jsonb, %L::uuid)', t.l('01'), 'completed', jsonb_build_array(t.line(t.l('a3'), null, 3)), v)) = '23514:unit_required';
  -- A unit moved to another product while on an open visit's line: the status button refuses it too.
  w := t.visit(t.l('02'), 'in_progress', jsonb_build_array(t.uline(t.l('a1'), t.l('d1'))));
  update public.product_units set catalog_item_id = t.l('a2') where id = t.l('d1');
  assert t.hint_of(format('update public.visits set status = %L where id = %L', 'completed', w)) = '23514:unit_mismatch';
  -- Spaces around a serial number (a tab, a no-break space) are none of it; control characters never.
  insert into public.product_units (catalog_item_id, serial) values (t.l('a2'), E'\tTP-009' || chr(160));
  assert exists (select 1 from public.product_units where serial = 'TP-009');
  assert t.hint_of(format('insert into public.product_units (catalog_item_id, serial) values (%L, %L)', t.l('a2'), 'TP-009')) like '23505:%';
  assert t.hint_of(format('insert into public.product_units (catalog_item_id, serial) values (%L, %L)', t.l('a2'), E'TP\u0001X')) like '23514:%';
end $$;
rollback;

\echo '== U10 an open visit keeps a unit sold elsewhere, kept back or moved meanwhile: saved, cancelled; refused when completed'
begin;
set local role authenticated;
do $$
declare v uuid; w uuid;
begin
  perform t.as_user('0b', t.ll());
  v := t.visit(t.l('01'), 'checked_in', jsonb_build_array(t.uline(t.l('a1'), t.l('d1'))));
  w := t.visit(t.l('02'), 'checked_in', jsonb_build_array(t.uline(t.l('a2'), t.l('d4'))));
  -- d1 sold at another visit; d4 moved to the EliteBook.
  perform t.visit(t.l('02'), 'completed', jsonb_build_array(t.uline(t.l('a1'), t.l('d1'))));
  update public.product_units set catalog_item_id = t.l('a1') where id = t.l('d4');
  perform t.visit(t.l('01'), 'in_progress', jsonb_build_array(t.uline(t.l('a1'), t.l('d1'))), v);
  assert t.hint_of(format('select t.visit(%L::uuid, %L::public.visit_status, %L::jsonb, %L::uuid)', t.l('01'), 'completed', jsonb_build_array(t.uline(t.l('a1'), t.l('d1'))), v)) = '23514:unit_sold';
  perform t.visit(t.l('01'), 'cancelled', jsonb_build_array(t.uline(t.l('a1'), t.l('d1'))), v);
  perform t.visit(t.l('02'), 'in_progress', jsonb_build_array(t.uline(t.l('a2'), t.l('d4'))), w);
  assert t.hint_of(format('select t.visit(%L::uuid, %L::public.visit_status, %L::jsonb, %L::uuid)', t.l('02'), 'completed', jsonb_build_array(t.uline(t.l('a2'), t.l('d4'))), w)) = '23514:unit_mismatch';
  perform t.visit(t.l('02'), 'cancelled', jsonb_build_array(t.uline(t.l('a2'), t.l('d4'))), w);
  -- Photos: never an empty one.
  assert t.hint_of(format('update public.product_units set image_urls = %L where id = %L', array['https://x.example/a.jpg', null], t.l('d5'))) like '23514:%';
end $$;
rollback;

\echo '== U7 the realtime publication, where there is one'
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime' and not puballtables) then
    assert exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'product_units');
  end if;
end $$;

\echo 'units: all passed'
