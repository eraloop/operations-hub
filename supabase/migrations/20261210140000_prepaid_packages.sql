-- =============================================================================
-- Prepaid packages (step 9d-1, the beauty pilot) and one booking at a time
--
--   1. packages: what a salon sells ahead ("5 knotless braids": a price, a
--      number of uses, how long it lasts), for one service or any service of a
--      category. The owner sets them up (Catalog, Packages).
--   2. customer_packages: a package sold to a customer at the counter (cash,
--      MoMo...): a copy of what it covers, its uses, its last day. Its uses are
--      the visit lines it paid for (visit_items.customer_package_id) in
--      completed visits, so editing or cancelling a visit gives them back. The
--      owner cancels one (the refund is theirs to make) or moves its last day.
--   3. Checkout: a line a package pays for is not collected again
--      (visits.package_amount); an offer's discount applies to the rest. A
--      booking a package covers needs no deposit. Package purchases count in
--      what a customer spent (total and last 12 months).
--   4. One booking at a time, on every route a customer books by (WhatsApp
--      list, assistant, booking page, waitlist): the customer's lock, then the
--      check again, at the booking itself. The team's bookings are not limited.
-- =============================================================================


-- =============================================================================
-- 1. Packages a salon sells
-- =============================================================================

create table public.packages (
  id               uuid primary key default gen_random_uuid(),
  business_id      uuid not null default private.current_business_id() references public.businesses (id) on delete cascade,
  name             text not null,
  -- What it pays for: one service, or any service of a category.
  catalog_item_id  uuid,
  category_id      uuid,
  uses             integer not null,
  price_amount     integer not null,
  -- From the day it is sold.
  valid_days       integer not null default 180,
  is_active        boolean not null default true,
  sort_order       integer not null default 0,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),

  constraint packages_business_id_id_key unique (business_id, id),
  constraint packages_item_fkey foreign key (business_id, catalog_item_id)
    references public.catalog_items (business_id, id) on delete restrict,
  constraint packages_category_fkey foreign key (business_id, category_id)
    references public.catalog_categories (business_id, id) on delete restrict,
  constraint packages_covers_one check (num_nonnulls(catalog_item_id, category_id) = 1),
  constraint packages_name_valid check (btrim(name) <> '' and char_length(name) <= 100),
  constraint packages_uses_range check (uses between 1 and 100),
  constraint packages_price_range check (price_amount between 0 and 100000000),
  constraint packages_valid_days_range check (valid_days between 7 and 1095),
  constraint packages_sort_order_range check (sort_order between 0 and 9999)
);

create index packages_business_idx on public.packages (business_id, sort_order, name);

alter table public.packages alter column name set statistics 0;
create index packages_item_idx on public.packages (catalog_item_id) where catalog_item_id is not null;
create index packages_category_idx on public.packages (category_id) where category_id is not null;

comment on table public.packages is
  'Prepaid packages a business sells: a number of uses of one service (or any service of a category) for a price, valid for some days.';

create trigger set_updated_at before update on public.packages for each row execute function private.set_updated_at();
create trigger keep_business before update of business_id on public.packages
  for each row when (new.business_id is distinct from old.business_id) execute function private.keep_business();

-- A package pays for services: a service of the catalogue, or a category of services.
create or replace function private.package_covers_services()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.catalog_item_id is not null and not exists (
    select 1 from public.catalog_items ci where ci.id = new.catalog_item_id and ci.item_type = 'service'
  ) then
    raise exception 'A package pays for a service' using errcode = 'check_violation';
  end if;
  if new.category_id is not null and not exists (
    select 1 from public.catalog_categories c where c.id = new.category_id and c.kind in ('service', 'mixed')
  ) then
    raise exception 'A package pays for a category of services' using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

create trigger package_covers_services before insert or update of catalog_item_id, category_id on public.packages
  for each row execute function private.package_covers_services();

alter table public.packages enable row level security;
create policy "Members can read packages"
  on public.packages for select to authenticated
  using (business_id = any ((select private.business_ids())::uuid[]));
create policy "Owners can manage packages"
  on public.packages for all to authenticated
  using (business_id = any ((select private.owned_business_ids())::uuid[]))
  with check (business_id = any ((select private.owned_business_ids())::uuid[]));

revoke all on table public.packages from public, anon, authenticated;
grant select, delete on table public.packages to authenticated;
grant insert (name, catalog_item_id, category_id, uses, price_amount, valid_days, is_active, sort_order),
      update (name, catalog_item_id, category_id, uses, price_amount, valid_days, is_active, sort_order)
  on table public.packages to authenticated;
grant all on table public.packages to service_role;


-- =============================================================================
-- 2. Packages sold to customers
-- =============================================================================

create table public.customer_packages (
  id                 uuid primary key default gen_random_uuid(),
  business_id        uuid not null default private.current_business_id() references public.businesses (id) on delete cascade,
  contact_id         uuid not null,
  package_id         uuid,
  -- What was sold, as it was then (the package may change or go).
  name               text not null,
  catalog_item_id    uuid,
  category_id        uuid,
  uses_total         integer not null,
  price_paid         integer not null,
  payment_method     public.visit_payment_method not null,
  payment_reference  text,
  sold_at            timestamptz not null default now(),
  sold_by            uuid references auth.users (id) on delete set null,
  -- Its last day (business time zone).
  expires_on         date not null,
  cancelled_at       timestamptz,
  cancelled_by       uuid references auth.users (id) on delete set null,
  cancel_note        text,
  -- What the customer got back when it was cancelled (the rest still counts as spent).
  refunded_amount    integer,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),

  constraint customer_packages_business_id_id_key unique (business_id, id),
  constraint customer_packages_contact_fkey foreign key (business_id, contact_id)
    references public.contacts (business_id, id) on delete cascade,
  constraint customer_packages_package_fkey foreign key (business_id, package_id)
    references public.packages (business_id, id) on delete set null (package_id),
  constraint customer_packages_item_fkey foreign key (business_id, catalog_item_id)
    references public.catalog_items (business_id, id) on delete restrict,
  constraint customer_packages_category_fkey foreign key (business_id, category_id)
    references public.catalog_categories (business_id, id) on delete restrict,
  constraint customer_packages_covers_one check (num_nonnulls(catalog_item_id, category_id) = 1),
  constraint customer_packages_name_valid check (btrim(name) <> '' and char_length(name) <= 100),
  constraint customer_packages_uses_range check (uses_total between 1 and 100),
  constraint customer_packages_price_range check (price_paid between 0 and 100000000),
  constraint customer_packages_reference_valid check (payment_reference is null or char_length(payment_reference) <= 120),
  constraint customer_packages_note_valid check (cancel_note is null or char_length(cancel_note) <= 300),
  constraint customer_packages_refund_valid check (
    (cancelled_at is null and refunded_amount is null)
    or (cancelled_at is not null and refunded_amount between 0 and price_paid)
  )
);

create index customer_packages_contact_idx on public.customer_packages (contact_id, expires_on desc);
create index customer_packages_business_sold_idx on public.customer_packages (business_id, sold_at desc);

comment on table public.customer_packages is
  'Prepaid packages sold to customers. Uses are the visit lines they paid for in completed visits. Written through the package functions.';

alter table public.customer_packages
  alter column name set statistics 0,
  alter column payment_reference set statistics 0,
  alter column cancel_note set statistics 0;

create trigger set_updated_at before update on public.customer_packages for each row execute function private.set_updated_at();
create trigger keep_business before update of business_id on public.customer_packages
  for each row when (new.business_id is distinct from old.business_id) execute function private.keep_business();

alter table public.customer_packages enable row level security;
create policy "Members can read customer packages"
  on public.customer_packages for select to authenticated
  using (business_id = any ((select private.business_ids())::uuid[]));

revoke all on table public.customer_packages from public, anon, authenticated;
grant select on table public.customer_packages to authenticated;
grant all on table public.customer_packages to service_role;

-- The visit lines a package paid for, and what that took off the visit.
alter table public.visit_items
  add column customer_package_id uuid,
  add constraint visit_items_customer_package_fkey foreign key (business_id, customer_package_id)
    references public.customer_packages (business_id, id) on delete set null (customer_package_id);
create index visit_items_customer_package_idx on public.visit_items (customer_package_id) where customer_package_id is not null;

alter table public.visits
  add column package_amount integer not null default 0,
  add constraint visits_package_amount_non_negative check (package_amount >= 0);

comment on column public.visit_items.customer_package_id is
  'The customer''s prepaid package that paid for this line (a use, once the visit is completed).';
comment on column public.visits.package_amount is
  'What prepaid packages paid for on this visit (their lines'' prices): not collected at checkout.';

-- Lines are written by save_staff_visit only: a package's uses are counted from
-- them (their quantity), and the visit's totals from their prices.
revoke insert, update, delete on table public.visit_items from authenticated;

-- How many uses a package has had: its lines in completed visits (one per unit), but for one visit.
create or replace function private.package_uses(p_customer_package_id uuid, p_except_visit uuid default null)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(sum(vi.quantity), 0)::integer
    from public.visit_items vi
    join public.visits v on v.id = vi.visit_id
   where vi.customer_package_id = p_customer_package_id
     and v.status = 'completed'
     and (p_except_visit is null or v.id <> p_except_visit);
$$;

-- A customer's packages with what is left of each: usable ones first. As the
-- caller sees them (members: their business).
create or replace function public.contact_packages(p_contact_id uuid)
returns table (
  id               uuid,
  name             text,
  catalog_item_id  uuid,
  category_id      uuid,
  covers           text,
  uses_total       integer,
  uses_used        integer,
  uses_left        integer,
  expires_on       date,
  state            text,
  price_paid       integer,
  payment_method   public.visit_payment_method,
  sold_at          timestamptz,
  cancelled_at     timestamptz,
  cancel_note      text,
  refunded_amount  integer
)
language sql
stable
set search_path = ''
as $$
  select cp.id, cp.name, cp.catalog_item_id, cp.category_id, coalesce(ci.name, cat.name),
         cp.uses_total, u.used, greatest(cp.uses_total - u.used, 0), cp.expires_on,
         case
           when cp.cancelled_at is not null then 'cancelled'
           when u.used >= cp.uses_total then 'used_up'
           when cp.expires_on < (now() at time zone s.timezone)::date then 'expired'
           else 'active'
         end,
         cp.price_paid, cp.payment_method, cp.sold_at, cp.cancelled_at, cp.cancel_note, cp.refunded_amount
    from public.customer_packages cp
    join public.business_settings s on s.business_id = cp.business_id
    left join public.catalog_items ci on ci.id = cp.catalog_item_id
    left join public.catalog_categories cat on cat.id = cp.category_id
   cross join lateral (
     select coalesce(sum(vi.quantity), 0)::integer as used
       from public.visit_items vi
       join public.visits v on v.id = vi.visit_id
      where vi.customer_package_id = cp.id and v.status = 'completed'
   ) u
   where cp.contact_id = p_contact_id
   order by (cp.cancelled_at is null and u.used < cp.uses_total and cp.expires_on >= (now() at time zone s.timezone)::date) desc,
            cp.expires_on, cp.sold_at desc;
$$;

-- The same for several customers at once (the floor), with whose each is.
create or replace function public.contacts_packages(p_contact_ids uuid[])
returns table (
  contact_id       uuid,
  id               uuid,
  name             text,
  catalog_item_id  uuid,
  category_id      uuid,
  covers           text,
  uses_total       integer,
  uses_used        integer,
  uses_left        integer,
  expires_on       date,
  state            text,
  price_paid       integer,
  sold_at          timestamptz,
  cancelled_at     timestamptz
)
language sql
stable
set search_path = ''
as $$
  select cp.contact_id, cp.id, cp.name, cp.catalog_item_id, cp.category_id, coalesce(ci.name, cat.name),
         cp.uses_total, u.used, greatest(cp.uses_total - u.used, 0), cp.expires_on,
         case
           when cp.cancelled_at is not null then 'cancelled'
           when u.used >= cp.uses_total then 'used_up'
           when cp.expires_on < (now() at time zone s.timezone)::date then 'expired'
           else 'active'
         end,
         cp.price_paid, cp.sold_at, cp.cancelled_at
    from public.customer_packages cp
    join public.business_settings s on s.business_id = cp.business_id
    left join public.catalog_items ci on ci.id = cp.catalog_item_id
    left join public.catalog_categories cat on cat.id = cp.category_id
   cross join lateral (
     select coalesce(sum(vi.quantity), 0)::integer as used
       from public.visit_items vi
       join public.visits v on v.id = vi.visit_id
      where vi.customer_package_id = cp.id and v.status = 'completed'
   ) u
   where cp.contact_id = any (p_contact_ids)
   order by cp.contact_id, cp.expires_on, cp.sold_at;
$$;

-- A member sells a package at the counter: paid there (cash, MoMo...), it
-- lasts valid_days from today (business time zone).
create or replace function public.sell_package(
  p_contact_id         uuid,
  p_package_id         uuid,
  p_price_paid         integer,
  p_payment_method     public.visit_payment_method,
  p_payment_reference  text default null
)
returns public.customer_packages
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_business  uuid;
  v_package   public.packages;
  v_tz        text;
  v_row       public.customer_packages;
begin
  select ct.business_id into v_business from public.contacts ct where ct.id = p_contact_id;
  if not found or not (v_business = any (private.business_ids())) then
    raise exception 'Customer not found' using errcode = 'no_data_found';
  end if;
  select p.* into v_package from public.packages p where p.id = p_package_id and p.business_id = v_business and p.is_active;
  if not found then
    raise exception 'Package not found' using errcode = 'no_data_found';
  end if;
  -- What it pays for is still offered.
  if v_package.catalog_item_id is not null and not exists (
    select 1 from public.catalog_items ci where ci.id = v_package.catalog_item_id and ci.is_active and ci.archived_at is null
  ) then
    raise exception 'The service of this package is no longer offered' using errcode = 'check_violation';
  end if;
  if p_price_paid is null or p_price_paid not between 0 and 100000000 then
    raise exception 'Enter what the customer paid' using errcode = 'invalid_parameter_value';
  end if;
  if p_payment_method is null then
    raise exception 'Choose how the customer paid' using errcode = 'invalid_parameter_value';
  end if;

  select s.timezone into v_tz from public.business_settings s where s.business_id = v_business;
  insert into public.customer_packages (
    business_id, contact_id, package_id, name, catalog_item_id, category_id, uses_total,
    price_paid, payment_method, payment_reference, sold_by, expires_on
  )
  values (
    v_business, p_contact_id, v_package.id, v_package.name, v_package.catalog_item_id, v_package.category_id, v_package.uses,
    p_price_paid, p_payment_method, left(nullif(btrim(p_payment_reference), ''), 120), auth.uid(),
    (now() at time zone coalesce(v_tz, 'UTC'))::date + v_package.valid_days
  )
  returning * into v_row;
  perform private.refresh_contact_visits(p_contact_id);
  perform private.refresh_contact_insight(p_contact_id);
  return v_row;
end;
$$;

-- The owner cancels a package sold (by mistake, or refunded by hand): it can
-- no longer be used, the uses made stay. p_refunded_amount: what the customer
-- got back (default: the unused part of the price); the rest still counts as spent.
create or replace function public.cancel_customer_package(
  p_customer_package_id  uuid,
  p_note                 text default null,
  p_refunded_amount      integer default null
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row     public.customer_packages;
  v_refund  integer;
begin
  select cp.* into v_row from public.customer_packages cp where cp.id = p_customer_package_id for no key update;
  if not found or not (v_row.business_id = any (private.owned_business_ids())) then
    raise exception 'Only the business owner can cancel a package' using errcode = 'insufficient_privilege';
  end if;
  if v_row.cancelled_at is not null then
    return false;
  end if;
  v_refund := coalesce(
    p_refunded_amount,
    round(v_row.price_paid * greatest(v_row.uses_total - private.package_uses(v_row.id), 0)::numeric / v_row.uses_total)::integer
  );
  if v_refund not between 0 and v_row.price_paid then
    raise exception 'A refund is between 0 and what was paid' using errcode = 'invalid_parameter_value';
  end if;
  update public.customer_packages cp
     set cancelled_at = now(), cancelled_by = auth.uid(), cancel_note = left(nullif(btrim(p_note), ''), 300),
         refunded_amount = v_refund
   where cp.id = v_row.id;
  perform private.refresh_contact_visits(v_row.contact_id);
  perform private.refresh_contact_insight(v_row.contact_id);
  return true;
end;
$$;

-- The owner moves a package's last day (a goodwill extension, or a mistake).
create or replace function public.set_customer_package_expiry(p_customer_package_id uuid, p_expires_on date)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.customer_packages;
  v_tz  text;
begin
  select cp.* into v_row from public.customer_packages cp where cp.id = p_customer_package_id for no key update;
  if not found or not (v_row.business_id = any (private.owned_business_ids())) then
    raise exception 'Only the business owner can change a package' using errcode = 'insufficient_privilege';
  end if;
  if v_row.cancelled_at is not null then
    raise exception 'This package was cancelled' using errcode = 'check_violation';
  end if;
  select s.timezone into v_tz from public.business_settings s where s.business_id = v_row.business_id;
  if p_expires_on is null or p_expires_on < (v_row.sold_at at time zone coalesce(v_tz, 'UTC'))::date
     or p_expires_on > (now() at time zone coalesce(v_tz, 'UTC'))::date + 1095 then
    raise exception 'Choose a day between the sale and three years from now' using errcode = 'invalid_parameter_value';
  end if;
  update public.customer_packages cp set expires_on = p_expires_on where cp.id = v_row.id;
end;
$$;


-- =============================================================================
-- 3. Checkout, deposits and what a customer spent
-- =============================================================================

-- Checkout (as in 20261207100100_checkout_analytics_booking_and_inbox.sql), with lines paid by a package.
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
    customer_package_id
  )
  select v_business_id,
         v_visit_id,
         ci.id,
         coalesce(ci.category_id, raw.category_id),
         coalesce(ci.item_type, coalesce(raw.item_type, 'service')),
         coalesce(ci.name, btrim(raw.item_name)),
         coalesce(cat.name, btrim(raw.category_name)),
         greatest(least(coalesce(raw.quantity, 1), 100), 1),
         coalesce(raw.unit_price, ci.price_amount),
         coalesce(raw.duration_mins, ci.duration_mins),
         raw.customer_package_id
    from jsonb_to_recordset(coalesce(p_items, '[]'::jsonb)) as raw(
           catalog_item_id      uuid,
           category_id          uuid,
           item_type            public.catalog_item_type,
           item_name            text,
           category_name        text,
           quantity             integer,
           unit_price           integer,
           duration_mins        integer,
           customer_package_id  uuid
         )
    left join public.catalog_items ci
      on ci.id = raw.catalog_item_id and ci.business_id = v_business_id
    left join public.catalog_categories cat
      on cat.id = coalesce(ci.category_id, raw.category_id) and cat.business_id = v_business_id
   where coalesce(ci.name, nullif(btrim(raw.item_name), '')) is not null;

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

-- What a customer spent (as in 20261207100100), with the packages they bought.
create or replace function private.refresh_contact_visits(p_contact_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_total            integer := 0;
  v_service_total    integer := 0;
  v_total_spent      bigint  := 0;
  v_last_visit       timestamptz;
  v_last_svc_visit   timestamptz;
  v_svc_name         text;
  v_svc_cat_id       uuid;
  v_svc_cat_name     text;
  v_prod_cat_id      uuid;
  v_prod_cat_name    text;
begin
  if p_contact_id is null then
    return;
  end if;

  select count(*)::integer,
         max(v.completed_at),
         count(*) filter (
           where exists (select 1 from public.visit_items vi where vi.visit_id = v.id and vi.item_type = 'service')
              or not exists (select 1 from public.visit_items vi where vi.visit_id = v.id)
         )::integer,
         max(v.completed_at) filter (
           where exists (select 1 from public.visit_items vi where vi.visit_id = v.id and vi.item_type = 'service')
              or not exists (select 1 from public.visit_items vi where vi.visit_id = v.id)
         ),
         coalesce(sum(
           coalesce(
             v.amount_paid,
             greatest(
               coalesce((
                 select sum(vi.unit_price * vi.quantity)::integer
                   from public.visit_items vi
                  where vi.visit_id = v.id and vi.unit_price is not null
               ), 0) - coalesce(v.discount_amount, 0),
               0
             )
           )
         ), 0)::bigint
    into v_total, v_last_visit, v_service_total, v_last_svc_visit, v_total_spent
    from public.visits v
   where v.contact_id = p_contact_id
     and v.status = 'completed';

  -- Prepaid packages bought: money paid ahead of the visits they cover (less what a cancellation refunded).
  v_total_spent := coalesce(v_total_spent, 0) + coalesce((
    select sum(cp.price_paid - coalesce(cp.refunded_amount, 0))::bigint
      from public.customer_packages cp
     where cp.contact_id = p_contact_id
  ), 0);

  select vi.item_name,
         coalesce(cat.id, vi.category_id),
         coalesce(nullif(btrim(cat.message_label), ''), cat.name, vi.category_name)
    into v_svc_name, v_svc_cat_id, v_svc_cat_name
    from public.visits v
    join public.visit_items vi on vi.visit_id = v.id and vi.item_type = 'service'
    left join public.catalog_categories cat on cat.id = vi.category_id
   where v.contact_id = p_contact_id
     and v.status = 'completed'
   order by v.completed_at desc, coalesce(vi.duration_mins, 0) desc, coalesce(vi.unit_price, 0) desc, vi.created_at asc
   limit 1;

  select coalesce(cat.id, vi.category_id),
         coalesce(nullif(btrim(cat.message_label), ''), cat.name, vi.category_name)
    into v_prod_cat_id, v_prod_cat_name
    from public.visits v
    join public.visit_items vi on vi.visit_id = v.id and vi.item_type = 'product'
    left join public.catalog_categories cat on cat.id = vi.category_id
   where v.contact_id = p_contact_id
     and v.status = 'completed'
   order by v.completed_at desc, coalesce(vi.unit_price, 0) desc, vi.created_at asc
   limit 1;

  update public.contacts c
     set total_visits_count         = coalesce(v_total, 0),
         service_visits_count       = coalesce(v_service_total, 0),
         total_spent_amount         = coalesce(v_total_spent, 0),
         last_visit_at              = v_last_visit,
         last_service_visit_at      = v_last_svc_visit,
         last_service_name          = v_svc_name,
         last_service_category_id   = v_svc_cat_id,
         last_service_category_name = v_svc_cat_name,
         last_product_category_id   = v_prod_cat_id,
         last_product_category_name = v_prod_cat_name
   where c.id = p_contact_id;
end;
$$;

-- A customer's facts for the insights (as in 20261209220100_customer_intelligence.sql), with packages in the 12 months' spending.
create or replace function private.customer_insight_facts(p_business_id uuid, p_contact_id uuid, p_business_gap numeric)
returns table (
  contact_id        uuid,
  visits_12m        integer,
  spend_12m         bigint,
  first_visit_at    timestamptz,
  anchor_at         timestamptz,
  usual_gap_days    integer,
  gap_basis         text,
  gaps_seen         integer,
  next_booking_at   timestamptz,
  expected_back_at  timestamptz,
  risk_level        text,
  risk_score        smallint
)
language plpgsql
stable
set search_path = ''
as $fn$
begin
  return query execute format($q$
    with v as (
      -- Honored visits, what was paid (as the contact roll-up counts it) and whether a service was done.
      select v.id, v.contact_id, v.completed_at,
             coalesce(v.amount_paid::bigint, greatest(coalesce(it.total, 0) - coalesce(v.discount_amount, 0), 0)) as amount,
             (it.services > 0 or it.n = 0) as is_service
        from public.visits v
       cross join lateral (
         select count(*) as n,
                count(*) filter (where vi.item_type = 'service') as services,
                sum(vi.unit_price::bigint * vi.quantity) filter (where vi.unit_price is not null) as total
           from public.visit_items vi
          where vi.visit_id = v.id
       ) it
       where v.business_id = $1
         and v.status = 'completed'
         and v.completed_at is not null %1$s
    ),
    per as (
      select v.contact_id,
             (count(*) filter (where v.completed_at > now() - interval '365 days'))::integer as visits_12m,
             coalesce(sum(v.amount) filter (where v.completed_at > now() - interval '365 days'), 0)::bigint
               -- Prepaid packages bought in that time (less what a cancellation refunded).
               + coalesce((select sum(cp.price_paid - coalesce(cp.refunded_amount, 0))::bigint
                             from public.customer_packages cp
                            where cp.contact_id = v.contact_id
                              and cp.sold_at > now() - interval '365 days'), 0) as spend_12m,
             min(v.completed_at) as first_visit_at,
             bool_or(v.is_service) as has_service,
             coalesce(max(v.completed_at) filter (where v.is_service), max(v.completed_at)) as anchor_at
        from v
       group by v.contact_id
    ),
    -- The visits that set the rhythm: services for a customer who has had one (buying a product alone does not count), else all.
    anchors as (
      select v.id, v.contact_id, v.completed_at
        from v
        join per p on p.contact_id = v.contact_id
       where v.is_service or not p.has_service
    ),
    gaps as (
      select g.contact_id, g.gap
        from (
          select a.contact_id,
                 extract(epoch from a.completed_at - lag(a.completed_at) over (partition by a.contact_id order by a.completed_at)) / 86400.0 as gap,
                 row_number() over (partition by a.contact_id order by a.completed_at desc) as rn
            from anchors a
        ) g
       where g.gap >= 1   -- two visits the same day are one
         and g.rn <= 10
    ),
    personal as (
      select g.contact_id, count(*)::integer as n, percentile_cont(0.5) within group (order by g.gap) as median
        from gaps g
       group by g.contact_id
    ),
    -- What the catalog advises after the latest rhythm visit: the item's rebooking days, else its category's return cycle.
    advice as (
      select distinct on (a.contact_id) a.contact_id, ci.rebook_days, cat.inactivity_days
        from anchors a
        join public.visit_items vi on vi.visit_id = a.id
        left join public.catalog_items ci on ci.id = vi.catalog_item_id
        left join public.catalog_categories cat on cat.id = coalesce(vi.category_id, ci.category_id)
       order by a.contact_id, a.completed_at desc, (vi.item_type = 'service') desc,
                (ci.rebook_days is null), (cat.inactivity_days is null), vi.created_at
    ),
    booked as (
      select x.contact_id, min(x.at) as at
        from (
          select a.contact_id, a.start_time as at
            from public.appointments a
           where a.business_id = $1 %2$s
             and a.status in ('pending', 'confirmed')
             and a.start_time > now()
          union all
          -- Here now: checked in within the last day (a check-in never closed does not count).
          select w.contact_id, w.checked_in_at
            from public.visits w
           where w.business_id = $1 %3$s
             and w.status in ('checked_in', 'in_progress')
             and w.checked_in_at > now() - interval '24 hours'
        ) x
       group by x.contact_id
    ),
    rhythm as (
      select p.contact_id, p.visits_12m, p.spend_12m, p.first_visit_at, p.anchor_at,
             coalesce(ps.n, 0) as gaps_seen,
             case
               when ps.n >= 2 then ps.median
               when ad.rebook_days is not null then ad.rebook_days
               when ad.inactivity_days is not null then ad.inactivity_days
               when ps.n = 1 then ps.median
               when $3::numeric is not null then $3::numeric
               when p.has_service then 42
               else 90
             end as gap_raw,
             case
               when ps.n >= 2 then 'personal'
               when ad.rebook_days is not null then 'catalog'
               when ad.inactivity_days is not null then 'category'
               when ps.n = 1 then 'personal'
               when $3::numeric is not null then 'business'
               else 'default'
             end as basis,
             b.at as next_booking_at
        from per p
        left join personal ps on ps.contact_id = p.contact_id
        left join advice ad on ad.contact_id = p.contact_id
        left join booked b on b.contact_id = p.contact_id
    ),
    timed as (
      select r.*,
             least(greatest(round(r.gap_raw)::integer, 7), 365) as gap,
             extract(epoch from now() - r.anchor_at) / 86400.0 as days_since
        from rhythm r
    )
    select t.contact_id, t.visits_12m, t.spend_12m, t.first_visit_at, t.anchor_at, t.gap, t.basis, t.gaps_seen,
           t.next_booking_at,
           coalesce(t.next_booking_at, t.anchor_at + make_interval(days => t.gap)),
           case
             when t.next_booking_at is not null then 'booked'
             when t.days_since >= 730 or t.days_since >= 3 * t.gap then 'lost'
             when t.days_since >= 1.5 * t.gap then 'at_risk'
             when t.days_since >= t.gap then 'due'
             else 'on_track'
           end,
           (case
              when t.next_booking_at is not null then 0
              when t.days_since >= 730 then 100
              else least(greatest(round(100 * (t.days_since / t.gap - 0.5) / 2.5), 0), 100)
            end)::smallint
      from timed t
  $q$,
    case when p_contact_id is null then 'and $2::uuid is null' else 'and v.contact_id = $2' end,
    case when p_contact_id is null then '' else 'and a.contact_id = $2' end,
    case when p_contact_id is null then '' else 'and w.contact_id = $2' end)
  using p_business_id, p_contact_id, p_business_gap;
end;
$fn$;

-- The completion step (as in 20261207100100_checkout_analytics_booking_and_inbox.sql): what packages paid is not collected.
create or replace function private.on_visit_completed_finalize()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_subtotal integer;
  v_has_price boolean;
  v_package integer;
begin
  if new.status = 'completed' and (tg_op = 'INSERT' or old.status is distinct from 'completed') then
    if not new.stock_deducted then
      update public.catalog_items ci
         set stock_quantity = greatest(ci.stock_quantity - agg.qty, 0),
             in_stock       = greatest(ci.stock_quantity - agg.qty, 0) > 0
        from (
          select vi.catalog_item_id, sum(vi.quantity)::integer as qty
            from public.visit_items vi
           where vi.visit_id = new.id
             and vi.business_id = new.business_id
             and vi.item_type = 'product'
             and vi.catalog_item_id is not null
           group by vi.catalog_item_id
        ) agg
       where ci.id = agg.catalog_item_id
         and ci.business_id = new.business_id
         and ci.stock_quantity is not null;

      select coalesce(sum(vi.unit_price * vi.quantity)::integer, 0), bool_or(vi.unit_price is not null),
             coalesce(sum(coalesce(vi.unit_price, 0) * vi.quantity) filter (where vi.customer_package_id is not null), 0)::integer
        into v_subtotal, v_has_price, v_package
        from public.visit_items vi
       where vi.visit_id = new.id and vi.business_id = new.business_id;

      update public.visits v
         set stock_deducted  = true,
             subtotal_amount = coalesce(v.subtotal_amount, case when v_has_price then v_subtotal end),
             package_amount  = v_package,
             amount_paid     = coalesce(v.amount_paid, case when v_has_price then greatest(v_subtotal - v_package - v.discount_amount, 0) end),
             checked_out_at  = coalesce(v.checked_out_at, now())
       where v.id = new.id;
    end if;
  elsif tg_op = 'UPDATE' and old.status = 'completed' and new.status <> 'completed' and old.stock_deducted and new.stock_deducted then
    update public.catalog_items ci
       set stock_quantity = ci.stock_quantity + agg.qty,
           in_stock       = (ci.stock_quantity + agg.qty) > 0
      from (
        select vi.catalog_item_id, sum(vi.quantity)::integer as qty
          from public.visit_items vi
         where vi.visit_id = new.id
           and vi.business_id = new.business_id
           and vi.item_type = 'product'
           and vi.catalog_item_id is not null
         group by vi.catalog_item_id
      ) agg
     where ci.id = agg.catalog_item_id
       and ci.business_id = new.business_id
       and ci.stock_quantity is not null;

    update public.visits v set stock_deducted = false where v.id = new.id;
  end if;
  return null;
end;
$$;

-- A waitlist tap (as in 20261210130000_waitlist.sql): a booking the team made
-- for the customer a moment before wins; the tap says so, the offer passes on.
create or replace function public.book_waitlist_offer(p_entry_id uuid, p_contact_id uuid, p_offer_start timestamptz)
returns table (outcome text, appointment_id uuid, status public.appointment_status, start_time timestamptz, end_time timestamptz)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_row       public.waitlist_entries;
  v_settings  public.business_settings;
  v_end       timestamptz;
  v_item_id   uuid;
  v_price     integer;
  v_deposit   integer;
  v_appt      public.appointments;
  v_other     record;
begin
  if not private.is_service_role() then
    raise exception 'The waitlist is worked on by the server' using errcode = 'insufficient_privilege';
  end if;
  -- One tap of a customer at a time (two offers tapped together, a tap and a join).
  perform pg_advisory_xact_lock(hashtextextended('waitlist:' || p_contact_id::text, 0));
  select w.* into v_row from public.waitlist_entries w where w.id = p_entry_id and w.contact_id = p_contact_id for update;
  if found and v_row.status = 'booked' then
    return query
      select 'already_booked'::text, a.id, a.status, a.start_time, a.end_time
        from public.appointments a where a.id = v_row.appointment_id;
    if not found then
      return query select 'gone'::text, null::uuid, null::public.appointment_status, null::timestamptz, null::timestamptz;
    end if;
    return;
  end if;
  if not found or v_row.status not in ('waiting', 'offered') then
    return query select 'gone'::text, null::uuid, null::public.appointment_status, null::timestamptz, null::timestamptz;
    return;
  end if;
  if v_row.status <> 'offered' or v_row.offer_start is distinct from p_offer_start
     or v_row.offer_expires_at <= now() or v_row.offer_start <= now() then
    return query select 'ended'::text, null::uuid, null::public.appointment_status, null::timestamptz, null::timestamptz;
    return;
  end if;
  select s.* into v_settings
    from public.business_settings s
    join public.businesses b on b.id = s.business_id and b.status = 'active'
   where s.business_id = v_row.business_id;
  if not found then
    return query select 'ended'::text, null::uuid, null::public.appointment_status, null::timestamptz, null::timestamptz;
    return;
  end if;

  if exists (
    select 1 from public.appointments a
     where a.contact_id = p_contact_id
       and a.status in ('pending', 'confirmed', 'checked_in', 'in_progress')
       and (a.status in ('checked_in', 'in_progress') or a.start_time > now())
  ) then
    perform private.pass_waitlist_offer(v_row);
    return query select 'has_booking'::text, null::uuid, null::public.appointment_status, null::timestamptz, null::timestamptz;
    return;
  end if;
  -- Still free, for the service's length as the day's slots are now.
  select s.slot_end into v_end
    from public.available_slots(v_row.day, 1, null, v_row.business_id, v_row.duration_mins) s
   where s.slot_start = v_row.offer_start;
  if not found then
    perform private.pass_waitlist_offer(v_row);
    return query select 'taken'::text, null::uuid, null::public.appointment_status, null::timestamptz, null::timestamptz;
    return;
  end if;

  if v_row.catalog_item_id is not null then
    select ci.id, ci.price_amount, ci.deposit_amount into v_item_id, v_price, v_deposit
      from public.catalog_items ci where ci.id = v_row.catalog_item_id;
  end if;
  begin
    insert into public.appointments (
      business_id, contact_id, catalog_item_id, service_name, quoted_price, deposit_amount,
      start_time, end_time, status, source, acquisition_source
    )
    values (
      v_row.business_id, p_contact_id, v_item_id, v_row.service_name, v_price, v_deposit,
      v_row.offer_start, v_end,
      case when v_settings.booking_auto_confirm then 'confirmed'::public.appointment_status else 'pending' end,
      'whatsapp', 'waitlist'
    )
    returning * into v_appt;
  exception
    when exclusion_violation then
      -- Booked by someone else a moment ago.
      perform private.pass_waitlist_offer(v_row);
      return query select 'taken'::text, null::uuid, null::public.appointment_status, null::timestamptz, null::timestamptz;
      return;
    when unique_violation then
      -- The team booked this customer a moment ago (one booking at a time).
      perform private.pass_waitlist_offer(v_row);
      return query select 'has_booking'::text, null::uuid, null::public.appointment_status, null::timestamptz, null::timestamptz;
      return;
  end;

  update public.waitlist_entries w
     set status = 'booked', appointment_id = v_appt.id, offer_expires_at = null
   where w.id = v_row.id;
  -- Their other waits end too (one booking at a time); each of those days is
  -- looked at again (a time offered there, or one they were in line for).
  for v_other in
    update public.waitlist_entries w
       set status = 'cancelled', offer_start = null, offer_end = null, offer_expires_at = null
     where w.contact_id = p_contact_id and w.id <> v_row.id and w.status in ('waiting', 'offered')
    returning w.business_id, w.day
  loop
    perform private.check_waitlist_day(v_other.business_id, v_other.day);
  end loop;
  -- Another time may be free that day for the next one waiting.
  perform private.check_waitlist_day(v_row.business_id, v_row.day);
  return query select 'booked'::text, v_appt.id, v_appt.status, v_appt.start_time, v_appt.end_time;
end;
$$;

-- A booking a customer makes (WhatsApp, the assistant, the booking page) that
-- a package covers needs no deposit: they paid ahead. As the booking is made,
-- for a package of theirs with uses left on its day. The team's bookings keep
-- the deposit they set; a deposit already received is never dropped.
create or replace function private.package_covers_booking()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tz        text;
  v_day       date;
  v_category  uuid;
begin
  if coalesce(new.deposit_amount, 0) = 0 or new.catalog_item_id is null or new.deposit_paid
     or new.source not in ('whatsapp', 'web') or new.status not in ('pending', 'confirmed') then
    return new;
  end if;
  select s.timezone into v_tz from public.business_settings s where s.business_id = new.business_id;
  v_day := (new.start_time at time zone coalesce(v_tz, 'UTC'))::date;
  select ci.category_id into v_category from public.catalog_items ci where ci.id = new.catalog_item_id;
  if exists (
    select 1
      from public.customer_packages cp
     where cp.contact_id = new.contact_id
       and cp.business_id = new.business_id
       and cp.cancelled_at is null
       and cp.expires_on >= v_day
       and (cp.catalog_item_id = new.catalog_item_id or cp.category_id = v_category)
       and private.package_uses(cp.id) < cp.uses_total
  ) then
    new.deposit_amount := null;
  end if;
  return new;
end;
$$;

create trigger appointments_package_no_deposit before insert on public.appointments
  for each row execute function private.package_covers_booking();


-- A visit completed another way than the checkout (the floor's status button,
-- a booking marked completed): the package lines it already has are checked as
-- the checkout checks new uses, so no use goes past a package's uses or dates.
create or replace function private.visit_package_lines_valid()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tz       text;
  v_day      date;
  v_line     record;
  v_package  public.customer_packages;
begin
  select s.timezone into v_tz from public.business_settings s where s.business_id = new.business_id;
  v_day := (coalesce(new.completed_at, now()) at time zone coalesce(v_tz, 'UTC'))::date;
  for v_line in
    select vi.customer_package_id as package_id, sum(vi.quantity)::integer as quantity
      from public.visit_items vi
     where vi.visit_id = new.id and vi.customer_package_id is not null
     group by vi.customer_package_id
     order by vi.customer_package_id
  loop
    select cp.* into v_package from public.customer_packages cp where cp.id = v_line.package_id for no key update;
    if not found or v_package.contact_id <> new.contact_id or v_package.cancelled_at is not null then
      raise exception 'A package on this visit cannot be used' using errcode = 'check_violation', hint = 'package_unusable';
    end if;
    if exists (
      select 1
        from public.visit_items vi
        left join public.catalog_items ci on ci.id = vi.catalog_item_id
       where vi.visit_id = new.id and vi.customer_package_id = v_package.id
         and (vi.item_type = 'service'
              and ((v_package.catalog_item_id is not null and vi.catalog_item_id = v_package.catalog_item_id)
                   or (v_package.category_id is not null and coalesce(ci.category_id, vi.category_id) = v_package.category_id))) is not true
    ) then
      raise exception 'A package pays only for its own service' using errcode = 'check_violation', hint = 'package_not_covering';
    end if;
    if v_day < (v_package.sold_at at time zone coalesce(v_tz, 'UTC'))::date then
      raise exception 'The package was sold after this visit' using errcode = 'check_violation', hint = 'package_later';
    end if;
    if v_day > v_package.expires_on then
      raise exception 'The package has expired' using errcode = 'check_violation', hint = 'package_expired';
    end if;
    if private.package_uses(v_package.id, new.id) + v_line.quantity > v_package.uses_total then
      raise exception 'The package has no uses left for this' using errcode = 'check_violation', hint = 'package_used_up';
    end if;
  end loop;
  return null;
end;
$$;

-- Named to run first of the visit's triggers on completing (before the stock
-- and the customer's figures): packages are always locked before those rows.
create trigger visits_check_package_lines
  after update of status on public.visits
  for each row when (new.status = 'completed' and old.status is distinct from 'completed')
  execute function private.visit_package_lines_valid();


-- =============================================================================
-- 4. One booking at a time, on every route a customer books by
-- =============================================================================

-- The routes check for an upcoming booking before they book; two at the same
-- moment could both pass. At the booking itself: the customer's lock (the one
-- of their waitlist taps), then the check again, which now sees a booking made
-- a moment before. Before the chair count (appointments_enforce_capacity):
-- always this lock first, then the business's.
create or replace function private.one_booking_per_customer()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.source not in ('whatsapp', 'web') or new.status not in ('pending', 'confirmed') then
    return new;
  end if;
  perform pg_advisory_xact_lock(hashtextextended('waitlist:' || new.contact_id::text, 0));
  if exists (
    select 1 from public.appointments a
     where a.contact_id = new.contact_id
       and a.id <> new.id
       and a.status in ('pending', 'confirmed', 'checked_in', 'in_progress')
       and (a.status in ('checked_in', 'in_progress') or a.start_time > now())
  ) then
    raise exception 'The customer already has an upcoming appointment' using errcode = 'unique_violation';
  end if;
  return new;
end;
$$;

create trigger appointments_customer_lock before insert on public.appointments
  for each row execute function private.one_booking_per_customer();


-- =============================================================================
-- 5. Privileges
-- =============================================================================

revoke all on function
  private.package_covers_services(),
  private.package_uses(uuid, uuid),
  private.package_covers_booking(),
  private.visit_package_lines_valid(),
  private.one_booking_per_customer(),
  public.contact_packages(uuid),
  public.contacts_packages(uuid[]),
  public.sell_package(uuid, uuid, integer, public.visit_payment_method, text),
  public.cancel_customer_package(uuid, text, integer),
  public.set_customer_package_expiry(uuid, date)
from public, anon, authenticated;

grant execute on function
  public.contact_packages(uuid),
  public.contacts_packages(uuid[]),
  public.sell_package(uuid, uuid, integer, public.visit_payment_method, text),
  public.cancel_customer_package(uuid, text, integer),
  public.set_customer_package_expiry(uuid, date)
to authenticated;
grant execute on function public.contact_packages(uuid) to service_role;

-- Open floors see a package sold or cancelled on another device (row-level
-- security applies to what each member hears).
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime' and not puballtables)
     and not exists (
       select 1 from pg_publication_tables
        where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'customer_packages'
     ) then
    alter publication supabase_realtime add table public.customer_packages;
  end if;
end;
$$;
