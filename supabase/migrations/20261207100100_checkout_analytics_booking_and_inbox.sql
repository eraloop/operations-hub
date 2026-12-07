-- =============================================================================
-- Operations Hub Scaling Roadmap:
--   1. Business settings: multi-chair booking_capacity, web_booking_enabled,
--      booking_deposit_instructions, google_review_url, blog_cta_enabled.
--   2. Catalog: product stock_quantity & low_stock_threshold, service
--      deposit_amount, aftercare_notes & rebook_days.
--   3. Visits & Contacts: checkout payment tracking (subtotal, discount,
--      amount_paid, payment_method, receipt_sent_at), automatic product stock
--      deduction/restoration, staff served_by selection, contact LTV
--      (total_spent_amount) and acquisition_source attribution.
--   4. Multi-chair concurrency & Public Web Booking (/book/[slug]) RPCs,
--      unifying appointments & WhatsApp booking with catalog_items.
--   5. Inbox scaling & Reputation: conversation assignment, quick_replies,
--      internal conversation_notes, and walk-in visit review_request triggers.
-- =============================================================================


-- =============================================================================
-- 1. Business settings extensions
-- =============================================================================

alter table public.business_settings
  add column booking_capacity              integer not null default 1,
  add column web_booking_enabled           boolean not null default true,
  add column booking_deposit_instructions  text,
  add column google_review_url             text,
  add column blog_cta_enabled              boolean not null default true,
  add constraint business_settings_booking_capacity_range check (booking_capacity between 1 and 50),
  add constraint business_settings_deposit_instructions_valid check (
    booking_deposit_instructions is null or char_length(booking_deposit_instructions) <= 500
  ),
  add constraint business_settings_google_review_url_valid check (
    google_review_url is null or (google_review_url ~ '^https?://[^[:space:]]+$' and char_length(google_review_url) <= 500)
  );

comment on column public.business_settings.booking_capacity is
  'Maximum concurrent active appointments allowed in the same time window (chairs / stylists on duty).';
comment on column public.business_settings.web_booking_enabled is
  'Allows clients to self-book services online at /book/<checkin_slug>.';
comment on column public.business_settings.google_review_url is
  'Optional Google Business Profile review link sent automatically after a 4- or 5-star WhatsApp rating.';
comment on column public.business_settings.blog_cta_enabled is
  'Appends a tracked Booking & WhatsApp call-to-action footer to published Website Blog articles.';

grant update (
  booking_capacity, web_booking_enabled, booking_deposit_instructions, google_review_url, blog_cta_enabled
) on table public.business_settings to authenticated;

alter table public.business_settings
  alter column booking_deposit_instructions set statistics 0,
  alter column google_review_url set statistics 0;


-- =============================================================================
-- 2. Catalog inventory, deposits, aftercare & rebooking cadence
-- =============================================================================

alter table public.catalog_items
  add column stock_quantity       integer,
  add column low_stock_threshold  integer not null default 3,
  add column deposit_amount       integer,
  add column aftercare_notes      text,
  add column rebook_days          integer,
  add constraint catalog_items_stock_valid check (
    (stock_quantity is null or stock_quantity between 0 and 1000000)
    and (item_type = 'product' or stock_quantity is null)
  ),
  add constraint catalog_items_low_stock_valid check (low_stock_threshold between 0 and 10000),
  add constraint catalog_items_deposit_valid check (deposit_amount is null or deposit_amount between 0 and 100000000),
  add constraint catalog_items_aftercare_valid check (aftercare_notes is null or char_length(aftercare_notes) <= 1000),
  add constraint catalog_items_rebook_days_valid check (rebook_days is null or rebook_days between 3 and 365);

comment on column public.catalog_items.stock_quantity is
  'Tracked retail inventory units (products only; NULL = untracked / unlimited). Automatically decremented when a visit completes.';
comment on column public.catalog_items.deposit_amount is
  'Optional booking deposit amount shown on web/WhatsApp booking confirmations to prevent no-shows.';
comment on column public.catalog_items.aftercare_notes is
  'Optional post-visit care instructions included on digital WhatsApp receipts.';
comment on column public.catalog_items.rebook_days is
  'Recommended days until the customer''s next appointment or product refill.';

alter table public.catalog_items
  alter column aftercare_notes set statistics 0;


-- =============================================================================
-- 3. Contacts LTV & attribution + Visit checkout & stock deduction
-- =============================================================================

alter table public.contacts
  add column total_spent_amount  bigint not null default 0,
  add column acquisition_source  text,
  add constraint contacts_total_spent_non_negative check (total_spent_amount >= 0),
  add constraint contacts_acquisition_source_valid check (
    acquisition_source is null or (btrim(acquisition_source) <> '' and char_length(acquisition_source) <= 40)
  );

update public.contacts
   set acquisition_source = case
     when 'Walk-In' = any (tags) then 'walk_in'
     when wa_id is not null then 'whatsapp'
     else 'manual'
   end
 where acquisition_source is null;

grant insert (acquisition_source), update (acquisition_source) on table public.contacts to authenticated;
alter table public.contacts alter column acquisition_source set statistics 0;

alter table public.visits
  add column subtotal_amount    integer,
  add column discount_amount    integer not null default 0,
  add column amount_paid        integer,
  add column payment_method     public.visit_payment_method,
  add column payment_reference  text,
  add column checked_out_at     timestamptz,
  add column receipt_sent_at    timestamptz,
  add column stock_deducted     boolean not null default false,
  add constraint visits_subtotal_non_negative check (subtotal_amount is null or subtotal_amount >= 0),
  add constraint visits_discount_non_negative check (discount_amount >= 0),
  add constraint visits_amount_paid_non_negative check (amount_paid is null or amount_paid >= 0),
  add constraint visits_payment_ref_valid check (payment_reference is null or char_length(payment_reference) <= 120);

grant insert (subtotal_amount, discount_amount, amount_paid, payment_method, payment_reference, checked_out_at, receipt_sent_at),
      update (subtotal_amount, discount_amount, amount_paid, payment_method, payment_reference, checked_out_at, receipt_sent_at)
on table public.visits to authenticated;

alter table public.visits alter column payment_reference set statistics 0;

-- Roll up total_spent_amount alongside visit counters onto contacts.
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

-- Backfill total_spent_amount and subtotal/amount_paid on existing completed visits.
update public.visits v
   set subtotal_amount = sub.total,
       amount_paid     = coalesce(v.amount_paid, greatest(sub.total - v.discount_amount, 0))
  from (
    select vi.visit_id, sum(vi.unit_price * vi.quantity)::integer as total
      from public.visit_items vi
     where vi.unit_price is not null
     group by vi.visit_id
  ) sub
 where v.id = sub.visit_id
   and v.status = 'completed'
   and v.subtotal_amount is null;

do $$
declare
  v_cid uuid;
begin
  for v_cid in select distinct v.contact_id from public.visits v where v.status = 'completed' loop
    perform private.refresh_contact_visits(v_cid);
  end loop;
end;
$$;

-- Replace save_staff_visit with checkout, staff attribution & automatic stock deduction/restoration.
drop function if exists public.save_staff_visit(uuid, uuid, public.visit_status, jsonb, text, text, uuid);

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
    select v.id, v.stock_deducted into v_visit_id, v_prev_deducted
      from public.visits v
     where v.id = p_visit_id and v.business_id = v_business_id
     for update;
    if v_visit_id is null then
      raise exception 'Visit not found' using errcode = 'no_data_found';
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
    business_id, visit_id, catalog_item_id, category_id, item_type, item_name, category_name, quantity, unit_price, duration_mins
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
         coalesce(raw.duration_mins, ci.duration_mins)
    from jsonb_to_recordset(coalesce(p_items, '[]'::jsonb)) as raw(
           catalog_item_id uuid,
           category_id     uuid,
           item_type       public.catalog_item_type,
           item_name       text,
           category_name   text,
           quantity        integer,
           unit_price      integer,
           duration_mins   integer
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
             then round(v_subtotal * v_offer_pct / 100.0)::integer
             else 0
        end
      ),
      0
    );

    v_paid := case
      when p_amount_paid is not null then greatest(p_amount_paid, 0)
      when v_subtotal is not null then greatest(v_subtotal - v_discount, 0)
      else null
    end;

    update public.visits v
       set status             = p_status,
           request_notes      = nullif(btrim(p_request_notes), ''),
           staff_notes        = nullif(btrim(p_staff_notes), ''),
           served_by          = coalesce(v_resolved_staff, v.served_by, auth.uid()),
           subtotal_amount    = v_subtotal,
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
           discount_amount = coalesce(p_discount_amount, v.discount_amount, 0),
           stock_deducted  = false
     where v.id = v_visit_id and v.business_id = v_business_id;
  end if;

  return v_visit_id;
end;
$$;

revoke all on function public.save_staff_visit(
  uuid, uuid, public.visit_status, jsonb, text, text, uuid, uuid, public.visit_payment_method, integer, integer, text
) from public, anon;

grant execute on function public.save_staff_visit(
  uuid, uuid, public.visit_status, jsonb, text, text, uuid, uuid, public.visit_payment_method, integer, integer, text
) to authenticated, service_role;


-- Also adjust quick status transitions (e.g. "Complete visit" button on FloorBoard without opening full editor)
-- so completing a visit directly deducts stock and snapshots subtotal/amount_paid automatically!
create or replace function private.on_visit_completed_finalize()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_subtotal integer;
  v_has_price boolean;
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

      select coalesce(sum(vi.unit_price * vi.quantity)::integer, 0), bool_or(vi.unit_price is not null)
        into v_subtotal, v_has_price
        from public.visit_items vi
       where vi.visit_id = new.id and vi.business_id = new.business_id;

      update public.visits v
         set stock_deducted  = true,
             subtotal_amount = coalesce(v.subtotal_amount, case when v_has_price then v_subtotal end),
             amount_paid     = coalesce(v.amount_paid, case when v_has_price then greatest(v_subtotal - v.discount_amount, 0) end),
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

create trigger visits_finalize_checkout_and_stock
  after insert or update of status on public.visits
  for each row execute function private.on_visit_completed_finalize();


-- =============================================================================
-- 4. Multi-chair appointments, catalog sync & public web booking (/book/[slug])
-- =============================================================================

alter table public.appointments
  add column catalog_item_id     uuid,
  add column assigned_to         uuid references auth.users (id) on delete set null,
  add column quoted_price        integer,
  add column deposit_amount      integer,
  add column deposit_paid        boolean not null default false,
  add column acquisition_source  text,
  add constraint appointments_catalog_item_id_fkey foreign key (business_id, catalog_item_id)
    references public.catalog_items (business_id, id) on delete set null (catalog_item_id),
  add constraint appointments_quoted_price_valid check (quoted_price is null or quoted_price >= 0),
  add constraint appointments_deposit_amount_valid check (deposit_amount is null or deposit_amount >= 0),
  add constraint appointments_acquisition_source_valid check (
    acquisition_source is null or char_length(acquisition_source) <= 40
  );

grant insert (catalog_item_id, assigned_to, quoted_price, deposit_amount, deposit_paid, acquisition_source),
      update (catalog_item_id, assigned_to, quoted_price, deposit_amount, deposit_paid)
on table public.appointments to authenticated;

alter table public.appointments alter column acquisition_source set statistics 0;

-- Replace single-chair exclusion constraint with concurrency-safe multi-chair capacity trigger.
alter table public.appointments drop constraint if exists appointments_no_overlap;

create or replace function private.enforce_appointment_capacity()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_capacity integer := 1;
  v_overlap  integer := 0;
begin
  if new.status not in ('pending', 'confirmed', 'checked_in', 'in_progress') then
    return new;
  end if;

  -- Serialize concurrent slot checks per business within the transaction.
  perform pg_advisory_xact_lock(hashtext('appt_cap'), hashtext(new.business_id::text));

  select coalesce(s.booking_capacity, 1) into v_capacity
    from public.business_settings s
   where s.business_id = new.business_id;

  select count(*)::integer into v_overlap
    from public.appointments a
   where a.business_id = new.business_id
     and a.id is distinct from new.id
     and a.status in ('pending', 'confirmed', 'checked_in', 'in_progress')
     and tstzrange(a.start_time, a.end_time, '[)') && tstzrange(new.start_time, new.end_time, '[)');

  if v_overlap >= greatest(coalesce(v_capacity, 1), 1) then
    raise exception 'That time slot is already full' using errcode = 'exclusion_violation';
  end if;

  -- Also prevent double-assigning the exact same staff member at overlapping times.
  if new.assigned_to is not null and exists (
    select 1 from public.appointments a
     where a.business_id = new.business_id
       and a.id is distinct from new.id
       and a.assigned_to = new.assigned_to
       and a.status in ('pending', 'confirmed', 'checked_in', 'in_progress')
       and tstzrange(a.start_time, a.end_time, '[)') && tstzrange(new.start_time, new.end_time, '[)')
  ) then
    raise exception 'That team member already has a booking at that time' using errcode = 'exclusion_violation';
  end if;

  return new;
end;
$$;

create trigger appointments_enforce_capacity
  before insert or update of business_id, start_time, end_time, status, assigned_to on public.appointments
  for each row execute function private.enforce_appointment_capacity();

-- Propagate assigned_to and catalog_item_id/quoted_price when appointments sync into visits.
create or replace function private.sync_visit_from_appointment()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_visit_id uuid;
  v_cat_item record;
begin
  if pg_trigger_depth() > 1 then
    return null;
  end if;

  if new.status in ('checked_in', 'in_progress', 'completed') then
    insert into public.visits (
      business_id, contact_id, appointment_id, status, source, served_by,
      checked_in_at, started_at, completed_at
    )
    values (
      new.business_id,
      new.contact_id,
      new.id,
      new.status::text::public.visit_status,
      'appointment',
      new.assigned_to,
      coalesce(new.completed_at, now()),
      case when new.status in ('in_progress', 'completed') then coalesce(new.completed_at, now()) end,
      case when new.status = 'completed' then coalesce(new.completed_at, now()) end
    )
    on conflict (business_id, appointment_id) do update
       set status       = excluded.status,
           served_by    = coalesce(public.visits.served_by, excluded.served_by),
           completed_at = case when excluded.status = 'completed' then coalesce(public.visits.completed_at, excluded.completed_at, now()) end
    returning id into v_visit_id;

    if (new.catalog_item_id is not null or (new.service_name is not null and btrim(new.service_name) <> ''))
       and not exists (select 1 from public.visit_items vi where vi.visit_id = v_visit_id) then
      select ci.id as item_id, ci.name as item_name, ci.category_id, cat.name as category_name, ci.price_amount, ci.duration_mins
        into v_cat_item
        from public.catalog_items ci
        left join public.catalog_categories cat on cat.id = ci.category_id
       where ci.business_id = new.business_id
         and ci.item_type = 'service'
         and (
           (new.catalog_item_id is not null and ci.id = new.catalog_item_id)
           or (new.catalog_item_id is null and lower(btrim(ci.name)) = lower(btrim(new.service_name)))
         )
       order by ci.archived_at nulls first, ci.created_at asc
       limit 1;

      insert into public.visit_items (
        business_id, visit_id, catalog_item_id, category_id, item_type, item_name, category_name, quantity, unit_price, duration_mins
      )
      values (
        new.business_id,
        v_visit_id,
        v_cat_item.item_id,
        v_cat_item.category_id,
        'service',
        coalesce(nullif(btrim(new.service_name), ''), v_cat_item.item_name, 'Appointment'),
        v_cat_item.category_name,
        1,
        coalesce(new.quoted_price, v_cat_item.price_amount),
        coalesce(
          greatest(extract(epoch from (new.end_time - new.start_time))::integer / 60, 5),
          v_cat_item.duration_mins
        )
      );
    end if;
  else
    update public.visits v
       set status = 'cancelled', completed_at = null, cancelled_at = now()
     where v.business_id = new.business_id
       and v.appointment_id = new.id
       and v.status <> 'cancelled';
  end if;

  return null;
end;
$$;

drop trigger if exists appointments_sync_visit on public.appointments;
create trigger appointments_sync_visit
  after insert or update of status, service_name, catalog_item_id, assigned_to, completed_at on public.appointments
  for each row execute function private.sync_visit_from_appointment();

-- Upgrade available_slots to support custom service durations and multi-chair booking_capacity.
drop function if exists public.available_slots(date, integer, uuid, uuid);

create or replace function public.available_slots(
  p_from                   date    default null,
  p_days                   integer default 14,
  p_ignore_appointment_id  uuid    default null,
  p_business_id            uuid    default private.current_business_id(),
  p_duration_mins          integer default null
)
returns table (
  slot_start     timestamptz,
  slot_end       timestamptz,
  local_date     date,
  local_time     time,
  duration_mins  integer
)
language sql
stable
set search_path = ''
as $$
  with settings as (
    select s.timezone, s.booking_lead_minutes, coalesce(s.booking_capacity, 1) as booking_capacity
      from public.business_settings s
     where s.business_id = p_business_id
  ),
  days as (
    select (coalesce(p_from, (now() at time zone st.timezone)::date) + i)::date as day
      from settings st
     cross join generate_series(0, least(greatest(coalesce(p_days, 14), 1), 92) - 1) as i
  ),
  slots as (
    select d.day,
           g.local_start,
           least(greatest(coalesce(p_duration_mins, r.slot_duration_mins), 5), 480) as eff_duration_mins,
           r.buffer_mins,
           g.local_start at time zone st.timezone as slot_start,
           (g.local_start + make_interval(mins => least(greatest(coalesce(p_duration_mins, r.slot_duration_mins), 5), 480))) at time zone st.timezone as slot_end
      from days d
      join public.availability_rules r
        on r.business_id = p_business_id and r.is_active and r.day_of_week = extract(dow from d.day)
     cross join settings st
     cross join lateral generate_series(
            d.day + r.start_time,
            d.day + r.end_time - make_interval(mins => least(greatest(coalesce(p_duration_mins, r.slot_duration_mins), 5), 480)),
            make_interval(mins => r.slot_duration_mins + r.buffer_mins)
          ) as g(local_start)
     where not exists (
       select 1 from public.blocked_dates b
        where b.business_id = p_business_id
          and d.day between b.start_date and b.end_date
     )
  )
  select distinct on (sl.slot_start)
         sl.slot_start, sl.slot_end, sl.day, sl.local_start::time, sl.eff_duration_mins
    from slots sl
   cross join settings st
   where sl.slot_start >= now() + make_interval(mins => st.booking_lead_minutes)
     and (
       select count(*)
         from public.appointments a
        where a.business_id = p_business_id
          and a.status in ('pending', 'confirmed', 'checked_in', 'in_progress')
          and a.id is distinct from p_ignore_appointment_id
          and tstzrange(a.start_time, a.end_time + make_interval(mins => sl.buffer_mins), '[)')
           && tstzrange(sl.slot_start, sl.slot_end + make_interval(mins => sl.buffer_mins), '[)')
     ) < st.booking_capacity
   order by sl.slot_start;
$$;

revoke all on function public.available_slots(date, integer, uuid, uuid, integer) from public, anon;
grant execute on function public.available_slots(date, integer, uuid, uuid, integer) to authenticated, service_role;

-- Upgrade book_whatsapp_slot to automatically apply catalog_items duration, price & deposit.
create or replace function public.book_whatsapp_slot(
  p_contact_id    uuid,
  p_slot_start    timestamptz,
  p_service_name  text default null
)
returns table (appointment_id uuid, status public.appointment_status, start_time timestamptz, end_time timestamptz)
language plpgsql
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_settings      public.business_settings;
  v_day           date;
  v_cat_id        uuid := null;
  v_cat_duration  integer := null;
  v_cat_price     integer := null;
  v_cat_deposit   integer := null;
  v_slot          record;
  v_row           public.appointments;
begin
  select s.* into v_settings
    from public.contacts ct
    join public.business_settings s on s.business_id = ct.business_id
   where ct.id = p_contact_id;
  if not found then
    raise exception 'contact % does not exist', p_contact_id using errcode = 'foreign_key_violation';
  end if;
  if not v_settings.booking_enabled then
    raise exception 'WhatsApp booking is turned off' using errcode = 'check_violation';
  end if;

  if exists (
    select 1 from public.appointments a
     where a.contact_id = p_contact_id
       and a.status in ('pending', 'confirmed', 'checked_in', 'in_progress')
       and (a.status in ('checked_in', 'in_progress') or a.start_time > now())
  ) then
    raise exception 'The customer already has an upcoming appointment' using errcode = 'unique_violation';
  end if;

  if p_service_name is not null and btrim(p_service_name) <> '' then
    select ci.id, ci.duration_mins, ci.price_amount, ci.deposit_amount
      into v_cat_id, v_cat_duration, v_cat_price, v_cat_deposit
      from public.catalog_items ci
     where ci.business_id = v_settings.business_id
       and ci.item_type = 'service'
       and ci.is_active
       and ci.archived_at is null
       and lower(btrim(ci.name)) = lower(btrim(p_service_name))
     order by ci.sort_order, ci.created_at
     limit 1;
  end if;

  v_day := (p_slot_start at time zone v_settings.timezone)::date;
  if v_day > (now() at time zone v_settings.timezone)::date + v_settings.booking_horizon_days then
    raise exception 'That day is too far ahead' using errcode = 'exclusion_violation';
  end if;

  select * into v_slot
    from public.available_slots(v_day, 1, null, v_settings.business_id, v_cat_duration) s
   where s.slot_start = p_slot_start;
  if not found then
    raise exception 'That time is no longer available' using errcode = 'exclusion_violation';
  end if;

  insert into public.appointments (
    business_id, contact_id, catalog_item_id, service_name, quoted_price, deposit_amount,
    start_time, end_time, status, source, acquisition_source
  )
  values (
    v_settings.business_id,
    p_contact_id,
    v_cat_id,
    nullif(btrim(p_service_name), ''),
    v_cat_price,
    v_cat_deposit,
    v_slot.slot_start,
    v_slot.slot_end,
    case when v_settings.booking_auto_confirm then 'confirmed'::public.appointment_status else 'pending' end,
    'whatsapp',
    'whatsapp'
  )
  returning * into v_row;

  return query select v_row.id, v_row.status, v_row.start_time, v_row.end_time;
end;
$$;

-- Public web booking RPCs (/book/[slug]) - service_role only.
create or replace function public.public_booking_catalog(p_slug text)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  v_settings public.business_settings;
begin
  select s.* into v_settings
    from public.business_settings s
    join public.businesses b on b.id = s.business_id
   where s.checkin_slug = lower(btrim(coalesce(p_slug, '')))
     and s.web_booking_enabled
     and b.status = 'active';
  if not found then
    return null;
  end if;

  return jsonb_build_object(
    'business_id',             v_settings.business_id,
    'business_name',           coalesce(v_settings.business_name, 'Business'),
    'timezone',                v_settings.timezone,
    'default_phone_region',    v_settings.default_phone_region,
    'customer_language',       v_settings.customer_language,
    'privacy_policy_url',      v_settings.privacy_policy_url,
    'booking_horizon_days',    v_settings.booking_horizon_days,
    'booking_auto_confirm',    v_settings.booking_auto_confirm,
    'deposit_instructions',    v_settings.booking_deposit_instructions,
    'whatsapp_number',         case when v_settings.whatsapp_phone_number_id is not null
                                    then v_settings.whatsapp_display_phone_number end,
    'categories', coalesce((
      select jsonb_agg(
               jsonb_build_object(
                 'id',          c.id,
                 'name',        c.name,
                 'description', c.description
               ) order by c.sort_order, c.name
             )
        from public.catalog_categories c
       where c.business_id = v_settings.business_id
         and c.is_active
         and exists (
           select 1 from public.catalog_items i
            where i.category_id = c.id
              and i.business_id = v_settings.business_id
              and i.item_type = 'service'
              and i.is_active
              and i.archived_at is null
              and i.bookable_on_whatsapp
         )
    ), '[]'::jsonb),
    'services', coalesce((
      select jsonb_agg(
               jsonb_build_object(
                 'id',              i.id,
                 'category_id',     i.category_id,
                 'name',            i.name,
                 'description',     i.description,
                 'image_urls',      i.image_urls,
                 'price_amount',    i.price_amount,
                 'price_display',   i.price_display,
                 'duration_mins',   i.duration_mins,
                 'deposit_amount',  i.deposit_amount
               ) order by i.sort_order, i.name
             )
        from public.catalog_items i
        join public.catalog_categories c on c.id = i.category_id
       where i.business_id = v_settings.business_id
         and i.item_type = 'service'
         and i.is_active
         and c.is_active
         and i.archived_at is null
         and i.bookable_on_whatsapp
    ), '[]'::jsonb)
  );
end;
$$;

create or replace function public.public_booking_slots(
  p_slug           text,
  p_from           date    default null,
  p_days           integer default 14,
  p_duration_mins  integer default null
)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  v_settings public.business_settings;
  v_today    date;
  v_start    date;
  v_span     integer;
begin
  select s.* into v_settings
    from public.business_settings s
    join public.businesses b on b.id = s.business_id
   where s.checkin_slug = lower(btrim(coalesce(p_slug, '')))
     and s.web_booking_enabled
     and b.status = 'active';
  if not found then
    return '[]'::jsonb;
  end if;

  v_today := (now() at time zone v_settings.timezone)::date;
  v_start := greatest(coalesce(p_from, v_today), v_today);
  if v_start > v_today + v_settings.booking_horizon_days then
    return '[]'::jsonb;
  end if;
  v_span := least(
    greatest(coalesce(p_days, 14), 1),
    (v_today + v_settings.booking_horizon_days - v_start) + 1
  );

  return coalesce((
    select jsonb_agg(
             jsonb_build_object(
               'slot_start',     s.slot_start,
               'slot_end',       s.slot_end,
               'local_date',     s.local_date,
               'local_time',     to_char(s.local_time, 'HH24:MI'),
               'duration_mins',  s.duration_mins
             ) order by s.slot_start
           )
      from public.available_slots(v_start, v_span, null, v_settings.business_id, p_duration_mins) s
  ), '[]'::jsonb);
end;
$$;

create or replace function public.submit_public_booking(
  p_slug              text,
  p_full_name         text,
  p_phone_e164        text,
  p_slot_start        timestamptz,
  p_service_id        uuid    default null,
  p_email             text    default null,
  p_notes             text    default null,
  p_marketing_opt_in  boolean default false,
  p_source            text    default null
)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_settings          public.business_settings;
  v_contact_id        uuid;
  v_service_id        uuid := null;
  v_service_name      text := null;
  v_service_duration  integer := null;
  v_service_price     integer := null;
  v_service_deposit   integer := null;
  v_day               date;
  v_slot              record;
  v_appt              public.appointments;
  v_clean_src         text := nullif(regexp_replace(lower(btrim(coalesce(p_source, ''))), '[^a-z0-9_-]+', '', 'g'), '');
begin
  select s.* into v_settings
    from public.business_settings s
    join public.businesses b on b.id = s.business_id
   where s.checkin_slug = lower(btrim(coalesce(p_slug, '')))
     and s.web_booking_enabled
     and b.status = 'active';
  if not found then
    raise exception 'Online booking is not available right now' using errcode = 'no_data_found';
  end if;

  if p_service_id is not null then
    select i.id, i.name, i.duration_mins, i.price_amount, i.deposit_amount
      into v_service_id, v_service_name, v_service_duration, v_service_price, v_service_deposit
      from public.catalog_items i
      join public.catalog_categories c on c.id = i.category_id
     where i.id = p_service_id
       and i.business_id = v_settings.business_id
       and i.item_type = 'service'
       and i.is_active
       and c.is_active
       and i.archived_at is null
       and i.bookable_on_whatsapp;
    if not found then
      raise exception 'Selected service is not available' using errcode = 'invalid_parameter_value';
    end if;
  end if;

  insert into public.contacts (
    business_id, full_name, phone_e164, email, marketing_opt_in, tags, acquisition_source
  )
  values (
    v_settings.business_id,
    btrim(p_full_name),
    p_phone_e164,
    nullif(lower(btrim(p_email)), ''),
    coalesce(p_marketing_opt_in, false),
    array['Web Booking'],
    left(coalesce(v_clean_src, 'web_booking'), 40)
  )
  on conflict (business_id, phone_e164) do update
     set full_name          = coalesce(nullif(btrim(public.contacts.full_name), ''), excluded.full_name),
         email              = coalesce(public.contacts.email, excluded.email),
         marketing_opt_in   = public.contacts.marketing_opt_in or excluded.marketing_opt_in,
         acquisition_source = coalesce(public.contacts.acquisition_source, excluded.acquisition_source)
  returning id into v_contact_id;

  if exists (
    select 1 from public.appointments a
     where a.business_id = v_settings.business_id
       and a.contact_id = v_contact_id
       and a.status in ('pending', 'confirmed', 'checked_in', 'in_progress')
       and (a.status in ('checked_in', 'in_progress') or a.start_time > now())
  ) then
    raise exception 'You already have an upcoming appointment booked with us' using errcode = 'unique_violation';
  end if;

  v_day := (p_slot_start at time zone v_settings.timezone)::date;
  if v_day > (now() at time zone v_settings.timezone)::date + v_settings.booking_horizon_days then
    raise exception 'That date is outside our booking window' using errcode = 'exclusion_violation';
  end if;

  select * into v_slot
    from public.available_slots(v_day, 1, null, v_settings.business_id, v_service_duration) s
   where s.slot_start = p_slot_start;
  if not found then
    raise exception 'That time slot was just taken. Please pick another time.' using errcode = 'exclusion_violation';
  end if;

  insert into public.appointments (
    business_id, contact_id, catalog_item_id, service_name, quoted_price, deposit_amount,
    start_time, end_time, status, source, notes, acquisition_source
  )
  values (
    v_settings.business_id,
    v_contact_id,
    v_service_id,
    v_service_name,
    v_service_price,
    v_service_deposit,
    v_slot.slot_start,
    v_slot.slot_end,
    case when v_settings.booking_auto_confirm then 'confirmed'::public.appointment_status else 'pending' end,
    'web',
    nullif(btrim(p_notes), ''),
    left(coalesce(v_clean_src, 'web_booking'), 40)
  )
  returning * into v_appt;

  return jsonb_build_object(
    'appointment_id',        v_appt.id,
    'contact_id',            v_contact_id,
    'business_id',           v_settings.business_id,
    'status',                v_appt.status,
    'start_time',            v_appt.start_time,
    'end_time',              v_appt.end_time,
    'service_name',          v_appt.service_name,
    'quoted_price',          v_appt.quoted_price,
    'deposit_amount',        v_appt.deposit_amount,
    'deposit_instructions',  v_settings.booking_deposit_instructions
  );
end;
$$;

revoke all on function
  public.public_booking_catalog(text),
  public.public_booking_slots(text, date, integer, integer),
  public.submit_public_booking(text, text, text, timestamptz, uuid, text, text, boolean, text)
from public, anon, authenticated, service_role;

grant execute on function
  public.public_booking_catalog(text),
  public.public_booking_slots(text, date, integer, integer),
  public.submit_public_booking(text, text, text, timestamptz, uuid, text, text, boolean, text)
to service_role;

-- Extend submit_public_checkin with optional p_source attribution while keeping full backward compatibility.
drop function if exists public.submit_public_checkin(text, text, text, text, date, boolean, jsonb, text, jsonb);

create or replace function public.submit_public_checkin(
  p_slug              text,
  p_full_name         text,
  p_phone_e164        text,
  p_email             text    default null,
  p_birth_date        date    default null,
  p_marketing_opt_in  boolean default false,
  p_items             jsonb   default '[]'::jsonb,
  p_request_notes     text    default null,
  p_intake_answers    jsonb   default '{}'::jsonb,
  p_source            text    default null
)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_settings        public.business_settings;
  v_contact_id      uuid;
  v_appointment_id  uuid;
  v_visit_id        uuid;
  v_today           date;
  v_clean_src       text := nullif(regexp_replace(lower(btrim(coalesce(p_source, ''))), '[^a-z0-9_-]+', '', 'g'), '');
begin
  select s.* into v_settings
    from public.business_settings s
    join public.businesses b on b.id = s.business_id
   where s.checkin_slug = lower(btrim(coalesce(p_slug, '')))
     and s.checkin_enabled
     and b.status = 'active';
  if not found then
    raise exception 'Check-in is not available for this business' using errcode = 'no_data_found';
  end if;

  v_today := (now() at time zone v_settings.timezone)::date;

  insert into public.contacts (
    business_id, full_name, phone_e164, email, birth_date, marketing_opt_in, tags, acquisition_source
  )
  values (
    v_settings.business_id,
    btrim(p_full_name),
    p_phone_e164,
    nullif(lower(btrim(p_email)), ''),
    p_birth_date,
    coalesce(p_marketing_opt_in, false),
    array['Walk-In'],
    left(coalesce(v_clean_src, 'walk_in'), 40)
  )
  on conflict (business_id, phone_e164) do update
     set full_name          = coalesce(nullif(btrim(public.contacts.full_name), ''), excluded.full_name),
         email              = coalesce(public.contacts.email, excluded.email),
         birth_date         = coalesce(public.contacts.birth_date, excluded.birth_date),
         marketing_opt_in   = public.contacts.marketing_opt_in or excluded.marketing_opt_in,
         acquisition_source = coalesce(public.contacts.acquisition_source, excluded.acquisition_source)
  returning id into v_contact_id;

  select v.id, v.appointment_id into v_visit_id, v_appointment_id
    from public.visits v
   where v.business_id = v_settings.business_id
     and v.contact_id = v_contact_id
     and v.status in ('checked_in', 'in_progress')
     and v.checked_in_at > now() - interval '10 minutes'
   order by v.checked_in_at desc
   limit 1;

  if v_visit_id is null then
    select a.id into v_appointment_id
      from public.appointments a
     where a.business_id = v_settings.business_id
       and a.contact_id = v_contact_id
       and a.status in ('pending', 'confirmed', 'checked_in')
       and (a.start_time at time zone v_settings.timezone)::date = v_today
       and a.start_time between now() - make_interval(hours => v_settings.checkin_match_hours)
                            and now() + make_interval(hours => v_settings.checkin_match_hours)
     order by abs(extract(epoch from (a.start_time - now())))
     limit 1;

    if v_appointment_id is not null then
      update public.appointments a set status = 'checked_in' where a.id = v_appointment_id and a.status in ('pending', 'confirmed');
      select v.id into v_visit_id
        from public.visits v
       where v.business_id = v_settings.business_id
         and v.appointment_id = v_appointment_id;
    end if;

    if v_visit_id is not null then
      update public.visits v
         set request_notes  = coalesce(nullif(btrim(p_request_notes), ''), v.request_notes),
             intake_answers = coalesce(p_intake_answers, '{}'::jsonb)
       where v.id = v_visit_id;
    else
      insert into public.visits (
        business_id, contact_id, appointment_id, status, source, request_notes, intake_answers
      )
      values (
        v_settings.business_id,
        v_contact_id,
        v_appointment_id,
        'checked_in',
        'checkin_form',
        nullif(btrim(p_request_notes), ''),
        coalesce(p_intake_answers, '{}'::jsonb)
      )
      returning id into v_visit_id;
    end if;
  end if;

  if jsonb_typeof(p_items) = 'array' and jsonb_array_length(p_items) > 0 then
    delete from public.visit_items vi where vi.visit_id = v_visit_id and vi.business_id = v_settings.business_id;

    insert into public.visit_items (
      business_id, visit_id, catalog_item_id, category_id, item_type, item_name, category_name, quantity, unit_price, duration_mins
    )
    select v_settings.business_id,
           v_visit_id,
           ci.id,
           ci.category_id,
           ci.item_type,
           ci.name,
           cat.name,
           greatest(least(coalesce(raw.quantity, 1), 50), 1),
           ci.price_amount,
           ci.duration_mins
      from jsonb_to_recordset(p_items) as raw(item_id uuid, quantity integer)
      join public.catalog_items ci
        on ci.id = raw.item_id
       and ci.business_id = v_settings.business_id
       and ci.is_active
       and ci.archived_at is null
       and ci.visible_on_checkin
      join public.catalog_categories cat
        on cat.id = ci.category_id
       and cat.is_active;
  end if;

  return jsonb_build_object(
    'visit_id',             v_visit_id,
    'matched_appointment',  v_appointment_id is not null
  );
end;
$$;

revoke all on function public.submit_public_checkin(text, text, text, text, date, boolean, jsonb, text, jsonb, text)
  from public, anon, authenticated, service_role;
grant execute on function public.submit_public_checkin(text, text, text, text, date, boolean, jsonb, text, jsonb, text)
  to service_role;


-- =============================================================================
-- 5. Inbox scaling (assignment, quick replies, team notes) & walk-in reviews
-- =============================================================================

alter table public.conversations
  add column assigned_to uuid references auth.users (id) on delete set null;

create index conversations_assigned_idx on public.conversations (business_id, assigned_to, last_message_at desc nulls last)
  where not is_archived and assigned_to is not null;

grant update (assigned_to) on table public.conversations to authenticated;

create table public.quick_replies (
  id           uuid primary key default gen_random_uuid(),
  business_id  uuid not null default private.current_business_id() references public.businesses (id) on delete cascade,
  shortcut     text not null,
  title        text not null,
  body         text not null,
  sort_order   integer not null default 0,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),

  constraint quick_replies_business_shortcut_key unique (business_id, shortcut),
  constraint quick_replies_shortcut_valid check (shortcut ~ '^[a-z0-9][a-z0-9_-]{0,31}$'),
  constraint quick_replies_title_valid check (btrim(title) <> '' and char_length(btrim(title)) <= 80),
  constraint quick_replies_body_valid check (btrim(body) <> '' and char_length(btrim(body)) <= 2000)
);

create index quick_replies_business_sort_idx on public.quick_replies (business_id, sort_order, shortcut);
create trigger set_updated_at before update on public.quick_replies for each row execute function private.set_updated_at();
create trigger keep_business before update of business_id on public.quick_replies
  for each row when (new.business_id is distinct from old.business_id) execute function private.keep_business();

alter table public.quick_replies enable row level security;
create policy "Members can manage quick replies"
  on public.quick_replies for all to authenticated
  using (business_id = any ((select private.business_ids())::uuid[]))
  with check (business_id = any ((select private.business_ids())::uuid[]));

revoke all on table public.quick_replies from public, anon, authenticated;
grant select, insert (shortcut, title, body, sort_order), update (shortcut, title, body, sort_order), delete
  on table public.quick_replies to authenticated;
grant all on table public.quick_replies to service_role;

alter table public.quick_replies
  alter column shortcut set statistics 0,
  alter column title set statistics 0,
  alter column body set statistics 0;

create table public.conversation_notes (
  id               uuid primary key default gen_random_uuid(),
  business_id      uuid not null default private.current_business_id() references public.businesses (id) on delete cascade,
  conversation_id  uuid not null,
  author_id        uuid references auth.users (id) on delete set null,
  author_label     text not null,
  body             text not null,
  created_at       timestamptz not null default now(),

  constraint conversation_notes_conversation_fkey foreign key (business_id, conversation_id)
    references public.conversations (business_id, id) on delete cascade,
  constraint conversation_notes_author_label_valid check (btrim(author_label) <> '' and char_length(author_label) <= 160),
  constraint conversation_notes_body_valid check (btrim(body) <> '' and char_length(btrim(body)) <= 2000)
);

create index conversation_notes_thread_idx on public.conversation_notes (conversation_id, created_at asc);
create trigger keep_business before update of business_id on public.conversation_notes
  for each row when (new.business_id is distinct from old.business_id) execute function private.keep_business();

alter table public.conversation_notes enable row level security;
create policy "Members can read and write conversation notes"
  on public.conversation_notes for all to authenticated
  using (business_id = any ((select private.business_ids())::uuid[]))
  with check (business_id = any ((select private.business_ids())::uuid[]));

revoke all on table public.conversation_notes from public, anon, authenticated;
grant select, insert (conversation_id, author_id, author_label, body), delete
  on table public.conversation_notes to authenticated;
grant all on table public.conversation_notes to service_role;

alter table public.conversation_notes
  alter column author_label set statistics 0,
  alter column body set statistics 0;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime' and not puballtables) then
    if not exists (
      select 1 from pg_publication_tables
       where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'conversation_notes'
    ) then
      alter publication supabase_realtime add table public.conversation_notes;
    end if;
  end if;
end;
$$;

-- Extend routine_targets so review_request triggers for completed walk-in visits as well as appointments.
create or replace function public.routine_targets(p_routine_id uuid, p_limit integer default 50)
returns table (contact_id uuid, appointment_id uuid, dedupe_key text, context jsonb)
language plpgsql
stable
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_routine              public.automation_routines;
  v_settings             public.business_settings;
  v_marketing            boolean;
  v_local_now            timestamp;
  v_today                date;
  v_offset               interval;
  v_language             text;
  v_cfg                  jsonb;
  v_schedule             text;
  v_run_day              text;
  v_inactivity_days      integer;
  v_max_inactivity_days  integer;
  v_discount_percent     integer;
  v_personalize_by       text;
  v_include_product      boolean;
  v_service_resets_only  boolean;
  v_cooldown_days        integer;
  v_max_unanswered       integer;
  v_validity_days        integer;
  v_valid_from           date;
  v_valid_until          date;
  v_target_month         date;
  v_offer_period         text;
  v_offer_code_prefix    text;
  v_fallback_item        text;
  v_plan                 public.plans;
  v_month                date;
  v_extra                integer;
  v_quota_left           integer;
  v_effective_limit      integer;
begin
  select r.* into v_routine
    from public.automation_routines r
    join public.businesses b on b.id = r.business_id
   where r.id = p_routine_id
     and r.is_active
     and b.status = 'active';
  if not found then
    return;
  end if;
  select * into v_settings from public.business_settings s where s.business_id = v_routine.business_id;
  select t.category = 'marketing', left(t.language, 2) into v_marketing, v_language
    from public.whatsapp_templates t where t.id = v_routine.template_id;
  v_marketing := coalesce(v_marketing, true);
  v_language := coalesce(v_language, v_settings.customer_language, 'en');
  v_local_now := now() at time zone v_settings.timezone;
  v_today := v_local_now::date;
  v_offset := make_interval(hours => coalesce(v_routine.offset_hours, 0));

  if v_routine.type in ('birthday', 'special_date') then
    if not private.daily_routine_is_due(v_routine, v_settings.timezone) then
      return;
    end if;

    return query
    select ct.id, null::uuid, k.key, private.routine_context(ct, null, v_settings, v_language)
      from public.contacts ct
     cross join lateral (
       select case when v_routine.type = 'birthday' then ct.birth_date else ct.special_date end as day
     ) d
     cross join lateral (
       select format('%s:%s:%s:%s', v_routine.type, v_routine.id, ct.id, extract(year from v_today)::integer) as key
     ) k
     where ct.business_id = v_routine.business_id
       and ct.marketing_opt_in
       and ct.marketing_stopped_at is null
       and d.day is not null
       and private.is_anniversary(d.day, v_today)
       and not private.dedupe_key_taken(v_routine.business_id, k.key)
     order by ct.id
     limit p_limit;

  elsif v_routine.type = 'appointment_reminder' then
    return query
    select a.contact_id, a.id, k.key, private.routine_context(ct, a, v_settings, v_language)
      from public.appointments a
      join public.contacts ct on ct.id = a.contact_id
     cross join lateral (
       select format('reminder:%s:%s:%s', v_routine.id, a.id, extract(epoch from a.start_time)::bigint) as key
     ) k
     where a.business_id = v_routine.business_id
       and a.status in ('pending', 'confirmed')
       and a.start_time > now()
       and a.start_time <= now() + v_offset
       and a.created_at <= a.start_time - v_offset
       and (not v_marketing or (ct.marketing_opt_in and ct.marketing_stopped_at is null))
       and not private.dedupe_key_taken(v_routine.business_id, k.key)
     order by a.start_time
     limit p_limit;

  elsif v_routine.type = 'review_request' then
    return query
    with candidates as (
      -- Honored appointments
      select a.contact_id,
             a.id as appt_id,
             a.completed_at as done_at,
             format('review:%s:%s', v_routine.id, a.id) as key,
             private.routine_context(ct, a, v_settings, v_language) as ctx
        from public.appointments a
        join public.contacts ct on ct.id = a.contact_id
       where a.business_id = v_routine.business_id
         and a.status = 'completed'
         and a.completed_at <= now() - v_offset
         and a.completed_at > now() - v_offset - interval '2 days'
         and not exists (select 1 from public.reviews rv where rv.appointment_id = a.id)
         and not exists (
           select 1 from public.messages m
            where m.appointment_id = a.id
              and m.dedupe_key like 'review:manual:%'
              and m.status <> 'failed'
         )
         and (not v_marketing or (ct.marketing_opt_in and ct.marketing_stopped_at is null))
         and not private.dedupe_key_taken(v_routine.business_id, format('review:%s:%s', v_routine.id, a.id))

      union all

      -- Honored walk-in / check-in visits without an appointment
      select v.contact_id,
             null::uuid as appt_id,
             v.completed_at as done_at,
             format('review:visit:%s:%s', v_routine.id, v.id) as key,
             private.routine_context(ct, null, v_settings, v_language) || jsonb_build_object(
               'service_name',      coalesce(
                                      (select vi.item_name from public.visit_items vi where vi.visit_id = v.id order by vi.item_type = 'service' desc, vi.created_at asc limit 1),
                                      ct.last_service_name
                                    ),
               'appointment_start', v.completed_at,
               'appointment_date',  private.customer_day(v.completed_at at time zone v_settings.timezone, v_language),
               'appointment_time',  to_char(v.completed_at at time zone v_settings.timezone, 'HH24:MI')
             ) as ctx
        from public.visits v
        join public.contacts ct on ct.id = v.contact_id
       where v.business_id = v_routine.business_id
         and v.appointment_id is null
         and v.status = 'completed'
         and v.completed_at <= now() - v_offset
         and v.completed_at > now() - v_offset - interval '2 days'
         and not exists (
           select 1 from public.reviews rv
            where rv.contact_id = v.contact_id
              and rv.created_at > v.completed_at - interval '12 hours'
         )
         and not exists (
           select 1 from public.messages m
            where m.business_id = v_routine.business_id
              and m.dedupe_key like 'review:%'
              and m.created_at > now() - interval '14 days'
              and m.status <> 'failed'
              and exists (select 1 from public.conversations c where c.id = m.conversation_id and c.contact_id = v.contact_id)
         )
         and (not v_marketing or (ct.marketing_opt_in and ct.marketing_stopped_at is null))
         and not private.dedupe_key_taken(v_routine.business_id, format('review:visit:%s:%s', v_routine.id, v.id))
    )
    select c.contact_id, c.appt_id, c.key, c.ctx
      from candidates c
     order by c.done_at
     limit p_limit;

  elsif v_routine.type = 'inactivity_winback' then
    if not private.winback_routine_is_due(v_routine, v_settings.timezone) then
      return;
    end if;

    v_plan := private.plan_in_effect(v_routine.business_id);
    if v_plan.campaign_messages is not null then
      v_month := private.business_month(v_routine.business_id, now());
      select coalesce(bp.extra_messages, 0) into v_extra
        from public.business_plans bp where bp.business_id = v_routine.business_id;
      v_quota_left := greatest(v_plan.campaign_messages - private.campaign_messages_used(v_routine.business_id, v_month), 0)
                    + coalesce(v_extra, 0);
      if v_quota_left <= 0 then
        return;
      end if;
      v_effective_limit := least(p_limit, v_quota_left);
    else
      v_effective_limit := p_limit;
    end if;

    v_cfg := coalesce(v_routine.winback_config, '{}'::jsonb);
    v_schedule            := coalesce(v_cfg ->> 'schedule', 'end_of_month');
    v_run_day             := coalesce(v_cfg ->> 'run_day', 'last_day');
    v_inactivity_days     := coalesce((v_cfg ->> 'inactivity_days')::integer, 45);
    v_max_inactivity_days := case when jsonb_typeof(v_cfg -> 'max_inactivity_days') = 'number'
                                  then (v_cfg ->> 'max_inactivity_days')::integer end;
    v_discount_percent    := coalesce((v_cfg ->> 'discount_percent')::integer, 15);
    v_personalize_by      := coalesce(v_cfg ->> 'personalize_by', 'category');
    v_include_product     := coalesce((v_cfg ->> 'include_product_only')::boolean, false);
    v_service_resets_only := coalesce((v_cfg ->> 'service_resets_only')::boolean, true);
    v_cooldown_days       := coalesce((v_cfg ->> 'cooldown_days')::integer, 30);
    v_max_unanswered      := coalesce((v_cfg ->> 'max_unanswered')::integer, 2);
    v_validity_days       := coalesce((v_cfg ->> 'validity_days')::integer, 30);

    if v_schedule = 'end_of_month' then
      v_target_month := case when v_run_day = 'day_1'
                             then date_trunc('month', v_today)::date
                             else (date_trunc('month', v_today) + interval '1 month')::date end;
      v_valid_from := v_today;
      v_valid_until := (v_target_month + interval '1 month' - interval '1 day')::date;
      v_offer_period := case
        when v_language = 'fr' and v_run_day = 'day_1' then 'ce mois-ci (' || private.customer_month(v_target_month, 'fr') || ')'
        when v_language = 'fr' then 'le mois prochain (' || private.customer_month(v_target_month, 'fr') || ')'
        when v_run_day = 'day_1' then 'this month (' || private.customer_month(v_target_month, 'en') || ')'
        else 'next month (' || private.customer_month(v_target_month, 'en') || ')'
      end;
      v_offer_code_prefix := upper(to_char(v_target_month, 'MON')) || v_discount_percent::text;
    else
      v_valid_from := v_today;
      v_valid_until := v_today + v_validity_days;
      v_offer_period := case
        when v_language = 'fr' then 'avant le ' || private.customer_day(v_valid_until::timestamp, 'fr')
        else 'before ' || private.customer_day(v_valid_until::timestamp, 'en')
      end;
      v_offer_code_prefix := 'WB' || v_discount_percent::text;
    end if;

    v_fallback_item := case when v_language = 'fr' then 'prestation' else 'appointment' end;

    return query
    select ct.id,
           null::uuid,
           k.key,
           private.routine_context(ct, null, v_settings, v_language) || jsonb_build_object(
             'winback_item',     p.item_label,
             'discount_percent', v_discount_percent,
             'discount_label',   v_discount_percent::text || '%',
             'offer_period',     v_offer_period,
             'offer_code',       v_offer_code_prefix,
             'valid_from',       v_valid_from::text,
             'valid_until',      v_valid_until::text
           )
      from public.contacts ct
      left join public.catalog_categories svc_cat on svc_cat.id = ct.last_service_category_id
      left join public.catalog_categories prd_cat on prd_cat.id = ct.last_product_category_id
     cross join lateral (
       select case when v_service_resets_only and ct.service_visits_count > 0
                   then ct.last_service_visit_at
                   else ct.last_visit_at
              end as anchor_at,
              case when v_max_inactivity_days is null and ct.service_visits_count > 0 and svc_cat.inactivity_days is not null
                   then svc_cat.inactivity_days
                   else v_inactivity_days
              end as threshold_days
     ) clk
     cross join lateral (
       select coalesce(
         case
           when ct.service_visits_count > 0 and v_personalize_by = 'service' then
             coalesce(nullif(btrim(ct.last_service_name), ''), nullif(btrim(ct.last_service_category_name), ''))
           when ct.service_visits_count > 0 then
             coalesce(nullif(btrim(ct.last_service_category_name), ''), nullif(btrim(ct.last_service_name), ''))
           else
             nullif(btrim(ct.last_product_category_name), '')
         end,
         v_fallback_item
       ) as item_label
     ) p
     cross join lateral (
       select format(
         'winback:%s:%s:%s',
         v_routine.id,
         ct.id,
         case when v_schedule = 'end_of_month'
              then to_char(v_target_month, 'YYYY-MM')
              else to_char(clk.anchor_at at time zone 'UTC', 'YYYYMMDDHH24MI') || ':' || v_inactivity_days::text
         end
       ) as key
     ) k
     where ct.business_id = v_routine.business_id
       and ct.marketing_opt_in
       and ct.marketing_stopped_at is null
       and (ct.service_visits_count >= 1 or (v_include_product and ct.total_visits_count >= 1))
       and coalesce(
             case when ct.service_visits_count > 0 then svc_cat.winback_eligible else prd_cat.winback_eligible end,
             true
           )
       and clk.anchor_at is not null
       and clk.anchor_at <= now() - make_interval(days => clk.threshold_days)
       and (v_max_inactivity_days is null or clk.anchor_at > now() - make_interval(days => v_max_inactivity_days))
       and not exists (
         select 1 from public.appointments a
          where a.business_id = v_routine.business_id
            and a.contact_id = ct.id
            and a.status in ('pending', 'confirmed', 'checked_in', 'in_progress')
            and (a.status in ('checked_in', 'in_progress') or a.start_time > now() - interval '2 hours')
       )
       and not exists (
         select 1 from public.visits v
          where v.business_id = v_routine.business_id
            and v.contact_id = ct.id
            and v.status in ('checked_in', 'in_progress')
       )
       and not exists (
         select 1 from public.winback_offers o
          where o.business_id = v_routine.business_id
            and o.contact_id = ct.id
            and o.status in ('issued', 'redeemed')
            and o.created_at > now() - make_interval(days => v_cooldown_days)
       )
       and (
         select count(*) from public.winback_offers o
          where o.business_id = v_routine.business_id
            and o.contact_id = ct.id
            and o.created_at > clk.anchor_at
       ) < v_max_unanswered
       and not private.dedupe_key_taken(v_routine.business_id, k.key)
     order by clk.anchor_at asc, ct.id
     limit v_effective_limit;
  end if;
end;
$$;
