-- =============================================================================
-- Aftercare that sells (step 9d-2, the beauty pilot)
--
--   1. catalog_suggestions: the products that go well with a service (braid
--      spray after knotless braids), at most three per service, set by the
--      owner. Checkout suggests them; the receipt names them.
--   2. product_reservations: a product set aside for a customer (the "Reserve
--      it" button of the aftercare message, the assistant, or the team), paid
--      when picked up, kept until its last day. Where the stock is counted,
--      what is set aside for others is not offered again. A completed visit
--      that sells it to them collects it (and gives it back when undone).
--   3. What a visit suggests: products of its services' suggestions on sale,
--      not bought at it.
--   4. The "after a visit" automation can be about products
--      (followup_config.with_products): customers who agreed to offers, only
--      visits with something to suggest, the template value aftercare_products
--      ("Braid spray (3,500 XAF)"), and its first two quick replies set the
--      products aside or say no thanks (the worker adds their payloads). Each
--      business gets one, off.
-- =============================================================================


-- =============================================================================
-- 1. What goes well with a service
-- =============================================================================

create table public.catalog_suggestions (
  business_id  uuid not null default private.current_business_id() references public.businesses (id) on delete cascade,
  service_id   uuid not null,
  product_id   uuid not null,
  sort_order   integer not null default 0,
  created_at   timestamptz not null default now(),

  primary key (service_id, product_id),
  constraint catalog_suggestions_service_fkey foreign key (business_id, service_id)
    references public.catalog_items (business_id, id) on delete cascade,
  constraint catalog_suggestions_product_fkey foreign key (business_id, product_id)
    references public.catalog_items (business_id, id) on delete cascade,
  constraint catalog_suggestions_order_range check (sort_order between 0 and 9)
);

create index catalog_suggestions_product_idx on public.catalog_suggestions (product_id);

comment on table public.catalog_suggestions is
  'Products that go well with a service (aftercare): suggested at checkout, on the receipt and in the aftercare message.';

-- A service and a product of the business; three products per service at most.
create or replace function private.catalog_suggestion_valid()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (select 1 from public.catalog_items ci where ci.id = new.service_id and ci.item_type = 'service') then
    raise exception 'Suggestions go with a service' using errcode = 'check_violation';
  end if;
  if not exists (select 1 from public.catalog_items ci where ci.id = new.product_id and ci.item_type = 'product') then
    raise exception 'A suggestion is a product' using errcode = 'check_violation';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('suggestions:' || new.service_id::text, 0));
  -- The others: not this row, nor what it was before an update.
  if (select count(*) from public.catalog_suggestions s
       where s.service_id = new.service_id and s.product_id <> new.product_id
         and not (tg_op = 'UPDATE' and s.service_id = old.service_id and s.product_id = old.product_id)) >= 3 then
    raise exception 'Three products at most go with a service' using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

create trigger catalog_suggestion_valid before insert or update on public.catalog_suggestions
  for each row execute function private.catalog_suggestion_valid();

alter table public.catalog_suggestions enable row level security;
create policy "Members can read suggestions"
  on public.catalog_suggestions for select to authenticated
  using (business_id = any ((select private.business_ids())::uuid[]));
create policy "Owners can manage suggestions"
  on public.catalog_suggestions for all to authenticated
  using (business_id = any ((select private.owned_business_ids())::uuid[]))
  with check (business_id = any ((select private.owned_business_ids())::uuid[]));

revoke all on table public.catalog_suggestions from public, anon, authenticated;
grant select, delete on table public.catalog_suggestions to authenticated;
grant insert (service_id, product_id, sort_order), update (sort_order) on table public.catalog_suggestions to authenticated;
grant all on table public.catalog_suggestions to service_role;

-- The owner sets what goes well with a service, best first (none: nothing
-- suggested). As the caller: the policies keep it to owners. One save at a
-- time per service (the last one wins).
create or replace function public.set_service_suggestions(p_service_id uuid, p_product_ids uuid[])
returns void
language plpgsql
set search_path = ''
as $$
begin
  if not exists (
    select 1 from public.catalog_items ci
     where ci.id = p_service_id and ci.business_id = any ((select private.owned_business_ids())::uuid[])
  ) then
    raise exception 'Only the business owner can change this' using errcode = 'insufficient_privilege';
  end if;
  if cardinality(coalesce(p_product_ids, '{}')) > 3 then
    raise exception 'Three products at most go with a service' using errcode = 'check_violation';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('suggestions:' || p_service_id::text, 0));
  delete from public.catalog_suggestions s where s.service_id = p_service_id;
  insert into public.catalog_suggestions (service_id, product_id, sort_order)
  select p_service_id, u.id, (u.n - 1)::integer
    from unnest(coalesce(p_product_ids, '{}')) with ordinality as u(id, n);
end;
$$;


-- =============================================================================
-- 2. Products set aside for customers
-- =============================================================================

create table public.product_reservations (
  id                  uuid primary key default gen_random_uuid(),
  business_id         uuid not null default private.current_business_id() references public.businesses (id) on delete cascade,
  contact_id          uuid not null,
  catalog_item_id     uuid not null,
  -- As it was set aside (the product may change).
  product_name        text not null,
  quantity            integer not null default 1,
  --   reserved; collected (a visit sold it to them, or the team noted it);
  --   cancelled. A reserved one past its last day has lapsed.
  status              text not null default 'reserved',
  source              text not null,
  -- The visit whose aftercare suggested it.
  visit_id            uuid,
  reserved_until      date not null,
  collected_visit_id  uuid,
  collected_at        timestamptz,
  cancelled_at        timestamptz,
  created_by          uuid references auth.users (id) on delete set null,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),

  constraint product_reservations_business_id_id_key unique (business_id, id),
  constraint product_reservations_contact_fkey foreign key (business_id, contact_id)
    references public.contacts (business_id, id) on delete cascade,
  constraint product_reservations_item_fkey foreign key (business_id, catalog_item_id)
    references public.catalog_items (business_id, id) on delete cascade,
  constraint product_reservations_visit_fkey foreign key (business_id, visit_id)
    references public.visits (business_id, id) on delete set null (visit_id),
  constraint product_reservations_collected_visit_fkey foreign key (business_id, collected_visit_id)
    references public.visits (business_id, id) on delete set null (collected_visit_id),
  constraint product_reservations_name_valid check (btrim(product_name) <> '' and char_length(product_name) <= 100),
  constraint product_reservations_quantity_range check (quantity between 1 and 20),
  constraint product_reservations_status_valid check (status in ('reserved', 'collected', 'cancelled')),
  constraint product_reservations_source_valid check (source in ('whatsapp', 'assistant', 'staff'))
);

-- One product set aside per customer at a time (more of it: the quantity).
create unique index product_reservations_open_key on public.product_reservations (contact_id, catalog_item_id) where status = 'reserved';
create index product_reservations_open_idx on public.product_reservations (business_id, reserved_until) where status = 'reserved';
create index product_reservations_contact_idx on public.product_reservations (contact_id, created_at desc);
-- What is set aside of a product (and its removal); the visits' (their removal).
create index product_reservations_item_idx on public.product_reservations (catalog_item_id) where status = 'reserved';
create index product_reservations_item_all_idx on public.product_reservations (catalog_item_id);
create index product_reservations_visit_idx on public.product_reservations (visit_id) where visit_id is not null;
create index product_reservations_collected_visit_idx on public.product_reservations (collected_visit_id) where collected_visit_id is not null;

comment on table public.product_reservations is
  'Products set aside for customers (paid when picked up). Written through the reservation functions.';

alter table public.product_reservations alter column product_name set statistics 0;

create trigger set_updated_at before update on public.product_reservations for each row execute function private.set_updated_at();
create trigger keep_business before update of business_id on public.product_reservations
  for each row when (new.business_id is distinct from old.business_id) execute function private.keep_business();

alter table public.product_reservations enable row level security;
create policy "Members can read reservations"
  on public.product_reservations for select to authenticated
  using (business_id = any ((select private.business_ids())::uuid[]));

revoke all on table public.product_reservations from public, anon, authenticated;
grant select on table public.product_reservations to authenticated;
grant all on table public.product_reservations to service_role;

-- How many of a product are set aside for other customers (holds not past
-- their last day, in the business's time zone).
create or replace function private.product_held(p_product_id uuid, p_except_contact uuid)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(sum(r.quantity), 0)::integer
    from public.product_reservations r
    join public.business_settings s on s.business_id = r.business_id
   where r.catalog_item_id = p_product_id
     and r.status = 'reserved'
     and r.contact_id is distinct from p_except_contact
     and r.reserved_until >= (now() at time zone s.timezone)::date;
$$;

-- A product set aside for a customer (the server for WhatsApp and the
-- assistant; a member of the business for the team): kept 14 days, paid when
-- picked up. Set aside again: the team and the assistant give how many in
-- all; a tap on "Reserve it" never takes any away; kept 14 days from now. A
-- hold past its last day has lapsed: it ends, and this one starts afresh.
-- Where the stock is counted, what is set aside for other customers is not
-- available. Refused (hint): out_of_stock; not_enough (more than is left).
create or replace function public.reserve_product(
  p_contact_id       uuid,
  p_catalog_item_id  uuid,
  p_quantity         integer default 1,
  p_source           text default 'staff',
  p_visit_id         uuid default null
)
returns public.product_reservations
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_business  uuid;
  v_product   public.catalog_items;
  v_tz        text;
  v_today     date;
  v_row       public.product_reservations;
  v_quantity  integer;
  v_left      integer;
begin
  select ct.business_id into v_business from public.contacts ct where ct.id = p_contact_id;
  if not found then
    raise exception 'Customer not found' using errcode = 'no_data_found';
  end if;
  if private.is_service_role() then
    if p_source is null or p_source not in ('whatsapp', 'assistant', 'staff') then
      raise exception 'Unknown source' using errcode = 'invalid_parameter_value';
    end if;
  elsif not (v_business = any (private.business_ids())) then
    raise exception 'Customer not found' using errcode = 'no_data_found';
  elsif p_source is distinct from 'staff' then
    raise exception 'Members set aside as the team' using errcode = 'insufficient_privilege';
  end if;
  if p_quantity is null or p_quantity not between 1 and 20 then
    raise exception 'Between 1 and 20' using errcode = 'invalid_parameter_value';
  end if;
  if p_visit_id is not null then
    -- The visit first: a checkout holding it finishes before a hold is locked here.
    perform 1 from public.visits v where v.id = p_visit_id and v.contact_id = p_contact_id for key share;
    if not found then
      raise exception 'Visit not found' using errcode = 'no_data_found';
    end if;
  end if;

  -- One at a time per product: holds count against the stock counted.
  perform pg_advisory_xact_lock(hashtextextended('reserve:' || p_catalog_item_id::text, 0));
  select ci.* into v_product
    from public.catalog_items ci
   where ci.id = p_catalog_item_id and ci.business_id = v_business and ci.item_type = 'product'
     and ci.is_active and ci.archived_at is null;
  if not found then
    raise exception 'Product not found' using errcode = 'no_data_found';
  end if;
  if not v_product.in_stock or v_product.stock_quantity = 0 then
    raise exception 'Out of stock' using errcode = 'check_violation', hint = 'out_of_stock';
  end if;

  select s.timezone into v_tz from public.business_settings s where s.business_id = v_business;
  v_today := (now() at time zone coalesce(v_tz, 'UTC'))::date;
  update public.product_reservations r
     set status = 'cancelled', cancelled_at = now()
   where r.contact_id = p_contact_id and r.catalog_item_id = p_catalog_item_id and r.status = 'reserved'
     and r.reserved_until < v_today;
  select r.* into v_row
    from public.product_reservations r
   where r.contact_id = p_contact_id and r.catalog_item_id = p_catalog_item_id and r.status = 'reserved'
     for update;
  v_quantity := case when v_row.id is not null and p_source = 'whatsapp' then greatest(v_row.quantity, p_quantity) else p_quantity end;
  if v_product.stock_quantity is not null then
    v_left := v_product.stock_quantity - private.product_held(v_product.id, p_contact_id);
    if v_left <= 0 then
      raise exception 'Out of stock' using errcode = 'check_violation', hint = 'out_of_stock';
    end if;
    if v_quantity > v_left then
      raise exception 'Only % left', v_left using errcode = 'check_violation', hint = 'not_enough';
    end if;
  end if;

  if v_row.id is not null then
    update public.product_reservations r
       set quantity = v_quantity, reserved_until = v_today + 14, visit_id = coalesce(p_visit_id, r.visit_id)
     where r.id = v_row.id
    returning * into v_row;
    return v_row;
  end if;
  begin
    insert into public.product_reservations (business_id, contact_id, catalog_item_id, product_name, quantity, source, visit_id, reserved_until, created_by)
    values (v_business, p_contact_id, v_product.id, left(btrim(v_product.name), 100), v_quantity, p_source, p_visit_id, v_today + 14, auth.uid())
    returning * into v_row;
  exception when unique_violation then
    -- Given back meanwhile (a visit that sold it undone): this one is set as asked.
    update public.product_reservations r
       set quantity = case when p_source = 'whatsapp' then greatest(r.quantity, v_quantity) else v_quantity end,
           reserved_until = v_today + 14, visit_id = coalesce(p_visit_id, r.visit_id)
     where r.contact_id = p_contact_id and r.catalog_item_id = p_catalog_item_id and r.status = 'reserved'
    returning * into v_row;
  end;
  return v_row;
end;
$$;

-- The team marks one collected (sold without a visit recorded) or cancels it.
create or replace function public.close_product_reservation(p_reservation_id uuid, p_collected boolean)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.product_reservations;
begin
  select r.* into v_row from public.product_reservations r where r.id = p_reservation_id for update;
  if not found or not (private.is_service_role() or v_row.business_id = any (private.business_ids())) then
    raise exception 'Not found' using errcode = 'no_data_found';
  end if;
  if v_row.status <> 'reserved' then
    return false;
  end if;
  update public.product_reservations r
     set status = case when p_collected then 'collected' else 'cancelled' end,
         collected_at = case when p_collected then now() end,
         cancelled_at = case when p_collected then null else now() end
   where r.id = v_row.id;
  return true;
end;
$$;

-- A completed visit that sold a product set aside for that customer before
-- the visit ended collects it (a visit saved again later never takes a newer
-- hold). At the end of the transaction (the visit's lines are written then).
create or replace function private.collect_reserved_products()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status <> 'completed' then
    return null;
  end if;
  update public.product_reservations r
     set status = 'collected', collected_visit_id = new.id, collected_at = now()
   where r.contact_id = new.contact_id
     and r.status = 'reserved'
     and r.created_at <= coalesce(new.completed_at, now())
     and exists (
       select 1 from public.visit_items vi
        where vi.visit_id = new.id and vi.item_type = 'product' and vi.catalog_item_id = r.catalog_item_id
     );
  return null;
end;
$$;

create constraint trigger collect_reserved_products
  after insert or update of status on public.visits
  deferrable initially deferred
  for each row when (new.status = 'completed')
  execute function private.collect_reserved_products();

-- A visit no longer completed, or that no longer sells the product, gives back
-- what it collected (unless the customer has it set aside again meanwhile).
-- After collect_reserved_products (by name) at the end of the transaction.
create or replace function private.uncollect_reserved_products()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  for v_id in
    select distinct on (c.catalog_item_id) c.id
      from public.product_reservations c
     where c.collected_visit_id = new.id
       and c.status = 'collected'
       and (new.status <> 'completed' or not exists (
             select 1 from public.visit_items vi
              where vi.visit_id = new.id and vi.item_type = 'product' and vi.catalog_item_id = c.catalog_item_id
           ))
       and not exists (
             select 1 from public.product_reservations o
              where o.contact_id = c.contact_id and o.catalog_item_id = c.catalog_item_id and o.status = 'reserved'
           )
     order by c.catalog_item_id, c.collected_at desc
  loop
    begin
      update public.product_reservations r
         set status = 'reserved', collected_visit_id = null, collected_at = null
       where r.id = v_id;
    exception when unique_violation then
      -- Set aside again meanwhile: the newer hold stands, this one stays picked up.
      null;
    end;
  end loop;
  return null;
end;
$$;

create constraint trigger uncollect_reserved_products
  after update on public.visits
  deferrable initially deferred
  for each row when (old.status = 'completed')
  execute function private.uncollect_reserved_products();

-- The floor and the customer's page refresh when a product is set aside or
-- picked up (Row-Level Security applies to what each member hears).
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime' and not puballtables)
     and not exists (
       select 1 from pg_publication_tables
        where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'product_reservations'
     ) then
    alter publication supabase_realtime add table public.product_reservations;
  end if;
end;
$$;


-- =============================================================================
-- 3. What a visit suggests
-- =============================================================================

-- What a visit's services suggest: products on sale (active, in stock, and
-- where the stock is counted, not all set aside for other customers) not
-- bought at that visit, best first (by the service's order of suggestion).
create or replace function private.visit_suggestions(p_visit_id uuid)
returns table (product_id uuid, name text, price_amount integer, price_display public.price_display, rank integer)
language sql
stable
security definer
set search_path = ''
as $$
  select p.id, p.name, p.price_amount, p.price_display, min(s.sort_order)::integer
    from public.visits v
    join public.visit_items vi on vi.visit_id = v.id
    join public.catalog_suggestions s on s.service_id = vi.catalog_item_id
    join public.catalog_items p on p.id = s.product_id
   where v.id = p_visit_id
     and vi.item_type = 'service'
     and p.item_type = 'product'
     and p.is_active and p.archived_at is null and p.in_stock
     and (p.stock_quantity is null or p.stock_quantity - private.product_held(p.id, v.contact_id) > 0)
     and not exists (
       select 1 from public.visit_items b where b.visit_id = p_visit_id and b.catalog_item_id = p.id
     )
   group by p.id, p.name, p.price_amount, p.price_display
   order by 5, 2
   limit 3;
$$;

-- The same for the team (a visit of their business).
create or replace function public.visit_product_suggestions(p_visit_id uuid)
returns table (product_id uuid, name text, price_amount integer, price_display public.price_display)
language sql
stable
security definer
set search_path = ''
as $$
  select vs.product_id, vs.name, vs.price_amount, vs.price_display
    from public.visits v
   cross join lateral private.visit_suggestions(v.id) vs
   where v.id = p_visit_id
     and (private.is_service_role() or v.business_id = any (private.business_ids()))
   order by vs.rank, vs.name;
$$;


-- =============================================================================
-- 4. The "after a visit" automation about products
-- =============================================================================

-- {"days", "category_ids", "item_ids", "skip_if_back", "with_products": boolean} (as in 20261210100100_followups_and_loyalty.sql, with with_products).
create or replace function private.is_followup_config(p_config jsonb)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select jsonb_typeof(p_config) = 'object'
     and not exists (
       select 1 from jsonb_object_keys(p_config) k where k not in ('days', 'category_ids', 'item_ids', 'skip_if_back', 'with_products')
     )
     and (not (p_config ? 'days')
          or (jsonb_typeof(p_config -> 'days') = 'number' and (p_config ->> 'days') ~ '^[0-9]{1,3}$'
              and (p_config ->> 'days')::integer between 1 and 365))
     and (not (p_config ? 'skip_if_back') or jsonb_typeof(p_config -> 'skip_if_back') = 'boolean')
     and (not (p_config ? 'with_products') or jsonb_typeof(p_config -> 'with_products') = 'boolean')
     and private.is_rule_list(p_config, 'category_ids', 'uuid')
     and private.is_rule_list(p_config, 'item_ids', 'uuid');
$$;

-- Who an "after a visit" automation messages now (as in 20261210100100), with the products to suggest.
create or replace function private.visit_followup_targets(p_routine public.automation_routines, p_limit integer)
returns table (contact_id uuid, appointment_id uuid, dedupe_key text, context jsonb)
language plpgsql
stable
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_settings   public.business_settings;
  v_marketing  boolean;
  v_language   text;
  v_today      date;
  v_days       integer := (p_routine.followup_config ->> 'days')::integer;
  v_cats       uuid[] := private.rule_texts(p_routine.followup_config, 'category_ids')::uuid[];
  v_items      uuid[] := private.rule_texts(p_routine.followup_config, 'item_ids')::uuid[];
  v_skip       boolean := coalesce((p_routine.followup_config ->> 'skip_if_back')::boolean, true);
  v_products   boolean := coalesce((p_routine.followup_config ->> 'with_products')::boolean, false);
begin
  select * into v_settings from public.business_settings s where s.business_id = p_routine.business_id;
  if not found or v_days is null or not private.daily_routine_is_due(p_routine, v_settings.timezone) then
    return;
  end if;
  select t.category = 'marketing', left(t.language, 2) into v_marketing, v_language
    from public.whatsapp_templates t where t.id = p_routine.template_id;
  -- About products: an offer, for customers who agreed to offers only, whatever the template's category.
  v_marketing := coalesce(v_marketing, true) or v_products;
  v_language := coalesce(v_language, v_settings.customer_language, 'en');
  v_today := (now() at time zone v_settings.timezone)::date;

  return query
  select f.contact_id, null::uuid, f.dedupe_key, f.context
    from (
  select distinct on (ct.id)
         ct.id as contact_id,
         v.id as visit_id,
         v.completed_at,
         format('followup:%s:%s', p_routine.id, v.id) as dedupe_key,
         private.routine_context(ct, null, v_settings, v_language) || jsonb_build_object(
           'visit_services', coalesce(it.services, it.anything, ''),
           'visit_date', private.customer_day(v.completed_at at time zone v_settings.timezone, v_language),
           -- A template value is one line: the notes of the visit's items, joined,
           -- kept short so that the message stays within WhatsApp's limits.
           'aftercare_notes', coalesce(private.cut_words(it.aftercare, 500), ''),
           -- The products that go well with the visit's services (at most three, with prices).
           'aftercare_products', coalesce(pr.text, ''),
           -- For the worker: an automation about products gets "Reserve it" / "No thanks" buttons for this visit.
           'visit_id', v.id,
           'aftercare_reserve', v_products
         ) as context
    from public.visits v
    join public.contacts ct on ct.id = v.contact_id
   cross join lateral (
     select left(string_agg(distinct vi.item_name, ', ') filter (where vi.item_type = 'service'), 200) as services,
            left(string_agg(distinct vi.item_name, ', '), 200) as anything,
            btrim(regexp_replace(string_agg(distinct nullif(btrim(ci.aftercare_notes), ''), ' · '), '\s+', ' ', 'g')) as aftercare,
            bool_or(vi.catalog_item_id = any (v_items) or coalesce(vi.category_id, ci.category_id) = any (v_cats)) as chosen,
            bool_or(vi.item_type = 'service') as has_service,
            count(*) as n
       from public.visit_items vi
       left join public.catalog_items ci on ci.id = vi.catalog_item_id
      where vi.visit_id = v.id
   ) it
   cross join lateral (
     select left(string_agg(
              case
                when p.price_amount is null or p.price_display = 'hidden' then p.label
                else p.label || ' ('
                     || case when p.price_display = 'from' then case when v_language = 'fr' then 'dès ' else 'from ' end else '' end
                     || case when v_language = 'fr' then replace(to_char(p.price_amount, 'FM9,999,999,999'), ',', ' ') || ' FCFA'
                             else to_char(p.price_amount, 'FM9,999,999,999') || ' XAF' end
                     || ')'
              end, ', ' order by p.rank, p.name), 300) as text,
            count(*) as n
       -- A template value is one line; each name is cut so that three always fit whole.
       from (select s.*, private.cut_words(btrim(regexp_replace(s.name, '\s+', ' ', 'g')), 73) as label from private.visit_suggestions(v.id) s) p
   ) pr
   where v.business_id = p_routine.business_id
     -- An automation about products: only visits with something to suggest.
     and (not v_products or pr.n > 0)
     and v.status = 'completed'
     and v.completed_at is not null
     and (v.completed_at at time zone v_settings.timezone)::date between v_today - v_days - 2 and v_today - v_days
     and case
           when cardinality(v_cats) + cardinality(v_items) = 0 then coalesce(it.has_service, false) or it.n = 0
           else coalesce(it.chosen, false)
         end
     and (not v_marketing or (ct.marketing_opt_in and ct.marketing_stopped_at is null))
     and (not v_skip or (
           not exists (
             select 1 from public.visits w
              where w.contact_id = ct.id and w.status = 'completed' and w.completed_at > v.completed_at
           )
           and not exists (
             select 1 from public.appointments a
              where a.contact_id = ct.id and a.status in ('pending', 'confirmed') and a.start_time > now()
           )
         ))
     and not private.dedupe_key_taken(p_routine.business_id, format('followup:%s:%s', p_routine.id, v.id))
     -- Another visit of the same day already followed up: that day is done.
     and not exists (
       select 1 from public.visits w
        where w.contact_id = ct.id
          and w.id <> v.id
          and w.status = 'completed'
          and w.completed_at >= v.completed_at - interval '1 day'
          and w.completed_at <= v.completed_at + interval '1 day'
          and (w.completed_at at time zone v_settings.timezone)::date = (v.completed_at at time zone v_settings.timezone)::date
          and private.dedupe_key_taken(p_routine.business_id, format('followup:%s:%s', p_routine.id, w.id))
     )
   order by ct.id, v.completed_at, v.id
    ) f
   order by f.completed_at, f.visit_id
   limit p_limit;
end;
$$;

-- Each business gets one, off until the owner turns it on (a template first).
insert into public.automation_routines (business_id, name, type, send_time, is_active, followup_config)
select b.id, 'Aftercare products', 'visit_followup', '11:00', false,
       jsonb_build_object('days', 3, 'skip_if_back', true, 'with_products', true)
  from public.businesses b;

create or replace function private.seed_aftercare_routine()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.automation_routines (business_id, name, type, send_time, is_active, followup_config)
  values (new.id, 'Aftercare products', 'visit_followup', '11:00', false,
          jsonb_build_object('days', 3, 'skip_if_back', true, 'with_products', true));
  return null;
end;
$$;

-- Named to run after the business's own seed (its settings and first automations).
create trigger seed_business_aftercare after insert on public.businesses
  for each row execute function private.seed_aftercare_routine();


-- =============================================================================
-- 5. Privileges
-- =============================================================================

revoke all on function
  private.catalog_suggestion_valid(),
  public.set_service_suggestions(uuid, uuid[]),
  private.product_held(uuid, uuid),
  private.visit_suggestions(uuid),
  public.visit_product_suggestions(uuid),
  public.reserve_product(uuid, uuid, integer, text, uuid),
  public.close_product_reservation(uuid, boolean),
  private.collect_reserved_products(),
  private.uncollect_reserved_products(),
  private.seed_aftercare_routine()
from public, anon, authenticated;

grant execute on function
  public.set_service_suggestions(uuid, uuid[]),
  public.visit_product_suggestions(uuid),
  public.reserve_product(uuid, uuid, integer, text, uuid),
  public.close_product_reservation(uuid, boolean)
to authenticated, service_role;
-- The automations' targets (run as the server) use them, as private.cut_words.
grant execute on function private.visit_suggestions(uuid), private.product_held(uuid, uuid) to service_role;
