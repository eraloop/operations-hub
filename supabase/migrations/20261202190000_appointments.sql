-- =============================================================================
-- Appointments: availability, WhatsApp self-booking, booking messages
-- (PROJECT_SPEC.md, Module E, Step 4.4)
-- =============================================================================
--   * business_settings: whether customers may book on WhatsApp, the words
--     that start it, auto-confirmation, minimum notice and how far ahead.
--   * appointment_messages: the template (and its values) sent when an
--     appointment is booked, moved or cancelled. Without an active template the
--     app sends a short text instead, when WhatsApp allows it (24-hour window).
--   * available_slots(): free slots from availability_rules, minus closed
--     dates, active bookings (with each rule's buffer) and the minimum notice.
--   * book_whatsapp_slot(): books a free slot for a WhatsApp customer in one
--     statement; appointments_no_overlap settles two customers racing for it.
--   * appointments_in_range(): the calendar, with each appointment's contact.
-- =============================================================================


-- =============================================================================
-- 1. Booking settings
-- =============================================================================

alter table public.business_settings
  add column booking_enabled      boolean not null default false,
  add column booking_keywords     text[]  not null default array['book', 'booking', 'appointment'],
  add column booking_auto_confirm boolean not null default false,
  add column booking_lead_minutes integer not null default 60,
  add column booking_horizon_days integer not null default 30,
  add constraint business_settings_booking_lead_range check (booking_lead_minutes between 0 and 10080),
  add constraint business_settings_booking_horizon_range check (booking_horizon_days between 1 and 92);

comment on column public.business_settings.booking_enabled is
  'Customers can book through WhatsApp interactive lists by sending one of booking_keywords.';
comment on column public.business_settings.booking_keywords is
  'Whole messages (case-insensitive) that start a WhatsApp booking, e.g. "book".';
comment on column public.business_settings.booking_auto_confirm is
  'WhatsApp bookings start confirmed; otherwise pending until staff confirm them.';
comment on column public.business_settings.booking_lead_minutes is
  'Minimum notice: no slot is offered that starts sooner than this.';
comment on column public.business_settings.booking_horizon_days is
  'How many days ahead customers can book on WhatsApp.';

grant update (booking_enabled, booking_keywords, booking_auto_confirm, booking_lead_minutes, booking_horizon_days)
  on table public.business_settings to authenticated;


-- =============================================================================
-- 2. Messages on booking, rescheduling and cancellation
-- =============================================================================

create table public.appointment_messages (
  business_id       uuid not null default private.current_business_id() references public.businesses (id) on delete cascade,
  event             text not null,
  template_id       uuid,
  variable_mapping  jsonb not null default '{}'::jsonb,
  is_active         boolean not null default false,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),

  primary key (business_id, event),
  constraint appointment_messages_template_id_fkey foreign key (business_id, template_id)
    references public.whatsapp_templates (business_id, id),
  constraint appointment_messages_event check (event in ('booked', 'rescheduled', 'cancelled')),
  constraint appointment_messages_variable_mapping_valid check (private.is_variable_mapping(variable_mapping)),
  constraint appointment_messages_active_requires_template check (not is_active or template_id is not null)
);

create index appointment_messages_template_id_idx on public.appointment_messages (template_id) where template_id is not null;

comment on table public.appointment_messages is
  'Template sent to the customer when an appointment is booked (or confirmed), rescheduled or cancelled. '
  'Inactive: a short text is sent instead while the 24-hour window is open.';

create trigger set_updated_at before update on public.appointment_messages
  for each row execute function private.set_updated_at();
create trigger keep_business before update of business_id on public.appointment_messages
  for each row when (new.business_id is distinct from old.business_id)
  execute function private.keep_business();

alter table public.appointment_messages enable row level security;
create policy "Members can manage appointment messages"
  on public.appointment_messages for all to authenticated
  using (business_id = any ((select private.business_ids())::uuid[]))
  with check (business_id = any ((select private.business_ids())::uuid[]));

revoke all on table public.appointment_messages from anon, authenticated;
grant select, update on table public.appointment_messages to authenticated;
grant all on table public.appointment_messages to service_role;

-- Every business has the three, next to its settings and routines.
create or replace function private.seed_appointment_messages()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.appointment_messages (business_id, event)
  values (new.id, 'booked'), (new.id, 'rescheduled'), (new.id, 'cancelled');
  return null;
end;
$$;

revoke all on function private.seed_appointment_messages() from public;

create trigger seed_appointment_messages
  after insert on public.businesses
  for each row execute function private.seed_appointment_messages();


-- =============================================================================
-- 3. Free slots
-- =============================================================================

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
    -- Rules are business-local wall-clock times: "date + time" is local, AT TIME ZONE makes it an instant.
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
     -- The rule's buffer keeps a gap after an existing booking and after the new one.
     and not exists (
       select 1 from public.appointments a
        where a.business_id = p_business_id
          and a.status in ('pending', 'confirmed')
          and a.id is distinct from p_ignore_appointment_id
          and tstzrange(a.start_time, a.end_time + make_interval(mins => sl.buffer_mins), '[)')
           && tstzrange(sl.slot_start, sl.slot_end + make_interval(mins => sl.buffer_mins), '[)')
     )
   order by sl.slot_start;
$$;

comment on function public.available_slots(date, integer, uuid, uuid) is
  'Free slots of a business from p_from (default: today in the business time zone) for p_days days (max 92): availability '
  'rules minus closed dates, minimum notice and active bookings (with buffers). p_ignore_appointment_id: '
  'treat that booking as free (rescheduling it).';


-- =============================================================================
-- 4. WhatsApp self-booking
-- =============================================================================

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

  -- One upcoming booking per customer on WhatsApp; staff can add more.
  if exists (
    select 1 from public.appointments a
     where a.contact_id = p_contact_id
       and a.status in ('pending', 'confirmed')
       and a.start_time > now()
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

  -- A concurrent booking of the same slot fails here with exclusion_violation (appointments_no_overlap).
  insert into public.appointments (business_id, contact_id, service_name, start_time, end_time, status, source)
  values (v_settings.business_id, p_contact_id, nullif(btrim(p_service_name), ''), v_slot.slot_start, v_slot.slot_end,
          case when v_settings.booking_auto_confirm then 'confirmed'::public.appointment_status else 'pending' end,
          'whatsapp')
  returning * into v_row;

  return query select v_row.id, v_row.status, v_row.start_time, v_row.end_time;
end;
$$;

comment on function public.book_whatsapp_slot(uuid, timestamptz, text) is
  'Webhook: books a free slot for a WhatsApp customer (pending, or confirmed with booking_auto_confirm). '
  'exclusion_violation: the slot is not free (any more); unique_violation: the customer already has an '
  'upcoming appointment. Service role only.';


-- =============================================================================
-- 5. Calendar
-- =============================================================================

create or replace function public.appointments_in_range(p_from timestamptz, p_to timestamptz)
returns table (
  id               uuid,
  contact_id       uuid,
  display_name     text,
  phone_e164       text,
  service_name     text,
  start_time       timestamptz,
  end_time         timestamptz,
  status           public.appointment_status,
  source           public.appointment_source,
  notes            text,
  reminder_sent    boolean,
  created_at       timestamptz
)
language plpgsql
stable
set search_path = ''
as $$
begin
  if p_to <= p_from or p_to - p_from > interval '100 days' then
    raise exception 'Choose a range of up to 100 days' using errcode = 'invalid_parameter_value';
  end if;
  return query
  select a.id, a.contact_id,
         coalesce(ct.full_name, ct.whatsapp_profile_name, ct.phone_e164, '@' || ct.whatsapp_username, 'Unknown'),
         ct.phone_e164, a.service_name, a.start_time, a.end_time, a.status, a.source, a.notes, a.reminder_sent, a.created_at
    from public.appointments a
    join public.contacts ct on ct.id = a.contact_id
   where a.start_time < p_to
     and a.end_time > p_from
   order by a.start_time, a.id;
end;
$$;

comment on function public.appointments_in_range(timestamptz, timestamptz) is
  'Calendar: appointments overlapping [p_from, p_to) (at most 100 days), with their contact.';


-- =============================================================================
-- 6. Saving the weekly schedule in one go
-- =============================================================================

-- Replaces every availability rule in one transaction, so a failed save never
-- leaves the business without booking hours. SECURITY INVOKER: RLS applies.
create or replace function public.replace_availability_rules(p_rules jsonb)
returns integer
language plpgsql
set search_path = ''
as $$
declare
  v_count integer;
begin
  if jsonb_typeof(p_rules) <> 'array' then
    raise exception 'p_rules must be a JSON array' using errcode = 'invalid_parameter_value';
  end if;
  delete from public.availability_rules where business_id = private.current_business_id();
  insert into public.availability_rules (day_of_week, start_time, end_time, slot_duration_mins, buffer_mins, is_active)
  select r.day_of_week, r.start_time, r.end_time, r.slot_duration_mins, coalesce(r.buffer_mins, 0), coalesce(r.is_active, true)
    from jsonb_to_recordset(p_rules) as r(day_of_week smallint, start_time time, end_time time,
                                          slot_duration_mins integer, buffer_mins integer, is_active boolean);
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

comment on function public.replace_availability_rules(jsonb) is
  'Availability editor: replaces all rules with p_rules ([{day_of_week, start_time, end_time, slot_duration_mins, buffer_mins}]).';


-- =============================================================================
-- 7. Privileges
-- =============================================================================

revoke all on function
  public.available_slots(date, integer, uuid, uuid),
  public.book_whatsapp_slot(uuid, timestamptz, text),
  public.appointments_in_range(timestamptz, timestamptz),
  public.replace_availability_rules(jsonb)
from public, anon, service_role;

grant execute on function
  public.available_slots(date, integer, uuid, uuid),
  public.appointments_in_range(timestamptz, timestamptz),
  public.replace_availability_rules(jsonb)
to authenticated;
grant execute on function public.available_slots(date, integer, uuid, uuid) to service_role; -- of one business

revoke all on function public.book_whatsapp_slot(uuid, timestamptz, text) from authenticated;
grant execute on function public.book_whatsapp_slot(uuid, timestamptz, text) to service_role;
