-- =============================================================================
-- Customer visits, service & product catalog, client check-in form, and
-- automated WhatsApp inactivity win-back offers
-- =============================================================================
--   1. Appointments: checked_in / in_progress statuses keep blocking slots.
--   2. Check-in settings on business_settings, with unique per-business slugs.
--   3. Catalog: catalog_categories and catalog_items (services & products,
--      photos, descriptions, prices, durations, per-category return cycles),
--      kept in sync with business_settings.service_names.
--   4. Visits: visits and visit_items, linked to appointments, rolling up
--      honored (completed) visit counts and last service/category onto contacts.
--   5. Public check-in RPCs (catalog lookup & privacy-safe submission with
--      automatic appointment matching).
--   6. Win-back offers (winback_offers) & inactivity_winback routine support
--      in due_routines, routine_targets, complete_routine_run and worker RPCs.
-- =============================================================================


-- =============================================================================
-- 1. Appointments: active statuses and booking slots
-- =============================================================================

alter table public.appointments drop constraint if exists appointments_no_overlap;
alter table public.appointments
  add constraint appointments_no_overlap exclude using gist (
    business_id with =,
    tstzrange(start_time, end_time, '[)') with &&
  ) where (status in ('pending', 'confirmed', 'checked_in', 'in_progress'));

create or replace function public.available_slots(
  p_from                  date    default null,
  p_days                  integer default 14,
  p_ignore_appointment_id uuid    default null,
  p_business_id           uuid    default private.current_business_id()
)
returns table (
  slot_start    timestamptz,
  slot_end      timestamptz,
  local_date    date,
  local_time    time,
  duration_mins integer
)
language sql
stable
set search_path = ''
as $$
  with settings as (
    select s.timezone, s.booking_lead_minutes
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
           r.slot_duration_mins,
           r.buffer_mins,
           g.local_start at time zone st.timezone as slot_start,
           (g.local_start + make_interval(mins => r.slot_duration_mins)) at time zone st.timezone as slot_end
      from days d
      join public.availability_rules r
        on r.business_id = p_business_id and r.is_active and r.day_of_week = extract(dow from d.day)
     cross join settings st
     cross join lateral generate_series(
            d.day + r.start_time,
            d.day + r.end_time - make_interval(mins => r.slot_duration_mins),
            make_interval(mins => r.slot_duration_mins + r.buffer_mins)
          ) as g(local_start)
     where not exists (
       select 1 from public.blocked_dates b
        where b.business_id = p_business_id
          and d.day between b.start_date and b.end_date
     )
  )
  select distinct on (sl.slot_start)
         sl.slot_start, sl.slot_end, sl.day, sl.local_start::time, sl.slot_duration_mins
    from slots sl
   cross join settings st
   where sl.slot_start >= now() + make_interval(mins => st.booking_lead_minutes)
     and not exists (
       select 1 from public.appointments a
        where a.business_id = p_business_id
          and a.status in ('pending', 'confirmed', 'checked_in', 'in_progress')
          and a.id is distinct from p_ignore_appointment_id
          and tstzrange(a.start_time, a.end_time + make_interval(mins => sl.buffer_mins), '[)')
           && tstzrange(sl.slot_start, sl.slot_end + make_interval(mins => sl.buffer_mins), '[)')
     )
   order by sl.slot_start;
$$;

create or replace function public.book_whatsapp_slot(
  p_contact_id   uuid,
  p_slot_start   timestamptz,
  p_service_name text default null
)
returns table (appointment_id uuid, status public.appointment_status, start_time timestamptz, end_time timestamptz)
language plpgsql
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_settings public.business_settings;
  v_day      date;
  v_slot     record;
  v_row      public.appointments;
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

  v_day := (p_slot_start at time zone v_settings.timezone)::date;
  if v_day > (now() at time zone v_settings.timezone)::date + v_settings.booking_horizon_days then
    raise exception 'That day is too far ahead' using errcode = 'exclusion_violation';
  end if;

  select * into v_slot
    from public.available_slots(v_day, 1, null, v_settings.business_id) s
   where s.slot_start = p_slot_start;
  if not found then
    raise exception 'That time is no longer available' using errcode = 'exclusion_violation';
  end if;

  insert into public.appointments (business_id, contact_id, service_name, start_time, end_time, status, source)
  values (v_settings.business_id, p_contact_id, nullif(btrim(p_service_name), ''), v_slot.slot_start, v_slot.slot_end,
          case when v_settings.booking_auto_confirm then 'confirmed'::public.appointment_status else 'pending' end,
          'whatsapp')
  returning * into v_row;

  return query select v_row.id, v_row.status, v_row.start_time, v_row.end_time;
end;
$$;


-- =============================================================================
-- 2. Check-in settings on business_settings
-- =============================================================================

create or replace function private.make_checkin_slug(p_name text, p_business_id uuid)
returns text
language sql
immutable
set search_path = ''
as $$
  select coalesce(
           nullif(trim(both '-' from regexp_replace(lower(coalesce(p_name, '')), '[^a-z0-9]+', '-', 'g')), ''),
           'visit'
         )::varchar(40)
         || '-' || left(replace(p_business_id::text, '-', ''), 6);
$$;

create or replace function private.is_checkin_questions(p_questions jsonb)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select jsonb_typeof(p_questions) = 'array'
     and jsonb_array_length(p_questions) <= 10
     and not exists (
       select 1
         from jsonb_array_elements(p_questions) as q(item)
        where jsonb_typeof(q.item) <> 'object'
           or jsonb_typeof(q.item -> 'id') <> 'string'
           or char_length(btrim(q.item ->> 'id')) not between 1 and 40
           or jsonb_typeof(q.item -> 'label') <> 'string'
           or char_length(btrim(q.item ->> 'label')) not between 1 and 160
           or coalesce(jsonb_typeof(q.item -> 'required'), 'boolean') <> 'boolean'
     );
$$;

alter table public.business_settings
  add column checkin_slug         text,
  add column checkin_enabled      boolean not null default true,
  add column checkin_headline     text,
  add column checkin_questions    jsonb   not null default '[]'::jsonb,
  add column checkin_match_hours  integer not null default 4,
  add constraint business_settings_checkin_slug_key unique (checkin_slug),
  add constraint business_settings_checkin_slug_valid check (
    checkin_slug ~ '^[a-z0-9]([a-z0-9-]{1,62}[a-z0-9])?$'
  ),
  add constraint business_settings_checkin_headline_valid check (
    checkin_headline is null or char_length(checkin_headline) <= 280
  ),
  add constraint business_settings_checkin_questions_valid check (private.is_checkin_questions(checkin_questions)),
  add constraint business_settings_checkin_match_range check (checkin_match_hours between 1 and 12);

update public.business_settings s
   set checkin_slug = private.make_checkin_slug(s.business_name, s.business_id)
 where s.checkin_slug is null;

alter table public.business_settings alter column checkin_slug set not null;

comment on column public.business_settings.checkin_slug is
  'Public URL segment (/check-in/<slug>) for the business''s client check-in form and QR code.';
comment on column public.business_settings.checkin_questions is
  'Optional custom questions asked on the client check-in form: [{"id", "label", "required"}].';
comment on column public.business_settings.checkin_match_hours is
  'Window (hours before/after now) within which a client checking in matches an existing appointment on the same day.';

grant update (checkin_slug, checkin_enabled, checkin_headline, checkin_questions, checkin_match_hours)
  on table public.business_settings to authenticated;


-- =============================================================================
-- 3. Service & product catalog
-- =============================================================================

create table public.catalog_categories (
  id                uuid primary key default gen_random_uuid(),
  business_id       uuid not null default private.current_business_id() references public.businesses (id) on delete cascade,
  name              text not null,
  kind              public.catalog_kind not null default 'service',
  message_label     text,
  description       text,
  image_url         text,
  inactivity_days   integer,
  winback_eligible  boolean not null default true,
  sort_order        integer not null default 0,
  is_active         boolean not null default true,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),

  constraint catalog_categories_business_id_id_key unique (business_id, id),
  constraint catalog_categories_name_valid check (btrim(name) <> '' and char_length(btrim(name)) <= 80),
  constraint catalog_categories_message_label_valid check (message_label is null or char_length(btrim(message_label)) between 1 and 80),
  constraint catalog_categories_description_valid check (description is null or char_length(description) <= 500),
  constraint catalog_categories_image_url_valid check (image_url is null or (image_url ~ '^https?://[^[:space:]]+$' and char_length(image_url) <= 500)),
  constraint catalog_categories_inactivity_range check (inactivity_days is null or inactivity_days between 7 and 365)
);

create index catalog_categories_business_sort_idx on public.catalog_categories (business_id, sort_order, name);

comment on table public.catalog_categories is
  'Service and product categories. Also provide the category-level phrasing used in WhatsApp win-back messages.';
comment on column public.catalog_categories.message_label is
  'Optional natural-language phrase inserted into WhatsApp messages (e.g. "hair braiding"); falls back to name.';
comment on column public.catalog_categories.inactivity_days is
  'Optional per-category return cycle override (days since last visit before a client is considered inactive).';

create table public.catalog_items (
  id                    uuid primary key default gen_random_uuid(),
  business_id           uuid not null default private.current_business_id() references public.businesses (id) on delete cascade,
  category_id           uuid not null,
  item_type             public.catalog_item_type not null default 'service',
  name                  text not null,
  description           text,
  image_urls            text[] not null default '{}',
  price_amount          integer,
  price_display         public.price_display not null default 'hidden',
  duration_mins         integer,
  buffer_mins           integer not null default 0,
  visible_on_checkin    boolean not null default true,
  bookable_on_whatsapp  boolean not null default true,
  in_stock              boolean not null default true,
  sort_order            integer not null default 0,
  is_active             boolean not null default true,
  archived_at           timestamptz,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),

  constraint catalog_items_business_id_id_key unique (business_id, id),
  constraint catalog_items_category_id_fkey foreign key (business_id, category_id)
    references public.catalog_categories (business_id, id) on delete restrict,
  constraint catalog_items_name_valid check (btrim(name) <> '' and char_length(btrim(name)) <= 100),
  constraint catalog_items_description_valid check (description is null or char_length(description) <= 1000),
  constraint catalog_items_images_limit check (cardinality(image_urls) <= 4),
  constraint catalog_items_price_valid check (
    (price_amount is null or price_amount between 0 and 100000000)
    and (price_display = 'hidden' or price_amount is not null)
  ),
  constraint catalog_items_duration_valid check (
    (item_type = 'product' and duration_mins is null)
    or (item_type = 'service' and (duration_mins is null or duration_mins between 5 and 480))
  ),
  constraint catalog_items_buffer_valid check (buffer_mins between 0 and 240)
);

create index catalog_items_business_sort_idx on public.catalog_items (business_id, sort_order, name) where archived_at is null;
create index catalog_items_category_id_idx on public.catalog_items (category_id);

comment on table public.catalog_items is
  'Services rendered and retail products sold by a business, shown on the client check-in form and booking selectors.';

create trigger set_updated_at before update on public.catalog_categories for each row execute function private.set_updated_at();
create trigger set_updated_at before update on public.catalog_items      for each row execute function private.set_updated_at();
create trigger keep_business before update of business_id on public.catalog_categories
  for each row when (new.business_id is distinct from old.business_id) execute function private.keep_business();
create trigger keep_business before update of business_id on public.catalog_items
  for each row when (new.business_id is distinct from old.business_id) execute function private.keep_business();

-- Keep business_settings.service_names synchronised with active WhatsApp-bookable services.
create or replace function private.sync_catalog_service_names()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_business_id uuid := coalesce(new.business_id, old.business_id);
begin
  update public.business_settings s
     set service_names = coalesce((
       select array_agg(ci.name order by ci.sort_order, ci.name)
         from public.catalog_items ci
        where ci.business_id = v_business_id
          and ci.item_type = 'service'
          and ci.is_active
          and ci.archived_at is null
          and ci.bookable_on_whatsapp
     ), '{}'::text[])
   where s.business_id = v_business_id;
  return null;
end;
$$;

-- Backfill existing plain-text service_names into a default "Services" category before enabling the trigger.
do $$
declare
  v_row     record;
  v_cat_id  uuid;
begin
  for v_row in
    select s.business_id, s.service_names
      from public.business_settings s
     where cardinality(s.service_names) > 0
       and not exists (select 1 from public.catalog_categories c where c.business_id = s.business_id)
  loop
    insert into public.catalog_categories (business_id, name, kind, sort_order)
    values (v_row.business_id, 'Services', 'service', 0)
    returning id into v_cat_id;

    insert into public.catalog_items (business_id, category_id, item_type, name, sort_order)
    select v_row.business_id, v_cat_id, 'service', btrim(u.service_name), (u.ord - 1)::integer
      from unnest(v_row.service_names) with ordinality as u(service_name, ord)
     where btrim(u.service_name) <> '';
  end loop;
end;
$$;

create trigger sync_catalog_service_names
  after insert or update or delete on public.catalog_items
  for each row execute function private.sync_catalog_service_names();


-- =============================================================================
-- 4. Visits, visit items & contact visit summaries
-- =============================================================================

alter table public.contacts
  add column total_visits_count          integer not null default 0,
  add column service_visits_count        integer not null default 0,
  add column last_visit_at               timestamptz,
  add column last_service_visit_at       timestamptz,
  add column last_service_name           text,
  add column last_service_category_id    uuid,
  add column last_service_category_name  text,
  add column last_product_category_id    uuid,
  add column last_product_category_name  text,
  add constraint contacts_visit_counts_non_negative check (total_visits_count >= 0 and service_visits_count >= 0);

create index contacts_last_service_visit_idx on public.contacts (business_id, last_service_visit_at)
  where marketing_opt_in and last_service_visit_at is not null;
create index contacts_last_visit_idx on public.contacts (business_id, last_visit_at)
  where last_visit_at is not null;

comment on column public.contacts.total_visits_count is
  'Honored (completed) visits of this customer, rolled up by trigger.';
comment on column public.contacts.service_visits_count is
  'Honored visits that included at least one service (excludes product-only retail stops).';
comment on column public.contacts.last_service_visit_at is
  'Completion timestamp of the customer''s latest service visit; anchors inactivity win-back.';

create table public.visits (
  id              uuid primary key default gen_random_uuid(),
  business_id     uuid not null default private.current_business_id() references public.businesses (id) on delete cascade,
  contact_id      uuid not null,
  appointment_id  uuid,
  status          public.visit_status not null default 'checked_in',
  source          public.visit_source not null default 'manual',
  request_notes   text,
  intake_answers  jsonb not null default '{}'::jsonb,
  staff_notes     text,
  served_by       uuid references auth.users (id) on delete set null,
  checked_in_at   timestamptz not null default now(),
  started_at      timestamptz,
  completed_at    timestamptz,
  cancelled_at    timestamptz,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),

  constraint visits_business_id_id_key unique (business_id, id),
  constraint visits_contact_id_fkey foreign key (business_id, contact_id)
    references public.contacts (business_id, id) on delete cascade,
  constraint visits_appointment_id_fkey foreign key (business_id, appointment_id)
    references public.appointments (business_id, id) on delete set null (appointment_id),
  constraint visits_appointment_id_key unique (business_id, appointment_id),
  constraint visits_request_notes_valid check (request_notes is null or char_length(request_notes) <= 2000),
  constraint visits_staff_notes_valid check (staff_notes is null or char_length(staff_notes) <= 2000),
  constraint visits_intake_answers_object check (jsonb_typeof(intake_answers) = 'object')
);

create index visits_floor_queue_idx on public.visits (business_id, checked_in_at desc)
  where status in ('checked_in', 'in_progress');
create index visits_completed_idx on public.visits (business_id, completed_at desc)
  where status = 'completed';
create index visits_contact_id_idx on public.visits (contact_id, completed_at desc nulls last);

comment on table public.visits is
  'Customer arrivals and visits (from booked appointments, the client check-in form, or staff entry). Only status = completed counts as an honored visit.';

create table public.visit_items (
  id               uuid primary key default gen_random_uuid(),
  business_id      uuid not null default private.current_business_id() references public.businesses (id) on delete cascade,
  visit_id         uuid not null,
  catalog_item_id  uuid,
  category_id      uuid,
  item_type        public.catalog_item_type not null default 'service',
  item_name        text not null,
  category_name    text,
  quantity         integer not null default 1,
  unit_price       integer,
  duration_mins    integer,
  created_at       timestamptz not null default now(),

  constraint visit_items_visit_id_fkey foreign key (business_id, visit_id)
    references public.visits (business_id, id) on delete cascade,
  constraint visit_items_catalog_item_id_fkey foreign key (business_id, catalog_item_id)
    references public.catalog_items (business_id, id) on delete set null (catalog_item_id),
  constraint visit_items_category_id_fkey foreign key (business_id, category_id)
    references public.catalog_categories (business_id, id) on delete set null (category_id),
  constraint visit_items_item_name_valid check (btrim(item_name) <> '' and char_length(btrim(item_name)) <= 120),
  constraint visit_items_category_name_valid check (category_name is null or char_length(btrim(category_name)) <= 120),
  constraint visit_items_quantity_range check (quantity between 1 and 100),
  constraint visit_items_unit_price_range check (unit_price is null or unit_price between 0 and 100000000),
  constraint visit_items_duration_range check (duration_mins is null or duration_mins between 5 and 480)
);

create index visit_items_visit_id_idx on public.visit_items (visit_id);

comment on table public.visit_items is
  'Services rendered and products purchased in a visit, snapshotting item and category names so history survives catalog edits.';

create trigger set_updated_at before update on public.visits for each row execute function private.set_updated_at();
create trigger set_business before insert on public.visits for each row execute function private.set_business_from_contact();
create trigger keep_business before update of business_id on public.visits
  for each row when (new.business_id is distinct from old.business_id) execute function private.keep_business();
create trigger keep_business before update of business_id on public.visit_items
  for each row when (new.business_id is distinct from old.business_id) execute function private.keep_business();

create or replace function private.set_business_from_visit()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_business_id uuid;
begin
  select v.business_id into v_business_id from public.visits v where v.id = new.visit_id;
  if found then
    new.business_id := private.business_of_parent(new.business_id, v_business_id, 'visit');
  end if;
  return new;
end;
$$;

create trigger set_business before insert on public.visit_items
  for each row execute function private.set_business_from_visit();

create or replace function private.visits_lifecycle()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.checked_in_at := coalesce(new.checked_in_at, now());

  if new.status in ('in_progress', 'completed') then
    if tg_op = 'INSERT' or old.started_at is null then
      new.started_at := coalesce(new.started_at, now());
    end if;
  end if;

  if new.status = 'completed' then
    if tg_op = 'INSERT' or old.status is distinct from 'completed' then
      new.completed_at := coalesce(new.completed_at, now());
    end if;
    new.cancelled_at := null;
  elsif new.status = 'cancelled' then
    if tg_op = 'INSERT' or old.status is distinct from 'cancelled' then
      new.cancelled_at := coalesce(new.cancelled_at, now());
    end if;
    new.completed_at := null;
  else
    new.completed_at := null;
    new.cancelled_at := null;
  end if;

  return new;
end;
$$;

create trigger visits_lifecycle
  before insert or update on public.visits
  for each row execute function private.visits_lifecycle();

-- Recomputes a contact's honored visit counters and latest service/product anchors.
create or replace function private.refresh_contact_visits(p_contact_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_total            integer := 0;
  v_service_total    integer := 0;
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
         )
    into v_total, v_last_visit, v_service_total, v_last_svc_visit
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

create or replace function private.on_visit_changed_refresh_contact()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    if old.status = 'completed' then
      perform private.refresh_contact_visits(old.contact_id);
    end if;
    return null;
  end if;

  if tg_op = 'INSERT' and new.status = 'completed' then
    perform private.refresh_contact_visits(new.contact_id);
  elsif tg_op = 'UPDATE' and (old.status = 'completed' or new.status = 'completed' or old.completed_at is distinct from new.completed_at) then
    if old.contact_id is distinct from new.contact_id then
      perform private.refresh_contact_visits(old.contact_id);
    end if;
    perform private.refresh_contact_visits(new.contact_id);
  end if;
  return null;
end;
$$;

create trigger visits_refresh_contact
  after insert or update of status, completed_at, contact_id or delete on public.visits
  for each row execute function private.on_visit_changed_refresh_contact();

create or replace function private.on_visit_item_changed_refresh_contact()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_visit_id   uuid := coalesce(new.visit_id, old.visit_id);
  v_contact_id uuid;
begin
  select v.contact_id into v_contact_id
    from public.visits v
   where v.id = v_visit_id
     and v.status = 'completed';
  if found then
    perform private.refresh_contact_visits(v_contact_id);
  end if;
  return null;
end;
$$;

create trigger visit_items_refresh_contact
  after insert or update or delete on public.visit_items
  for each row execute function private.on_visit_item_changed_refresh_contact();

-- Synchronise appointments <-> visits so honoring or cancelling in either screen stays one truth.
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
      business_id, contact_id, appointment_id, status, source,
      checked_in_at, started_at, completed_at
    )
    values (
      new.business_id,
      new.contact_id,
      new.id,
      new.status::text::public.visit_status,
      'appointment',
      coalesce(new.completed_at, now()),
      case when new.status in ('in_progress', 'completed') then coalesce(new.completed_at, now()) end,
      case when new.status = 'completed' then coalesce(new.completed_at, now()) end
    )
    on conflict (business_id, appointment_id) do update
       set status       = excluded.status,
           completed_at = case when excluded.status = 'completed' then coalesce(public.visits.completed_at, excluded.completed_at, now()) end
    returning id into v_visit_id;

    if new.service_name is not null and btrim(new.service_name) <> ''
       and not exists (select 1 from public.visit_items vi where vi.visit_id = v_visit_id) then
      select ci.id as item_id, ci.category_id, cat.name as category_name, ci.price_amount, ci.duration_mins
        into v_cat_item
        from public.catalog_items ci
        left join public.catalog_categories cat on cat.id = ci.category_id
       where ci.business_id = new.business_id
         and ci.item_type = 'service'
         and lower(btrim(ci.name)) = lower(btrim(new.service_name))
       order by ci.archived_at nulls first, ci.created_at asc
       limit 1;

      insert into public.visit_items (
        business_id, visit_id, catalog_item_id, category_id, item_type, item_name, category_name, quantity, unit_price, duration_mins
      )
      values (
        new.business_id, v_visit_id, v_cat_item.item_id, v_cat_item.category_id,
        'service', btrim(new.service_name), v_cat_item.category_name, 1, v_cat_item.price_amount, v_cat_item.duration_mins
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

create trigger appointments_sync_visit
  after insert or update of status, service_name, completed_at on public.appointments
  for each row execute function private.sync_visit_from_appointment();

create or replace function private.sync_appointment_from_visit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if pg_trigger_depth() > 1 or new.appointment_id is null then
    return null;
  end if;

  update public.appointments a
     set status = new.status::text::public.appointment_status
   where a.business_id = new.business_id
     and a.id = new.appointment_id
     and a.status is distinct from new.status::text::public.appointment_status
     and not (a.status = 'no_show' and new.status = 'cancelled');

  return null;
end;
$$;

create trigger visits_sync_appointment
  after update of status on public.visits
  for each row when (new.appointment_id is not null and new.status is distinct from old.status)
  execute function private.sync_appointment_from_visit();

-- Backfill already-completed appointments into visits so historical visits count immediately.
do $$
declare
  v_appt record;
begin
  for v_appt in
    select a.*
      from public.appointments a
     where a.status = 'completed'
       and not exists (select 1 from public.visits v where v.business_id = a.business_id and v.appointment_id = a.id)
  loop
    update public.appointments set updated_at = updated_at where id = v_appt.id;
  end loop;
end;
$$;


-- =============================================================================
-- 5. Win-back offers & inactivity_winback automation routines
-- =============================================================================

create or replace function private.is_winback_config(p_config jsonb)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select jsonb_typeof(p_config) = 'object'
     and coalesce(p_config ->> 'schedule', 'end_of_month') in ('end_of_month', 'rolling_daily')
     and coalesce(p_config ->> 'run_day', 'last_day') in ('last_day', 'day_28', 'day_1')
     and coalesce(p_config ->> 'personalize_by', 'category') in ('service', 'category')
     and coalesce(jsonb_typeof(p_config -> 'include_product_only'), 'boolean') = 'boolean'
     and coalesce(jsonb_typeof(p_config -> 'service_resets_only'), 'boolean') = 'boolean'
     and (not (p_config ? 'inactivity_days')
          or (jsonb_typeof(p_config -> 'inactivity_days') = 'number'
              and (p_config ->> 'inactivity_days')::numeric between 7 and 365))
     and (not (p_config ? 'max_inactivity_days')
          or jsonb_typeof(p_config -> 'max_inactivity_days') = 'null'
          or (jsonb_typeof(p_config -> 'max_inactivity_days') = 'number'
              and (p_config ->> 'max_inactivity_days')::numeric between 8 and 730))
     and (not (p_config ? 'discount_percent')
          or (jsonb_typeof(p_config -> 'discount_percent') = 'number'
              and (p_config ->> 'discount_percent')::numeric between 1 and 90))
     and (not (p_config ? 'cooldown_days')
          or (jsonb_typeof(p_config -> 'cooldown_days') = 'number'
              and (p_config ->> 'cooldown_days')::numeric between 7 and 365))
     and (not (p_config ? 'max_unanswered')
          or (jsonb_typeof(p_config -> 'max_unanswered') = 'number'
              and (p_config ->> 'max_unanswered')::numeric between 1 and 10))
     and (not (p_config ? 'validity_days')
          or (jsonb_typeof(p_config -> 'validity_days') = 'number'
              and (p_config ->> 'validity_days')::numeric between 7 and 90));
$$;

alter table public.automation_routines
  add column winback_config jsonb not null default '{}'::jsonb,
  drop constraint automation_routines_trigger_config,
  add constraint automation_routines_trigger_config check (
    case
      when type in ('birthday', 'special_date', 'inactivity_winback') then send_time is not null
      else offset_hours is not null
    end
  ),
  add constraint automation_routines_winback_config_valid check (private.is_winback_config(winback_config));

grant insert (winback_config), update (winback_config) on table public.automation_routines to authenticated;

create table public.winback_offers (
  id                   uuid primary key default gen_random_uuid(),
  business_id          uuid not null default private.current_business_id() references public.businesses (id) on delete cascade,
  contact_id           uuid not null,
  routine_id           uuid,
  message_id           uuid,
  code                 text not null,
  discount_percent     smallint not null,
  service_or_category  text not null,
  valid_from           date not null,
  valid_until          date not null,
  status               public.winback_offer_status not null default 'issued',
  redeemed_visit_id    uuid,
  redeemed_at          timestamptz,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),

  constraint winback_offers_business_id_id_key unique (business_id, id),
  constraint winback_offers_message_id_key unique (business_id, message_id),
  constraint winback_offers_contact_id_fkey foreign key (business_id, contact_id)
    references public.contacts (business_id, id) on delete cascade,
  constraint winback_offers_routine_id_fkey foreign key (business_id, routine_id)
    references public.automation_routines (business_id, id) on delete set null (routine_id),
  constraint winback_offers_message_id_fkey foreign key (business_id, message_id)
    references public.messages (business_id, id) on delete set null (message_id),
  constraint winback_offers_redeemed_visit_id_fkey foreign key (business_id, redeemed_visit_id)
    references public.visits (business_id, id) on delete set null (redeemed_visit_id),
  constraint winback_offers_code_valid check (btrim(code) <> '' and char_length(code) <= 32),
  constraint winback_offers_discount_range check (discount_percent between 1 and 90),
  constraint winback_offers_item_valid check (btrim(service_or_category) <> '' and char_length(service_or_category) <= 120),
  constraint winback_offers_dates_valid check (valid_until >= valid_from)
);

create index winback_offers_contact_active_idx on public.winback_offers (contact_id, valid_until desc)
  where status = 'issued';
create index winback_offers_business_created_idx on public.winback_offers (business_id, created_at desc);

comment on table public.winback_offers is
  'Discount offers sent to inactive clients on WhatsApp, tracked through expiry or single-use redemption on a completed visit.';

create trigger set_updated_at before update on public.winback_offers for each row execute function private.set_updated_at();
create trigger keep_business before update of business_id on public.winback_offers
  for each row when (new.business_id is distinct from old.business_id) execute function private.keep_business();

-- Seed default win-back routine for new businesses and backfill existing ones.
create or replace function private.seed_business()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.business_settings (business_id, business_name, checkin_slug)
  values (new.id, new.name, private.make_checkin_slug(new.name, new.id));

  insert into public.automation_routines (business_id, name, type, send_time, offset_hours, winback_config) values
    (new.id, 'Birthday greeting',                          'birthday',             '09:00', null, '{}'::jsonb),
    (new.id, 'Special date greeting',                      'special_date',         '09:00', null, '{}'::jsonb),
    (new.id, 'Appointment reminder - 24 hours before',     'appointment_reminder', null,    24,   '{}'::jsonb),
    (new.id, 'Appointment reminder - 2 hours before',      'appointment_reminder', null,    2,    '{}'::jsonb),
    (new.id, 'Review request - 2 hours after appointment', 'review_request',       null,    2,    '{}'::jsonb),
    (new.id, 'Inactive client win-back',                   'inactivity_winback',   '10:00', null,
      jsonb_build_object(
        'schedule', 'end_of_month',
        'run_day', 'last_day',
        'inactivity_days', 45,
        'discount_percent', 15,
        'personalize_by', 'category',
        'include_product_only', false,
        'service_resets_only', true,
        'cooldown_days', 30,
        'max_unanswered', 2,
        'validity_days', 30
      ));

  return null;
end;
$$;

insert into public.automation_routines (business_id, name, type, send_time, is_active, winback_config)
select b.id,
       'Inactive client win-back',
       'inactivity_winback',
       '10:00',
       false,
       jsonb_build_object(
         'schedule', 'end_of_month',
         'run_day', 'last_day',
         'inactivity_days', 45,
         'discount_percent', 15,
         'personalize_by', 'category',
         'include_product_only', false,
         'service_resets_only', true,
         'cooldown_days', 30,
         'max_unanswered', 2,
         'validity_days', 30
       )
  from public.businesses b
 where not exists (
   select 1 from public.automation_routines r
    where r.business_id = b.id and r.type = 'inactivity_winback'
 );

-- Localized month name ("January" / "janvier") independent of server lc_time.
create or replace function private.customer_month(p_date date, p_language text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case p_language
    when 'fr' then
      (array['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre',
             'novembre', 'décembre'])[extract(month from p_date)::integer]
    else
      (array['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October',
             'November', 'December'])[extract(month from p_date)::integer]
  end;
$$;

-- True when an inactivity_winback routine is scheduled to run today and has not finished today yet.
create or replace function private.winback_routine_is_due(p_routine public.automation_routines, p_timezone text)
returns boolean
language plpgsql
stable
set search_path = ''
as $$
declare
  v_local_now timestamp := now() at time zone p_timezone;
  v_today     date := v_local_now::date;
  v_schedule  text := coalesce(p_routine.winback_config ->> 'schedule', 'end_of_month');
  v_run_day   text := coalesce(p_routine.winback_config ->> 'run_day', 'last_day');
  v_day_match boolean;
begin
  if v_local_now::time < p_routine.send_time then
    return false;
  end if;
  if p_routine.last_run_at is not null and (p_routine.last_run_at at time zone p_timezone)::date >= v_today then
    return false;
  end if;

  if v_schedule = 'rolling_daily' then
    return true;
  end if;

  v_day_match := case v_run_day
    when 'day_28' then extract(day from v_today)::integer = 28
    when 'day_1'  then extract(day from v_today)::integer = 1
    else (v_today + 1) = date_trunc('month', v_today + interval '1 month')::date
  end;
  return v_day_match;
end;
$$;

-- Updated routine_targets supporting inactivity_winback alongside existing routine types.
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
    select a.contact_id, a.id, k.key, private.routine_context(ct, a, v_settings, v_language)
      from public.appointments a
      join public.contacts ct on ct.id = a.contact_id
     cross join lateral (select format('review:%s:%s', v_routine.id, a.id) as key) k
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
       and not private.dedupe_key_taken(v_routine.business_id, k.key)
     order by a.completed_at
     limit p_limit;

  elsif v_routine.type = 'inactivity_winback' then
    if not private.winback_routine_is_due(v_routine, v_settings.timezone) then
      return;
    end if;

    -- Respect the business's monthly campaign message allowance + purchased message packs.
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
       -- Services personalize by service or category; product-only visits always use their category.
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
       -- Exclude anyone with an upcoming or currently active appointment or floor check-in.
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
       -- Respect cooldown across all win-back offers and cap unanswered offers since last visit.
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

create or replace function public.due_routines(p_limit integer default 500)
returns setof public.automation_routines
language plpgsql
stable
set search_path = ''
set statement_timeout = '25s'
as $$
declare
  v_row      record;
  v_routine  public.automation_routines;
  v_due      boolean;
  v_count    integer := 0;
begin
  for v_row in
    select r as routine, s.timezone
      from public.automation_routines r
      join public.businesses b on b.id = r.business_id
      join public.business_settings s on s.business_id = r.business_id
     where r.is_active
       and b.status = 'active'
     order by row_number() over (partition by r.business_id order by r.type, r.id), r.id
  loop
    v_routine := v_row.routine;
    begin
      if v_routine.type in ('birthday', 'special_date') then
        v_due := private.daily_routine_is_due(v_routine, v_row.timezone);
      elsif v_routine.type = 'inactivity_winback' then
        v_due := private.winback_routine_is_due(v_routine, v_row.timezone)
          or exists (
            select 1 from public.messages m
             where m.automation_routine_id = v_routine.id
               and m.status = 'pending'
               and m.wamid is null
               and m.created_at < now() - interval '24 hours'
          );
      else
        v_due := exists (select 1 from public.routine_targets(v_routine.id, 1))
          or exists (
            select 1 from public.messages m
             where m.automation_routine_id = v_routine.id
               and m.status = 'pending'
               and m.wamid is null
               and m.created_at < now() - interval '24 hours'
          );
      end if;
    exception when others then
      raise warning 'routine % could not be checked: %', v_routine.id, sqlerrm;
      v_due := false;
    end;
    if v_due then
      return next v_routine;
      v_count := v_count + 1;
      exit when v_count >= p_limit;
    end if;
  end loop;
end;
$$;

create or replace function public.complete_routine_run(p_routine_id uuid)
returns boolean
language plpgsql
set search_path = ''
as $$
begin
  update public.messages m
     set status = 'failed', error_message = 'Not sent within 24 hours; gave up'
   where m.automation_routine_id = p_routine_id
     and m.status = 'pending'
     and m.wamid is null
     and m.created_at < now() - interval '24 hours';

  update public.automation_routines r
     set last_run_at = now()
    from public.business_settings s
   where r.id = p_routine_id
     and s.business_id = r.business_id
     and (
       (r.type in ('birthday', 'special_date') and private.daily_routine_is_due(r, s.timezone))
       or (r.type = 'inactivity_winback' and private.winback_routine_is_due(r, s.timezone))
       or r.type not in ('birthday', 'special_date', 'inactivity_winback')
     )
     and not exists (
       select 1 from public.messages m
        where m.automation_routine_id = p_routine_id and m.status = 'pending' and m.wamid is null
     );
  return found;
end;
$$;

-- Called by the worker once Meta accepts a win-back WhatsApp message: records the
-- redeemable offer and counts one campaign message against the business's plan.
create or replace function public.record_winback_sent(
  p_routine_id          uuid,
  p_contact_id          uuid,
  p_message_id          uuid,
  p_code                text,
  p_discount_percent    integer,
  p_service_or_category text,
  p_valid_from          date,
  p_valid_until         date
)
returns uuid
language plpgsql
set search_path = ''
as $$
declare
  v_business_id uuid;
  v_offer_id    uuid;
  v_plan        public.plans;
  v_month       date;
  v_left        integer;
begin
  select r.business_id into v_business_id
    from public.automation_routines r
   where r.id = p_routine_id;
  if not found then
    return null;
  end if;

  insert into public.winback_offers (
    business_id, contact_id, routine_id, message_id, code, discount_percent, service_or_category, valid_from, valid_until
  )
  values (
    v_business_id, p_contact_id, p_routine_id, p_message_id,
    btrim(p_code), p_discount_percent::smallint, left(btrim(p_service_or_category), 120), p_valid_from, p_valid_until
  )
  on conflict (business_id, message_id) do nothing
  returning id into v_offer_id;

  if v_offer_id is null then
    return null;
  end if;

  -- Deduct 1 message from the month's plan allowance first, else from extra message packs.
  v_plan := private.plan_in_effect(v_business_id);
  v_month := private.business_month(v_business_id, now());
  if v_plan.campaign_messages is null then
    insert into public.plan_usage (business_id, month, campaign_messages) values (v_business_id, v_month, 1)
    on conflict (business_id, month) do update set campaign_messages = public.plan_usage.campaign_messages + 1;
  else
    perform 1 from public.business_plans bp where bp.business_id = v_business_id for update;
    v_left := greatest(v_plan.campaign_messages - private.campaign_messages_used(v_business_id, v_month), 0);
    if v_left > 0 then
      insert into public.plan_usage (business_id, month, campaign_messages) values (v_business_id, v_month, 1)
      on conflict (business_id, month) do update set campaign_messages = public.plan_usage.campaign_messages + 1;
    else
      update public.business_plans bp
         set extra_messages = greatest(bp.extra_messages - 1, 0)
       where bp.business_id = v_business_id;
    end if;
  end if;

  return v_offer_id;
end;
$$;

comment on function public.record_winback_sent(uuid, uuid, uuid, text, integer, text, date, date) is
  'Worker: records an issued win-back discount offer and deducts one campaign message. Idempotent by message_id. Service role only.';


-- =============================================================================
-- 6. Staff & public check-in RPCs
-- =============================================================================

-- Saves a visit (and its items) from the staff floor view, optionally redeeming an active win-back offer.
create or replace function public.save_staff_visit(
  p_visit_id         uuid,
  p_contact_id       uuid,
  p_status           public.visit_status,
  p_items            jsonb   default '[]'::jsonb,
  p_request_notes    text    default null,
  p_staff_notes      text    default null,
  p_redeem_offer_id  uuid    default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_business_id  uuid := private.current_business_id();
  v_timezone     text;
  v_today        date;
  v_visit_id     uuid;
begin
  if v_business_id is null or not (v_business_id = any (private.business_ids())) then
    raise exception 'Only members of the business can record visits' using errcode = 'insufficient_privilege';
  end if;
  if jsonb_typeof(coalesce(p_items, '[]'::jsonb)) <> 'array' then
    raise exception 'p_items must be a JSON array' using errcode = 'invalid_parameter_value';
  end if;

  select s.timezone into v_timezone from public.business_settings s where s.business_id = v_business_id;
  v_today := (now() at time zone coalesce(v_timezone, 'UTC'))::date;

  if p_visit_id is not null then
    update public.visits v
       set status        = p_status,
           request_notes = nullif(btrim(p_request_notes), ''),
           staff_notes   = nullif(btrim(p_staff_notes), ''),
           served_by     = coalesce(v.served_by, auth.uid())
     where v.id = p_visit_id
       and v.business_id = v_business_id
    returning v.id into v_visit_id;
    if v_visit_id is null then
      raise exception 'Visit not found' using errcode = 'no_data_found';
    end if;
    delete from public.visit_items vi where vi.visit_id = v_visit_id and vi.business_id = v_business_id;
  else
    insert into public.visits (
      business_id, contact_id, status, source, request_notes, staff_notes, served_by
    )
    values (
      v_business_id, p_contact_id, p_status, 'manual',
      nullif(btrim(p_request_notes), ''), nullif(btrim(p_staff_notes), ''), auth.uid()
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

  -- Refresh again in case the visit was already completed on insert before items existed.
  if p_status = 'completed' then
    perform private.refresh_contact_visits(
      coalesce(p_contact_id, (select v.contact_id from public.visits v where v.id = v_visit_id))
    );
    if p_redeem_offer_id is not null then
      update public.winback_offers o
         set status            = 'redeemed',
             redeemed_visit_id = v_visit_id,
             redeemed_at       = now()
       where o.id = p_redeem_offer_id
         and o.business_id = v_business_id
         and o.status = 'issued'
         and o.valid_until >= v_today;
    end if;
  end if;

  return v_visit_id;
end;
$$;

comment on function public.save_staff_visit(uuid, uuid, public.visit_status, jsonb, text, text, uuid) is
  'Creates or updates a visit with its service/product items, and optionally redeems a valid win-back offer when completed.';

create or replace function public.redeem_winback_offer(p_offer_id uuid, p_visit_id uuid default null)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_business_id uuid := private.current_business_id();
  v_timezone    text;
  v_today       date;
begin
  if v_business_id is null or not (v_business_id = any (private.business_ids())) then
    raise exception 'Only members of the business can redeem offers' using errcode = 'insufficient_privilege';
  end if;
  select s.timezone into v_timezone from public.business_settings s where s.business_id = v_business_id;
  v_today := (now() at time zone coalesce(v_timezone, 'UTC'))::date;

  update public.winback_offers o
     set status            = 'redeemed',
         redeemed_visit_id = coalesce(p_visit_id, o.redeemed_visit_id),
         redeemed_at       = now()
   where o.id = p_offer_id
     and o.business_id = v_business_id
     and o.status = 'issued'
     and o.valid_until >= v_today;
  return found;
end;
$$;

-- Public catalog read for the unauthenticated client check-in page (/check-in/[slug]).
create or replace function public.public_checkin_catalog(p_slug text)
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
     and s.checkin_enabled
     and b.status = 'active';
  if not found then
    return null;
  end if;

  return jsonb_build_object(
    'business_id',          v_settings.business_id,
    'business_name',        coalesce(v_settings.business_name, 'Business'),
    'default_phone_region', v_settings.default_phone_region,
    'customer_language',    v_settings.customer_language,
    'privacy_policy_url',   v_settings.privacy_policy_url,
    'headline',             v_settings.checkin_headline,
    'questions',            v_settings.checkin_questions,
    'categories', coalesce((
      select jsonb_agg(
               jsonb_build_object(
                 'id',          c.id,
                 'name',        c.name,
                 'kind',        c.kind,
                 'description', c.description,
                 'image_url',   c.image_url
               ) order by c.sort_order, c.name
             )
        from public.catalog_categories c
       where c.business_id = v_settings.business_id
         and c.is_active
    ), '[]'::jsonb),
    'items', coalesce((
      select jsonb_agg(
               jsonb_build_object(
                 'id',            i.id,
                 'category_id',   i.category_id,
                 'item_type',     i.item_type,
                 'name',          i.name,
                 'description',   i.description,
                 'image_urls',    i.image_urls,
                 'price_amount',  i.price_amount,
                 'price_display', i.price_display,
                 'duration_mins', i.duration_mins,
                 'in_stock',      i.in_stock
               ) order by i.sort_order, i.name
             )
        from public.catalog_items i
        join public.catalog_categories c on c.id = i.category_id
       where i.business_id = v_settings.business_id
         and i.is_active
         and c.is_active
         and i.archived_at is null
         and i.visible_on_checkin
    ), '[]'::jsonb)
  );
end;
$$;

comment on function public.public_checkin_catalog(text) is
  'Public check-in form: returns only the business''s public profile, intake questions and active catalog. Service role only.';

-- Privacy-safe client check-in submission: matches or creates the contact without
-- exposing stored CRM data, auto-links an appointment on the same day, and places
-- the visit in checked_in status (never completed automatically).
create or replace function public.submit_public_checkin(
  p_slug              text,
  p_full_name         text,
  p_phone_e164        text,
  p_email             text    default null,
  p_birth_date        date    default null,
  p_marketing_opt_in  boolean default false,
  p_items             jsonb   default '[]'::jsonb,
  p_request_notes     text    default null,
  p_intake_answers    jsonb   default '{}'::jsonb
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

  -- Upsert contact by phone without overwriting existing CRM fields or revoking marketing consent.
  insert into public.contacts (
    business_id, full_name, phone_e164, email, birth_date, marketing_opt_in, tags
  )
  values (
    v_settings.business_id,
    btrim(p_full_name),
    p_phone_e164,
    nullif(lower(btrim(p_email)), ''),
    p_birth_date,
    coalesce(p_marketing_opt_in, false),
    array['Walk-In']
  )
  on conflict (business_id, phone_e164) do update
     set full_name        = coalesce(nullif(btrim(public.contacts.full_name), ''), excluded.full_name),
         email            = coalesce(public.contacts.email, excluded.email),
         birth_date       = coalesce(public.contacts.birth_date, excluded.birth_date),
         marketing_opt_in = public.contacts.marketing_opt_in or excluded.marketing_opt_in
  returning id into v_contact_id;

  -- Deduplicate rapid re-submissions within 10 minutes while already checked in.
  select v.id, v.appointment_id into v_visit_id, v_appointment_id
    from public.visits v
   where v.business_id = v_settings.business_id
     and v.contact_id = v_contact_id
     and v.status in ('checked_in', 'in_progress')
     and v.checked_in_at > now() - interval '10 minutes'
   order by v.checked_in_at desc
   limit 1;

  if v_visit_id is null then
    -- Match an active appointment on the same business-local day within checkin_match_hours.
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
        case when v_appointment_id is not null then 'appointment'::public.visit_source else 'checkin_form' end,
        nullif(btrim(p_request_notes), ''),
        coalesce(p_intake_answers, '{}'::jsonb)
      )
      returning id into v_visit_id;
    end if;
  else
    update public.visits v
       set request_notes  = coalesce(nullif(btrim(p_request_notes), ''), v.request_notes),
           intake_answers = coalesce(p_intake_answers, '{}'::jsonb)
     where v.id = v_visit_id;
  end if;

  if jsonb_typeof(p_items) = 'array' and jsonb_array_length(p_items) > 0 then
    delete from public.visit_items vi where vi.visit_id = v_visit_id;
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
           greatest(least(coalesce(sel.quantity, 1), 50), 1),
           ci.price_amount,
           ci.duration_mins
      from jsonb_to_recordset(p_items) as sel(item_id uuid, quantity integer)
      join public.catalog_items ci
        on ci.id = sel.item_id
       and ci.business_id = v_settings.business_id
       and ci.is_active
       and ci.archived_at is null
       and ci.visible_on_checkin
      join public.catalog_categories cat
        on cat.id = ci.category_id
       and cat.is_active;
  end if;

  return jsonb_build_object(
    'visit_id',            v_visit_id,
    'matched_appointment', v_appointment_id is not null
  );
end;
$$;

comment on function public.submit_public_checkin(text, text, text, text, date, boolean, jsonb, text, jsonb) is
  'Public check-in form submission: creates/matches contact safely, links today''s appointment if present, and queues a checked_in visit. Service role only.';


-- =============================================================================
-- 7. Row-Level Security, privileges, statistics & Realtime
-- =============================================================================

alter table public.catalog_categories enable row level security;
alter table public.catalog_items      enable row level security;
alter table public.visits             enable row level security;
alter table public.visit_items        enable row level security;
alter table public.winback_offers     enable row level security;

-- Catalog: every team member reads; owners create, edit and archive.
create policy "Members can read catalog categories"
  on public.catalog_categories for select to authenticated
  using (business_id = any ((select private.business_ids())::uuid[]));
create policy "Owners can manage catalog categories"
  on public.catalog_categories for all to authenticated
  using (business_id = any ((select private.owned_business_ids())::uuid[]))
  with check (business_id = any ((select private.owned_business_ids())::uuid[]));

create policy "Members can read catalog items"
  on public.catalog_items for select to authenticated
  using (business_id = any ((select private.business_ids())::uuid[]));
create policy "Owners can manage catalog items"
  on public.catalog_items for all to authenticated
  using (business_id = any ((select private.owned_business_ids())::uuid[]))
  with check (business_id = any ((select private.owned_business_ids())::uuid[]));

-- Visits & offers: staff read and manage day-to-day operations.
create policy "Members can manage visits"
  on public.visits for all to authenticated
  using (business_id = any ((select private.business_ids())::uuid[]))
  with check (business_id = any ((select private.business_ids())::uuid[]));

create policy "Members can manage visit items"
  on public.visit_items for all to authenticated
  using (business_id = any ((select private.business_ids())::uuid[]))
  with check (business_id = any ((select private.business_ids())::uuid[]));

create policy "Members can read win-back offers"
  on public.winback_offers for select to authenticated
  using (business_id = any ((select private.business_ids())::uuid[]));
create policy "Members can update win-back offers"
  on public.winback_offers for update to authenticated
  using (business_id = any ((select private.business_ids())::uuid[]))
  with check (business_id = any ((select private.business_ids())::uuid[]));

revoke all on table
  public.catalog_categories, public.catalog_items, public.visits, public.visit_items, public.winback_offers
from public, anon, authenticated;

grant select, insert, update, delete on table public.catalog_categories, public.catalog_items to authenticated;
grant select, delete on table public.visits, public.visit_items to authenticated;
grant insert (contact_id, appointment_id, status, source, request_notes, intake_answers, staff_notes, served_by),
      update (status, request_notes, staff_notes, served_by)
on table public.visits to authenticated;
grant insert (visit_id, catalog_item_id, category_id, item_type, item_name, category_name, quantity, unit_price, duration_mins),
      update (quantity, unit_price, duration_mins)
on table public.visit_items to authenticated;
grant select, update (status, redeemed_visit_id, redeemed_at) on table public.winback_offers to authenticated;

grant all on table
  public.catalog_categories, public.catalog_items, public.visits, public.visit_items, public.winback_offers
to service_role;

-- Prevent cross-tenant value leakage through planner statistics.
alter table public.contacts
  alter column last_service_name set statistics 0,
  alter column last_service_category_name set statistics 0,
  alter column last_product_category_name set statistics 0;
alter table public.catalog_categories
  alter column name set statistics 0,
  alter column message_label set statistics 0,
  alter column description set statistics 0,
  alter column image_url set statistics 0;
alter table public.catalog_items
  alter column name set statistics 0,
  alter column description set statistics 0,
  alter column image_urls set statistics 0;
alter table public.visits
  alter column request_notes set statistics 0,
  alter column intake_answers set statistics 0,
  alter column staff_notes set statistics 0;
alter table public.visit_items
  alter column item_name set statistics 0,
  alter column category_name set statistics 0;
alter table public.winback_offers
  alter column code set statistics 0,
  alter column service_or_category set statistics 0;

-- Function privileges
revoke all on function
  private.make_checkin_slug(text, uuid),
  private.is_checkin_questions(jsonb),
  private.sync_catalog_service_names(),
  private.set_business_from_visit(),
  private.visits_lifecycle(),
  private.refresh_contact_visits(uuid),
  private.on_visit_changed_refresh_contact(),
  private.on_visit_item_changed_refresh_contact(),
  private.sync_visit_from_appointment(),
  private.sync_appointment_from_visit(),
  private.is_winback_config(jsonb),
  private.customer_month(date, text),
  private.winback_routine_is_due(public.automation_routines, text)
from public;

grant execute on function
  private.is_checkin_questions(jsonb),
  private.is_winback_config(jsonb)
to authenticated, service_role;

grant execute on function
  private.customer_month(date, text),
  private.winback_routine_is_due(public.automation_routines, text)
to service_role;

revoke all on function
  public.save_staff_visit(uuid, uuid, public.visit_status, jsonb, text, text, uuid),
  public.redeem_winback_offer(uuid, uuid),
  public.public_checkin_catalog(text),
  public.submit_public_checkin(text, text, text, text, date, boolean, jsonb, text, jsonb),
  public.record_winback_sent(uuid, uuid, uuid, text, integer, text, date, date)
from public, anon, authenticated, service_role;

grant execute on function
  public.save_staff_visit(uuid, uuid, public.visit_status, jsonb, text, text, uuid),
  public.redeem_winback_offer(uuid, uuid)
to authenticated;

grant execute on function
  public.public_checkin_catalog(text),
  public.submit_public_checkin(text, text, text, text, date, boolean, jsonb, text, jsonb),
  public.record_winback_sent(uuid, uuid, uuid, text, integer, text, date, date)
to service_role;

-- Realtime updates for live floor queues and active offer banners.
do $$
declare
  v_table text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime' and not puballtables) then
    foreach v_table in array array['visits', 'winback_offers'] loop
      if not exists (
        select 1 from pg_publication_tables
         where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = v_table
      ) then
        execute format('alter publication supabase_realtime add table public.%I', v_table);
      end if;
    end loop;
  end if;
end;
$$;

