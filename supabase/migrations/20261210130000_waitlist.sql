-- =============================================================================
-- The waitlist (step 9c-2, the beauty pilot)
--
--   1. waitlist_entries: a customer waits for a time on a day (a service, a
--      part of the day), added from the WhatsApp booking buttons when that day
--      is full, by the assistant, or by the team. Entries end with their day.
--   2. When a time opens up on such a day (a booking cancelled, released,
--      moved or deleted; someone new on the list), the day is checked by the
--      app's minute job (/api/jobs/waitlist): the first one waiting whom a free
--      time fits gets an offer on WhatsApp (buttons in the 24-hour window,
--      otherwise the waitlist template), one offer at a time per day, for
--      business_settings.waitlist_offer_minutes. They book it with a tap (the
--      time is checked again then: first come, first served), say not this
--      time, or leave the list; without an answer the offer passes on. The
--      buttons carry the offered time: a tap on an older offer books nothing.
--   3. appointment_messages gets the event 'waitlist_offer': the template used
--      outside the 24-hour window.
-- =============================================================================


-- =============================================================================
-- 1. Settings and the offer template
-- =============================================================================

alter table public.business_settings
  add column waitlist_enabled        boolean not null default false,
  add column waitlist_offer_minutes  integer not null default 20,
  add constraint business_settings_waitlist_offer_range check (waitlist_offer_minutes between 5 and 120);

comment on column public.business_settings.waitlist_enabled is
  'Customers can wait for a time on a full day; when one opens up, the first one waiting gets an offer on WhatsApp.';
comment on column public.business_settings.waitlist_offer_minutes is
  'How long one customer has to take an offered time before it passes to the next one waiting.';

grant update (waitlist_enabled, waitlist_offer_minutes) on table public.business_settings to authenticated;

alter table public.appointment_messages
  drop constraint appointment_messages_event,
  add constraint appointment_messages_event check (event in ('booked', 'rescheduled', 'cancelled', 'waitlist_offer'));

insert into public.appointment_messages (business_id, event)
select b.id, 'waitlist_offer' from public.businesses b
on conflict (business_id, event) do nothing;

-- New businesses get all four (as in 20261202190000_appointments.sql, with the waitlist offer).
create or replace function private.seed_appointment_messages()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.appointment_messages (business_id, event)
  values (new.id, 'booked'), (new.id, 'rescheduled'), (new.id, 'cancelled'), (new.id, 'waitlist_offer');
  return null;
end;
$$;


-- =============================================================================
-- 2. Who waits for what
-- =============================================================================

create table public.waitlist_entries (
  id                uuid primary key default gen_random_uuid(),
  business_id       uuid not null default private.current_business_id() references public.businesses (id) on delete cascade,
  contact_id        uuid not null,
  catalog_item_id   uuid,
  service_name      text,
  -- The service's length when they joined (null: the day's own slot length).
  duration_mins     integer,
  day               date not null,
  -- morning: before 12:00; afternoon: 12:00 to 17:00; evening: from 17:00 (local time).
  part_of_day       text not null default 'any',
  --   waiting; offered (a time is offered now); booked; cancelled (left, or
  --   removed by the team); expired (the day is over).
  status            text not null default 'waiting',
  source            text not null,
  offer_start       timestamptz,
  offer_end         timestamptz,
  offer_expires_at  timestamptz,
  offers            integer not null default 0,
  -- Times they did not take (said no, or let pass): not offered to them again.
  declined_starts   timestamptz[] not null default '{}',
  -- Their place in line for that day: when they joined, or when an offer to
  -- them last ended unanswered or refused (then the others waiting go first).
  turn_at           timestamptz not null default now(),
  appointment_id    uuid,
  last_error        text,
  created_by        uuid references auth.users (id) on delete set null,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),

  constraint waitlist_entries_business_id_id_key unique (business_id, id),
  constraint waitlist_entries_contact_fkey foreign key (business_id, contact_id)
    references public.contacts (business_id, id) on delete cascade,
  constraint waitlist_entries_item_fkey foreign key (business_id, catalog_item_id)
    references public.catalog_items (business_id, id) on delete set null (catalog_item_id),
  constraint waitlist_entries_appointment_fkey foreign key (business_id, appointment_id)
    references public.appointments (business_id, id) on delete set null (appointment_id),
  constraint waitlist_entries_status_valid check (status in ('waiting', 'offered', 'booked', 'cancelled', 'expired')),
  constraint waitlist_entries_part_valid check (part_of_day in ('any', 'morning', 'afternoon', 'evening')),
  constraint waitlist_entries_source_valid check (source in ('whatsapp', 'assistant', 'staff')),
  constraint waitlist_entries_service_valid check (service_name is null or (btrim(service_name) <> '' and char_length(service_name) <= 120)),
  constraint waitlist_entries_duration_valid check (duration_mins is null or duration_mins between 5 and 480),
  constraint waitlist_entries_offer_valid check (status <> 'offered' or (offer_start is not null and offer_end > offer_start and offer_expires_at is not null)),
  constraint waitlist_entries_error_valid check (last_error is null or char_length(last_error) <= 300)
);

-- One wait per customer, day and service (by its name: a catalogue service and
-- the same name typed in are one service, also once the item is deleted).
create unique index waitlist_entries_active_key on public.waitlist_entries (contact_id, day, lower(coalesce(service_name, '')))
  where status in ('waiting', 'offered');
-- One offer at a time per day.
create unique index waitlist_entries_one_offer_key on public.waitlist_entries (business_id, day) where status = 'offered';
create index waitlist_entries_day_idx on public.waitlist_entries (business_id, day, turn_at, created_at) where status in ('waiting', 'offered');
create index waitlist_entries_contact_idx on public.waitlist_entries (contact_id, day desc);

comment on table public.waitlist_entries is
  'Customers waiting for a time on a day; the first one a freed time fits gets it offered on WhatsApp. Written through the waitlist functions.';

alter table public.waitlist_entries
  alter column service_name set statistics 0,
  alter column last_error set statistics 0;

create trigger set_updated_at before update on public.waitlist_entries for each row execute function private.set_updated_at();
create trigger keep_business before update of business_id on public.waitlist_entries
  for each row when (new.business_id is distinct from old.business_id) execute function private.keep_business();

alter table public.waitlist_entries enable row level security;
create policy "Members see their waitlist"
  on public.waitlist_entries for select to authenticated
  using (business_id = any ((select private.business_ids())::uuid[]));

revoke all on table public.waitlist_entries from public, anon, authenticated;
grant select on table public.waitlist_entries to authenticated;
grant all on table public.waitlist_entries to service_role;

-- The days the minute job looks at: something changed there (a time freed, someone new, an offer over).
create table public.waitlist_checks (
  business_id  uuid not null references public.businesses (id) on delete cascade,
  day          date not null,
  due_at       timestamptz not null default now(),
  primary key (business_id, day)
);

create index waitlist_checks_due_idx on public.waitlist_checks (due_at);

comment on table public.waitlist_checks is
  'Days with a waitlist where a time may have opened up: the minute job checks them. Service role only.';

alter table public.waitlist_checks enable row level security;
revoke all on table public.waitlist_checks from public, anon, authenticated;
grant all on table public.waitlist_checks to service_role;

-- A day to look at again (soon, or at a given time).
create or replace function private.check_waitlist_day(p_business_id uuid, p_day date, p_at timestamptz default now())
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.waitlist_checks (business_id, day, due_at)
  values (p_business_id, p_day, p_at)
  on conflict (business_id, day) do update set due_at = least(public.waitlist_checks.due_at, excluded.due_at);
end;
$$;

-- A booking that frees its time (cancelled, moved, deleted, or finished before
-- its end): its day is looked at when someone waits for it. A booking that
-- stops being the customer's upcoming one: the days they wait for are looked
-- at again (they were passed over while it was ahead).
create or replace function private.waitlist_after_booking_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tz      text;
  v_lead    integer;
  v_day     date;
  v_freed   boolean;
  v_still   boolean;
begin
  if old.status not in ('pending', 'confirmed', 'checked_in', 'in_progress') then
    return null;
  end if;
  select s.timezone, s.booking_lead_minutes into v_tz, v_lead from public.business_settings s where s.business_id = old.business_id;
  if not found then
    return null;
  end if;

  if tg_op = 'DELETE' then
    v_freed := true;
    v_still := false;
  else
    v_freed := new.status not in ('pending', 'confirmed', 'checked_in', 'in_progress')
            or new.start_time <> old.start_time or new.end_time <> old.end_time;
    v_still := new.status in ('checked_in', 'in_progress') or (new.status in ('pending', 'confirmed') and new.start_time > now());
  end if;

  -- Some of the time it held is still bookable (after the lead time): the day of that time.
  if v_freed and old.end_time > now() + make_interval(mins => v_lead) then
    v_day := (greatest(old.start_time, now()) at time zone v_tz)::date;
    if exists (
      select 1 from public.waitlist_entries w
       where w.business_id = old.business_id and w.day = v_day and w.status = 'waiting'
    ) then
      perform private.check_waitlist_day(old.business_id, v_day);
    end if;
  end if;

  -- It was the customer's upcoming (or ongoing) booking, and is not any more.
  if (old.status in ('checked_in', 'in_progress') or old.start_time > now()) and not v_still then
    insert into public.waitlist_checks (business_id, day, due_at)
    select distinct w.business_id, w.day, now()
      from public.waitlist_entries w
     where w.contact_id = old.contact_id and w.status = 'waiting'
       and w.day >= (now() at time zone v_tz)::date
    on conflict on constraint waitlist_checks_pkey do update set due_at = least(public.waitlist_checks.due_at, excluded.due_at);
  end if;
  return null;
end;
$$;

create trigger waitlist_after_booking_change
  after update of status, start_time, end_time or delete on public.appointments
  for each row execute function private.waitlist_after_booking_change();

-- Every day someone waits for, looked at again: the opening hours, closed
-- dates, number of chairs or the waitlist itself changed.
create or replace function private.check_waitlist_days(p_business_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.waitlist_checks (business_id, day, due_at)
  select distinct w.business_id, w.day, now()
    from public.waitlist_entries w
   where w.business_id = p_business_id and w.status = 'waiting'
  on conflict on constraint waitlist_checks_pkey do update set due_at = least(public.waitlist_checks.due_at, excluded.due_at);
end;
$$;

create or replace function private.waitlist_after_hours_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.check_waitlist_days(coalesce(new.business_id, old.business_id));
  return null;
end;
$$;

create trigger waitlist_after_rules_change
  after insert or update or delete on public.availability_rules
  for each row execute function private.waitlist_after_hours_change();
create trigger waitlist_after_closed_change
  after update or delete on public.blocked_dates
  for each row execute function private.waitlist_after_hours_change();
create trigger waitlist_after_settings_change
  after update of booking_capacity, booking_lead_minutes, waitlist_enabled on public.business_settings
  for each row
  when (new.booking_capacity is distinct from old.booking_capacity
        or new.booking_lead_minutes < old.booking_lead_minutes
        or (new.waitlist_enabled and not old.waitlist_enabled))
  execute function private.waitlist_after_hours_change();

-- The business is active again (it was suspended).
create or replace function private.waitlist_after_business_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.check_waitlist_days(new.id);
  return null;
end;
$$;

create trigger waitlist_after_business_change
  after update of status on public.businesses
  for each row when (new.status = 'active' and old.status is distinct from 'active')
  execute function private.waitlist_after_business_change();

-- The waitlist offer can reach customers who have not written lately: its
-- template was approved, or the business switched it on or chose another.
create or replace function private.waitlist_after_template_approved()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (
    select 1 from public.appointment_messages m
     where m.business_id = new.business_id and m.event = 'waitlist_offer' and m.is_active and m.template_id = new.id
  ) then
    perform private.check_waitlist_days(new.business_id);
  end if;
  return null;
end;
$$;

create trigger waitlist_after_template_approved
  after update of status on public.whatsapp_templates
  for each row when (new.status = 'approved' and old.status is distinct from 'approved')
  execute function private.waitlist_after_template_approved();
create trigger waitlist_after_offer_message
  after update of template_id, is_active on public.appointment_messages
  for each row when (new.event = 'waitlist_offer' and new.is_active and new.template_id is not null
                     and (new.template_id is distinct from old.template_id or not old.is_active))
  execute function private.waitlist_after_hours_change();

-- A customer an offer could not reach wrote (their 24-hour window opened) or
-- changed their consent: the days they wait for are looked at again.
create or replace function private.waitlist_after_contact_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.waitlist_checks (business_id, day, due_at)
  select distinct w.business_id, w.day, now()
    from public.waitlist_entries w
   where w.contact_id = new.id and w.status = 'waiting' and w.last_error is not null
  on conflict on constraint waitlist_checks_pkey do update set due_at = least(public.waitlist_checks.due_at, excluded.due_at);
  return null;
end;
$$;

create trigger waitlist_after_contact_change
  after update of last_customer_message_at, marketing_opt_in on public.contacts
  for each row when (new.last_customer_message_at is distinct from old.last_customer_message_at
                     or new.marketing_opt_in is distinct from old.marketing_opt_in)
  execute function private.waitlist_after_contact_change();

-- The days the business is open for a service of that length (null: the
-- day's own slot length, as available_slots): an active rule for that weekday
-- where such a time fits, whose last start is still ahead (today: not over yet,
-- after the lead time), not a closed date. A full one among them can be waited for.
create or replace function public.open_days(p_from date, p_days integer, p_business_id uuid, p_duration_mins integer default null)
returns table (day date)
language sql
stable
set search_path = ''
as $$
  select d.day::date
    from public.business_settings s
   cross join generate_series(p_from::timestamp, (p_from + least(greatest(coalesce(p_days, 14), 1), 92) - 1)::timestamp, interval '1 day') as d(day)
   where s.business_id = p_business_id
     and exists (
           select 1
             from public.availability_rules r
            cross join lateral (
                    select make_interval(mins => least(greatest(coalesce(p_duration_mins, r.slot_duration_mins), 5), 480)) as length,
                           make_interval(mins => r.slot_duration_mins + r.buffer_mins) as step
                  ) l
            where r.business_id = p_business_id and r.is_active and r.day_of_week = extract(dow from d.day)
              and d.day + r.start_time + l.length <= d.day + r.end_time
              -- The last start on the day's grid of slots.
              and (d.day + r.start_time
                   + l.step * floor(extract(epoch from (r.end_time - r.start_time) - l.length) / extract(epoch from l.step))::integer)
                  at time zone s.timezone >= now() + make_interval(mins => s.booking_lead_minutes)
         )
     and not exists (
           select 1 from public.blocked_dates b
            where b.business_id = p_business_id and d.day::date between b.start_date and b.end_date
         )
   order by 1;
$$;


-- =============================================================================
-- 3. Joining and leaving
-- =============================================================================

-- A customer joins the waitlist for a day (the server for WhatsApp and the
-- assistant; a member of the business for the team). The open wait for the
-- same day and service is returned again (its part of the day updated). Why
-- not, in the error's hint: waitlist_off, booking_off (the assistant may not
-- book here), day_out_of_range, closed, has_booking (one booking at a time:
-- an offer could never be taken), too_many.
create or replace function public.join_waitlist(
  p_contact_id       uuid,
  p_day              date,
  p_catalog_item_id  uuid default null,
  p_service_name     text default null,
  p_part_of_day      text default 'any',
  p_source           text default 'staff'
)
returns public.waitlist_entries
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_business       uuid;
  v_settings       public.business_settings;
  v_item_name      text;
  v_item_duration  integer;
  v_name           text;
  v_today          date;
  v_row            public.waitlist_entries;
begin
  select ct.business_id into v_business from public.contacts ct where ct.id = p_contact_id;
  if not found then
    raise exception 'Contact not found' using errcode = 'no_data_found';
  end if;
  if private.is_service_role() then
    if p_source is null or p_source not in ('whatsapp', 'assistant', 'staff') then
      raise exception 'Unknown source' using errcode = 'invalid_parameter_value';
    end if;
  elsif not (v_business = any (private.business_ids())) then
    raise exception 'Contact not found' using errcode = 'no_data_found';
  elsif p_source is distinct from 'staff' then
    raise exception 'Members add customers as the team' using errcode = 'insufficient_privilege';
  end if;

  select s.* into v_settings
    from public.business_settings s
    join public.businesses b on b.id = s.business_id and b.status = 'active'
   where s.business_id = v_business;
  if not found or not v_settings.waitlist_enabled then
    raise exception 'The waitlist is off' using errcode = 'check_violation', hint = 'waitlist_off';
  end if;
  if p_source = 'assistant' and not (v_settings.booking_enabled and v_settings.assistant_can_book) then
    raise exception 'The assistant does not book here' using errcode = 'check_violation', hint = 'booking_off';
  end if;
  if p_part_of_day is null or p_part_of_day not in ('any', 'morning', 'afternoon', 'evening') then
    raise exception 'Unknown part of the day' using errcode = 'invalid_parameter_value';
  end if;
  v_today := (now() at time zone v_settings.timezone)::date;
  if p_day is null or p_day < v_today or p_day > v_today + v_settings.booking_horizon_days then
    raise exception 'That day cannot be waited for' using errcode = 'check_violation', hint = 'day_out_of_range';
  end if;

  if p_catalog_item_id is not null then
    select ci.name, ci.duration_mins into v_item_name, v_item_duration
      from public.catalog_items ci
     where ci.id = p_catalog_item_id and ci.business_id = v_business
       and ci.item_type = 'service' and ci.is_active and ci.archived_at is null;
    if not found then
      raise exception 'Service not found' using errcode = 'no_data_found';
    end if;
  end if;
  v_name := coalesce(v_item_name, nullif(btrim(p_service_name), ''));
  if not exists (select 1 from public.open_days(p_day, 1, v_business, v_item_duration)) then
    raise exception 'No time can open up that day (closed, too short for the service, or its times are over)'
      using errcode = 'check_violation', hint = 'closed';
  end if;

  -- One customer at a time (the same lock as their taps).
  perform pg_advisory_xact_lock(hashtextextended('waitlist:' || p_contact_id::text, 0));
  if exists (
    select 1 from public.appointments a
     where a.contact_id = p_contact_id
       and a.status in ('pending', 'confirmed', 'checked_in', 'in_progress')
       and (a.status in ('checked_in', 'in_progress') or a.start_time > now())
  ) then
    raise exception 'The customer already has an upcoming appointment' using errcode = 'check_violation', hint = 'has_booking';
  end if;

  -- One wait per day and service.
  select w.* into v_row
    from public.waitlist_entries w
   where w.contact_id = p_contact_id and w.day = p_day and w.status in ('waiting', 'offered')
     and lower(coalesce(w.service_name, '')) = lower(coalesce(v_name, ''))
     for update;
  if found then
    update public.waitlist_entries w
       set part_of_day = p_part_of_day,
           catalog_item_id = coalesce(w.catalog_item_id, p_catalog_item_id),
           duration_mins = coalesce(w.duration_mins, v_item_duration)
     where w.id = v_row.id
    returning * into v_row;
    -- Another part of the day may fit a time already free.
    perform private.check_waitlist_day(v_business, p_day);
    return v_row;
  end if;
  if (select count(*) from public.waitlist_entries w
       where w.contact_id = p_contact_id and w.status in ('waiting', 'offered') and w.day >= v_today) >= 3 then
    raise exception 'A customer waits for 3 days at most' using errcode = 'check_violation', hint = 'too_many';
  end if;

  insert into public.waitlist_entries (business_id, contact_id, catalog_item_id, service_name, duration_mins, day, part_of_day, source, created_by)
  values (v_business, p_contact_id, p_catalog_item_id, v_name, v_item_duration, p_day, p_part_of_day, p_source, auth.uid())
  returning * into v_row;
  -- A time may be free already (the team adds someone): looked at at once.
  perform private.check_waitlist_day(v_business, p_day);
  return v_row;
end;
$$;

-- Off the list: the customer left (server) or the team removed them (members).
create or replace function public.leave_waitlist(p_entry_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_contact   uuid;
  v_business  uuid;
  v_row       public.waitlist_entries;
begin
  select w.contact_id, w.business_id into v_contact, v_business from public.waitlist_entries w where w.id = p_entry_id;
  if not found or not (private.is_service_role() or v_business = any (private.business_ids())) then
    raise exception 'Not found' using errcode = 'no_data_found';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('waitlist:' || v_contact::text, 0));
  select w.* into v_row from public.waitlist_entries w where w.id = p_entry_id for update;
  if v_row.status not in ('waiting', 'offered') then
    return false;
  end if;
  update public.waitlist_entries w set status = 'cancelled' where w.id = v_row.id;
  -- A time they were offered goes to the next one.
  if v_row.status = 'offered' then
    perform private.check_waitlist_day(v_row.business_id, v_row.day);
  end if;
  return true;
end;
$$;


-- =============================================================================
-- 4. Offers (the minute job)
-- =============================================================================

-- The days to look at now: at most five per business, each taken by one run
-- (held two minutes: `lease`, given back to waitlist_day_checked). Offers whose
-- time is up pass on; days that are over end.
create or replace function public.claim_waitlist_days(p_limit integer default 30)
returns table (business_id uuid, day date, lease timestamptz)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if not private.is_service_role() then
    raise exception 'The waitlist is worked on by the server' using errcode = 'insufficient_privilege';
  end if;

  -- Offers not taken in time: not offered to them again, the day looked at.
  with lapsed as (
    update public.waitlist_entries w
       set status = 'waiting', declined_starts = w.declined_starts || w.offer_start,
           offer_start = null, offer_end = null, offer_expires_at = null, turn_at = now()
     where w.status = 'offered' and w.offer_expires_at <= now()
    returning w.business_id, w.day
  )
  insert into public.waitlist_checks (business_id, day, due_at)
  select distinct l.business_id, l.day, now() from lapsed l
  on conflict on constraint waitlist_checks_pkey do update set due_at = least(public.waitlist_checks.due_at, excluded.due_at);

  -- Days that are over (local time).
  update public.waitlist_entries w
     set status = 'expired', offer_start = null, offer_end = null, offer_expires_at = null
    from public.business_settings s
   where s.business_id = w.business_id
     and w.status in ('waiting', 'offered')
     and w.day < (now() at time zone s.timezone)::date;
  delete from public.waitlist_checks c
   using public.business_settings s
   where s.business_id = c.business_id and c.day < (now() at time zone s.timezone)::date;

  return query
  with ranked as (
    select c.business_id, c.day, c.due_at,
           row_number() over (partition by c.business_id order by c.due_at, c.day) as turn
      from public.waitlist_checks c
     where c.due_at <= now()
  ), picked as (
    select r.business_id, r.day from ranked r where r.turn <= 5 order by r.due_at, r.day limit greatest(p_limit, 1)
  ), locked as (
    select c.business_id, c.day
      from public.waitlist_checks c
      join picked p on p.business_id = c.business_id and p.day = c.day
     where c.due_at <= now()
       for update of c skip locked
  )
  update public.waitlist_checks c
     set due_at = now() + interval '2 minutes'
    from locked l
   where c.business_id = l.business_id and c.day = l.day and c.due_at <= now()
  returning c.business_id, c.day, c.due_at;
end;
$$;

-- A day looked at: nothing more to do until something changes (or, while an
-- offer is out, when it ends). Only while the run's lease holds: a day queued
-- again meanwhile (a time freed while it was being looked at) stays due.
create or replace function public.waitlist_day_checked(p_business_id uuid, p_day date, p_lease timestamptz)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_until timestamptz;
begin
  if not private.is_service_role() then
    raise exception 'The waitlist is worked on by the server' using errcode = 'insufficient_privilege';
  end if;
  select w.offer_expires_at into v_until
    from public.waitlist_entries w
   where w.business_id = p_business_id and w.day = p_day and w.status = 'offered';
  if v_until is not null then
    update public.waitlist_checks c set due_at = v_until
     where c.business_id = p_business_id and c.day = p_day and c.due_at = p_lease;
  else
    delete from public.waitlist_checks c where c.business_id = p_business_id and c.day = p_day and c.due_at = p_lease;
  end if;
end;
$$;

-- An offer to the one waiting (one at a time per day): until it is taken,
-- refused, or its time is up (at the latest before the booking lead time).
create or replace function public.offer_waitlist_slot(p_entry_id uuid, p_start timestamptz, p_end timestamptz)
returns public.waitlist_entries
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row       public.waitlist_entries;
  v_settings  public.business_settings;
  v_expires   timestamptz;
begin
  if not private.is_service_role() then
    raise exception 'The waitlist is worked on by the server' using errcode = 'insufficient_privilege';
  end if;
  select w.* into v_row from public.waitlist_entries w where w.id = p_entry_id for update;
  if not found or v_row.status <> 'waiting' then
    raise exception 'Not waiting any more' using errcode = 'no_data_found';
  end if;
  select s.* into v_settings
    from public.business_settings s
    join public.businesses b on b.id = s.business_id and b.status = 'active'
   where s.business_id = v_row.business_id;
  if not found or not v_settings.waitlist_enabled then
    raise exception 'The waitlist is off' using errcode = 'check_violation';
  end if;
  if p_start = any (v_row.declined_starts) or (p_start at time zone v_settings.timezone)::date <> v_row.day then
    raise exception 'Not a time to offer them' using errcode = 'check_violation';
  end if;
  v_expires := least(now() + make_interval(mins => v_settings.waitlist_offer_minutes),
                     p_start - make_interval(mins => v_settings.booking_lead_minutes));
  if v_expires < now() + interval '3 minutes' then
    raise exception 'Too close to offer' using errcode = 'check_violation';
  end if;
  update public.waitlist_entries w
     set status = 'offered', offer_start = p_start, offer_end = p_end, offer_expires_at = v_expires,
         offers = w.offers + 1, last_error = null
   where w.id = v_row.id
  returning * into v_row;
  return v_row;
end;
$$;

-- An offer not taken (refused, unanswered, impossible): back to waiting, the
-- time not offered to them again, the day looked at for the next one.
create or replace function private.pass_waitlist_offer(p_row public.waitlist_entries)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.waitlist_entries w
     set status = 'waiting',
         declined_starts = case when w.offer_start is null then w.declined_starts else w.declined_starts || w.offer_start end,
         offer_start = null, offer_end = null, offer_expires_at = null
   where w.id = p_row.id and w.status = 'offered';
  perform private.check_waitlist_day(p_row.business_id, p_row.day);
end;
$$;

-- The offer could not be sent (no template, consent, WhatsApp refused): back to
-- waiting, with the reason for the team; the next one may be reachable. Not a
-- time they let pass: it can be offered to them again later (an approved
-- template, a message from them).
create or replace function public.waitlist_offer_not_sent(p_entry_id uuid, p_error text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not private.is_service_role() then
    raise exception 'The waitlist is worked on by the server' using errcode = 'insufficient_privilege';
  end if;
  update public.waitlist_entries w
     set status = 'waiting', offer_start = null, offer_end = null, offer_expires_at = null,
         offers = greatest(w.offers - 1, 0), last_error = left(p_error, 300)
   where w.id = p_entry_id and w.status = 'offered';
end;
$$;

-- The customer did not take it: "not this time" for the time they were
-- offered (p_offer_start, from the button), or leaving the list (p_leave).
-- passed / left; ended: that offer is over (a tap on an older one); gone:
-- they were not on the list any more.
create or replace function public.decline_waitlist_offer(
  p_entry_id     uuid,
  p_contact_id   uuid,
  p_offer_start  timestamptz default null,
  p_leave        boolean default false
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.waitlist_entries;
begin
  if not private.is_service_role() then
    raise exception 'The waitlist is worked on by the server' using errcode = 'insufficient_privilege';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('waitlist:' || p_contact_id::text, 0));
  select w.* into v_row from public.waitlist_entries w where w.id = p_entry_id and w.contact_id = p_contact_id for update;
  if not found or v_row.status not in ('waiting', 'offered') then
    return 'gone';
  end if;
  if not p_leave and (v_row.status <> 'offered' or v_row.offer_start is distinct from p_offer_start) then
    return 'ended';
  end if;
  update public.waitlist_entries w
     set status = case when p_leave then 'cancelled' else 'waiting' end,
         declined_starts = case when w.offer_start is null then w.declined_starts else w.declined_starts || w.offer_start end,
         offer_start = null, offer_end = null, offer_expires_at = null,
         turn_at = case when p_leave then w.turn_at else now() end
   where w.id = v_row.id;
  -- The time they were offered goes to the next one.
  if v_row.status = 'offered' then
    perform private.check_waitlist_day(v_row.business_id, v_row.day);
  end if;
  return case when p_leave then 'left' else 'passed' end;
end;
$$;

-- The customer takes the offered time (p_offer_start, from the button): booked
-- if it is still free (first come, first served) and they have no other
-- upcoming booking, with the service's price and deposit. Outcomes: booked;
-- already_booked (this wait was booked before: its appointment); ended (that
-- offer is over, they still wait); gone (not on the list any more); taken and
-- has_booking (the time passes to the next one waiting, they stay on the list).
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
  exception when exclusion_violation then
    -- Booked by someone else a moment ago.
    perform private.pass_waitlist_offer(v_row);
    return query select 'taken'::text, null::uuid, null::public.appointment_status, null::timestamptz, null::timestamptz;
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

-- Every minute, only when a day is to be looked at, an offer's time is up, or a day is over.
select cron.schedule('hub-waitlist', '* * * * *', $job$
  select private.invoke_app('/api/jobs/waitlist')
   where exists (select 1 from public.waitlist_checks c where c.due_at <= now())
      or exists (select 1 from public.waitlist_entries w where w.status = 'offered' and w.offer_expires_at <= now())
      or exists (select 1 from public.waitlist_entries w join public.business_settings s on s.business_id = w.business_id
                  where w.status in ('waiting', 'offered') and w.day < (now() at time zone s.timezone)::date)
$job$);


-- =============================================================================
-- 5. Privileges
-- =============================================================================

revoke all on function
  private.check_waitlist_day(uuid, date, timestamptz),
  private.check_waitlist_days(uuid),
  private.waitlist_after_hours_change(),
  private.waitlist_after_business_change(),
  private.waitlist_after_template_approved(),
  private.waitlist_after_contact_change(),
  private.pass_waitlist_offer(public.waitlist_entries),
  public.open_days(date, integer, uuid, integer),
  private.waitlist_after_booking_change(),
  public.join_waitlist(uuid, date, uuid, text, text, text),
  public.leave_waitlist(uuid),
  public.claim_waitlist_days(integer),
  public.waitlist_day_checked(uuid, date, timestamptz),
  public.offer_waitlist_slot(uuid, timestamptz, timestamptz),
  public.waitlist_offer_not_sent(uuid, text),
  public.decline_waitlist_offer(uuid, uuid, timestamptz, boolean),
  public.book_waitlist_offer(uuid, uuid, timestamptz)
from public, anon, authenticated;

-- Members add (as the team) and remove; the rest is the server's.
grant execute on function public.join_waitlist(uuid, date, uuid, text, text, text), public.leave_waitlist(uuid) to authenticated, service_role;
grant execute on function
  public.claim_waitlist_days(integer),
  public.waitlist_day_checked(uuid, date, timestamptz),
  public.offer_waitlist_slot(uuid, timestamptz, timestamptz),
  public.waitlist_offer_not_sent(uuid, text),
  public.decline_waitlist_offer(uuid, uuid, timestamptz, boolean),
  public.book_waitlist_offer(uuid, uuid, timestamptz),
  public.open_days(date, integer, uuid, integer)
to service_role;
