\set ON_ERROR_STOP on
-- Shop orders from WhatsApp links (migration 20261217140000_shop_orders.sql).
-- Run after 45_no_show_protection.sql. Every block rolls back.
set timezone = 'UTC';

\echo '== SO1 team creates/updates orders, RLS isolates businesses, managers delete'
begin;
do $$
declare
  v_order uuid;
begin
  perform t.as_service();
  -- Staff of A creates an order for A (as authenticated with RLS active).
  assert t.team('0b', t.a(), format(
    'insert into public.shop_orders (business_id, item_name, quantity, unit_price, total_amount, customer_name, customer_phone) values (%L, %L, 2, 45000, 90000, %L, %L)',
    t.a(), 'Wig 24 inch', 'Sarah', '+237670000099'
  )) = 'no error', 'staff creates order';

  perform t.as_service();
  select id into v_order from public.shop_orders where business_id = t.a() and item_name = 'Wig 24 inch';
  assert v_order is not null, 'order exists';
  assert (select status from public.shop_orders where id = v_order) = 'asked', 'defaults to asked';

  assert t.team('0b', t.a(), format('update public.shop_orders set status = %L where id = %L', 'quoted', v_order)) = 'no error', 'staff updates status';
  perform t.as_service();
  assert (select status from public.shop_orders where id = v_order) = 'quoted', 'status updated to quoted';

  -- Staff cannot delete (owner/manager only).
  perform t.team('0b', t.a(), format('delete from public.shop_orders where id = %L', v_order));
  perform t.as_service();
  assert exists (select 1 from public.shop_orders where id = v_order), 'staff delete blocked by RLS';

  -- Another business (B) cannot update or delete A's order.
  perform t.team('0f', t.b(), format('delete from public.shop_orders where id = %L', v_order));
  perform t.as_service();
  assert exists (select 1 from public.shop_orders where id = v_order), 'B cannot delete A order';

  -- Owner of A can delete.
  assert t.team('0c', t.a(), format('delete from public.shop_orders where id = %L', v_order)) = 'no error', 'owner deletes order';
  perform t.as_service();
  assert not exists (select 1 from public.shop_orders where id = v_order), 'order deleted by owner';
end $$;
rollback;

\echo '== SO2 public_storefront_item returns active product and hides archived/wrong key'
begin;
do $$
declare
  v_key text;
  v_cat uuid;
  v_item uuid;
  v_res jsonb;
begin
  perform t.as_service();
  select app_key into v_key from public.business_settings where business_id = t.a();
  insert into public.catalog_categories (business_id, name, kind, is_active)
  values (t.a(), 'Hair Products', 'product', true)
  returning id into v_cat;
  insert into public.catalog_items (business_id, category_id, item_type, name, price_amount, price_display, is_active, stock_quantity)
  values (t.a(), v_cat, 'product', 'Argan Oil', 8500, 'fixed', true, 5)
  returning id into v_item;

  v_res := public.public_storefront_item(v_key, v_item);
  assert v_res is not null, 'active product returned';
  assert v_res ->> 'name' = 'Argan Oil', 'name matches';
  assert (v_res ->> 'price_amount')::integer = 8500, 'price matches';
  assert (v_res ->> 'in_stock')::boolean = true, 'in_stock true';

  -- Wrong key returns null.
  assert public.public_storefront_item('wrongkey', v_item) is null, 'wrong key returns null';

  -- Archived item returns null.
  update public.catalog_items set archived_at = now() where id = v_item;
  assert public.public_storefront_item(v_key, v_item) is null, 'archived item hidden';
end $$;
rollback;

\echo '== all passed'

