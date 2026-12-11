-- =============================================================================
-- Selling units online (step 10b, the laptop reseller)
--
--   1. A hold of one unit (product_reservations.product_unit_id): a customer
--      wants that laptop, not any of the model. Kept 3 days, paid when picked
--      up, for one customer at a time; it ends when the unit is sold to
--      someone else (a sale to them collects it, as any hold). reserve_unit,
--      by the assistant or the team. reserve_product (as in 20261210150000)
--      holds a whole product only.
--   2. A post made from a unit (social_posts.source_unit_id): once the unit is
--      sold, its scheduled posts go back to drafts, not published, with a note
--      for the team.
-- =============================================================================


-- =============================================================================
-- 1. Holds of one unit
-- =============================================================================

alter table public.product_reservations
  add column product_unit_id uuid,
  add constraint product_reservations_unit_fkey foreign key (business_id, product_unit_id)
    references public.product_units (business_id, id) on delete cascade;

comment on column public.product_reservations.product_unit_id is
  'A hold of one unit (that laptop) of a product tracked by unit, for one customer at a time.';

-- One open hold of a whole product per customer (as before); one open hold per unit, whoever it is for.
drop index public.product_reservations_open_key;
create unique index product_reservations_open_key on public.product_reservations (contact_id, catalog_item_id)
  where status = 'reserved' and product_unit_id is null;
create unique index product_reservations_unit_open_key on public.product_reservations (product_unit_id)
  where status = 'reserved' and product_unit_id is not null;

-- As in 20261210150000_aftercare_that_sells.sql, holds of a whole product only.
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
     and r.product_unit_id is null
     and r.reserved_until < v_today;
  select r.* into v_row
    from public.product_reservations r
   where r.contact_id = p_contact_id and r.catalog_item_id = p_catalog_item_id and r.status = 'reserved'
     and r.product_unit_id is null
     for update;
  v_quantity := case when v_row.id is not null and p_source = 'whatsapp' then greatest(v_row.quantity, p_quantity) else p_quantity end;
  if v_product.stock_quantity is not null then
    -- Others' holds, and the units held for this customer (their hold of the product is what this sets).
    v_left := v_product.stock_quantity - private.product_held(v_product.id, p_contact_id)
      - (select count(*)::integer
           from public.product_reservations r
           join public.product_units u on u.id = r.product_unit_id
          where r.contact_id = p_contact_id and r.catalog_item_id = v_product.id and r.status = 'reserved'
            and r.reserved_until >= v_today and u.status = 'available' and u.catalog_item_id = v_product.id);
    if v_left <= 0 then
      -- What is left is held for them already (units they hold): they are told so.
      if v_product.stock_quantity - private.product_held(v_product.id, p_contact_id) > 0 then
        raise exception 'Set aside for them already' using errcode = 'check_violation', hint = 'held_for_you';
      end if;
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
       and r.product_unit_id is null
    returning * into v_row;
  end;
  return v_row;
end;
$$;

-- A unit held for a customer (the server for the assistant; a member for the
-- team): that one, kept 3 days in the business time zone, paid when picked up.
-- Held again by the same customer: 3 days from now. A hold past its last day
-- ends. Where every unit for sale is held for others already, refused.
-- Refused (hint): unit_sold; unit_withdrawn; unit_held (for another
-- customer); out_of_stock (all held for others).
create or replace function public.reserve_unit(p_contact_id uuid, p_unit_id uuid, p_source text default 'staff')
returns public.product_reservations
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_business  uuid;
  v_unit      public.product_units;
  v_product   public.catalog_items;
  v_tz        text;
  v_today     date;
  v_row       public.product_reservations;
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

  -- The unit first, as a checkout locks it: a sale and a hold take turns.
  select u.* into v_unit from public.product_units u where u.id = p_unit_id and u.business_id = v_business for update;
  if not found then
    raise exception 'Unit not found' using errcode = 'no_data_found';
  end if;
  if v_unit.sold_at is not null then
    raise exception 'This unit is sold' using errcode = 'check_violation', hint = 'unit_sold';
  end if;
  if v_unit.withdrawn then
    raise exception 'This unit is not for sale' using errcode = 'check_violation', hint = 'unit_withdrawn';
  end if;
  select ci.* into v_product
    from public.catalog_items ci
   where ci.id = v_unit.catalog_item_id and ci.is_active and ci.archived_at is null;
  if not found then
    raise exception 'Product not found' using errcode = 'no_data_found';
  end if;

  -- Holds count against the units for sale: one at a time per product (as reserve_product).
  perform pg_advisory_xact_lock(hashtextextended('reserve:' || v_unit.catalog_item_id::text, 0));
  select s.timezone into v_tz from public.business_settings s where s.business_id = v_business;
  v_today := (now() at time zone coalesce(v_tz, 'UTC'))::date;
  update public.product_reservations r
     set status = 'cancelled', cancelled_at = now()
   where r.product_unit_id = v_unit.id and r.status = 'reserved' and r.reserved_until < v_today;
  select r.* into v_row
    from public.product_reservations r
   where r.product_unit_id = v_unit.id and r.status = 'reserved'
     for update;
  if v_row.id is not null then
    if v_row.contact_id is distinct from p_contact_id then
      raise exception 'Held for another customer' using errcode = 'check_violation', hint = 'unit_held';
    end if;
    update public.product_reservations r
       set reserved_until = v_today + 3
     where r.id = v_row.id
    returning * into v_row;
    return v_row;
  end if;
  -- On WhatsApp (the assistant, a button) a customer holds 2 units at most: their holds of
  -- different products are counted one call at a time (this lock is taken last, by nothing else).
  if p_source in ('whatsapp', 'assistant') then
    perform pg_advisory_xact_lock(hashtextextended('unit-holds:' || p_contact_id::text, 0));
    if (
      select count(*) from public.product_reservations r
        join public.product_units u on u.id = r.product_unit_id
       where r.contact_id = p_contact_id and r.status = 'reserved' and r.reserved_until >= v_today and u.status = 'available'
    ) >= 2 then
      raise exception 'Two units held already' using errcode = 'check_violation', hint = 'too_many_holds';
    end if;
  end if;
  -- Every hold of the product counts, theirs too (none of this unit yet). When what is left is theirs already,
  -- they are told so (not that others hold it).
  if private.units_for_sale(v_unit.catalog_item_id) - private.product_held(v_unit.catalog_item_id, null) <= 0 then
    if private.units_for_sale(v_unit.catalog_item_id) - private.product_held(v_unit.catalog_item_id, p_contact_id) > 0 then
      raise exception 'Set aside for them already' using errcode = 'check_violation', hint = 'held_for_you';
    end if;
    raise exception 'All units are set aside' using errcode = 'check_violation', hint = 'out_of_stock';
  end if;
  begin
    insert into public.product_reservations (business_id, contact_id, catalog_item_id, product_unit_id, product_name, quantity, source, reserved_until, created_by)
    values (v_business, p_contact_id, v_unit.catalog_item_id, v_unit.id, left(btrim(v_product.name), 100), 1, p_source, v_today + 3, auth.uid())
    returning * into v_row;
  exception when unique_violation then
    -- Given back meanwhile to someone (a visit that sold it undone): held already.
    raise exception 'Held for another customer' using errcode = 'check_violation', hint = 'unit_held';
  end;
  return v_row;
end;
$$;


-- =============================================================================
-- 2. Posts made from a unit
-- =============================================================================

alter table public.social_posts
  -- The unit whose photos (copied under <business>/social/) and details the post was made from.
  add column source_unit_id uuid,
  add constraint social_posts_source_unit_fkey foreign key (business_id, source_unit_id)
    references public.product_units (business_id, id) on delete set null (source_unit_id),
  -- Made from a visit's photos or from a unit, never both.
  add constraint social_posts_one_source check (source_unit_id is null or source_visit_id is null);

create index social_posts_source_unit_idx on public.social_posts (source_unit_id) where source_unit_id is not null;

comment on column public.social_posts.source_unit_id is
  'The unit (a laptop) the post offers: once it is sold, the post is not published (back to draft).';

grant insert (source_unit_id) on table public.social_posts to authenticated;

-- A unit sold: other customers' holds of it end (the buyer's is collected by
-- the sale), and its posts waiting to go out are not published: drafts again,
-- with a note for the team (a post already out stays).
create or replace function private.unit_sold_elsewhere()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.product_reservations r
     set status = 'cancelled', cancelled_at = now()
   where r.product_unit_id = new.id and r.status = 'reserved' and r.contact_id is distinct from new.sold_contact_id;
  update public.social_posts p
     set status = 'draft',
         team_note = private.unit_sold_note(p.team_note)
   where p.source_unit_id = new.id and p.status = 'scheduled';
  return null;
end;
$$;

create trigger unit_sold_elsewhere after update of sold_at on public.product_units
  for each row when (new.sold_at is not null and old.sold_at is null)
  execute function private.unit_sold_elsewhere();


-- =============================================================================
-- 3. Holds of units in the rules of 20261210150000 and the posts' worker
-- =============================================================================

-- As in 20261210150000_aftercare_that_sells.sql: a hold of one unit is picked up only by a line selling that unit.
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
     -- A hold of the product: by a line of it (a hold made before the visit ended); a hold of one unit: by a
     -- line selling that unit only, whenever it was made (that unit is sold once).
     and (r.product_unit_id is not null or r.created_at <= coalesce(new.completed_at, now()))
     and exists (
       select 1 from public.visit_items vi
        where vi.visit_id = new.id and vi.item_type = 'product'
          and case when r.product_unit_id is null then vi.catalog_item_id = r.catalog_item_id
                   else vi.product_unit_id = r.product_unit_id end
     );
  return null;
end;
$$;

-- As in 20261210150000_aftercare_that_sells.sql: given back per product and per unit; a unit sold elsewhere since
-- is not held again.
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
    select distinct on (c.catalog_item_id, c.product_unit_id) c.id
      from public.product_reservations c
     where c.collected_visit_id = new.id
       and c.status = 'collected'
       and (new.status <> 'completed' or not exists (
             select 1 from public.visit_items vi
              where vi.visit_id = new.id and vi.item_type = 'product'
                and case when c.product_unit_id is null then vi.catalog_item_id = c.catalog_item_id
                         else vi.product_unit_id = c.product_unit_id end
           ))
       -- One open hold per customer and product, and per unit.
       and not exists (
             select 1 from public.product_reservations o
              where o.status = 'reserved'
                and case when c.product_unit_id is null
                         then o.contact_id = c.contact_id and o.catalog_item_id = c.catalog_item_id and o.product_unit_id is null
                         else o.product_unit_id = c.product_unit_id end
           )
       -- A unit sold at another visit since is not held again.
       and not exists (
             select 1 from public.product_units u
              where u.id = c.product_unit_id and u.sold_at is not null and u.sold_visit_id is distinct from new.id
           )
     order by c.catalog_item_id, c.product_unit_id, c.collected_at desc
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

-- As in 20261210150000_aftercare_that_sells.sql: a hold of one unit counts while that unit is for sale.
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
     and r.reserved_until >= (now() at time zone s.timezone)::date
     -- A hold of one unit counts while that unit is for sale, as a unit of this product.
     and (r.product_unit_id is null or exists (
           select 1 from public.product_units u
            where u.id = r.product_unit_id and u.catalog_item_id = p_product_id and u.status = 'available'
         ));
$$;

-- As in 20261210150000_aftercare_that_sells.sql: a unit held is picked up by selling it, never by hand.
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
  -- A unit is picked up by selling it at a visit (which marks it sold): its hold is never closed as picked up by hand.
  if p_collected and v_row.product_unit_id is not null then
    raise exception 'A unit held is picked up by selling it at a visit' using errcode = 'check_violation', hint = 'unit_hold';
  end if;
  update public.product_reservations r
     set status = case when p_collected then 'collected' else 'cancelled' end,
         collected_at = case when p_collected then now() end,
         cancelled_at = case when p_collected then null else now() end
   where r.id = v_row.id;
  return true;
end;
$$;

-- As in 20261206010000_tiktok_linkedin_and_website.sql: a post whose customer withdrew their agreement to its
-- photos is not published further (it failed the whole run); a post of a unit sold is not published.
create or replace function public.claim_social_posts(p_limit integer default 5)
returns setof public.social_posts
language plpgsql
set search_path = ''
as $$
begin
  update public.social_posts p
     set status = 'failed',
         error_log = concat_ws(E'\n', p.error_log,
           'Publishing was interrupted. Check connected platforms before retrying.')
   where p.status = 'publishing'
     and p.ig_container_id is null
     and p.tiktok_publish_id is null
     and p.linkedin_video_urn is null
     and p.last_attempt_at < now() - interval '10 minutes';

  -- Never published further: a post whose customer withdrew their agreement to its photos, waiting or halfway out
  -- (the team takes the rest down; moving it on would be refused, and with it every business's posts of this run).
  update public.social_posts p
     set status = 'failed',
         error_log = concat_ws(E'\n', p.error_log, 'Not published further: the customer withdrew their agreement to these photos.')
   where p.status in ('scheduled', 'publishing')
     and p.photos_withdrawn_at is not null;

  -- A post waiting to offer a unit sold since (scheduled as it sold): back to draft, with the note. One already
  -- being published finishes.
  update public.social_posts p
     set status = 'draft',
         team_note = private.unit_sold_note(p.team_note)
   where p.status = 'scheduled'
     and p.source_unit_id is not null
     and exists (select 1 from public.product_units u where u.id = p.source_unit_id and u.sold_at is not null);

  return query
  with due as (
    select p.id, row_number() over (partition by p.business_id order by p.scheduled_for, p.id) as turn
      from public.social_posts p
      join public.businesses b on b.id = p.business_id
     where b.status = 'active'
       and p.status in ('scheduled', 'publishing')
       and private.social_post_is_due(p)
       -- Withdrawn or sold since the updates above: left for the next run, which ends them.
       and p.photos_withdrawn_at is null
       and not (p.status = 'scheduled'
                and exists (select 1 from public.product_units u where u.id = p.source_unit_id and u.sold_at is not null))
  ),
  picked as (
    select p.id
      from public.social_posts p
      join due d on d.id = p.id
     where private.social_post_is_due(p)
     order by d.turn, p.scheduled_for, p.id
     limit p_limit
     for update of p skip locked
  ),
  claimed as (
    update public.social_posts p
       set status          = 'publishing',
           attempts        = p.attempts + case when p.status = 'scheduled' then 1 else 0 end,
           last_attempt_at = now()
      from picked
     where p.id = picked.id
    returning p.*
  )
  select * from claimed;
end;
$$;

-- The note on a post of a unit sold (once).
create or replace function private.unit_sold_note(p_note text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
           when p_note like 'Not published: this unit was sold.%' then p_note
           else left('Not published: this unit was sold.' || coalesce(' ' || p_note, ''), 1000)
         end;
$$;

-- A post offering a unit sold never goes out: the team is told when they
-- schedule it; one the worker gives back to "scheduled" (a retry) is a draft
-- again, with the note. Waits for a checkout selling the unit meanwhile.
create or replace function private.social_post_unit_sold()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status = 'scheduled' and new.source_unit_id is not null
     and (tg_op = 'INSERT' or old.status is distinct from 'scheduled') then
    perform 1 from public.product_units u where u.id = new.source_unit_id for key share;
    if exists (select 1 from public.product_units u where u.id = new.source_unit_id and u.sold_at is not null) then
      if private.is_member_request() then
        raise exception 'This unit was sold: its post is not published' using errcode = 'check_violation', hint = 'unit_sold';
      end if;
      new.status := 'draft';
      new.team_note := private.unit_sold_note(new.team_note);
    end if;
  end if;
  return new;
end;
$$;

create trigger social_post_unit_sold before insert or update of status on public.social_posts
  for each row execute function private.social_post_unit_sold();

-- A unit moved to another product (a correction): its open hold follows it.
create or replace function private.unit_holds_follow()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.product_reservations r
     set catalog_item_id = new.catalog_item_id,
         product_name = coalesce((select left(btrim(ci.name), 100) from public.catalog_items ci where ci.id = new.catalog_item_id), r.product_name)
   where r.product_unit_id = new.id and r.status = 'reserved';
  return null;
end;
$$;

create trigger unit_holds_follow after update of catalog_item_id on public.product_units
  for each row when (new.catalog_item_id is distinct from old.catalog_item_id)
  execute function private.unit_holds_follow();


-- =============================================================================
-- 4. Privileges
-- =============================================================================

revoke all on function
  public.reserve_unit(uuid, uuid, text),
  private.unit_sold_elsewhere(),
  private.unit_sold_note(text),
  private.social_post_unit_sold(),
  private.unit_holds_follow()
from public, anon, authenticated;

grant execute on function public.reserve_unit(uuid, uuid, text) to authenticated, service_role;
-- The posts worker's claim (run as the service role) drafts posts of units sold with this note.
grant execute on function private.unit_sold_note(text) to service_role;
