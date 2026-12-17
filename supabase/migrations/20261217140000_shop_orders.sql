-- Item 7: Orders from a WhatsApp link (shops).
-- Lets a shop share a page per product (/c/<key>/item/<id>) with a prefilled "Order on WhatsApp" button,
-- then track each order through Asked -> Quoted -> Paid -> Picked up (or Cancelled), with an optional
-- Mobile Money payment link from the business's own Fapshi account.

create type public.shop_order_status as enum ('asked', 'quoted', 'paid', 'picked_up', 'cancelled');

create table public.shop_orders (
  id                  uuid primary key default gen_random_uuid(),
  business_id         uuid not null references public.businesses (id) on delete cascade,
  contact_id          uuid references public.contacts (id) on delete set null,
  catalog_item_id     uuid references public.catalog_items (id) on delete set null,
  item_name           text not null,
  quantity            integer not null default 1,
  unit_price          integer,
  total_amount        integer,
  customer_name       text,
  customer_phone      text,
  status              public.shop_order_status not null default 'asked',
  payment_link        text,
  checkout_payment_id uuid references public.checkout_payments (id) on delete set null,
  notes               text,
  created_by          uuid references auth.users (id) on delete set null,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),

  constraint shop_orders_item_name_valid check (char_length(btrim(item_name)) between 1 and 120),
  constraint shop_orders_qty_valid check (quantity between 1 and 100),
  constraint shop_orders_unit_price_valid check (unit_price is null or unit_price between 0 and 100000000),
  constraint shop_orders_total_valid check (total_amount is null or total_amount between 0 and 1000000000),
  constraint shop_orders_notes_valid check (notes is null or char_length(notes) <= 1000),
  constraint shop_orders_customer_name_valid check (customer_name is null or char_length(customer_name) <= 120),
  constraint shop_orders_customer_phone_valid check (customer_phone is null or char_length(customer_phone) <= 40),
  constraint shop_orders_payment_link_valid check (payment_link is null or char_length(payment_link) <= 500)
);

create index shop_orders_business_idx on public.shop_orders (business_id, created_at desc);
create index shop_orders_status_idx on public.shop_orders (business_id, status);

-- Keep planner statistics closed on all user-data columns (39_row_estimates.sql).
alter table public.shop_orders
  alter column item_name set statistics 0,
  alter column quantity set statistics 0,
  alter column unit_price set statistics 0,
  alter column total_amount set statistics 0,
  alter column customer_name set statistics 0,
  alter column customer_phone set statistics 0,
  alter column status set statistics 0,
  alter column payment_link set statistics 0,
  alter column notes set statistics 0;

alter table public.shop_orders enable row level security;

create policy "The team reads its shop orders"
  on public.shop_orders for select to authenticated
  using (business_id = any ((select private.business_ids())::uuid[]));

create policy "The team creates its shop orders"
  on public.shop_orders for insert to authenticated
  with check (business_id = any ((select private.business_ids())::uuid[]));

create policy "The team updates its shop orders"
  on public.shop_orders for update to authenticated
  using (business_id = any ((select private.business_ids())::uuid[]))
  with check (business_id = any ((select private.business_ids())::uuid[]));

create policy "Owners and managers delete shop orders"
  on public.shop_orders for delete to authenticated
  using (business_id = any ((select private.managed_business_ids())::uuid[]));

revoke all on table public.shop_orders from public, anon, authenticated;
grant select, insert, update, delete on table public.shop_orders to authenticated;
grant all on table public.shop_orders to service_role;

create trigger shop_orders_set_updated_at
  before update on public.shop_orders
  for each row execute function private.set_updated_at();

create trigger audit after insert or update or delete on public.shop_orders for each row
  execute function private.audit_change('item_name', 'status', 'total_amount');

-- Public product detail for /c/<key>/item/<id> (service_role only).
create or replace function public.public_storefront_item(p_key text, p_item_id uuid)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  v_settings record;
  v_item     record;
begin
  select s.business_id, s.business_name, s.customer_language, s.whatsapp_display_phone_number, s.checkin_slug, s.web_booking_enabled
    into v_settings
    from public.business_settings s
    join public.businesses b on b.id = s.business_id
   where s.app_key = lower(btrim(coalesce(p_key, '')))
     and b.status = 'active';
  if not found then
    return null;
  end if;

  select i.id, i.item_type, i.name, i.description, i.image_urls, i.price_amount, i.price_display, i.duration_mins, i.stock_quantity,
         i.bookable_on_whatsapp, c.name as category_name
    into v_item
    from public.catalog_items i
    join public.catalog_categories c on c.id = i.category_id
   where i.id = p_item_id
     and i.business_id = v_settings.business_id
     and i.is_active
     and c.is_active
     and i.archived_at is null;
  if not found then
    return null;
  end if;

  return jsonb_build_object(
    'business_id',     v_settings.business_id,
    'business_name',   v_settings.business_name,
    'language',        v_settings.customer_language,
    'whatsapp_number', v_settings.whatsapp_display_phone_number,
    'booking_slug',    case when v_settings.web_booking_enabled then v_settings.checkin_slug else null end,
    'id',              v_item.id,
    'item_type',       v_item.item_type,
    'name',            v_item.name,
    'category_name',   v_item.category_name,
    'description',     v_item.description,
    'image_urls',      to_jsonb(coalesce(v_item.image_urls, '{}'::text[])),
    'price_amount',    v_item.price_amount,
    'price_display',   v_item.price_display,
    'duration_mins',   v_item.duration_mins,
    'in_stock',        (v_item.stock_quantity is null or v_item.stock_quantity > 0),
    'bookable',        v_item.bookable_on_whatsapp
  );
end;
$$;

revoke all on function public.public_storefront_item(text, uuid) from public, anon, authenticated, service_role;
grant execute on function public.public_storefront_item(text, uuid) to service_role;

