\set ON_ERROR_STOP on
-- Aftercare that sells (migration 20261210150000). Run after 08_packages.sql (t.u, t.as_user, t.as_service, t.visit, t.line).
-- Its own business E (Africa/Douala): braids (knotless, twists, cornrows), care products (spray 3,500 with 5 counted,
-- edge control 2,000, scalp oil 4,000, gel out of stock, a hidden mask), owner 0c and staff 0b; B's owner is 0f.
set timezone = 'UTC';

create or replace function t.ee() returns uuid language sql immutable as $$ select 'e5000000-0000-4000-8000-000000000005'::uuid $$;
create or replace function t.e(p text) returns uuid language sql immutable as $$ select ('e5e00000-0000-4000-8000-0000000000' || p)::uuid $$;
create or replace function t.eday() returns date language sql stable as $$ select (now() at time zone 'Africa/Douala')::date $$;
-- A visit completed some days ago with these catalog items (as the database has it after a checkout).
create or replace function t.past_visit(p_contact uuid, p_days integer, p_items uuid[]) returns uuid language plpgsql as $$
declare v uuid; v_at timestamptz := now() - make_interval(days => p_days);
begin
  insert into public.visits (business_id, contact_id, status, checked_in_at, completed_at)
  values (t.ee(), p_contact, 'completed', v_at, v_at) returning id into v;
  insert into public.visit_items (business_id, visit_id, catalog_item_id, category_id, item_type, item_name, unit_price)
  select t.ee(), v, ci.id, ci.category_id, ci.item_type, ci.name, ci.price_amount from public.catalog_items ci where ci.id = any (p_items);
  return v;
end $$;
create or replace function t.hint_of(p_sql text) returns text language plpgsql as $$
declare v_hint text;
begin
  execute p_sql;
  return 'no error';
exception when others then
  get stacked diagnostics v_hint = pg_exception_hint;
  return sqlstate || ':' || coalesce(v_hint, '');
end $$;
grant execute on all functions in schema t to public;

insert into public.businesses (id, name) values (t.ee(), 'Salon E');
insert into public.business_members (business_id, user_id, role) values (t.ee(), t.u('0c'), 'owner'), (t.ee(), t.u('0b'), 'staff');
update public.business_settings set timezone = 'Africa/Douala', customer_language = 'en', business_name = 'Salon E' where business_id = t.ee();
insert into public.catalog_categories (id, business_id, name, kind) values (t.e('c1'), t.ee(), 'Braids', 'service'), (t.e('c2'), t.ee(), 'Care', 'product');
insert into public.catalog_items (id, business_id, category_id, item_type, name, duration_mins, price_amount, price_display, in_stock, stock_quantity, is_active) values
  (t.e('a1'), t.ee(), t.e('c1'), 'service', 'Knotless', 60, 20000, 'fixed', true, null, true),
  (t.e('a2'), t.ee(), t.e('c1'), 'service', 'Twists', 60, 15000, 'fixed', true, null, true),
  (t.e('a3'), t.ee(), t.e('c1'), 'service', 'Cornrows', 60, 8000, 'fixed', true, null, true),
  (t.e('b1'), t.ee(), t.e('c2'), 'product', 'Braid spray', null, 3500, 'fixed', true, 5, true),
  (t.e('b2'), t.ee(), t.e('c2'), 'product', 'Edge control', null, 2000, 'fixed', true, null, true),
  (t.e('b3'), t.ee(), t.e('c2'), 'product', 'Scalp oil', null, 4000, 'fixed', true, null, true),
  (t.e('b4'), t.ee(), t.e('c2'), 'product', 'Gel', null, 1500, 'fixed', false, 0, true),
  (t.e('b5'), t.ee(), t.e('c2'), 'product', 'Mask', null, 6000, 'fixed', true, null, false);
insert into public.contacts (id, business_id, full_name, phone_e164, marketing_opt_in) values
  (t.e('01'), t.ee(), 'Ama', '+237690000001', true),
  (t.e('02'), t.ee(), 'Bea', '+237690000002', true),
  (t.e('03'), t.ee(), 'Cat', '+237690000003', false),
  (t.e('04'), t.ee(), 'Dee', '+237690000004', true);

\echo '== A0 privileges, and each business gets the automation about products, off'
do $$
declare r public.automation_routines;
begin
  assert has_table_privilege('authenticated', 'public.catalog_suggestions', 'select')
     and has_table_privilege('authenticated', 'public.catalog_suggestions', 'delete')
     and has_column_privilege('authenticated', 'public.catalog_suggestions', 'sort_order', 'update')
     and not has_column_privilege('authenticated', 'public.catalog_suggestions', 'business_id', 'insert')
     and not has_column_privilege('authenticated', 'public.catalog_suggestions', 'service_id', 'update');
  assert has_table_privilege('authenticated', 'public.product_reservations', 'select')
     and not has_table_privilege('authenticated', 'public.product_reservations', 'insert')
     and not has_table_privilege('authenticated', 'public.product_reservations', 'update')
     and not has_table_privilege('authenticated', 'public.product_reservations', 'delete'), 'set aside through the functions';
  assert has_function_privilege('authenticated', 'public.reserve_product(uuid, uuid, integer, text, uuid)', 'execute')
     and not has_function_privilege('anon', 'public.reserve_product(uuid, uuid, integer, text, uuid)', 'execute')
     and not has_function_privilege('anon', 'public.visit_product_suggestions(uuid)', 'execute')
     and not has_function_privilege('anon', 'public.set_service_suggestions(uuid, uuid[])', 'execute')
     and not has_function_privilege('authenticated', 'private.visit_suggestions(uuid)', 'execute')
     and has_function_privilege('service_role', 'private.visit_suggestions(uuid)', 'execute')
     and not has_function_privilege('authenticated', 'private.collect_reserved_products()', 'execute');
  select * into r from public.automation_routines where business_id = t.ee() and name = 'Aftercare products';
  assert found and r.type = 'visit_followup' and not r.is_active and r.template_id is null and r.send_time = '11:00'
     and r.followup_config = '{"days": 3, "skip_if_back": true, "with_products": true}'::jsonb, 'seeded off: ' || coalesce(r.followup_config::text, 'none');
  assert (select count(*) from public.automation_routines where name = 'Aftercare products') = (select count(*) from public.businesses), 'one per business';
  begin
    insert into public.automation_routines (business_id, name, type, send_time, followup_config) values (t.ee(), 'Bad', 'visit_followup', '10:00', '{"days": 3, "with_products": "yes"}');
    raise exception 'with_products is a boolean';
  exception when check_violation then null;
  end;
end $$;

\echo '== A1 the owner chooses what goes well with a service (three products at most); staff and other businesses cannot'
begin;
set local role authenticated;
do $$
begin
  perform t.as_user('0c', t.ee());
  perform public.set_service_suggestions(t.e('a1'), array[t.e('b2'), t.e('b1')]);
  assert (select array_agg(product_id order by sort_order) from public.catalog_suggestions where service_id = t.e('a1')) = array[t.e('b2'), t.e('b1')];
  assert (select bool_and(business_id = t.ee()) from public.catalog_suggestions where service_id = t.e('a1'));
  -- Replaced, in the new order.
  perform public.set_service_suggestions(t.e('a1'), array[t.e('b1'), t.e('b3'), t.e('b2')]);
  assert (select array_agg(product_id order by sort_order) from public.catalog_suggestions where service_id = t.e('a1')) = array[t.e('b1'), t.e('b3'), t.e('b2')];
  begin
    perform public.set_service_suggestions(t.e('a1'), array[t.e('b1'), t.e('b2'), t.e('b3'), t.e('b4')]);
    raise exception 'four';
  exception when check_violation then null;
  end;
  begin
    insert into public.catalog_suggestions (service_id, product_id) values (t.e('a1'), t.e('b4'));
    raise exception 'a fourth by hand';
  exception when check_violation then null;
  end;
  begin
    perform public.set_service_suggestions(t.e('b1'), array[t.e('b2')]);
    raise exception 'with a product';
  exception when check_violation then null;
  end;
  begin
    perform public.set_service_suggestions(t.e('a2'), array[t.e('a1')]);
    raise exception 'a service suggested';
  exception when check_violation then null;
  end;
  assert (select array_agg(product_id order by sort_order) from public.catalog_suggestions where service_id = t.e('a1')) = array[t.e('b1'), t.e('b3'), t.e('b2')],
    'a refusal changes nothing';
  perform public.set_service_suggestions(t.e('a1'), array[]::uuid[]);
  assert not exists (select 1 from public.catalog_suggestions where service_id = t.e('a1')), 'none: nothing suggested';
  perform public.set_service_suggestions(t.e('a1'), array[t.e('b1')]);
  -- Under another business of the same owner: not this one's.
  perform t.as_user('0c', t.a());
  begin
    perform public.set_service_suggestions(t.e('a1'), array[t.e('b2')]);
    raise exception 'written for another business';
  exception when foreign_key_violation or insufficient_privilege then null;
  end;
  perform t.as_user('0b', t.ee());
  assert (select count(*) from public.catalog_suggestions where service_id = t.e('a1')) = 1, 'staff see them';
  begin
    perform public.set_service_suggestions(t.e('a1'), array[t.e('b2')]);
    raise exception 'staff change them';
  exception when insufficient_privilege then null;
  end;
  delete from public.catalog_suggestions where service_id = t.e('a1');
  assert not found, 'staff delete nothing';
  perform t.as_user('0f', t.b());
  assert not exists (select 1 from public.catalog_suggestions where service_id = t.e('a1')), 'another business sees nothing';
  begin
    perform public.set_service_suggestions(t.e('a1'), array[t.e('b1')]);
    raise exception 'another business';
  exception when insufficient_privilege then null;
  end;
end $$;
rollback;

-- The suggestions for the rest: knotless → spray, gel (out of stock), edge control, in that order; twists → scalp oil, edge control;
-- cornrows → the hidden mask only.
insert into public.catalog_suggestions (business_id, service_id, product_id, sort_order) values
  (t.ee(), t.e('a1'), t.e('b1'), 0), (t.ee(), t.e('a1'), t.e('b4'), 1), (t.ee(), t.e('a1'), t.e('b2'), 2),
  (t.ee(), t.e('a2'), t.e('b3'), 0), (t.ee(), t.e('a2'), t.e('b2'), 1),
  (t.ee(), t.e('a3'), t.e('b5'), 0);

\echo '== A2 what a visit suggests: on sale, in stock, not bought, best first, three at most'
begin;
select set_config('t.v1', t.past_visit(t.e('01'), 3, array[t.e('a1'), t.e('b2')])::text, true),  -- knotless, bought edge control
       set_config('t.v2', t.past_visit(t.e('02'), 3, array[t.e('a1'), t.e('a2')])::text, true),  -- knotless and twists
       set_config('t.v3', t.past_visit(t.e('04'), 3, array[t.e('a3')])::text, true),              -- cornrows: only the hidden mask
       set_config('t.v4', t.past_visit(t.e('03'), 3, array[t.e('b1')])::text, true);              -- a product only
set local role authenticated;
do $$
begin
  perform t.as_user('0b', t.ee());
  assert (select array_agg(name) from public.visit_product_suggestions(current_setting('t.v1')::uuid)) = array['Braid spray'],
    'not the gel (out of stock) nor the edge control (bought)';
  assert (select array_agg(name) from public.visit_product_suggestions(current_setting('t.v2')::uuid)) = array['Braid spray', 'Scalp oil', 'Edge control'],
    'first choices of each service first, then by name';
  assert not exists (select 1 from public.visit_product_suggestions(current_setting('t.v3')::uuid)), 'a hidden product is not suggested';
  assert not exists (select 1 from public.visit_product_suggestions(current_setting('t.v4')::uuid)), 'no service, no suggestion';
  -- Counted at 0 although marked in stock: out of stock.
  set local role postgres;
  update public.catalog_items set stock_quantity = 0 where id = t.e('b1');
  set local role authenticated;
  assert (select array_agg(name) from public.visit_product_suggestions(current_setting('t.v2')::uuid)) = array['Scalp oil', 'Edge control'];
  perform t.as_user('0f', t.b());
  assert not exists (select 1 from public.visit_product_suggestions(current_setting('t.v2')::uuid)), 'another business: nothing';
end $$;
set local role service_role;
do $$ begin
  perform t.as_service();
  assert (select count(*) from public.visit_product_suggestions(current_setting('t.v2')::uuid)) = 2, 'the server too';
end $$;
rollback;

\echo '== A3 setting a product aside: 14 days in the business time zone; set aside again: the total said, a tap never takes any away'
begin;
select set_config('t.v1', t.past_visit(t.e('01'), 3, array[t.e('a1')])::text, true),
       set_config('t.v2', t.past_visit(t.e('02'), 3, array[t.e('a2')])::text, true);
set local role service_role;
do $$
declare r public.product_reservations; r2 public.product_reservations;
begin
  perform t.as_service();
  r := public.reserve_product(t.e('01'), t.e('b1'), 1, 'whatsapp', current_setting('t.v1')::uuid);
  assert r.business_id = t.ee() and r.status = 'reserved' and r.reserved_until = t.eday() + 14 and r.product_name = 'Braid spray'
     and r.quantity = 1 and r.source = 'whatsapp' and r.visit_id = current_setting('t.v1')::uuid and r.created_by is null, r::text;
  r2 := public.reserve_product(t.e('01'), t.e('b1'), 3, 'assistant');
  assert r2.id = r.id and r2.quantity = 3 and r2.visit_id = r.visit_id and r2.source = 'whatsapp', 'the same one, more of it';
  r2 := public.reserve_product(t.e('01'), t.e('b1'), 2, 'assistant');
  assert r2.id = r.id and r2.quantity = 2, 'the assistant says how many in all';
  r2 := public.reserve_product(t.e('01'), t.e('b1'), 1, 'whatsapp');
  assert r2.id = r.id and r2.quantity = 2, 'a tap never takes any away';
  assert (select count(*) from public.product_reservations where contact_id = t.e('01')) = 1;
  assert t.hint_of(format('select public.reserve_product(%L, %L, 1, %L)', t.e('01'), t.e('b4'), 'whatsapp')) = '23514:out_of_stock', 'gel';
  -- 5 counted, 2 set aside for Ama: 3 left for Bea.
  assert t.hint_of(format('select public.reserve_product(%L, %L, 4, %L)', t.e('02'), t.e('b1'), 'whatsapp')) = '23514:not_enough', 'only 3 left';
  assert t.hint_of(format('select public.reserve_product(%L, %L, 3, %L)', t.e('02'), t.e('b1'), 'whatsapp')) = 'no error', 'the 3 left';
  assert t.hint_of(format('select public.reserve_product(%L, %L, 1, %L)', t.e('03'), t.e('b1'), 'whatsapp')) = '23514:out_of_stock', 'all set aside';
  assert t.hint_of(format('select public.reserve_product(%L, %L, 3, %L)', t.e('01'), t.e('b1'), 'assistant')) = '23514:not_enough', 'Ama''s own count: 2 of hers, none left';
  assert (select quantity from public.product_reservations where contact_id = t.e('01') and catalog_item_id = t.e('b1')) = 2, 'a refusal changes nothing';
  assert t.hint_of(format('select public.reserve_product(%L, %L, 1, %L)', t.e('01'), t.e('b5'), 'whatsapp')) like 'P0002:%', 'a hidden product';
  assert t.hint_of(format('select public.reserve_product(%L, %L, 1, %L)', t.e('01'), t.e('a1'), 'whatsapp')) like 'P0002:%', 'a service';
  assert t.hint_of(format('select public.reserve_product(%L, %L, 1, %L, %L)', t.e('01'), t.e('b2'), 'whatsapp', current_setting('t.v2'))) like 'P0002:%',
    'another customer''s visit';
  assert t.hint_of(format('select public.reserve_product(%L, %L, 0, %L)', t.e('01'), t.e('b2'), 'whatsapp')) like '22023:%', 'none';
  assert t.hint_of(format('select public.reserve_product(%L, %L, 21, %L)', t.e('01'), t.e('b2'), 'whatsapp')) like '22023:%', 'too many';
  assert t.hint_of(format('select public.reserve_product(%L, %L, 1, %L)', t.e('01'), t.e('b2'), 'web')) like '22023:%', 'unknown source';
  assert t.hint_of(format('select public.reserve_product(%L, %L, 1, %L)', gen_random_uuid(), t.e('b2'), 'whatsapp')) like 'P0002:%', 'no customer';
  -- Archived, or another business's product.
  set local role postgres;
  update public.catalog_items set archived_at = now() where id = t.e('b3');
  set local role service_role;
  assert t.hint_of(format('select public.reserve_product(%L, %L, 1, %L)', t.e('01'), t.e('b3'), 'whatsapp')) like 'P0002:%', 'archived';
end $$;
-- The team: as itself only, for its own customers.
set local role authenticated;
do $$
declare r public.product_reservations;
begin
  perform t.as_user('0b', t.ee());
  r := public.reserve_product(t.e('03'), t.e('b2'), 2);
  assert r.source = 'staff' and r.created_by = t.u('0b') and r.quantity = 2;
  assert t.hint_of(format('select public.reserve_product(%L, %L, 1, %L)', t.e('03'), t.e('b2'), 'whatsapp')) like '42501:%', 'not as WhatsApp';
  assert (select count(*) from public.product_reservations where business_id = t.ee()) = 3, 'members read them';
  perform t.as_user('0f', t.b());
  assert t.hint_of(format('select public.reserve_product(%L, %L, 1)', t.e('03'), t.e('b2'))) like 'P0002:%', 'another business''s customer';
  assert not exists (select 1 from public.product_reservations where business_id = t.ee()), 'nor read them';
end $$;
rollback;

\echo '== A4 cancelled by the team, or picked up when a completed visit sells it to that customer'
begin;
set local role service_role;
do $$
begin
  perform t.as_service();
  perform set_config('t.r1', (public.reserve_product(t.e('01'), t.e('b1'), 2, 'whatsapp')).id::text, true);
  perform set_config('t.r2', (public.reserve_product(t.e('01'), t.e('b2'), 1, 'whatsapp')).id::text, true);
  perform set_config('t.r3', (public.reserve_product(t.e('02'), t.e('b1'), 1, 'assistant')).id::text, true);
  perform set_config('t.r4', (public.reserve_product(t.e('02'), t.e('b3'), 1, 'assistant')).id::text, true);
end $$;
set local role authenticated;
do $$
declare v uuid;
begin
  perform t.as_user('0f', t.b());
  assert t.hint_of(format('select public.close_product_reservation(%L, false)', current_setting('t.r4'))) like 'P0002:%', 'another business';
  perform t.as_user('0b', t.ee());
  assert public.close_product_reservation(current_setting('t.r4')::uuid, false);
  assert not public.close_product_reservation(current_setting('t.r4')::uuid, false), 'once';
  assert (select status = 'cancelled' and cancelled_at is not null from public.product_reservations where id = current_setting('t.r4')::uuid);
  -- Ama checks in and buys the spray (not yet completed): still set aside.
  v := t.visit(t.e('01'), 'in_progress', jsonb_build_array(t.line(t.e('a1')), t.line(t.e('b1'), null, 2)));
  set constraints all immediate;
  assert (select status from public.product_reservations where id = current_setting('t.r1')::uuid) = 'reserved', 'not before the visit is completed';
  set constraints all deferred;
  -- Completed: the spray is picked up; the edge control she did not take stays, and Bea's spray too.
  perform t.visit(t.e('01'), 'completed', jsonb_build_array(t.line(t.e('a1')), t.line(t.e('b1'), null, 2)), v);
  set constraints all immediate;
  assert (select status = 'collected' and collected_visit_id = v and collected_at is not null from public.product_reservations where id = current_setting('t.r1')::uuid);
  assert (select status from public.product_reservations where id = current_setting('t.r2')::uuid) = 'reserved';
  assert (select status from public.product_reservations where id = current_setting('t.r3')::uuid) = 'reserved', 'another customer''s';
  assert not public.close_product_reservation(current_setting('t.r1')::uuid, false), 'picked up: not cancelled';
  set constraints all deferred;
  -- A visit recorded completed at once (a walk-in) collects too.
  v := t.visit(t.e('02'), 'completed', jsonb_build_array(t.line(t.e('b1'))));
  set constraints all immediate;
  assert (select status from public.product_reservations where id = current_setting('t.r3')::uuid) = 'collected';
end $$;
rollback;

\echo '== A5 the automation about products: only visits with something to suggest, the products as a value, buttons for the worker'
begin;
insert into public.whatsapp_templates (id, business_id, meta_template_id, name, language, category, status) values
  ('7e000000-0000-4000-8000-000000000a01', t.ee(), 'm-a01', 'hub_aftercare', 'en', 'marketing', 'approved'),
  ('7e000000-0000-4000-8000-000000000a02', t.ee(), 'm-a02', 'hub_aftercare', 'fr', 'marketing', 'approved'),
  ('7e000000-0000-4000-8000-000000000a03', t.ee(), 'm-a03', 'care_tips', 'en', 'utility', 'approved');
select set_config('t.v1', t.past_visit(t.e('01'), 3, array[t.e('a1'), t.e('b2')])::text, true),  -- Ama: spray to suggest
       set_config('t.v2', t.past_visit(t.e('02'), 3, array[t.e('a2')])::text, true),             -- Bea: oil and edge control
       set_config('t.v3', t.past_visit(t.e('03'), 3, array[t.e('a1')])::text, true),             -- Cat: no consent
       set_config('t.v4', t.past_visit(t.e('04'), 3, array[t.e('a3')])::text, true);             -- Dee: nothing to suggest
update public.automation_routines set template_id = '7e000000-0000-4000-8000-000000000a01', send_time = '00:00', is_active = true
 where business_id = t.ee() and name = 'Aftercare products';
set local role service_role;
do $$
declare r uuid := (select id from public.automation_routines where business_id = t.ee() and name = 'Aftercare products');
        v_ama jsonb; v_bea jsonb; v_names text[];
begin
  perform t.as_service();
  select array_agg(ct.full_name order by ct.full_name) into v_names from public.routine_targets(r, 50) x join public.contacts ct on ct.id = x.contact_id;
  assert v_names = array['Ama', 'Bea'], 'with consent and something to suggest: ' || v_names::text;
  select x.context into v_ama from public.routine_targets(r, 50) x where x.contact_id = t.e('01');
  select x.context into v_bea from public.routine_targets(r, 50) x where x.contact_id = t.e('02');
  assert v_ama ->> 'aftercare_products' = 'Braid spray (3,500 XAF)' and (v_ama ->> 'aftercare_reserve')::boolean
     and v_ama ->> 'visit_id' = current_setting('t.v1') and v_ama ->> 'visit_services' = 'Knotless', v_ama::text;
  assert v_bea ->> 'aftercare_products' = 'Scalp oil (4,000 XAF), Edge control (2,000 XAF)', v_bea::text;
  -- A template value is one line, whatever the name holds.
  set local role postgres;
  update public.catalog_items set name = E'Scalp
  oil ' where id = t.e('b3');
  set local role service_role;
  assert (select x.context ->> 'aftercare_products' from public.routine_targets(r, 50) x where x.contact_id = t.e('02')) = 'Scalp oil (4,000 XAF), Edge control (2,000 XAF)';
  -- In French: "3 500 FCFA".
  set local role postgres;
  update public.automation_routines set template_id = '7e000000-0000-4000-8000-000000000a02' where id = r;
  set local role service_role;
  select x.context into v_ama from public.routine_targets(r, 50) x where x.contact_id = t.e('01');
  assert v_ama ->> 'aftercare_products' = 'Braid spray (3 500 FCFA)', v_ama::text;
  -- Not about products (a care tip for everyone): every visit with a service, no buttons, the products all the same.
  set local role postgres;
  update public.automation_routines set template_id = '7e000000-0000-4000-8000-000000000a03', followup_config = '{"days": 3, "skip_if_back": true}' where id = r;
  set local role service_role;
  select array_agg(ct.full_name order by ct.full_name) into v_names from public.routine_targets(r, 50) x join public.contacts ct on ct.id = x.contact_id;
  assert v_names = array['Ama', 'Bea', 'Cat', 'Dee'], v_names::text;
  select x.context into v_ama from public.routine_targets(r, 50) x where x.contact_id = t.e('01');
  assert not (v_ama ->> 'aftercare_reserve')::boolean and v_ama ->> 'aftercare_products' = 'Braid spray (3,500 XAF)', v_ama::text;
  assert (select x.context ->> 'aftercare_products' from public.routine_targets(r, 50) x where x.contact_id = t.e('04')) = '';
end $$;
rollback;

\echo '== A7 a hold past its last day ends when the product is set aside again; holds past their day count for nobody'
begin;
set local role service_role;
do $$
declare r public.product_reservations; v_old uuid;
begin
  perform t.as_service();
  r := public.reserve_product(t.e('01'), t.e('b1'), 3, 'whatsapp');
  v_old := r.id;
  set local role postgres;
  update public.product_reservations set reserved_until = t.eday() - 1, created_at = now() - interval '20 days' where id = v_old;
  set local role service_role;
  -- Lapsed: the 3 are available to others again.
  assert t.hint_of(format('select public.reserve_product(%L, %L, 5, %L)', t.e('02'), t.e('b1'), 'whatsapp')) = 'no error', 'all 5 for Bea';
  set local role postgres;
  delete from public.product_reservations where contact_id = t.e('02');
  set local role authenticated;
  perform t.as_user('0b', t.ee());
  r := public.reserve_product(t.e('01'), t.e('b1'), 1);
  assert r.id <> v_old and r.quantity = 1 and r.source = 'staff' and r.created_by = t.u('0b') and r.reserved_until = t.eday() + 14, 'afresh: ' || r::text;
  assert (select status from public.product_reservations where id = v_old) = 'cancelled', 'the lapsed one ended';
end $$;
rollback;

\echo '== A8 a completed visit collects only holds made before it ended; undoing it gives them back'
begin;
set local role service_role;
do $$ begin
  perform t.as_service();
  perform set_config('t.r1', (public.reserve_product(t.e('01'), t.e('b2'), 1, 'whatsapp')).id::text, true);
end $$;
set local role authenticated;
do $$
declare v uuid; v_old uuid;
begin
  perform t.as_user('0b', t.ee());
  -- An old visit that sold edge control, completed 20 days ago.
  v_old := t.visit(t.e('01'), 'completed', jsonb_build_array(t.line(t.e('a1')), t.line(t.e('b2'))));
  set constraints all immediate;  -- (its own triggers run now, on the visit as it was saved)
  set constraints all deferred;
  set local role postgres;
  update public.visits set completed_at = now() - interval '20 days', checked_in_at = now() - interval '20 days' where id = v_old;
  update public.product_reservations set status = 'reserved', collected_visit_id = null, collected_at = null where id = current_setting('t.r1')::uuid;
  set local role authenticated;
  set constraints all immediate;
  set constraints all deferred;
  -- Saved again today (by the owner: a sale from an earlier day is theirs to change): today's hold stays.
  perform t.as_user('0c', t.ee());
  perform t.visit(t.e('01'), 'completed', jsonb_build_array(t.line(t.e('a1')), t.line(t.e('b2'))), v_old);
  perform t.as_user('0b', t.ee());
  set constraints all immediate;
  assert (select status from public.product_reservations where id = current_setting('t.r1')::uuid) = 'reserved', 'an older visit never takes a newer hold';
  set constraints all deferred;
  -- Today's visit sells it: collected.
  v := t.visit(t.e('01'), 'completed', jsonb_build_array(t.line(t.e('b2'))));
  set constraints all immediate;
  assert (select status = 'collected' and collected_visit_id = v from public.product_reservations where id = current_setting('t.r1')::uuid);
  set constraints all deferred;
  -- The line removed: back.
  perform t.visit(t.e('01'), 'completed', jsonb_build_array(t.line(t.e('a1'))), v);
  set constraints all immediate;
  assert (select status = 'reserved' and collected_visit_id is null from public.product_reservations where id = current_setting('t.r1')::uuid), 'line removed';
  set constraints all deferred;
  perform t.visit(t.e('01'), 'completed', jsonb_build_array(t.line(t.e('b2'))), v);
  set constraints all immediate;
  assert (select status from public.product_reservations where id = current_setting('t.r1')::uuid) = 'collected';
  set constraints all deferred;
  -- The visit no longer completed: back.
  perform t.visit(t.e('01'), 'in_progress', jsonb_build_array(t.line(t.e('b2'))), v);
  set constraints all immediate;
  assert (select status from public.product_reservations where id = current_setting('t.r1')::uuid) = 'reserved', 'not completed any more';
  set constraints all deferred;
  -- Completed again, then undone while a newer hold exists: the newer one stays, the old one stays picked up.
  perform t.visit(t.e('01'), 'completed', jsonb_build_array(t.line(t.e('b2'))), v);
  set constraints all immediate;
  set constraints all deferred;
end $$;
set local role service_role;
do $$ begin
  perform t.as_service();
  perform set_config('t.r2', (public.reserve_product(t.e('01'), t.e('b2'), 2, 'assistant')).id::text, true);
end $$;
set local role authenticated;
do $$
declare v uuid := (select collected_visit_id from public.product_reservations where id = current_setting('t.r1')::uuid);
begin
  perform t.as_user('0b', t.ee());
  perform t.visit(t.e('01'), 'in_progress', jsonb_build_array(t.line(t.e('b2'))), v);
  set constraints all immediate;
  assert (select status from public.product_reservations where id = current_setting('t.r1')::uuid) = 'collected', 'one open hold at a time';
  assert (select status = 'reserved' and quantity = 2 from public.product_reservations where id = current_setting('t.r2')::uuid);
end $$;
rollback;

\echo '== A9 counted stock: what others have set aside is not suggested; prices as the catalogue shows them; long names whole'
begin;
select set_config('t.v1', t.past_visit(t.e('01'), 3, array[t.e('a1')])::text, true),
       set_config('t.v2', t.past_visit(t.e('02'), 3, array[t.e('a1')])::text, true);
insert into public.whatsapp_templates (id, business_id, meta_template_id, name, language, category, status) values
  ('7e000000-0000-4000-8000-000000000a11', t.ee(), 'm-a11', 'hub_aftercare', 'en', 'marketing', 'approved'),
  ('7e000000-0000-4000-8000-000000000a13', t.ee(), 'm-a13', 'care_tips', 'en', 'utility', 'approved');
update public.automation_routines set template_id = '7e000000-0000-4000-8000-000000000a11', send_time = '00:00', is_active = true
 where business_id = t.ee() and name = 'Aftercare products';
set local role service_role;
do $$
declare r uuid := (select id from public.automation_routines where business_id = t.ee() and name = 'Aftercare products');
begin
  perform t.as_service();
  -- All 5 sprays set aside for Bea: not suggested to Ama any more, still to Bea (hers).
  perform public.reserve_product(t.e('02'), t.e('b1'), 5, 'assistant');
  assert (select array_agg(name) from public.visit_product_suggestions(current_setting('t.v1')::uuid)) = array['Edge control'];
  assert (select array_agg(name) from public.visit_product_suggestions(current_setting('t.v2')::uuid)) = array['Braid spray', 'Edge control'];
  -- "From" prices and hidden ones.
  set local role postgres;
  update public.catalog_items set price_display = 'from' where id = t.e('b2');
  set local role service_role;
  assert (select x.context ->> 'aftercare_products' from public.routine_targets(r, 50) x where x.contact_id = t.e('02'))
       = 'Braid spray (3,500 XAF), Edge control (from 2,000 XAF)';
  set local role postgres;
  update public.catalog_items set price_display = 'hidden' where id = t.e('b2');
  insert into public.whatsapp_templates (id, business_id, meta_template_id, name, language, category, status) values
    ('7e000000-0000-4000-8000-000000000a12', t.ee(), 'm-a12', 'hub_aftercare', 'fr', 'marketing', 'approved');
  update public.automation_routines set template_id = '7e000000-0000-4000-8000-000000000a12' where id = r;
  update public.catalog_items set price_display = 'from' where id = t.e('b1');
  set local role service_role;
  assert (select x.context ->> 'aftercare_products' from public.routine_targets(r, 50) x where x.contact_id = t.e('02'))
       = 'Braid spray (dès 3 500 FCFA), Edge control';
  -- Three long names: each cut at a word, every price whole.
  set local role postgres;
  update public.automation_routines set template_id = '7e000000-0000-4000-8000-000000000a11' where id = r;
  update public.catalog_items set name = repeat('Spray ', 16), price_amount = 1250000, price_display = 'fixed' where id = t.e('b1');
  update public.catalog_items set name = repeat('Edge ', 19), price_amount = 2000, price_display = 'fixed' where id = t.e('b2');
  update public.catalog_suggestions set product_id = t.e('b3') where service_id = t.e('a1') and product_id = t.e('b4');  -- the gel's place
  update public.catalog_items set name = repeat('Oil ', 25) where id = t.e('b3');
  set local role service_role;
  declare v text := (select x.context ->> 'aftercare_products' from public.routine_targets(r, 50) x where x.contact_id = t.e('02'));
  begin
    assert char_length(v) <= 300 and v like 'Spray%(1,250,000 XAF), Oil%(4,000 XAF), Edge%(2,000 XAF)', v;
    assert v not like '%  %' and v like 'Spray Spray%…%', v;
  end;
  -- A product turned into a service is not suggested.
  set local role postgres;
  update public.catalog_items set item_type = 'service', duration_mins = 30, stock_quantity = null where id = t.e('b2');
  set local role service_role;
  assert not exists (select 1 from public.visit_product_suggestions(current_setting('t.v2')::uuid) x where x.product_id = t.e('b2'));
  -- About products with a utility template: offers all the same, consent needed.
  set local role postgres;
  update public.automation_routines set template_id = '7e000000-0000-4000-8000-000000000a13' where id = r;
  update public.contacts set marketing_opt_in = false where id = t.e('02');
  set local role service_role;
  assert not exists (select 1 from public.routine_targets(r, 50) x where x.contact_id = t.e('02')), 'no consent, no offer';
end $$;
rollback;

\echo '== A6 the realtime publication, where there is one'
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime' and not puballtables) then
    assert exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'product_reservations');
  end if;
end $$;

\echo 'aftercare: all passed'
