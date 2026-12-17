-- No-show protection: automatically mark missed bookings as no-show after a grace period, count misses per customer,
-- and require a deposit on online bookings once a customer reaches the business's no-show limit.
--
-- Reuses: appointments.status ('no_show'), waitlist_after_booking_change (fires automatically on UPDATE to 'no_show'),
-- and online deposits (submit_public_booking sets deposit_amount which triggers requestDeposit).

alter table public.business_settings
  add column no_show_auto_minutes   integer,
  add column no_show_deposit_after  smallint,
  add column no_show_deposit_amount integer,
  add constraint business_settings_no_show_auto_valid
    check (no_show_auto_minutes is null or no_show_auto_minutes between 15 and 240),
  add constraint business_settings_no_show_deposit_after_valid
    check (no_show_deposit_after is null or no_show_deposit_after between 1 and 10),
  add constraint business_settings_no_show_deposit_amount_valid
    check (no_show_deposit_amount is null or no_show_deposit_amount between 100 and 10000000),
  add constraint business_settings_no_show_deposit_pair
    check (no_show_deposit_after is null or no_show_deposit_amount is not null);

alter table public.business_settings
  alter column no_show_auto_minutes set statistics 0,
  alter column no_show_deposit_after set statistics 0,
  alter column no_show_deposit_amount set statistics 0;

comment on column public.business_settings.no_show_auto_minutes is
  'Minutes after start_time before an un-checked-in confirmed booking is automatically marked no_show (null = off).';
comment on column public.business_settings.no_show_deposit_after is
  'Number of past no_show bookings after which online bookings require a deposit (null = off).';
comment on column public.business_settings.no_show_deposit_amount is
  'Minimum deposit in XAF required on online bookings for repeat no-shows when no_show_deposit_after is set.';

-- Count of missed bookings (no_show) for one customer at one business.
create or replace function public.contact_no_show_count(p_business_id uuid, p_contact_id uuid)
returns integer
language sql
stable
set search_path = ''
as $$
  select count(*)::integer
    from public.appointments a
   where a.business_id = p_business_id
     and a.contact_id = p_contact_id
     and a.status = 'no_show';
$$;

revoke all on function public.contact_no_show_count(uuid, uuid) from public, anon;
grant execute on function public.contact_no_show_count(uuid, uuid) to authenticated, service_role;

-- Marks confirmed bookings past the business's no_show_auto_minutes grace window as no_show.
-- Only touches bookings from the last 24 hours so turning the setting on never rewrites old history.
-- Updating status to 'no_show' automatically fires waitlist_after_booking_change() to offer freed slots.
create or replace function public.sweep_no_shows(p_limit integer default 100)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer := 0;
begin
  with due as (
    select a.id
      from public.appointments a
      join public.business_settings s on s.business_id = a.business_id
      join public.businesses b on b.id = a.business_id
     where b.status = 'active'
       and s.no_show_auto_minutes is not null
       and a.status = 'confirmed'
       and a.start_time + make_interval(mins => s.no_show_auto_minutes) <= now()
       and a.end_time > now() - interval '24 hours'
     order by a.start_time
     limit least(greatest(coalesce(p_limit, 100), 1), 500)
     for update of a skip locked
  )
  update public.appointments a
     set status = 'no_show'
    from due
   where a.id = due.id;

  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke all on function public.sweep_no_shows(integer) from public, anon, authenticated;
grant execute on function public.sweep_no_shows(integer) to service_role;

-- Schedule the no-show sweep every 5 minutes when pg_cron is installed (hosted Supabase).
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('hub-no-shows', '*/5 * * * *', 'select public.sweep_no_shows(100);');
  end if;
exception when others then
  -- In local scratch Postgres without pg_cron privileges, skip silently.
  null;
end $$;

-- Update submit_public_booking to enforce the business's repeat no-show deposit rule.
create or replace function public.submit_public_booking(
  p_slug              text,
  p_full_name         text,
  p_phone_e164        text,
  p_slot_start        timestamptz,
  p_service_id        uuid    default null,
  p_email             text    default null,
  p_notes             text    default null,
  p_marketing_opt_in  boolean default false,
  p_source            text    default null,
  p_stylist_id        uuid    default null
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
  v_no_show_deposit   boolean := false;
  v_stylist_id        uuid := null;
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

  if p_stylist_id is not null then
    select st.id into v_stylist_id
      from public.stylists st
     where st.id = p_stylist_id and st.business_id = v_settings.business_id and st.archived_at is null;
    if not found then
      raise exception 'Selected stylist is not available' using errcode = 'invalid_parameter_value';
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

  -- Require a deposit for repeat no-shows when configured by the business.
  if v_settings.no_show_deposit_after is not null
     and v_settings.no_show_deposit_amount is not null
     and public.contact_no_show_count(v_settings.business_id, v_contact_id) >= v_settings.no_show_deposit_after then
    if coalesce(v_service_deposit, 0) < v_settings.no_show_deposit_amount then
      v_service_deposit := v_settings.no_show_deposit_amount;
      v_no_show_deposit := true;
    end if;
  end if;

  v_day := (p_slot_start at time zone v_settings.timezone)::date;
  if v_day > (now() at time zone v_settings.timezone)::date + v_settings.booking_horizon_days then
    raise exception 'That date is outside our booking window' using errcode = 'exclusion_violation';
  end if;

  select * into v_slot
    from public.available_slots(v_day, 1, null, v_settings.business_id, v_service_duration, v_stylist_id) s
   where s.slot_start = p_slot_start;
  if not found then
    raise exception 'That time slot was just taken. Please pick another time.' using errcode = 'exclusion_violation';
  end if;

  insert into public.appointments (
    business_id, contact_id, catalog_item_id, service_name, quoted_price, deposit_amount,
    start_time, end_time, status, source, notes, acquisition_source, stylist_id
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
    left(coalesce(v_clean_src, 'web_booking'), 40),
    v_stylist_id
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
    'deposit_reason',        case when v_no_show_deposit then 'no_show' else null end,
    'deposit_instructions',  v_settings.booking_deposit_instructions,
    'stylist',               (select st.name from public.stylists st where st.id = v_appt.stylist_id)
  );
end;
$$;

