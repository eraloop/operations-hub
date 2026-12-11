-- =============================================================================
-- Stock by unit (step 10a, the laptop reseller)
--
--   1. A product can be tracked by unit (catalog_items.tracked_by_unit): each
--      item in stock is its own record (product_units: serial number, grade,
--      battery health, specs, its own price and photos). Its stock count is
--      the number of units for sale, kept by the database.
--   2. A visit sells a unit: its line names it (visit_items.product_unit_id,
--      one per line). Once the visit is completed the unit is sold (to whom,
--      when, at what price, until when its warranty runs, from the product's
--      warranty_days); a visit undone or edited gives it back.
--   3. save_staff_visit (as in 20261210140000) takes and checks the unit of
--      each line.
-- Product stock by unit, without suppliers or accounting: decision 23.
-- =============================================================================


-- =============================================================================
-- 1. Products tracked by unit
-- =============================================================================

alter table public.catalog_items
  add column tracked_by_unit  boolean not null default false,
  add column warranty_days    integer,
  add constraint catalog_items_tracked_by_unit_valid check (not tracked_by_unit or item_type = 'product'),
  add constraint catalog_items_warranty_valid check (warranty_days is null or warranty_days between 0 and 1825);

comment on column public.catalog_items.tracked_by_unit is
  'Each item in stock is its own record (product_units); stock_quantity is then the number of units for sale, kept by the database.';
comment on column public.catalog_items.warranty_days is
  'Days of warranty from the day an item is sold (shown on the receipt and the customer''s page).';

-- Every photo an https link.
create or replace function private.https_urls(p_urls text[])
returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce(bool_and(u is not null and u ~ '^https://[^[:space:]]+$'), true) from unnest(p_urls) u;
$$;

create table public.product_units (
  id               uuid primary key default gen_random_uuid(),
  business_id      uuid not null default private.current_business_id() references public.businesses (id) on delete cascade,
  catalog_item_id  uuid not null,
  serial           text,
  --   new; a: like new; b: light signs of use; c: visible wear.
  grade            text not null default 'a',
  battery_health   integer,
  -- One line, e.g. "i7-8650U · 16 GB · 512 GB SSD · 14" FHD".
  specs            text,
  -- For the team only.
  notes            text,
  -- Null: the product's price.
  price_amount     integer,
  image_urls       text[] not null default '{}',
  -- Kept back, not for sale (in repair, set aside by the team).
  withdrawn        boolean not null default false,
  received_on      date not null default (now() at time zone 'UTC')::date,
  -- Sold, by the completed visit that sold it (kept by the database). A sale
  -- stays a sale when its visit or customer is deleted later.
  sold_visit_id    uuid,
  sold_contact_id  uuid,
  sold_at          timestamptz,
  sold_price       integer,
  warranty_until   date,
  status           text generated always as (
                     case when sold_at is not null then 'sold' when withdrawn then 'withdrawn' else 'available' end
                   ) stored,
  created_by       uuid default auth.uid() references auth.users (id) on delete set null,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),

  constraint product_units_business_id_id_key unique (business_id, id),
  constraint product_units_item_fkey foreign key (business_id, catalog_item_id)
    references public.catalog_items (business_id, id) on delete restrict,
  constraint product_units_sold_visit_fkey foreign key (business_id, sold_visit_id)
    references public.visits (business_id, id) on delete set null (sold_visit_id),
  constraint product_units_sold_contact_fkey foreign key (business_id, sold_contact_id)
    references public.contacts (business_id, id) on delete set null (sold_contact_id),
  constraint product_units_serial_valid check (serial is null or (btrim(serial) <> '' and char_length(serial) <= 60 and serial !~ '[[:cntrl:]]')),
  constraint product_units_grade_valid check (grade in ('new', 'a', 'b', 'c')),
  constraint product_units_battery_valid check (battery_health is null or battery_health between 0 and 100),
  constraint product_units_specs_valid check (specs is null or char_length(specs) <= 200),
  constraint product_units_notes_valid check (notes is null or char_length(notes) <= 1000),
  constraint product_units_price_valid check (price_amount is null or price_amount between 0 and 100000000),
  constraint product_units_sold_price_valid check (sold_price is null or sold_price between 0 and 100000000),
  constraint product_units_images_limit check (cardinality(image_urls) <= 6),
  constraint product_units_images_https check (private.https_urls(image_urls))
);

-- One serial number per business (written as one likes).
create unique index product_units_serial_key on public.product_units (business_id, lower(serial)) where serial is not null;
create index product_units_item_idx on public.product_units (catalog_item_id, status);
create index product_units_business_idx on public.product_units (business_id, status, received_on desc);
create index product_units_sold_visit_idx on public.product_units (sold_visit_id) where sold_visit_id is not null;
create index product_units_sold_contact_idx on public.product_units (sold_contact_id) where sold_contact_id is not null;

comment on table public.product_units is
  'Items in stock one by one (a laptop: serial, grade, battery), of a product tracked by unit; sold by a completed visit.';

alter table public.product_units
  alter column serial set statistics 0,
  alter column specs set statistics 0,
  alter column notes set statistics 0;

create trigger set_updated_at before update on public.product_units for each row execute function private.set_updated_at();
create trigger keep_business before update of business_id on public.product_units
  for each row when (new.business_id is distinct from old.business_id) execute function private.keep_business();

-- A unit is added to (or moved to) a product tracked by unit; one sold stays
-- with its product, is never kept back, and what it was sold as (serial,
-- grade, battery, specs, price) only the owner corrects. Texts trimmed (an
-- empty serial is none).
create or replace function private.product_unit_valid()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- Any space around a serial number (also a no-break space) is none of it.
  new.serial := nullif(regexp_replace(new.serial, '^[[:space:]' || chr(160) || ']+|[[:space:]' || chr(160) || ']+$', '', 'g'), '');
  new.specs := nullif(btrim(regexp_replace(new.specs, '\s+', ' ', 'g')), '');
  new.notes := nullif(btrim(new.notes), '');
  if (tg_op = 'INSERT' or new.catalog_item_id is distinct from old.catalog_item_id) and not exists (
    select 1 from public.catalog_items ci
     where ci.id = new.catalog_item_id and ci.item_type = 'product' and ci.tracked_by_unit
  ) then
    raise exception 'Units belong to a product tracked by unit' using errcode = 'check_violation', hint = 'not_tracked';
  end if;
  if tg_op = 'UPDATE' and old.sold_at is not null then
    if new.catalog_item_id is distinct from old.catalog_item_id or (new.withdrawn and not old.withdrawn) then
      raise exception 'A unit sold stays with its product and its sale' using errcode = 'check_violation', hint = 'unit_sold';
    end if;
    if (new.serial, new.grade, new.battery_health, new.specs, new.price_amount, new.received_on)
         is distinct from (old.serial, old.grade, old.battery_health, old.specs, old.price_amount, old.received_on)
       and not private.is_service_role()
       and not (old.business_id = any ((select private.owned_business_ids())::uuid[])) then
      raise exception 'Only the owner corrects a unit sold' using errcode = 'check_violation', hint = 'unit_sold_locked';
    end if;
  end if;
  return new;
end;
$$;

create trigger product_unit_valid before insert or update on public.product_units
  for each row execute function private.product_unit_valid();

-- How many units of a product are for sale.
create or replace function private.units_for_sale(p_catalog_item_id uuid)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select count(*)::integer from public.product_units u where u.catalog_item_id = p_catalog_item_id and u.status = 'available';
$$;

-- The stock count of a product tracked by unit is its units for sale, whatever
-- else writes it (a checkout's deduction, an edit).
create or replace function private.unit_stock_count()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  new.stock_quantity := private.units_for_sale(new.id);
  new.in_stock := new.stock_quantity > 0;
  return new;
end;
$$;

create trigger unit_stock_count before insert or update on public.catalog_items
  for each row when (new.tracked_by_unit) execute function private.unit_stock_count();

-- Tracking by unit stops only for a product without units: one with units
-- (sold ones too: its sales and warranties refer to them) stays tracked; it
-- can be archived.
create or replace function private.untrack_units_valid()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (select 1 from public.product_units u where u.catalog_item_id = new.id) then
    raise exception 'This product has units' using errcode = 'check_violation', hint = 'has_units';
  end if;
  return new;
end;
$$;

create trigger untrack_units_valid before update of tracked_by_unit on public.catalog_items
  for each row when (old.tracked_by_unit and not new.tracked_by_unit) execute function private.untrack_units_valid();

-- A unit added, sold, given back, kept back or moved: its products count again.
create or replace function private.recount_unit_stock()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.catalog_items ci
     set stock_quantity = private.units_for_sale(ci.id)
   where ci.tracked_by_unit
     and ci.id in (
       select x from unnest(array[
         case when tg_op <> 'INSERT' then old.catalog_item_id end,
         case when tg_op <> 'DELETE' then new.catalog_item_id end
       ]) x where x is not null
     );
  -- That waited for the product's row: tracking stopped meanwhile would strand a unit not sold.
  if tg_op <> 'DELETE' and new.sold_at is null
     and exists (select 1 from public.catalog_items ci where ci.id = new.catalog_item_id and not ci.tracked_by_unit) then
    raise exception 'Units belong to a product tracked by unit' using errcode = 'check_violation', hint = 'not_tracked';
  end if;
  return null;
end;
$$;

-- The services' names kept in the settings (20261205100100) change only with
-- what they are made of: not with a stock count (a unit sold, a deduction).
drop trigger if exists sync_catalog_service_names on public.catalog_items;
create trigger sync_catalog_service_names
  after insert or delete or update of business_id, name, item_type, is_active, archived_at, bookable_on_whatsapp, sort_order
  on public.catalog_items
  for each row execute function private.sync_catalog_service_names();

create trigger recount_unit_stock after insert or delete or update of catalog_item_id, withdrawn, sold_at on public.product_units
  for each row execute function private.recount_unit_stock();

alter table public.product_units enable row level security;
create policy "Members can read units"
  on public.product_units for select to authenticated
  using (business_id = any ((select private.business_ids())::uuid[]));
create policy "Members can add units"
  on public.product_units for insert to authenticated
  with check (business_id = any ((select private.business_ids())::uuid[]));
create policy "Members can change units"
  on public.product_units for update to authenticated
  using (business_id = any ((select private.business_ids())::uuid[]))
  with check (business_id = any ((select private.business_ids())::uuid[]));
-- Never one sold (nor one on a visit: the visit's line keeps it).
create policy "Owners can delete units not sold"
  on public.product_units for delete to authenticated
  using (business_id = any ((select private.owned_business_ids())::uuid[]) and sold_at is null);

revoke all on table public.product_units from public, anon, authenticated;
grant select, delete on table public.product_units to authenticated;
grant insert (catalog_item_id, serial, grade, battery_health, specs, notes, price_amount, image_urls, withdrawn, received_on),
      update (catalog_item_id, serial, grade, battery_health, specs, notes, price_amount, image_urls, withdrawn, received_on)
   on table public.product_units to authenticated;
grant all on table public.product_units to service_role;


-- =============================================================================
-- 2. Visits sell units
-- =============================================================================

alter table public.visit_items
  add column product_unit_id uuid,
  add constraint visit_items_unit_fkey foreign key (business_id, product_unit_id)
    references public.product_units (business_id, id) on delete restrict,
  add constraint visit_items_unit_one check (product_unit_id is null or quantity = 1);

create index visit_items_unit_idx on public.visit_items (product_unit_id) where product_unit_id is not null;

comment on column public.visit_items.product_unit_id is
  'The unit this line sells (a product tracked by unit): sold once the visit is completed.';

-- Units sold at a visit: those on its lines once it is completed, to its
-- customer, at the line's price, with the product's warranty from the day of
-- the visit; given back when the visit is no longer completed or no longer has
-- them. However the visit is completed (checkout, the floor's status button,
-- an appointment completed). A unit it already sold keeps its day and warranty
-- (its price follows the line).
create or replace function private.sync_visit_units()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_line  record;
  v_tz    text;
  v_day   date;
begin
  -- Its units locked by id first, as a checkout locks them.
  perform 1 from public.product_units u where u.sold_visit_id = new.id order by u.id for update;
  update public.product_units u
     set sold_visit_id = null, sold_contact_id = null, sold_at = null, sold_price = null, warranty_until = null
   where u.sold_visit_id = new.id
     and (new.status <> 'completed' or not exists (
           select 1 from public.visit_items vi where vi.visit_id = new.id and vi.product_unit_id = u.id
         ));
  if new.status <> 'completed' then
    return null;
  end if;
  -- Becoming completed: a product tracked by unit is sold by unit (a visit completed before its product was
  -- tracked stays as it was).
  if (tg_op = 'INSERT' or old.status is distinct from 'completed') and exists (
    select 1 from public.visit_items vi
      join public.catalog_items ci on ci.id = vi.catalog_item_id
     where vi.visit_id = new.id and vi.product_unit_id is null and ci.tracked_by_unit
  ) then
    raise exception 'Choose which unit is sold' using errcode = 'check_violation', hint = 'unit_required';
  end if;
  select s.timezone into v_tz from public.business_settings s where s.business_id = new.business_id;
  v_day := (coalesce(new.completed_at, now()) at time zone coalesce(v_tz, 'UTC'))::date;
  for v_line in
    select vi.product_unit_id, vi.catalog_item_id, vi.unit_price, ci.warranty_days
      from public.visit_items vi
      left join public.catalog_items ci on ci.id = vi.catalog_item_id
     where vi.visit_id = new.id and vi.product_unit_id is not null
     order by vi.product_unit_id
  loop
    -- Already sold by this visit: only its price (and customer) follow the line, when they changed.
    if exists (select 1 from public.product_units u where u.id = v_line.product_unit_id and u.sold_visit_id = new.id) then
      update public.product_units u
         set sold_price = v_line.unit_price, sold_contact_id = new.contact_id
       where u.id = v_line.product_unit_id
         and (u.sold_price is distinct from v_line.unit_price or u.sold_contact_id is distinct from new.contact_id);
      continue;
    end if;
    update public.product_units u
       set sold_visit_id   = new.id,
           sold_contact_id = new.contact_id,
           sold_at         = coalesce(new.completed_at, now()),
           sold_price      = v_line.unit_price,
           warranty_until  = case when v_line.warranty_days is not null then v_day + v_line.warranty_days end
     where u.id = v_line.product_unit_id
       and u.sold_at is null and not u.withdrawn
       and u.catalog_item_id is not distinct from v_line.catalog_item_id;
    if not found then
      if exists (select 1 from public.product_units u where u.id = v_line.product_unit_id and u.catalog_item_id is distinct from v_line.catalog_item_id) then
        raise exception 'A unit is on the line of another product' using errcode = 'check_violation', hint = 'unit_mismatch';
      end if;
      if exists (select 1 from public.product_units u where u.id = v_line.product_unit_id and u.sold_at is null and u.withdrawn) then
        raise exception 'A unit on this visit is not for sale' using errcode = 'check_violation', hint = 'unit_withdrawn';
      end if;
      raise exception 'A unit on this visit was sold at another visit' using errcode = 'check_violation', hint = 'unit_sold';
    end if;
  end loop;
  return null;
end;
$$;

-- Before the visit's own completion trigger (by name: after visits_check_package_lines, before
-- visits_finalize_checkout_and_stock): units are locked before products, on every path.
create trigger visits_claim_units after insert or update on public.visits
  for each row execute function private.sync_visit_units();


-- =============================================================================
-- 3. The checkout names each line's unit (as in 20261210140000)
-- =============================================================================

-- As in 20261210140000_prepaid_packages.sql, with the unit of each line.
create or replace function public.save_staff_visit(
  p_visit_id           uuid,
  p_contact_id         uuid,
  p_status             public.visit_status,
  p_items              jsonb                 default '[]'::jsonb,
  p_request_notes      text                  default null,
  p_staff_notes        text                  default null,
  p_redeem_offer_id    uuid                  default null,
  p_served_by          uuid                  default null,
  p_payment_method     public.visit_payment_method default null,
  p_amount_paid        integer               default null,
  p_discount_amount    integer               default null,
  p_payment_reference  text                  default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_business_id       uuid := private.current_business_id();
  v_timezone          text;
  v_today             date;
  v_visit_id          uuid;
  v_prev_deducted     boolean := false;
  v_resolved_staff    uuid;
  v_subtotal          integer;
  v_has_priced_items  boolean := false;
  v_offer_pct         integer := 0;
  v_discount          integer := 0;
  v_paid              integer;
  v_contact_id        uuid;
  v_completed_at      timestamptz;
  v_visit_day         date;
  v_line              record;
  v_package           public.customer_packages;
  v_package_amount    integer := 0;
  v_prev_status       public.visit_status;
  v_kept              jsonb := '{}'::jsonb;
  v_had               integer;
  v_unit              record;
  v_unitless          jsonb := '{}'::jsonb;
  v_units_before      uuid[] := '{}';
begin
  if v_business_id is null or not (v_business_id = any (private.business_ids())) then
    raise exception 'Only members of the business can record visits' using errcode = 'insufficient_privilege';
  end if;
  if jsonb_typeof(coalesce(p_items, '[]'::jsonb)) <> 'array' then
    raise exception 'p_items must be a JSON array' using errcode = 'invalid_parameter_value';
  end if;

  if p_served_by is not null then
    select bm.user_id into v_resolved_staff
      from public.business_members bm
     where bm.business_id = v_business_id and bm.user_id = p_served_by;
  end if;

  select s.timezone into v_timezone from public.business_settings s where s.business_id = v_business_id;
  v_today := (now() at time zone coalesce(v_timezone, 'UTC'))::date;

  if p_visit_id is not null then
    select v.id, v.stock_deducted, v.status into v_visit_id, v_prev_deducted, v_prev_status
      from public.visits v
     where v.id = p_visit_id and v.business_id = v_business_id
     for update;
    if v_visit_id is null then
      raise exception 'Visit not found' using errcode = 'no_data_found';
    end if;

    -- The packages this save touches (its lines and the visit's), locked before
    -- any line changes, in one order: two checkouts on a package take turns.
    perform 1
       from public.customer_packages cp
      where cp.business_id = v_business_id
        and cp.id in (
          select (e ->> 'customer_package_id')::uuid
            from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) e
           where nullif(e ->> 'customer_package_id', '') is not null
          union
          select vi.customer_package_id from public.visit_items vi where vi.visit_id = v_visit_id
        )
      order by cp.id
        for no key update;
    -- The units this save names and those on the visit's lines, locked after its packages and before any
    -- stock or line: two checkouts of one unit take turns (units, then products, on every path).
    perform 1
       from public.product_units u
      where u.business_id = v_business_id
        and u.id in (
          select (e ->> 'product_unit_id')::uuid
            from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) e
           where nullif(e ->> 'product_unit_id', '') is not null
          union
          select vi.product_unit_id from public.visit_items vi where vi.visit_id = v_visit_id and vi.product_unit_id is not null
        )
      order by u.id
        for update;
    -- What packages paid on it when it was completed already: those uses were made, they stay as they were.
    if v_prev_status = 'completed' then
      select coalesce(jsonb_object_agg(x.package_id, x.quantity), '{}'::jsonb)
        into v_kept
        from (
          select vi.customer_package_id as package_id, sum(vi.quantity)::integer as quantity
            from public.visit_items vi
           where vi.visit_id = v_visit_id and vi.customer_package_id is not null
           group by vi.customer_package_id
        ) x;
    end if;
    -- The units already on its lines: an open visit keeps one sold elsewhere, kept back or moved meanwhile
    -- until it is completed (it can be saved, cancelled); it never takes one.
    select coalesce(array_agg(vi.product_unit_id), '{}') into v_units_before
      from public.visit_items vi
     where vi.visit_id = v_visit_id and vi.product_unit_id is not null;
    -- Lines of products tracked by unit it was completed with, without a unit (sold before their product
    -- was tracked): they stay as they were.
    if v_prev_status = 'completed' then
      select coalesce(jsonb_object_agg(x.item, x.quantity), '{}'::jsonb)
        into v_unitless
        from (
          select vi.catalog_item_id as item, sum(vi.quantity)::integer as quantity
            from public.visit_items vi
            join public.catalog_items ci on ci.id = vi.catalog_item_id
           where vi.visit_id = v_visit_id and vi.product_unit_id is null and ci.tracked_by_unit
           group by vi.catalog_item_id
        ) x;
    end if;

    -- If stock was previously deducted for this visit, restore it before replacing items or changing status.
    if v_prev_deducted then
      update public.catalog_items ci
         set stock_quantity = ci.stock_quantity + agg.qty,
             in_stock       = (ci.stock_quantity + agg.qty) > 0
        from (
          select vi.catalog_item_id, sum(vi.quantity)::integer as qty
            from public.visit_items vi
           where vi.visit_id = v_visit_id
             and vi.business_id = v_business_id
             and vi.item_type = 'product'
             and vi.catalog_item_id is not null
           group by vi.catalog_item_id
        ) agg
       where ci.id = agg.catalog_item_id
         and ci.business_id = v_business_id
         and ci.stock_quantity is not null;
    end if;

    delete from public.visit_items vi where vi.visit_id = v_visit_id and vi.business_id = v_business_id;
  else
    perform 1
       from public.customer_packages cp
      where cp.business_id = v_business_id
        and cp.id in (
          select (e ->> 'customer_package_id')::uuid
            from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) e
           where nullif(e ->> 'customer_package_id', '') is not null
        )
      order by cp.id
        for no key update;
    -- The units this save names and those on the visit's lines, locked after its packages and before any
    -- stock or line: two checkouts of one unit take turns (units, then products, on every path).
    perform 1
       from public.product_units u
      where u.business_id = v_business_id
        and u.id in (
          select (e ->> 'product_unit_id')::uuid
            from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) e
           where nullif(e ->> 'product_unit_id', '') is not null
          union
          select vi.product_unit_id from public.visit_items vi where vi.visit_id = v_visit_id and vi.product_unit_id is not null
        )
      order by u.id
        for update;
    insert into public.visits (
      business_id, contact_id, status, source, request_notes, staff_notes, served_by, stock_deducted
    )
    values (
      v_business_id, p_contact_id, p_status, 'manual',
      nullif(btrim(p_request_notes), ''), nullif(btrim(p_staff_notes), ''),
      coalesce(v_resolved_staff, auth.uid()),
      (p_status = 'completed')
    )
    returning id into v_visit_id;
  end if;

  insert into public.visit_items (
    business_id, visit_id, catalog_item_id, category_id, item_type, item_name, category_name, quantity, unit_price, duration_mins,
    customer_package_id, product_unit_id
  )
  select v_business_id,
         v_visit_id,
         ci.id,
         coalesce(ci.category_id, raw.category_id),
         coalesce(ci.item_type, coalesce(raw.item_type, 'service')),
         coalesce(ci.name, btrim(raw.item_name)),
         coalesce(cat.name, btrim(raw.category_name)),
         case when pu.id is not null then 1 else greatest(least(coalesce(raw.quantity, 1), 100), 1) end,
         coalesce(raw.unit_price, pu.price_amount, ci.price_amount),
         coalesce(raw.duration_mins, ci.duration_mins),
         raw.customer_package_id,
         pu.id
    from jsonb_to_recordset(coalesce(p_items, '[]'::jsonb)) as raw(
           catalog_item_id      uuid,
           category_id          uuid,
           item_type            public.catalog_item_type,
           item_name            text,
           category_name        text,
           quantity             integer,
           unit_price           integer,
           duration_mins        integer,
           customer_package_id  uuid,
           product_unit_id      uuid
         )
    left join public.catalog_items ci
      on ci.id = raw.catalog_item_id and ci.business_id = v_business_id
    left join public.catalog_categories cat
      on cat.id = coalesce(ci.category_id, raw.category_id) and cat.business_id = v_business_id
    left join public.product_units pu
      on pu.id = raw.product_unit_id and pu.business_id = v_business_id
   where coalesce(ci.name, nullif(btrim(raw.item_name), '')) is not null;

  -- Units (locked above): each one of its line's product, on one line; when completing, for sale or already
  -- sold by this visit. A product tracked by unit is sold by unit (lines it was completed with before stay).
  for v_unit in
    select u.id, u.catalog_item_id, u.sold_at, u.sold_visit_id, u.withdrawn, vi.catalog_item_id as line_item
      from public.visit_items vi
      join public.product_units u on u.id = vi.product_unit_id
     where vi.visit_id = v_visit_id
     order by u.id
  loop
    if v_unit.catalog_item_id is distinct from v_unit.line_item
       and (p_status = 'completed' or not (v_unit.id = any (v_units_before))) then
      raise exception 'A unit is on the line of another product' using errcode = 'check_violation', hint = 'unit_mismatch';
    end if;
    if v_unit.sold_at is not null and v_unit.sold_visit_id is distinct from v_visit_id
       and (p_status = 'completed' or not (v_unit.id = any (v_units_before))) then
      raise exception 'A unit on this visit was sold at another visit' using errcode = 'check_violation', hint = 'unit_sold';
    end if;
    if v_unit.withdrawn and v_unit.sold_visit_id is distinct from v_visit_id
       and (p_status = 'completed' or not (v_unit.id = any (v_units_before))) then
      raise exception 'A unit on this visit is not for sale' using errcode = 'check_violation', hint = 'unit_withdrawn';
    end if;
  end loop;
  if exists (
    select 1 from public.visit_items vi
     where vi.visit_id = v_visit_id and vi.product_unit_id is not null
     group by vi.product_unit_id having count(*) > 1
  ) then
    raise exception 'A unit is on two lines' using errcode = 'check_violation', hint = 'unit_twice';
  end if;
  if p_status = 'completed' and exists (
    select 1
      from (
        select vi.catalog_item_id as item, sum(vi.quantity)::integer as quantity
          from public.visit_items vi
          join public.catalog_items ci on ci.id = vi.catalog_item_id
         where vi.visit_id = v_visit_id and vi.product_unit_id is null and ci.tracked_by_unit
         group by vi.catalog_item_id
      ) x
     where x.quantity > coalesce((v_unitless ->> x.item::text)::integer, 0)
  ) then
    raise exception 'Choose which unit is sold' using errcode = 'check_violation', hint = 'unit_required';
  end if;

  select coalesce(sum(vi.unit_price * vi.quantity)::integer, 0),
         bool_or(vi.unit_price is not null)
    into v_subtotal, v_has_priced_items
    from public.visit_items vi
   where vi.visit_id = v_visit_id and vi.business_id = v_business_id;

  if not coalesce(v_has_priced_items, false) then
    v_subtotal := null;
  end if;

  -- Lines a prepaid package pays for: the customer's own package. Uses the
  -- visit already had (it was completed with them) stay as they were made;
  -- new ones need a package not cancelled, sold by the visit's day, for that
  -- service, and once the visit is completed, within its dates (the day of
  -- the visit) and uses (one per unit).
  select v.contact_id, v.completed_at, (coalesce(v.completed_at, now()) at time zone coalesce(v_timezone, 'UTC'))::date
    into v_contact_id, v_completed_at, v_visit_day
    from public.visits v
   where v.id = v_visit_id;
  for v_line in
    select vi.customer_package_id as package_id, sum(vi.quantity)::integer as quantity
      from public.visit_items vi
     where vi.visit_id = v_visit_id and vi.customer_package_id is not null
     group by vi.customer_package_id
     order by vi.customer_package_id
  loop
    select cp.* into v_package
      from public.customer_packages cp
     where cp.id = v_line.package_id and cp.business_id = v_business_id
       for no key update;
    if not found or v_package.contact_id <> v_contact_id then
      raise exception 'A package on this visit cannot be used' using errcode = 'check_violation', hint = 'package_unusable';
    end if;
    v_had := coalesce((v_kept ->> v_package.id::text)::integer, 0);
    continue when v_line.quantity <= v_had;
    if v_package.cancelled_at is not null then
      raise exception 'A package on this visit cannot be used' using errcode = 'check_violation', hint = 'package_unusable';
    end if;
    if exists (
      select 1
        from public.visit_items vi
        left join public.catalog_items ci on ci.id = vi.catalog_item_id
       where vi.visit_id = v_visit_id and vi.customer_package_id = v_package.id
         and (vi.item_type = 'service'
              and ((v_package.catalog_item_id is not null and vi.catalog_item_id = v_package.catalog_item_id)
                   or (v_package.category_id is not null and coalesce(ci.category_id, vi.category_id) = v_package.category_id))) is not true
    ) then
      raise exception 'A package pays only for its own service' using errcode = 'check_violation', hint = 'package_not_covering';
    end if;
    if v_visit_day < (v_package.sold_at at time zone coalesce(v_timezone, 'UTC'))::date then
      raise exception 'The package was sold after this visit' using errcode = 'check_violation', hint = 'package_later';
    end if;
    if p_status = 'completed' then
      if v_visit_day > v_package.expires_on then
        raise exception 'The package has expired' using errcode = 'check_violation', hint = 'package_expired';
      end if;
      if private.package_uses(v_package.id, v_visit_id) + v_line.quantity > v_package.uses_total then
        raise exception 'The package has no uses left for this' using errcode = 'check_violation', hint = 'package_used_up';
      end if;
    end if;
  end loop;
  select coalesce(sum(coalesce(vi.unit_price, 0) * vi.quantity), 0)::integer
    into v_package_amount
    from public.visit_items vi
   where vi.visit_id = v_visit_id and vi.customer_package_id is not null;

  if p_status = 'completed' then
    -- Deduct tracked product inventory quantities and auto-flip in_stock when reaching 0.
    update public.catalog_items ci
       set stock_quantity = greatest(ci.stock_quantity - agg.qty, 0),
           in_stock       = greatest(ci.stock_quantity - agg.qty, 0) > 0
      from (
        select vi.catalog_item_id, sum(vi.quantity)::integer as qty
          from public.visit_items vi
         where vi.visit_id = v_visit_id
           and vi.business_id = v_business_id
           and vi.item_type = 'product'
           and vi.catalog_item_id is not null
         group by vi.catalog_item_id
      ) agg
     where ci.id = agg.catalog_item_id
       and ci.business_id = v_business_id
       and ci.stock_quantity is not null;

    if p_redeem_offer_id is not null then
      update public.winback_offers o
         set status            = 'redeemed',
             redeemed_visit_id = v_visit_id,
             redeemed_at       = coalesce(o.redeemed_at, now())
       where o.id = p_redeem_offer_id
         and o.business_id = v_business_id
         and (o.status = 'issued' or o.redeemed_visit_id = v_visit_id)
         and o.valid_until >= v_today
      returning o.discount_percent into v_offer_pct;
    else
      select coalesce(o.discount_percent, 0) into v_offer_pct
        from public.winback_offers o
       where o.business_id = v_business_id and o.redeemed_visit_id = v_visit_id
       limit 1;
    end if;

    v_discount := greatest(
      coalesce(
        p_discount_amount,
        case when v_subtotal is not null and coalesce(v_offer_pct, 0) > 0
             then round(greatest(v_subtotal - v_package_amount, 0) * v_offer_pct / 100.0)::integer
             else 0
        end
      ),
      0
    );

    v_paid := case
      when p_amount_paid is not null then greatest(p_amount_paid, 0)
      when v_subtotal is not null then greatest(v_subtotal - v_package_amount - v_discount, 0)
      else null
    end;

    update public.visits v
       set status             = p_status,
           request_notes      = nullif(btrim(p_request_notes), ''),
           staff_notes        = nullif(btrim(p_staff_notes), ''),
           served_by          = coalesce(v_resolved_staff, v.served_by, auth.uid()),
           subtotal_amount    = v_subtotal,
           package_amount     = v_package_amount,
           discount_amount    = v_discount,
           amount_paid        = coalesce(v_paid, v.amount_paid),
           payment_method     = coalesce(p_payment_method, v.payment_method),
           payment_reference  = coalesce(nullif(btrim(p_payment_reference), ''), v.payment_reference),
           checked_out_at     = coalesce(
                                  case when p_payment_method is not null or p_amount_paid is not null then now() end,
                                  v.checked_out_at,
                                  now()
                                ),
           stock_deducted     = true
     where v.id = v_visit_id and v.business_id = v_business_id;

    perform private.refresh_contact_visits(
      coalesce(p_contact_id, (select v.contact_id from public.visits v where v.id = v_visit_id))
    );
  else
    update public.visits v
       set status          = p_status,
           request_notes   = nullif(btrim(p_request_notes), ''),
           staff_notes     = nullif(btrim(p_staff_notes), ''),
           served_by       = coalesce(v_resolved_staff, v.served_by, auth.uid()),
           subtotal_amount = v_subtotal,
           package_amount  = v_package_amount,
           discount_amount = coalesce(p_discount_amount, v.discount_amount, 0),
           stock_deducted  = false
     where v.id = v_visit_id and v.business_id = v_business_id;
  end if;

  return v_visit_id;
end;
$$;


-- =============================================================================
-- 4. Realtime and privileges
-- =============================================================================

-- The floor, the units list and the customer's page refresh when units change.
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime' and not puballtables)
     and not exists (
       select 1 from pg_publication_tables
        where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'product_units'
     ) then
    alter publication supabase_realtime add table public.product_units;
  end if;
end;
$$;

revoke all on function
  private.https_urls(text[]),
  private.product_unit_valid(),
  private.units_for_sale(uuid),
  private.unit_stock_count(),
  private.untrack_units_valid(),
  private.recount_unit_stock(),
  private.sync_visit_units()
from public, anon, authenticated;
-- Checked on every write of a unit (as its constraint): the writers run it.
grant execute on function private.https_urls(text[]) to authenticated, service_role;
