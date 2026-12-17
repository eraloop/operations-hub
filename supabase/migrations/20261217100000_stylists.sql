-- Stylists: a calendar for each person who does the work, and what each of them has earned.
--
-- A salon with several chairs double-books when every booking is only "a chair". Here a business can name the people who work in it (a stylist
-- may have a login or not: most do not), say when each works, and every booking is with one of them. From the moment a business has a stylist:
--
--   * a time is offered to a customer only when some stylist works then and has no other booking (and the chairs are not all taken: as before);
--   * a customer on the online page may choose who, or leave it to us; on WhatsApp, with the assistant and from the waiting list the first free
--     one who works then is given the booking (the one with the fewest that day first);
--   * the team, booking by hand, may book anyone at any time (as they always could); a stylist can never have two bookings at once, whoever books;
--   * a visit carries its stylist, and the owner or a manager sees, month by month, what each stylist's services came to and what their share is.
--
-- A business without a stylist works exactly as before. A stylist is never deleted, only let go (archived), so the past keeps its names.
--
-- What a stylist's share is: a percentage of what the services they did were worth (price times quantity, a package's services counted as done,
-- products not counted), less the discount of the visit shared out in proportion. A percentage holds from the day it is set; the first one set
-- holds for everything before it too. Changing it never moves a month that is over. The percentages are for the owner and managers only.

-- =============================================================================
-- 1. Who they are, when they work, what they are paid
-- =============================================================================

create table public.stylists (
  id          uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  name        text not null,
  -- The team member this stylist is, when they have a login: bookings of a stylist show as that person's, and the person's customers' visits as theirs.
  user_id     uuid,
  -- False: they work whenever the business takes bookings. True: only in the hours kept in stylist_hours (none on a day: they do not work that day).
  own_hours   boolean not null default false,
  sort_order  integer not null default 0,
  -- Let go: no new booking, not offered to customers; their old bookings and visits keep their name.
  archived_at timestamptz,
  created_at  timestamptz not null default now(),

  constraint stylists_name_valid check (char_length(btrim(name)) between 1 and 60),
  constraint stylists_business_id_key unique (business_id, id),
  constraint stylists_member_fkey foreign key (business_id, user_id)
    references public.business_members (business_id, user_id) on delete set null (user_id)
);

create unique index stylists_name_once on public.stylists (business_id, lower(btrim(name))) where archived_at is null;
create unique index stylists_person_once on public.stylists (business_id, user_id) where user_id is not null and archived_at is null;
create index stylists_business_idx on public.stylists (business_id) where archived_at is null;

comment on table public.stylists is 'The people who do the work: each has a calendar. Written through save_stylist and archive_stylist only.';

create table public.stylist_hours (
  id          uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  stylist_id  uuid not null,
  -- 0 is Sunday, as extract(dow ...) and availability_rules.
  day_of_week smallint not null,
  start_time  time not null,
  end_time    time not null,

  constraint stylist_hours_day_valid check (day_of_week between 0 and 6),
  constraint stylist_hours_window_valid check (end_time > start_time),
  constraint stylist_hours_stylist_fkey foreign key (business_id, stylist_id)
    references public.stylists (business_id, id) on delete cascade
);

create index stylist_hours_stylist_idx on public.stylist_hours (stylist_id, day_of_week);

comment on table public.stylist_hours is 'When a stylist who keeps their own hours works, inside the hours the business takes bookings. Written through save_stylist only.';

create table public.stylist_days_off (
  id          uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  stylist_id  uuid not null,
  start_date  date not null,
  end_date    date not null,
  note        text,
  created_at  timestamptz not null default now(),

  constraint stylist_days_off_range_valid check (end_date >= start_date and end_date - start_date <= 366),
  constraint stylist_days_off_note_valid check (note is null or char_length(note) <= 100),
  constraint stylist_days_off_stylist_fkey foreign key (business_id, stylist_id)
    references public.stylists (business_id, id) on delete cascade
);

create index stylist_days_off_stylist_idx on public.stylist_days_off (stylist_id, start_date, end_date);

comment on table public.stylist_days_off is 'Days a stylist does not work (leave, sickness). Their bookings already made stay. Written through add_stylist_day_off and remove_stylist_day_off only.';

-- What a stylist's share is, from a day on. The first line of a stylist is from 1 January 2000: it holds for everything before it.
create table public.stylist_rates (
  id          uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  stylist_id  uuid not null,
  from_day    date not null,
  percent     numeric(5, 2) not null,
  set_by      uuid references auth.users (id) on delete set null,
  set_at      timestamptz not null default now(),

  constraint stylist_rates_percent_valid check (percent between 0 and 100),
  constraint stylist_rates_day_once unique (stylist_id, from_day),
  constraint stylist_rates_stylist_fkey foreign key (business_id, stylist_id)
    references public.stylists (business_id, id) on delete cascade
);

comment on table public.stylist_rates is 'A stylist''s share of their services, from a day on (owners and managers). Written through set_stylist_rate only.';

-- (as for the expenses: nobody learns what other businesses' stylists are called, or paid, or when they work, from the planner's estimates)
alter table public.stylists
  alter column name set statistics 0,
  alter column sort_order set statistics 0;
alter table public.stylist_hours
  alter column day_of_week set statistics 0,
  alter column start_time set statistics 0,
  alter column end_time set statistics 0;
alter table public.stylist_days_off
  alter column start_date set statistics 0,
  alter column end_date set statistics 0,
  alter column note set statistics 0;
alter table public.stylist_rates
  alter column from_day set statistics 0,
  alter column percent set statistics 0;

alter table public.stylists enable row level security;
alter table public.stylist_hours enable row level security;
alter table public.stylist_days_off enable row level security;
alter table public.stylist_rates enable row level security;

create policy "The team reads its stylists"
  on public.stylists for select to authenticated
  using (business_id = any ((select private.business_ids())::uuid[]));
create policy "The team reads when its stylists work"
  on public.stylist_hours for select to authenticated
  using (business_id = any ((select private.business_ids())::uuid[]));
create policy "The team reads its stylists' days off"
  on public.stylist_days_off for select to authenticated
  using (business_id = any ((select private.business_ids())::uuid[]));
create policy "Owners and managers read what stylists are paid"
  on public.stylist_rates for select to authenticated
  using (business_id = any ((select private.managed_business_ids())::uuid[]));

revoke all on table public.stylists, public.stylist_hours, public.stylist_days_off, public.stylist_rates from public, anon, authenticated;
grant select on table public.stylists, public.stylist_hours, public.stylist_days_off, public.stylist_rates to authenticated;
grant all on table public.stylists, public.stylist_hours, public.stylist_days_off, public.stylist_rates to service_role;

-- A booking and a visit name their stylist (a stylist of the same business).
alter table public.appointments
  add column stylist_id uuid,
  add constraint appointments_stylist_fkey foreign key (business_id, stylist_id)
    references public.stylists (business_id, id) on delete set null (stylist_id);

create index appointments_stylist_idx on public.appointments (stylist_id, start_time) where stylist_id is not null;

grant insert (stylist_id), update (stylist_id) on table public.appointments to authenticated;

alter table public.visits
  add column stylist_id uuid,
  add constraint visits_stylist_fkey foreign key (business_id, stylist_id)
    references public.stylists (business_id, id) on delete set null (stylist_id);

create index visits_stylist_idx on public.visits (stylist_id) where stylist_id is not null;

comment on column public.appointments.stylist_id is 'Who does the work. In a business with stylists every booking made through the app has one (given when none is chosen). assigned_to follows it: the stylist''s login, or nobody.';
comment on column public.visits.stylist_id is 'Who did the work: what their share is counted from. Set by the booking, or by set_visit_stylist.';

-- =============================================================================
-- 2. Does a stylist work then?
-- =============================================================================

-- True when the stylist is on the team, not on a day off, and (when they keep their own hours) inside one of them, from p_start to p_end in the
-- business's own time.
create or replace function private.stylist_works(p_stylist uuid, p_start timestamptz, p_end timestamptz)
returns boolean
language sql
stable
set search_path = ''
as $$
  select exists (
    select 1
      from public.stylists st
      join public.business_settings s on s.business_id = st.business_id
     cross join lateral (select p_start at time zone s.timezone as ls, p_end at time zone s.timezone as le) l
     where st.id = p_stylist and st.archived_at is null
       and not exists (
             select 1 from public.stylist_days_off d
              where d.stylist_id = st.id and l.ls::date between d.start_date and d.end_date)
       and (not st.own_hours or exists (
              select 1 from public.stylist_hours h
               where h.stylist_id = st.id and h.day_of_week = extract(dow from l.ls)
                 and h.start_time <= l.ls::time and l.le::time <= h.end_time and l.le::date = l.ls::date)));
$$;

revoke all on function private.stylist_works(uuid, timestamptz, timestamptz) from public, anon;
grant execute on function private.stylist_works(uuid, timestamptz, timestamptz) to authenticated, service_role;

-- =============================================================================
-- 3. Times to offer: only when a stylist is free
-- =============================================================================

-- As before, and p_stylist_id: only the times of that stylist. A business with stylists offers a time when one of them (the one asked for) works
-- then and has no other booking, the chairs not being all taken as well; nothing for a stylist who is not the business's, or when it has none.
drop function if exists public.available_slots(date, integer, uuid, uuid, integer);

create or replace function public.available_slots(
  p_from                   date    default null,
  p_days                   integer default 14,
  p_ignore_appointment_id  uuid    default null,
  p_business_id            uuid    default private.current_business_id(),
  p_duration_mins          integer default null,
  p_stylist_id             uuid    default null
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
    select s.timezone, s.booking_lead_minutes, coalesce(s.booking_capacity, 1) as booking_capacity,
           exists (select 1 from public.stylists x where x.business_id = p_business_id and x.archived_at is null) as has_stylists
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
     -- A business with stylists offers a time when one of them (the one asked for) works then and has no other booking.
     and (p_stylist_id is null or st.has_stylists)
     and (
       not st.has_stylists
       or exists (
         select 1 from public.stylists x
          where x.business_id = p_business_id and x.archived_at is null
            and (p_stylist_id is null or x.id = p_stylist_id)
            and private.stylist_works(x.id, sl.slot_start, sl.slot_end)
            and not exists (
              select 1
                from public.appointments a
               where a.business_id = p_business_id
                 and a.stylist_id = x.id
                 and a.status in ('pending', 'confirmed', 'checked_in', 'in_progress')
                 and a.id is distinct from p_ignore_appointment_id
                 and tstzrange(a.start_time, a.end_time + make_interval(mins => sl.buffer_mins), '[)')
                  && tstzrange(sl.slot_start, sl.slot_end + make_interval(mins => sl.buffer_mins), '[)'))
       )
     )
   order by sl.slot_start;
$$;

revoke all on function public.available_slots(date, integer, uuid, uuid, integer, uuid) from public, anon;
grant execute on function public.available_slots(date, integer, uuid, uuid, integer, uuid) to authenticated, service_role;

-- =============================================================================
-- 4. A stylist has one booking at a time, and a booking has a stylist
-- =============================================================================

-- As before (the chairs, and one team member at a time), and:
--   * a booking with a stylist has that stylist's login as assigned_to (or none, when they have no login); a booking with only a login that is
--     a stylist's gets that stylist;
--   * a stylist has no other booking at the same time;
--   * in a business with stylists, a booking made or moved without one is given the first free one: the one who works then, the fewest bookings
--     that day first. The team, booking by hand, may also be given a stylist who does not work then (when none who does is free): they may book
--     any time. When nobody is free the time is full;
--   * a booking moved by the server (the assistant, the waiting list) keeps its stylist when they can take the new time, and otherwise is given
--     another; the team, moving one, is told when the stylist they keep is busy.
-- A stylist who has been let go cannot be given a booking; the bookings they had keep them.
create or replace function private.enforce_appointment_capacity()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_capacity integer := 1;
  v_overlap  integer := 0;
  v_tz       text;
  v_staff    boolean := auth.uid() is not null and current_setting('role', true) = 'authenticated';
  v_stylist  public.stylists;
  v_pick     uuid;
  v_login    uuid;
  v_stylist_changed boolean;
  v_time_changed    boolean;
  v_reopened        boolean;
begin
  if new.status not in ('pending', 'confirmed', 'checked_in', 'in_progress') then
    return new;
  end if;

  -- What this change is (OLD is only there for an update).
  if tg_op = 'INSERT' then
    v_stylist_changed := true;
    v_time_changed := true;
    v_reopened := true;
  else
    v_stylist_changed := new.stylist_id is distinct from old.stylist_id;
    v_time_changed := new.start_time is distinct from old.start_time or new.end_time is distinct from old.end_time;
    v_reopened := old.status not in ('pending', 'confirmed', 'checked_in', 'in_progress');
  end if;

  -- Serialize concurrent slot checks per business within the transaction.
  perform pg_advisory_xact_lock(hashtext('appt_cap'), hashtext(new.business_id::text));

  select coalesce(s.booking_capacity, 1), coalesce(s.timezone, 'UTC') into v_capacity, v_tz
    from public.business_settings s
   where s.business_id = new.business_id;
  v_tz := coalesce(v_tz, 'UTC');

  select count(*)::integer into v_overlap
    from public.appointments a
   where a.business_id = new.business_id
     and a.id is distinct from new.id
     and a.status in ('pending', 'confirmed', 'checked_in', 'in_progress')
     and tstzrange(a.start_time, a.end_time, '[)') && tstzrange(new.start_time, new.end_time, '[)');

  if v_overlap >= greatest(coalesce(v_capacity, 1), 1) then
    raise exception 'That time slot is already full' using errcode = 'exclusion_violation';
  end if;

  -- The stylist and their login are the same person.
  if new.stylist_id is not null then
    select st.* into v_stylist from public.stylists st where st.id = new.stylist_id;
    if v_stylist.archived_at is not null and v_stylist_changed then
      raise exception 'That stylist has been let go' using errcode = 'check_violation', hint = 'stylist_gone';
    end if;
    new.assigned_to := v_stylist.user_id;
  elsif new.assigned_to is not null then
    select st.id into v_pick from public.stylists st
     where st.business_id = new.business_id and st.user_id = new.assigned_to and st.archived_at is null;
    if found then
      new.stylist_id := v_pick;
    end if;
  end if;

  -- Moved by the server: the stylist who cannot take the new time is let go of, and another is looked for below.
  if new.stylist_id is not null and not v_staff and tg_op = 'UPDATE' and not v_stylist_changed and v_time_changed
     and (not private.stylist_works(new.stylist_id, new.start_time, new.end_time)
          or exists (
               select 1 from public.appointments a
                where a.business_id = new.business_id and a.id is distinct from new.id and a.stylist_id = new.stylist_id
                  and a.status in ('pending', 'confirmed', 'checked_in', 'in_progress')
                  and tstzrange(a.start_time, a.end_time, '[)') && tstzrange(new.start_time, new.end_time, '[)'))) then
    new.stylist_id := null;
    new.assigned_to := null;
    v_stylist_changed := true;
  end if;

  -- Made or moved, or its stylist taken away, and none given: the first free one. (A booking that only goes on, from confirmed to checked in,
  -- keeps what it has, even nothing.)
  if new.stylist_id is null and (v_stylist_changed or v_time_changed or v_reopened)
     and exists (select 1 from public.stylists st where st.business_id = new.business_id and st.archived_at is null) then
    select st.id, st.user_id into v_pick, v_login
      from public.stylists st
     where st.business_id = new.business_id and st.archived_at is null
       and not exists (
             select 1 from public.appointments a
              where a.business_id = new.business_id and a.id is distinct from new.id
                and (a.stylist_id = st.id or (st.user_id is not null and a.assigned_to = st.user_id))
                and a.status in ('pending', 'confirmed', 'checked_in', 'in_progress')
                and tstzrange(a.start_time, a.end_time, '[)') && tstzrange(new.start_time, new.end_time, '[)'))
       and (v_staff or private.stylist_works(st.id, new.start_time, new.end_time))
     order by private.stylist_works(st.id, new.start_time, new.end_time) desc,
              (select count(*) from public.appointments a2
                where a2.stylist_id = st.id and a2.status in ('pending', 'confirmed', 'checked_in', 'in_progress')
                  and (a2.start_time at time zone v_tz)::date = (new.start_time at time zone v_tz)::date),
              st.sort_order, st.created_at, st.id
     limit 1;
    if not found then
      raise exception 'That time slot is already full' using errcode = 'exclusion_violation';
    end if;
    new.stylist_id := v_pick;
    new.assigned_to := v_login;
  end if;

  if new.stylist_id is not null and exists (
    select 1 from public.appointments a
     where a.business_id = new.business_id
       and a.id is distinct from new.id
       and a.stylist_id = new.stylist_id
       and a.status in ('pending', 'confirmed', 'checked_in', 'in_progress')
       and tstzrange(a.start_time, a.end_time, '[)') && tstzrange(new.start_time, new.end_time, '[)')
  ) then
    raise exception 'That stylist already has a booking at that time' using errcode = 'exclusion_violation', hint = 'stylist_busy';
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

drop trigger if exists appointments_enforce_capacity on public.appointments;
create trigger appointments_enforce_capacity
  before insert or update of business_id, start_time, end_time, status, assigned_to, stylist_id on public.appointments
  for each row execute function private.enforce_appointment_capacity();

-- =============================================================================
-- 5. Days to wait for, the visit of a booking, and the online page
-- =============================================================================

-- The days to wait for: as before, and a day when no stylist works is not one.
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
     -- A business with stylists is open on a day when one of them works it.
     and (
           not exists (select 1 from public.stylists x where x.business_id = p_business_id and x.archived_at is null)
           or exists (
                select 1 from public.stylists x
                 where x.business_id = p_business_id and x.archived_at is null
                   and not exists (select 1 from public.stylist_days_off o where o.stylist_id = x.id and d.day::date between o.start_date and o.end_date)
                   and (not x.own_hours or exists (select 1 from public.stylist_hours h where h.stylist_id = x.id and h.day_of_week = extract(dow from d.day))))
         )
   order by 1;
$$;

-- The visit made from a booking keeps its stylist too.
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
      business_id, contact_id, appointment_id, status, source, served_by, stylist_id,
      checked_in_at, started_at, completed_at
    )
    values (
      new.business_id,
      new.contact_id,
      new.id,
      new.status::text::public.visit_status,
      'appointment',
      new.assigned_to,
      new.stylist_id,
      coalesce(new.completed_at, now()),
      case when new.status in ('in_progress', 'completed') then coalesce(new.completed_at, now()) end,
      case when new.status = 'completed' then coalesce(new.completed_at, now()) end
    )
    on conflict (business_id, appointment_id) do update
       set status       = excluded.status,
           served_by    = coalesce(public.visits.served_by, excluded.served_by),
           stylist_id   = coalesce(public.visits.stylist_id, excluded.stylist_id),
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
  after insert or update of status, service_name, catalog_item_id, assigned_to, stylist_id, completed_at on public.appointments
  for each row execute function private.sync_visit_from_appointment();

-- The stylists the online page offers (the server only).
create or replace function public.public_booking_stylists(p_slug text)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  v_business uuid;
begin
  select s.business_id into v_business
    from public.business_settings s
    join public.businesses b on b.id = s.business_id
   where s.checkin_slug = lower(btrim(coalesce(p_slug, '')))
     and s.web_booking_enabled
     and b.status = 'active';
  if not found then
    return '[]'::jsonb;
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', st.id, 'name', st.name) order by st.sort_order, st.created_at)
      from public.stylists st
     where st.business_id = v_business and st.archived_at is null), '[]'::jsonb);
end;
$$;

-- The online page: the times of the stylist asked for, and the booking with them (a stylist who is not the business's is refused).
drop function if exists public.public_booking_slots(text, date, integer, integer);
drop function if exists public.submit_public_booking(text, text, text, timestamptz, uuid, text, text, boolean, text);

create or replace function public.public_booking_slots(
  p_slug           text,
  p_from           date    default null,
  p_days           integer default 14,
  p_duration_mins  integer default null,
  p_stylist_id     uuid    default null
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
      from public.available_slots(v_start, v_span, null, v_settings.business_id, p_duration_mins, p_stylist_id) s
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
    'deposit_instructions',  v_settings.booking_deposit_instructions,
    'stylist',               (select st.name from public.stylists st where st.id = v_appt.stylist_id)
  );
end;
$$;

revoke all on function
  public.public_booking_stylists(text),
  public.public_booking_slots(text, date, integer, integer, uuid),
  public.submit_public_booking(text, text, text, timestamptz, uuid, text, text, boolean, text, uuid)
from public, anon, authenticated, service_role;

grant execute on function
  public.public_booking_stylists(text),
  public.public_booking_slots(text, date, integer, integer, uuid),
  public.submit_public_booking(text, text, text, timestamptz, uuid, text, text, boolean, text, uuid)
to service_role;

-- =============================================================================
-- 6. The owner's and managers' functions
-- =============================================================================

-- The most stylists a business has at a time (the chairs setting goes to 50).
-- Adds a stylist (p_id null) or changes one. p_hours, when given, replaces the days they work: an array of {day_of_week, start_time, end_time}
-- (0 is Sunday; at most four windows a day, none overlapping). A new stylist raises the number of chairs to the number of stylists when it is lower,
-- so that the people, not the chairs, are what limits the bookings; the answer says what it was raised to (null: not raised).
-- Raises, by hint: manager_only, bad_name, bad_member, bad_hours, name_taken, person_taken, too_many, gone, archived.
create or replace function public.save_stylist(
  p_id        uuid,
  p_name      text,
  p_user_id   uuid    default null,
  p_own_hours boolean default false,
  p_hours     jsonb   default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_business uuid := private.current_business_id();
  v_name     text := left(btrim(coalesce(p_name, '')), 60);
  v_row      public.stylists;
  v_active   integer;
  v_raised   integer;
  v_wrong    text;
begin
  if v_business is null or not (v_business = any (private.managed_business_ids())) then
    raise exception 'Only the owner or a manager changes the stylists' using errcode = 'insufficient_privilege', hint = 'manager_only';
  end if;
  if v_name = '' then
    raise exception 'Give the stylist a name' using errcode = 'invalid_parameter_value', hint = 'bad_name';
  end if;
  if p_user_id is not null and not exists (select 1 from public.business_members m where m.business_id = v_business and m.user_id = p_user_id) then
    raise exception 'That person is not on the team' using errcode = 'invalid_parameter_value', hint = 'bad_member';
  end if;
  if p_hours is not null then
    begin
      if jsonb_typeof(p_hours) <> 'array' or jsonb_array_length(p_hours) > 28 then
        v_wrong := 'not a list of at most 28 windows';
      else
        with w as (
          select (e.x ->> 'day_of_week')::integer as d, (e.x ->> 'start_time')::time as s, (e.x ->> 'end_time')::time as f, e.n
            from jsonb_array_elements(p_hours) with ordinality as e(x, n))
        select case
                 when exists (select 1 from w where d is null or d not between 0 and 6 or s is null or f is null or f <= s) then 'a window that is not a day with a start before its end'
                 when exists (select 1 from w a join w b on a.d = b.d and a.n < b.n and a.s < b.f and b.s < a.f) then 'two windows that overlap'
                 when exists (select 1 from w group by d having count(*) > 4) then 'more than four windows in a day'
               end
          into v_wrong;
      end if;
    exception when others then
      v_wrong := 'hours that are not times';
    end;
    if v_wrong is not null then
      raise exception 'The hours are wrong: %', v_wrong using errcode = 'invalid_parameter_value', hint = 'bad_hours';
    end if;
  end if;

  -- One change of the list of stylists at a time (the count and the names are looked at once).
  perform pg_advisory_xact_lock(hashtext('stylists'), hashtext(v_business::text));
  begin
    if p_id is null then
      select count(*)::integer into v_active from public.stylists st where st.business_id = v_business and st.archived_at is null;
      if v_active >= 30 then
        raise exception 'A business has at most 30 stylists' using errcode = 'check_violation', hint = 'too_many';
      end if;
      insert into public.stylists (business_id, name, user_id, own_hours, sort_order)
      values (v_business, v_name, p_user_id, coalesce(p_own_hours, false),
              coalesce((select max(st.sort_order) + 1 from public.stylists st where st.business_id = v_business), 0))
      returning * into v_row;
    else
      select st.* into v_row from public.stylists st where st.id = p_id and st.business_id = v_business for update;
      if not found then
        raise exception 'This stylist is not there' using errcode = 'no_data_found', hint = 'gone';
      end if;
      if v_row.archived_at is not null then
        raise exception 'This stylist has been let go' using errcode = 'check_violation', hint = 'archived';
      end if;
      update public.stylists st
         set name = v_name, user_id = p_user_id, own_hours = coalesce(p_own_hours, false)
       where st.id = v_row.id
      returning * into v_row;
    end if;
  exception when unique_violation then
    raise exception 'Two stylists cannot share a name or a login' using errcode = 'unique_violation',
      hint = case when sqlerrm like '%stylists_person_once%' then 'person_taken' else 'name_taken' end;
  end;

  if p_hours is not null then
    delete from public.stylist_hours h where h.stylist_id = v_row.id;
    insert into public.stylist_hours (business_id, stylist_id, day_of_week, start_time, end_time)
    select v_business, v_row.id, (e.x ->> 'day_of_week')::smallint, (e.x ->> 'start_time')::time, (e.x ->> 'end_time')::time
      from jsonb_array_elements(p_hours) as e(x);
  end if;

  if p_id is null then
    select count(*)::integer into v_active from public.stylists st where st.business_id = v_business and st.archived_at is null;
    update public.business_settings s set booking_capacity = v_active
     where s.business_id = v_business and s.booking_capacity < v_active
    returning s.booking_capacity into v_raised;
  end if;
  return jsonb_build_object('id', v_row.id, 'chairs_raised_to', v_raised);
end;
$$;

-- Lets a stylist go (p_archived) or brings them back. Their bookings to come stay with them (the team moves them); the answer says how many.
-- Bringing one back raises the chairs as a new stylist does. Raises, by hint: manager_only, gone, name_taken, person_taken, too_many.
create or replace function public.archive_stylist(p_id uuid, p_archived boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_business uuid := private.current_business_id();
  v_row      public.stylists;
  v_active   integer;
  v_raised   integer;
  v_upcoming integer := 0;
begin
  if v_business is null or not (v_business = any (private.managed_business_ids())) then
    raise exception 'Only the owner or a manager changes the stylists' using errcode = 'insufficient_privilege', hint = 'manager_only';
  end if;
  perform pg_advisory_xact_lock(hashtext('stylists'), hashtext(v_business::text));
  select st.* into v_row from public.stylists st where st.id = p_id and st.business_id = v_business for update;
  if not found then
    raise exception 'This stylist is not there' using errcode = 'no_data_found', hint = 'gone';
  end if;
  if (v_row.archived_at is not null) = coalesce(p_archived, false) then
    return jsonb_build_object('id', v_row.id, 'upcoming', 0, 'chairs_raised_to', null);
  end if;
  if coalesce(p_archived, false) then
    update public.stylists st set archived_at = now() where st.id = v_row.id;
    select count(*)::integer into v_upcoming
      from public.appointments a
     where a.stylist_id = v_row.id and a.status in ('pending', 'confirmed', 'checked_in', 'in_progress') and a.end_time > now();
  else
    select count(*)::integer into v_active from public.stylists st where st.business_id = v_business and st.archived_at is null;
    if v_active >= 30 then
      raise exception 'A business has at most 30 stylists' using errcode = 'check_violation', hint = 'too_many';
    end if;
    begin
      update public.stylists st set archived_at = null where st.id = v_row.id;
    exception when unique_violation then
      raise exception 'Another stylist has this name or login now' using errcode = 'unique_violation',
        hint = case when sqlerrm like '%stylists_person_once%' then 'person_taken' else 'name_taken' end;
    end;
    update public.business_settings s set booking_capacity = v_active + 1
     where s.business_id = v_business and s.booking_capacity < v_active + 1
    returning s.booking_capacity into v_raised;
  end if;
  return jsonb_build_object('id', v_row.id, 'upcoming', v_upcoming, 'chairs_raised_to', v_raised);
end;
$$;

-- A stylist's days off: from p_start to p_end (up to a year), from today on. Returns how many of their bookings fall in those days (they stay).
-- Raises, by hint: manager_only, gone, bad_dates.
create or replace function public.add_stylist_day_off(p_stylist uuid, p_start date, p_end date, p_note text default null)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_business uuid := private.current_business_id();
  v_tz       text;
  v_today    date;
  v_row      public.stylists;
begin
  if v_business is null or not (v_business = any (private.managed_business_ids())) then
    raise exception 'Only the owner or a manager changes the stylists' using errcode = 'insufficient_privilege', hint = 'manager_only';
  end if;
  select st.* into v_row from public.stylists st where st.id = p_stylist and st.business_id = v_business and st.archived_at is null;
  if not found then
    raise exception 'This stylist is not there' using errcode = 'no_data_found', hint = 'gone';
  end if;
  select coalesce(s.timezone, 'UTC') into v_tz from public.business_settings s where s.business_id = v_business;
  v_tz := coalesce(v_tz, 'UTC');
  v_today := (now() at time zone v_tz)::date;
  if p_start is null or p_end is null or p_end < p_start or p_start < v_today or p_end - p_start > 366 then
    raise exception 'Choose the days, from today, for at most a year' using errcode = 'invalid_parameter_value', hint = 'bad_dates';
  end if;
  insert into public.stylist_days_off (business_id, stylist_id, start_date, end_date, note)
  values (v_business, v_row.id, p_start, p_end, left(nullif(btrim(p_note), ''), 100));
  return (
    select count(*)::integer
      from public.appointments a
     where a.stylist_id = v_row.id and a.status in ('pending', 'confirmed', 'checked_in', 'in_progress')
       and a.start_time < ((p_end + 1)::timestamp at time zone v_tz) and a.end_time > (p_start::timestamp at time zone v_tz) and a.end_time > now());
end;
$$;

create or replace function public.remove_stylist_day_off(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_business uuid := private.current_business_id();
begin
  if v_business is null or not (v_business = any (private.managed_business_ids())) then
    raise exception 'Only the owner or a manager changes the stylists' using errcode = 'insufficient_privilege', hint = 'manager_only';
  end if;
  delete from public.stylist_days_off d where d.id = p_id and d.business_id = v_business;
end;
$$;

-- A stylist's share, from today on (the first one set holds for everything before it too). Setting what it is already changes nothing.
-- Raises, by hint: manager_only, gone, bad_percent.
create or replace function public.set_stylist_rate(p_stylist uuid, p_percent numeric)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_business uuid := private.current_business_id();
  v_row      public.stylists;
  v_today    date;
  v_was      numeric;
  v_any      boolean;
  v_new      numeric(5, 2);
begin
  if v_business is null or not (v_business = any (private.managed_business_ids())) then
    raise exception 'Only the owner or a manager sets what a stylist is paid' using errcode = 'insufficient_privilege', hint = 'manager_only';
  end if;
  if p_percent is null or p_percent < 0 or p_percent > 100 then
    raise exception 'A share is between 0 and 100 percent' using errcode = 'invalid_parameter_value', hint = 'bad_percent';
  end if;
  v_new := round(p_percent, 2);
  select st.* into v_row from public.stylists st where st.id = p_stylist and st.business_id = v_business for update;
  if not found then
    raise exception 'This stylist is not there' using errcode = 'no_data_found', hint = 'gone';
  end if;
  v_today := (now() at time zone coalesce((select s.timezone from public.business_settings s where s.business_id = v_business), 'UTC'))::date;
  select exists (select 1 from public.stylist_rates r where r.stylist_id = v_row.id) into v_any;
  select r.percent into v_was from public.stylist_rates r where r.stylist_id = v_row.id and r.from_day <= v_today order by r.from_day desc limit 1;
  if v_was is not distinct from v_new then
    return;
  end if;
  insert into public.stylist_rates (business_id, stylist_id, from_day, percent, set_by)
  values (v_business, v_row.id, case when v_any then v_today else date '2000-01-01' end, v_new, auth.uid())
  on conflict (stylist_id, from_day) do update set percent = excluded.percent, set_by = excluded.set_by, set_at = now();
  if auth.uid() is not null then
    insert into public.audit_log (business_id, actor_id, actor_email, entity, entity_id, label, action, changes)
    values (v_business, auth.uid(), (select u.email::text from auth.users u where u.id = auth.uid()), 'stylists', v_row.id, left(v_row.name, 120), 'changed',
            jsonb_build_object('commission', jsonb_build_array(v_was::text, v_new::text)));
  end if;
end;
$$;

-- Says who did the work of a visit (null: nobody). The visit's served_by follows: the stylist's login, or nobody. The work of a sale from an
-- earlier day is the owner's to give to somebody else: it is what the shares are counted from. Raises, by hint: gone, bad_stylist, owner_changes_past_sales.
create or replace function public.set_visit_stylist(p_visit uuid, p_stylist uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_visit public.visits;
  v_new   public.stylists;
  v_old   text;
begin
  select v.* into v_visit from public.visits v where v.id = p_visit and v.business_id = any (private.business_ids()) for update;
  if not found then
    raise exception 'This visit is not there' using errcode = 'no_data_found', hint = 'gone';
  end if;
  if p_stylist is not null then
    select st.* into v_new from public.stylists st where st.id = p_stylist and st.business_id = v_visit.business_id;
    if not found or (v_new.archived_at is not null and v_visit.stylist_id is distinct from p_stylist) then
      raise exception 'Choose one of the stylists' using errcode = 'invalid_parameter_value', hint = 'bad_stylist';
    end if;
  end if;
  if v_visit.stylist_id is not distinct from p_stylist then
    return;
  end if;
  if v_visit.status = 'completed' and private.sale_is_the_owners(v_visit.business_id, coalesce(v_visit.first_completed_at, v_visit.completed_at)) then
    raise exception 'Only the owner can change a sale from an earlier day' using errcode = 'insufficient_privilege', hint = 'owner_changes_past_sales';
  end if;
  update public.visits v
     set stylist_id = p_stylist, served_by = case when p_stylist is null then v.served_by else v_new.user_id end
   where v.id = v_visit.id;
  if v_visit.status = 'completed' and auth.uid() is not null then
    select st.name into v_old from public.stylists st where st.id = v_visit.stylist_id;
    insert into public.audit_log (business_id, actor_id, actor_email, entity, entity_id, label, action, changes)
    values (v_visit.business_id, auth.uid(), (select u.email::text from auth.users u where u.id = auth.uid()), 'visits', v_visit.id,
            left((select coalesce(nullif(btrim(c.full_name), ''), c.whatsapp_profile_name) from public.contacts c where c.id = v_visit.contact_id), 120), 'changed',
            jsonb_build_object('stylist', jsonb_build_array(v_old, v_new.name)));
  end if;
end;
$$;

-- =============================================================================
-- 7. What the stylists did in a month, and their share
-- =============================================================================

-- For the owner and managers. A month of the last two years. Each stylist (the ones let go only when they did something): the finished visits
-- they did that month, what their services came to, and their share, worked out visit by visit at the percentage of the day it was finished and
-- rounded once at the end. percent is what holds on the month's last day (today, for this month); changed says it was not the same all month.
-- "none" is the visits finished that month that nobody did. Raises, by hint: manager_only, bad_month.
create or replace function public.stylist_commission(p_month date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_business uuid := private.current_business_id();
  v_tz       text;
  v_today    date;
  v_this     date;
  v_next     date;
  v_last     date;
begin
  if v_business is null or not (v_business = any (private.managed_business_ids())) then
    raise exception 'Only the owner or a manager sees what the stylists are owed' using errcode = 'insufficient_privilege', hint = 'manager_only';
  end if;
  select coalesce(s.timezone, 'UTC') into v_tz from public.business_settings s where s.business_id = v_business;
  v_tz := coalesce(v_tz, 'UTC');
  v_today := (now() at time zone v_tz)::date;
  v_this := date_trunc('month', v_today)::date;
  if p_month is null or p_month <> date_trunc('month', p_month)::date or p_month > v_this or p_month < (v_this - interval '23 months')::date then
    raise exception 'Choose a month of the last two years' using errcode = 'invalid_parameter_value', hint = 'bad_month';
  end if;
  v_next := (p_month + interval '1 month')::date;
  v_last := least(v_next - 1, v_today);

  return (
    with done as (
      select v.id, v.stylist_id, coalesce(v.discount_amount, 0)::bigint as discount,
             (coalesce(v.first_completed_at, v.completed_at) at time zone v_tz)::date as day, l.svc, l.total
        from public.visits v
        left join lateral (
          select coalesce(sum(i.unit_price::bigint * i.quantity) filter (where i.item_type = 'service'), 0)::bigint as svc,
                 coalesce(sum(i.unit_price::bigint * i.quantity), 0)::bigint as total
            from public.visit_items i
           where i.visit_id = v.id) l on true
       where v.business_id = v_business and v.status = 'completed'
         and coalesce(v.first_completed_at, v.completed_at) >= (p_month::timestamp at time zone v_tz)
         and coalesce(v.first_completed_at, v.completed_at) < (v_next::timestamp at time zone v_tz)),
    based as (
      select d.stylist_id,
             case when d.total > 0 then d.svc::numeric * greatest(d.total - d.discount, 0) / d.total else 0 end as base,
             coalesce((select r.percent from public.stylist_rates r where r.stylist_id = d.stylist_id and r.from_day <= d.day order by r.from_day desc limit 1), 0) as pct
        from done d),
    sums as (
      select b.stylist_id, count(*)::integer as visits, round(sum(b.base))::bigint as services,
             round(sum(b.base * b.pct / 100))::bigint as commission, count(distinct b.pct) > 1 as changed
        from based b
       group by b.stylist_id)
    select jsonb_build_object(
             'month', p_month,
             'today', v_today,
             'time_zone', v_tz,
             'rows', coalesce((
               select jsonb_agg(jsonb_build_object(
                        'stylist_id', st.id,
                        'name', st.name,
                        'archived', st.archived_at is not null,
                        'visits', coalesce(su.visits, 0),
                        'services', coalesce(su.services, 0),
                        'percent', (select r.percent from public.stylist_rates r where r.stylist_id = st.id and r.from_day <= v_last order by r.from_day desc limit 1),
                        'changed', coalesce(su.changed, false),
                        'commission', coalesce(su.commission, 0))
                      order by st.archived_at is not null, st.sort_order, st.created_at)
                 from public.stylists st
                 left join sums su on su.stylist_id = st.id
                where st.business_id = v_business and (st.archived_at is null or su.visits > 0)), '[]'::jsonb),
             'none', jsonb_build_object(
               'visits', coalesce((select su.visits from sums su where su.stylist_id is null), 0),
               'services', coalesce((select su.services from sums su where su.stylist_id is null), 0)))
  );
end;
$$;

-- =============================================================================
-- 8. Grants, the waiting list and the activity record
-- =============================================================================

revoke all on function
  public.save_stylist(uuid, text, uuid, boolean, jsonb),
  public.archive_stylist(uuid, boolean),
  public.add_stylist_day_off(uuid, date, date, text),
  public.remove_stylist_day_off(uuid),
  public.set_stylist_rate(uuid, numeric),
  public.set_visit_stylist(uuid, uuid),
  public.stylist_commission(date)
from public, anon, authenticated, service_role;

grant execute on function
  public.save_stylist(uuid, text, uuid, boolean, jsonb),
  public.archive_stylist(uuid, boolean),
  public.add_stylist_day_off(uuid, date, date, text),
  public.remove_stylist_day_off(uuid),
  public.set_stylist_rate(uuid, numeric),
  public.set_visit_stylist(uuid, uuid),
  public.stylist_commission(date)
to authenticated;

-- A stylist who comes, goes, or works other hours or days frees or takes times: the days someone waits for are looked at again.
create trigger waitlist_after_stylists_change
  after insert or update or delete on public.stylists
  for each row execute function private.waitlist_after_hours_change();
create trigger waitlist_after_stylist_hours_change
  after insert or update or delete on public.stylist_hours
  for each row execute function private.waitlist_after_hours_change();
create trigger waitlist_after_stylist_days_off_change
  after update or delete on public.stylist_days_off
  for each row execute function private.waitlist_after_hours_change();

-- Under Activity: who added a stylist, changed their name, login or hours kind, or let them go. (Their share, and who did a sale's work, are written by
-- set_stylist_rate and set_visit_stylist.)
create trigger audit after insert or update or delete on public.stylists for each row
  execute function private.audit_change('name', 'name', 'own_hours', 'archived_at');
