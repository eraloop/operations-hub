-- A customer's last visit before the app (the founder board's condition, founder/board.md): "Due to come back" and Win back are full
-- from the first day.
--
-- The rhythm that says when a customer is due (customer_insights) is worked out from the visits the app recorded, so a business that has
-- just imported its customers had nobody due for weeks. contacts.earlier_visit_on is a visit the owner says the customer made, from the
-- import (a "last visit" column) or with one tap on the customer's page. The rhythm counts it as one more visit (nothing paid recorded; a
-- service, unless the business is a shop), so the customer is due, at risk or lost from day one. Win back also counts it for a customer
-- with no visit recorded yet, the built-in groups do not call them new or never seen, and a custom group's "visited between" rule counts
-- it. A visit recorded later simply comes after it.

alter table public.contacts
  add column earlier_visit_on date,
  add constraint contacts_earlier_visit_valid check (earlier_visit_on is null or earlier_visit_on >= date '2000-01-01');

comment on column public.contacts.earlier_visit_on is
  'A visit the owner says the customer made that the app did not record (the import''s last visit, or one tap on their page). The customer rhythm counts it as a visit.';

grant insert (earlier_visit_on), update (earlier_visit_on) on table public.contacts to authenticated;
-- No row estimates of other businesses' values (20261216190000).
alter table public.contacts alter column earlier_visit_on set statistics 0;

-- The customer's rhythm again when the owner says when they last came.
create or replace function private.on_contact_earlier_visit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.refresh_contact_insight(new.id);
  return null;
end;
$$;

revoke all on function private.on_contact_earlier_visit() from public;

create trigger refresh_insight_earlier_visit_insert after insert on public.contacts
  for each row when (new.earlier_visit_on is not null)
  execute function private.on_contact_earlier_visit();
create trigger refresh_insight_earlier_visit_update after update of earlier_visit_on on public.contacts
  for each row when (new.earlier_visit_on is distinct from old.earlier_visit_on)
  execute function private.on_contact_earlier_visit();

-- As in 20261210140000_prepaid_packages.sql, and the visit the owner says the customer made counts (contacts.earlier_visit_on).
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
      union all
      -- A visit the owner says the customer made that the app did not record (contacts.earlier_visit_on: at import, or with one tap on
      -- their page): a visit with nothing paid recorded, a service unless the business is a shop. Not twice: one recorded that day is it.
      select null::uuid, ct.id, ct.earlier_visit_on::timestamptz + interval '12 hours', 0::bigint,
             coalesce((select s.business_kind from public.business_settings s where s.business_id = $1), 'both') <> 'shop'
        from public.contacts ct
       where ct.business_id = $1
         and ct.earlier_visit_on is not null
         and ct.earlier_visit_on <= current_date %4$s
         and not exists (
           select 1 from public.visits w2
            where w2.business_id = ct.business_id and w2.contact_id = ct.id and w2.status = 'completed'
              and (w2.completed_at at time zone coalesce((select s2.timezone from public.business_settings s2 where s2.business_id = $1), 'UTC'))::date
                  = ct.earlier_visit_on
         )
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
    case when p_contact_id is null then '' else 'and w.contact_id = $2' end,
    case when p_contact_id is null then '' else 'and ct.id = $2' end)
  using p_business_id, p_contact_id, p_business_gap;
end;
$fn$;

-- As in 20261220100000_due_again_and_offer_limit.sql, and a customer with no visit recorded yet may be due (their rhythm counts the visit
-- the owner said they made).
create or replace function public.send_list(p_limit integer default 30)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_business uuid := private.current_business_id();
  v_limit    integer := greatest(1, least(coalesce(p_limit, 30), 100));
  v_tz       text;
  v_today    date;
  v_confirm  jsonb;
  v_remind   jsonb;
  v_thanks   jsonb;
  v_birth    jsonb;
  v_pickup   jsonb;
  v_owes     jsonb;
  v_due      jsonb;
begin
  if v_business is null or not (v_business = any (private.business_ids())) then
    raise exception 'No business' using errcode = 'insufficient_privilege';
  end if;
  select s.timezone into v_tz from public.business_settings s where s.business_id = v_business;
  v_tz := coalesce(v_tz, 'UTC');
  v_today := (now() at time zone v_tz)::date;

  -- Confirmation: see private.send_list_confirmations.
  select jsonb_build_object('total', count(*), 'items', coalesce(jsonb_agg(jsonb_build_object(
           'key', x.key, 'contact_id', x.contact_id, 'name', x.name, 'phone', x.phone,
           'appointment_id', x.id, 'starts_at', x.start_time, 'service', x.service_name
         ) order by x.start_time, x.id) filter (where x.rank <= v_limit), '[]'::jsonb))
    into v_confirm
    from (
      select k.*, row_number() over (order by k.start_time, k.id) as rank
        from private.send_list_confirmations(v_business) k
    ) x;

  -- Reminder: confirmed, within 36 hours, booked at least two hours ago (a customer who has just booked needs no reminder), nobody has
  -- checked in for it, not reminded by an automatic message, not told about it in the last 12 hours (by hand, or by an automatic booking
  -- or moved-time message), and not waiting on its confirmation message (that one already says the time).
  select jsonb_build_object('total', count(*), 'items', coalesce(jsonb_agg(jsonb_build_object(
           'key', x.key, 'contact_id', x.contact_id, 'name', x.name, 'phone', x.phone,
           'appointment_id', x.id, 'starts_at', x.start_time, 'service', x.service_name
         ) order by x.start_time, x.id) filter (where x.rank <= v_limit), '[]'::jsonb))
    into v_remind
    from (
      select a.id, a.start_time, a.service_name, a.contact_id, c.phone_e164 as phone,
             coalesce(nullif(btrim(c.full_name), ''), c.whatsapp_profile_name, c.phone_e164) as name,
             a.id::text || ':' || round(extract(epoch from a.start_time))::bigint as key,
             row_number() over (order by a.start_time, a.id) as rank
        from public.appointments a
        join public.contacts c on c.business_id = a.business_id and c.id = a.contact_id
       where a.business_id = v_business
         and a.status = 'confirmed'
         and a.start_time > now()
         and a.start_time <= now() + interval '36 hours'
         and a.created_at <= now() - interval '2 hours'
         and not a.reminder_sent
         and c.phone_e164 is not null
         and not exists (select 1 from public.visits v where v.business_id = v_business and v.appointment_id = a.id and v.status <> 'cancelled')
         and not exists (select 1 from private.send_list_confirmations(v_business) k where k.id = a.id)
         and not (a.source = 'whatsapp' and a.confirmed_at > now() - interval '12 hours' and private.assistant_told(v_business, a.contact_id, a.confirmed_at))
         and not exists (
           select 1 from public.messages m
            where m.business_id = v_business and m.appointment_id = a.id and m.status <> 'failed'
              and not (m.status = 'pending' and m.wamid is null and m.updated_at < now() - interval '5 minutes')
              and (
                m.dedupe_key like ('reminder:%:' || a.id::text || ':' || round(extract(epoch from a.start_time))::bigint)
                or (
                  m.created_at > now() - interval '12 hours'
                  and m.created_at >= coalesce(a.confirmed_at, '-infinity'::timestamptz)
                  and m.dedupe_key in ('appt:booked:' || a.id::text, 'appt:rescheduled:' || a.id::text || ':' || round(extract(epoch from a.start_time))::bigint)
                )
              )
         )
         and not exists (
           select 1 from public.send_list_done d
            where d.business_id = v_business
              and d.subject_key = a.id::text || ':' || round(extract(epoch from a.start_time))::bigint
              and d.done_at >= coalesce(a.confirmed_at, '-infinity'::timestamptz)
              and (d.kind = 'reminder' or (d.kind = 'confirmation' and d.outcome = 'sent' and d.done_at > now() - interval '12 hours'))
         )
    ) x;

  -- Thanks: the customer's latest visit completed in the last 36 hours (not one an automatic after-visit follow-up already went for).
  with latest as (
    select distinct on (v.contact_id) v.id, v.contact_id, v.completed_at
      from public.visits v
     where v.business_id = v_business
       and v.status = 'completed'
       and v.completed_at is not null
       and v.completed_at >= now() - interval '36 hours'
       and v.completed_at <= now()
     order by v.contact_id, v.completed_at desc, v.id
  ), shown as (
    select l.id, l.contact_id, l.completed_at, c.phone_e164 as phone,
           coalesce(nullif(btrim(c.full_name), ''), c.whatsapp_profile_name, c.phone_e164) as name,
           it.services, it.products,
           l.id::text || ':0' as key,
           row_number() over (order by l.completed_at desc, l.id) as rank
      from latest l
      join public.contacts c on c.business_id = v_business and c.id = l.contact_id
     cross join lateral (
       select left(string_agg(distinct vi.item_name, ', ') filter (where vi.item_type = 'service'), 120) as services,
              left(string_agg(distinct vi.item_name, ', ') filter (where vi.item_type = 'product'), 120) as products
         from public.visit_items vi
        where vi.visit_id = l.id
     ) it
     where c.phone_e164 is not null
       and not exists (
         select 1 from public.send_list_done d
          where d.business_id = v_business and d.kind = 'thanks' and d.subject_key = l.id::text || ':0'
       )
       and not private.message_went_out(v_business, l.contact_id, 'followup:%:' || l.id::text)
  )
  select jsonb_build_object('total', count(*), 'items', coalesce(jsonb_agg(jsonb_build_object(
           'key', s.key, 'contact_id', s.contact_id, 'name', s.name, 'phone', s.phone,
           'visit_id', s.id, 'services', s.services, 'products', s.products
         ) order by s.completed_at desc, s.id) filter (where s.rank <= v_limit), '[]'::jsonb))
    into v_thanks
    from shown s;

  -- Birthday: today, not for a reseller (a partner, not a customer), not for someone who stopped marketing messages or was switched off
  -- for them (never asked is fine, as with win-back), and not for one the automatic birthday message already went to this year.
  select jsonb_build_object('total', count(*), 'items', coalesce(jsonb_agg(jsonb_build_object(
           'key', x.key, 'contact_id', x.id, 'name', x.name, 'phone', x.phone
         ) order by x.name, x.id) filter (where x.rank <= v_limit), '[]'::jsonb))
    into v_birth
    from (
      select c.id, c.phone_e164 as phone,
             coalesce(nullif(btrim(c.full_name), ''), c.whatsapp_profile_name, c.phone_e164) as name,
             c.id::text || ':' || extract(year from v_today)::integer as key,
             row_number() over (order by coalesce(nullif(btrim(c.full_name), ''), c.whatsapp_profile_name, c.phone_e164), c.id) as rank
        from public.contacts c
       where c.business_id = v_business
         and c.birth_date is not null
         and private.is_anniversary(c.birth_date, v_today)
         and c.phone_e164 is not null
         and not c.is_reseller
         and c.marketing_stopped_at is null
         and not (not c.marketing_opt_in and c.marketing_opt_in_changed_at is not null)
         and not exists (
           select 1 from public.send_list_done d
            where d.business_id = v_business and d.kind = 'birthday' and d.subject_key = c.id::text || ':' || extract(year from v_today)::integer
         )
         and not private.message_went_out(v_business, c.id, 'birthday:%:' || c.id::text || ':' || extract(year from v_today)::integer)
         and not private.offer_recently(v_business, c.id)
    ) x;

  -- Pickup: set aside, and its last day is today or in the next two days.
  select jsonb_build_object('total', count(*), 'items', coalesce(jsonb_agg(jsonb_build_object(
           'key', x.key, 'contact_id', x.contact_id, 'name', x.name, 'phone', x.phone,
           'product', x.product_name, 'quantity', x.quantity, 'until', x.reserved_until
         ) order by x.reserved_until, x.id) filter (where x.rank <= v_limit), '[]'::jsonb))
    into v_pickup
    from (
      select r.id, r.contact_id, r.product_name, r.quantity, r.reserved_until, c.phone_e164 as phone,
             coalesce(nullif(btrim(c.full_name), ''), c.whatsapp_profile_name, c.phone_e164) as name,
             r.id::text || ':' || to_char(r.reserved_until, 'YYYYMMDD') as key,
             row_number() over (order by r.reserved_until, r.id) as rank
        from public.product_reservations r
        join public.contacts c on c.business_id = r.business_id and c.id = r.contact_id
       where r.business_id = v_business
         and r.status = 'reserved'
         and r.reserved_until >= v_today
         and r.reserved_until <= v_today + 2
         and c.phone_e164 is not null
         and not exists (
           select 1 from public.send_list_done d
            where d.business_id = v_business and d.kind = 'pickup' and d.subject_key = r.id::text || ':' || to_char(r.reserved_until, 'YYYYMMDD')
         )
    ) x;

  -- Owes: a customer with something to pay whose day has come: the day they said, or a week after it began when they said none. The amount
  -- is what has come due, not what they said they would pay later. Once handled, not again for a week.
  select jsonb_build_object('total', count(*), 'items', coalesce(jsonb_agg(jsonb_build_object(
           'key', x.key, 'contact_id', x.contact_id, 'name', x.name, 'phone', x.phone,
           'amount', x.amount, 'due_on', x.due_on
         ) order by x.anchor, x.contact_id) filter (where x.rank <= v_limit), '[]'::jsonb))
    into v_owes
    from (
      select p.contact_id, p.amount, p.due_on, p.anchor, c.phone_e164 as phone,
             coalesce(nullif(btrim(c.full_name), ''), c.whatsapp_profile_name, c.phone_e164) as name,
             p.contact_id::text || ':' || to_char(p.anchor, 'YYYYMMDD') as key,
             row_number() over (order by p.anchor, p.contact_id) as rank
        from (
          select o.contact_id, sum(o.left_to_pay)::bigint as amount, min(o.due_on) as due_on, min(o.anchor) as anchor
            from (select d.*, coalesce(d.due_on, (d.at at time zone v_tz)::date + 7) as anchor from private.owed_open(v_business) d) o
           where o.left_to_pay > 0 and o.anchor <= v_today
           group by o.contact_id
        ) p
        join public.contacts c on c.business_id = v_business and c.id = p.contact_id
       where c.phone_e164 is not null
         and not exists (
           select 1 from public.send_list_done d
            where d.business_id = v_business and d.kind = 'owes' and d.contact_id = p.contact_id
              and d.done_at > now() - interval '7 days'
         )
    ) x;

  -- Due to come back (private.due_now): a customer whose usual time between visits has passed (customer_insights: their own rhythm, else
  -- the re-book cycle of what they had, else its category's, else the business's) and not yet one and a half times that (then they are at
  -- risk). Not: a reseller, someone who stopped marketing messages or was switched off for them, someone with a booking coming, here now or
  -- here in the last 7 days, someone who had an offer this week. The key is the visit their rhythm counts from: handled, they do not come
  -- back until a new visit, however their usual time is worked out again. What they had at that visit says what to offer again.
  select jsonb_build_object('total', count(*), 'items', coalesce(jsonb_agg(jsonb_build_object(
           'key', x.key, 'contact_id', x.contact_id, 'name', x.name, 'phone', x.phone,
           'services', x.services, 'products', x.products, 'last_on', x.last_on, 'weeks', x.weeks, 'usual_days', x.usual_gap_days
         ) order by x.expected_back_at, x.contact_id) filter (where x.rank <= v_limit), '[]'::jsonb))
    into v_due
    from (
      select i.contact_id, i.expected_back_at, i.usual_gap_days, c.phone_e164 as phone,
             coalesce(nullif(btrim(c.full_name), ''), c.whatsapp_profile_name, c.phone_e164) as name,
             to_char((i.anchor_at at time zone v_tz)::date, 'YYYY-MM-DD') as last_on,
             floor(extract(epoch from now() - i.anchor_at) / 604800)::integer as weeks,
             it.services, it.products,
             i.contact_id::text || ':' || to_char((i.anchor_at at time zone v_tz)::date, 'YYYYMMDD') as key,
             row_number() over (order by i.expected_back_at, i.contact_id) as rank
        from public.customer_insights i
        join public.contacts c on c.business_id = i.business_id and c.id = i.contact_id
       cross join lateral (
         select left(string_agg(distinct vi.item_name, ', ') filter (where vi.item_type = 'service'), 120) as services,
                left(string_agg(distinct vi.item_name, ', ') filter (where vi.item_type = 'product'), 120) as products
           from public.visits v
           join public.visit_items vi on vi.business_id = v.business_id and vi.visit_id = v.id
          where v.business_id = i.business_id and v.contact_id = i.contact_id and v.status = 'completed' and v.completed_at = i.anchor_at
       ) it
       where i.business_id = v_business
         and private.due_now(i)
         and (c.last_visit_at is null or c.last_visit_at <= now() - interval '7 days')
         and c.phone_e164 is not null
         and not c.is_reseller
         and c.marketing_stopped_at is null
         and not (not c.marketing_opt_in and c.marketing_opt_in_changed_at is not null)
         and not exists (select 1 from public.appointments a where a.business_id = v_business and a.contact_id = c.id
                          and (a.status in ('checked_in', 'in_progress') or (a.status in ('pending', 'confirmed') and a.start_time > now())))
         and not exists (select 1 from public.visits w where w.business_id = v_business and w.contact_id = c.id and w.status in ('checked_in', 'in_progress'))
         and not exists (
           select 1 from public.send_list_done d
            where d.business_id = v_business and d.kind = 'due'
              and d.subject_key = i.contact_id::text || ':' || to_char((i.anchor_at at time zone v_tz)::date, 'YYYYMMDD')
         )
         and not private.offer_recently(v_business, c.id)
    ) x;

  return jsonb_build_object('confirmation', v_confirm, 'reminder', v_remind, 'thanks', v_thanks, 'birthday', v_birth, 'pickup', v_pickup, 'owes', v_owes, 'due', v_due);
end;
$$;

-- As in 20261220100000_due_again_and_offer_limit.sql, and the visit the owner says a customer with no visit recorded made counts.
create or replace function public.winback_candidates(p_limit integer default 8)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_business uuid := private.current_business_id();
begin
  if v_business is null or not (v_business = any (private.business_ids())) then
    raise exception 'No business' using errcode = 'insufficient_privilege';
  end if;
  return (
    select jsonb_build_object(
             'total', count(*),
             'people', coalesce(jsonb_agg(jsonb_build_object(
                         'contact_id', x.id, 'name', x.name, 'phone', x.phone_e164, 'last_visit_at', x.last_visit_at, 'visits', x.total_visits_count
                       ) order by x.total_visits_count desc, x.last_visit_at desc, x.id) filter (where x.rank <= greatest(1, least(coalesce(p_limit, 8), 50))), '[]'::jsonb)
           )
      from (
        select c.id, c.phone_e164, greatest(c.last_visit_at, c.earlier_visit_on::timestamptz) as last_visit_at, c.total_visits_count,
               coalesce(nullif(btrim(c.full_name), ''), c.whatsapp_profile_name, c.phone_e164) as name,
               row_number() over (order by c.total_visits_count desc, greatest(c.last_visit_at, c.earlier_visit_on::timestamptz) desc, c.id) as rank
          from public.contacts c
         where c.business_id = v_business
           -- They came (a recorded visit, or one the owner said), the latest two months ago or more.
           and (c.total_visits_count >= 1 or c.earlier_visit_on is not null)
           and greatest(c.last_visit_at, c.earlier_visit_on::timestamptz) <= now() - interval '60 days'
           and c.phone_e164 is not null
           and not c.is_reseller
           and c.marketing_stopped_at is null
           and not (not c.marketing_opt_in and c.marketing_opt_in_changed_at is not null)
           and not exists (select 1 from public.winback_nudges n where n.contact_id = c.id and n.nudged_at > now() - interval '30 days')
           and not private.offer_recently(v_business, c.id)
           and not exists (select 1 from public.customer_insights i where i.business_id = v_business and i.contact_id = c.id and private.due_now(i))
           and not exists (select 1 from public.send_list_done d where d.business_id = v_business and d.contact_id = c.id and d.kind = 'due'
                            and d.done_at > now() - interval '30 days')
           and not exists (select 1 from public.appointments a where a.contact_id = c.id
                            and (a.status in ('checked_in', 'in_progress') or (a.status in ('pending', 'confirmed') and a.start_time > now())))
           and not exists (select 1 from public.visits v where v.contact_id = c.id and v.status in ('checked_in', 'in_progress'))
           and not exists (select 1 from public.messages m join public.conversations cv on cv.id = m.conversation_id
                            where cv.contact_id = c.id and m.direction = 'outbound' and m.message_at > now() - interval '30 days')
      ) x
  );
end;
$$;

-- As in 20261202115525_settings_and_contacts_tools.sql, with the last visit (last_visit_on, YYYY-MM-DD; a day still to come, or before
-- 2000, is ignored);
-- for an existing customer, the later of the two is kept.
create or replace function public.import_contacts(p_rows jsonb, p_update_existing boolean default false)
returns table (inserted integer, updated integer, skipped integer)
language plpgsql
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_total     integer := jsonb_array_length(p_rows);
  v_inserted  integer := 0;
  v_updated   integer := 0;
begin
  if p_update_existing then
    update public.contacts c
       set full_name          = coalesce(r.full_name, c.full_name),
           email              = coalesce(r.email, c.email),
           birth_date         = coalesce(r.birth_date, c.birth_date),
           special_date       = coalesce(r.special_date, c.special_date),
           special_date_label = coalesce(r.special_date_label, c.special_date_label),
           notes              = coalesce(r.notes, c.notes),
           tags               = c.tags || coalesce(r.tags, '{}'::text[]),
           marketing_opt_in   = coalesce(r.marketing_opt_in, c.marketing_opt_in),
           -- (the later of the two: the last visit known)
           earlier_visit_on   = greatest(case when r.last_visit_on between date '2000-01-01' and current_date then r.last_visit_on end, c.earlier_visit_on)
      from jsonb_to_recordset(p_rows) as r(
             full_name text, phone_e164 text, email text, birth_date date, special_date date,
             special_date_label text, tags text[], notes text, marketing_opt_in boolean, last_visit_on date)
     where c.business_id = private.current_business_id()
       and c.phone_e164 = r.phone_e164;
    get diagnostics v_updated = row_count;
  end if;

  insert into public.contacts (
    full_name, phone_e164, email, birth_date, special_date, special_date_label, tags, notes, marketing_opt_in, earlier_visit_on
  )
  select r.full_name, r.phone_e164, r.email, r.birth_date, r.special_date, r.special_date_label,
         coalesce(r.tags, '{}'::text[]), r.notes, coalesce(r.marketing_opt_in, false),
         case when r.last_visit_on between date '2000-01-01' and current_date then r.last_visit_on end
    from jsonb_to_recordset(p_rows) as r(
           full_name text, phone_e164 text, email text, birth_date date, special_date date,
           special_date_label text, tags text[], notes text, marketing_opt_in boolean, last_visit_on date)
  on conflict on constraint contacts_phone_e164_key do nothing;
  get diagnostics v_inserted = row_count;

  return query select v_inserted, v_updated, v_total - v_inserted - v_updated;
end;
$$;

-- As in 20261209220100_customer_intelligence.sql, and a customer whose only visit is the one the owner said keeps their insight (the
-- full refresh no longer takes it away).
create or replace function private.refresh_business_insights(p_business_id uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_gap    numeric;
  v_count  integer;
begin
  -- The business's usual gap: the middle of its customers' own rhythms, once 5 have one.
  select percentile_cont(0.5) within group (order by f.usual_gap_days)
    into v_gap
    from private.customer_insight_facts(p_business_id, null, null) f
   where f.gaps_seen >= 2
  having count(*) >= 5;

  with f as (
    select * from private.customer_insight_facts(p_business_id, null, v_gap)
  ),
  spenders as (
    select f.contact_id, round(100 * cume_dist() over (order by f.spend_12m))::smallint as score
      from f
     where f.spend_12m > 0
  ),
  cuts as (
    select percentile_cont(0.3) within group (order by f.spend_12m) as p30,
           percentile_cont(0.5) within group (order by f.spend_12m) as p50,
           percentile_cont(0.7) within group (order by f.spend_12m) as p70,
           percentile_cont(0.9) within group (order by f.spend_12m) as p90
      from f
     where f.spend_12m > 0
  ),
  saved as (
    insert into public.customer_insights as ci (
      contact_id, business_id, visits_12m, spend_12m, first_visit_at, anchor_at, usual_gap_days, gap_basis, gaps_seen,
      next_booking_at, expected_back_at, risk_level, risk_score, value_score, value_tier, refreshed_at
    )
    select f.contact_id, p_business_id, f.visits_12m, f.spend_12m, f.first_visit_at, f.anchor_at, f.usual_gap_days, f.gap_basis,
           f.gaps_seen, f.next_booking_at, f.expected_back_at, f.risk_level, f.risk_score,
           s.score, private.value_tier(f.spend_12m, c.p30, c.p50, c.p70, c.p90), now()
      from f
      left join spenders s on s.contact_id = f.contact_id
     cross join cuts c
    on conflict (contact_id) do update
       set visits_12m = excluded.visits_12m, spend_12m = excluded.spend_12m, first_visit_at = excluded.first_visit_at,
           anchor_at = excluded.anchor_at, usual_gap_days = excluded.usual_gap_days, gap_basis = excluded.gap_basis,
           gaps_seen = excluded.gaps_seen, next_booking_at = excluded.next_booking_at,
           expected_back_at = excluded.expected_back_at, risk_level = excluded.risk_level, risk_score = excluded.risk_score,
           value_score = excluded.value_score, value_tier = excluded.value_tier, refreshed_at = excluded.refreshed_at
    returning 1
  )
  insert into private.insight_stats as st (business_id, usual_gap_days, spend_p30, spend_p50, spend_p70, spend_p90, customers, refreshed_at)
  select p_business_id, v_gap, c.p30, c.p50, c.p70, c.p90, (select count(*) from saved)::integer, now()
    from cuts c
  on conflict (business_id) do update
     set usual_gap_days = excluded.usual_gap_days, spend_p30 = excluded.spend_p30, spend_p50 = excluded.spend_p50,
         spend_p70 = excluded.spend_p70, spend_p90 = excluded.spend_p90, customers = excluded.customers,
         refreshed_at = excluded.refreshed_at;

  select st.customers into v_count from private.insight_stats st where st.business_id = p_business_id;

  -- No honored visit any more (cancelled or deleted), and no visit the owner says they made: no insight.
  delete from public.customer_insights ci
   where ci.business_id = p_business_id
     and not exists (
       select 1 from public.visits v
        where v.contact_id = ci.contact_id and v.status = 'completed' and v.completed_at is not null
     )
     and not exists (
       select 1 from public.contacts ct
        where ct.id = ci.contact_id and ct.earlier_visit_on <= current_date
     );
  return coalesce(v_count, 0);
end;
$$;

-- As in 20261211120000_community_updates.sql: someone the owner says came before the app is neither new nor never seen.
create or replace function private.builtin_groups(p_contact public.contacts, p_insight public.customer_insights)
returns text[]
language sql
stable
security definer
set search_path = ''
as $$
  select array_remove(array[
    case when p_insight.value_tier = 'vip' then 'vip' end,
    case when p_insight.visits_12m >= 3 and p_insight.risk_level in ('booked', 'on_track', 'due') then 'regular' end,
    -- (not someone the owner says came before the app: they are no newcomer)
    case when p_insight.first_visit_at > now() - interval '30 days' and p_contact.earlier_visit_on is null then 'new' end,
    case when p_insight.risk_level = 'due' then 'due' end,
    case when p_insight.risk_level = 'at_risk' then 'at_risk' end,
    case when p_insight.risk_level = 'lost' then 'lost' end,
    case when p_contact.total_visits_count = 0 and p_contact.earlier_visit_on is null then 'never' end,
    case when exists (
      select 1 from public.community_members m
       where m.business_id = p_contact.business_id and m.contact_id = p_contact.id and m.status = 'member'
    ) then 'community' end
  ], null);
$$;

-- As in 20261209220100_customer_intelligence.sql: "visited between" counts the visit the owner said, when it is the latest.
create or replace function private.in_smart_group(
  p_contact  public.contacts,
  p_insight  public.customer_insights,
  p_group    text,
  p_rules    jsonb,
  p_bought   boolean default false
)
returns boolean
language plpgsql
stable
set search_path = ''
as $$
declare
  v_days  integer;
  -- Their last visit: the latest recorded, or the one the owner said they made.
  v_last  timestamptz := greatest(p_contact.last_visit_at, p_contact.earlier_visit_on::timestamptz);
begin
  if p_group is distinct from 'custom' then
    return coalesce(p_group = any (private.builtin_groups(p_contact, p_insight)), false);
  end if;
  -- The rules were checked when the group was saved (smart_groups_rules_valid).
  if p_rules is null then
    return false;
  end if;

  if p_rules ? 'visited_min_days' or p_rules ? 'visited_max_days' then
    if v_last is null then
      return false;
    end if;
    v_days := floor(extract(epoch from now() - v_last) / 86400);
    if v_days < coalesce((p_rules ->> 'visited_min_days')::integer, 0)
       or v_days > coalesce((p_rules ->> 'visited_max_days')::integer, 2147483647) then
      return false;
    end if;
  end if;
  if p_rules ? 'min_visits' and p_contact.total_visits_count < (p_rules ->> 'min_visits')::integer then
    return false;
  end if;
  if p_rules ? 'min_spend_12m' and coalesce(p_insight.spend_12m, 0) < (p_rules ->> 'min_spend_12m')::bigint then
    return false;
  end if;
  if p_rules ? 'value_tiers' and not coalesce(p_insight.value_tier = any (private.rule_texts(p_rules, 'value_tiers')), false) then
    return false;
  end if;
  if p_rules ? 'risk_levels' and not coalesce(p_insight.risk_level = any (private.rule_texts(p_rules, 'risk_levels')), false) then
    return false;
  end if;
  if p_rules ? 'tags' and not coalesce(p_contact.tags && private.rule_texts(p_rules, 'tags'), false) then
    return false;
  end if;
  if p_rules ? 'sources' and not coalesce(p_contact.acquisition_source = any (private.rule_texts(p_rules, 'sources')), false) then
    return false;
  end if;
  if (p_rules ? 'bought_category_ids' or p_rules ? 'bought_item_ids') and not coalesce(p_bought, false) then
    return false;
  end if;
  return true;
end;
$$;
