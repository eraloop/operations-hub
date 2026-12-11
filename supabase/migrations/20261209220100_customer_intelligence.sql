-- =============================================================================
-- Customer intelligence (step 8c of the AI engine)
--
--   1. customer_insights: per customer with an honored visit, computed from the
--      visits and bookings (no AI, no cost): spending and visits in the last 12
--      months, the usual time between visits, when they are expected back, a
--      value by spending (VIP / high / medium / low) and a risk of leaving
--      (booked, on track, due back, about to leave, lost). Worked out again for
--      a customer when their visits or bookings change, and for a whole business
--      every night after its local midnight (time passes, old visits leave the
--      12 months).
--   2. smart_groups: groups of customers by rules (last visit, what they bought
--      and when, visits, spending, value, risk, tags, how they found the
--      business), next to built-in ones (VIP, regulars, new, due back, about to
--      leave, lost, never visited).
--   3. Campaigns can go to a smart group (and tags), checked when they start.
--   4. A "smart group" automation: every day at a set time, a template to the
--      customers of a group, at most once per customer per chosen number of
--      days (or once only). Each message is a campaign message of the plan,
--      like the win-back.
-- =============================================================================


-- =============================================================================
-- 1. Customer insights
-- =============================================================================

create table public.customer_insights (
  contact_id        uuid primary key,
  business_id       uuid not null references public.businesses (id) on delete cascade,
  visits_12m        integer not null,
  spend_12m         bigint not null,
  first_visit_at    timestamptz not null,
  -- The visit the rhythm counts from: the latest service visit, or the latest
  -- visit of a customer who only ever bought products.
  anchor_at         timestamptz not null,
  -- Days between two visits as this customer usually comes back, and where that comes from.
  usual_gap_days    integer not null,
  gap_basis         text not null,
  -- How many of their own gaps between visits were seen (up to the latest 10).
  gaps_seen         integer not null,
  -- An upcoming booking, or the visit they are in now.
  next_booking_at   timestamptz,
  expected_back_at  timestamptz not null,
  risk_level        text not null,
  risk_score        smallint not null,
  -- Among the business's customers with spending in the last 12 months (null: no spending recorded).
  value_score       smallint,
  value_tier        text,
  refreshed_at      timestamptz not null default now(),

  constraint customer_insights_contact_fkey foreign key (business_id, contact_id)
    references public.contacts (business_id, id) on delete cascade,
  constraint customer_insights_counts_valid check (visits_12m >= 0 and spend_12m >= 0 and gaps_seen >= 0),
  constraint customer_insights_gap_valid check (usual_gap_days between 7 and 365),
  constraint customer_insights_gap_basis_valid check (gap_basis in ('personal', 'catalog', 'category', 'business', 'default')),
  constraint customer_insights_risk_valid check (
    risk_level in ('booked', 'on_track', 'due', 'at_risk', 'lost') and risk_score between 0 and 100
  ),
  constraint customer_insights_value_valid check (
    (value_score is null and value_tier is null)
    or (value_score between 0 and 100 and value_tier in ('vip', 'high', 'medium', 'low'))
  )
);

create index customer_insights_business_risk_idx on public.customer_insights (business_id, risk_level);
create index customer_insights_business_value_idx on public.customer_insights (business_id, value_tier)
  where value_tier is not null;
create index customer_insights_business_spend_idx on public.customer_insights (business_id, spend_12m)
  where spend_12m > 0;

comment on table public.customer_insights is
  'Per customer with an honored visit: value and risk of leaving, computed from visits and bookings (on changes and nightly). Read-only for members.';
comment on column public.customer_insights.value_score is
  'Share (0-100) of the business''s customers with spending in the last 12 months who spent no more; null without spending.';
comment on column public.customer_insights.value_tier is
  'By spending in the last 12 months: vip from the 90th percentile and above the middle customer, high from the 70th, medium from the 30th, low below; null without spending.';
comment on column public.customer_insights.risk_level is
  'booked: a visit is coming or under way; on_track: within the usual gap; due: past it; at_risk: past 1.5 gaps; lost: past 3 gaps or 2 years.';

alter table public.customer_insights enable row level security;
create policy "Members read their customers' insights"
  on public.customer_insights for select to authenticated
  using (business_id = any ((select private.business_ids())::uuid[]));

revoke all on table public.customer_insights from public, anon, authenticated;
grant select on table public.customer_insights to authenticated;
grant all on table public.customer_insights to service_role;

-- Per business, from its last full refresh: its customers' usual rhythm and the
-- spending that makes a value tier (one customer's refresh uses them as they are).
create table private.insight_stats (
  business_id     uuid primary key references public.businesses (id) on delete cascade,
  -- The middle of the customers' own rhythms (null: fewer than 5 customers have one).
  usual_gap_days  numeric,
  spend_p30       double precision,
  spend_p50       double precision,
  spend_p70       double precision,
  spend_p90       double precision,
  customers       integer not null default 0,
  refreshed_at    timestamptz not null
);

comment on table private.insight_stats is
  'Customer insights per business: when last refreshed in full, the usual rhythm and the spending percentiles of the value tiers.';

revoke all on table private.insight_stats from public, anon, authenticated, service_role;


-- -----------------------------------------------------------------------------
-- 1.1 What the visits say about each customer (all but the value)
-- -----------------------------------------------------------------------------

-- p_contact_id null: every customer of the business. p_business_gap: the
-- business's usual gap (null while too few customers have their own). One text
-- for both, planned for the values given each time, so the one-customer case
-- uses that customer's indexes.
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
             coalesce(sum(v.amount) filter (where v.completed_at > now() - interval '365 days'), 0)::bigint as spend_12m,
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

-- The value tier of what a customer spent in the last 12 months, by the
-- business's spending percentiles. VIP: the top 10%, and above the middle
-- customer (when most spent the same, nobody stands out). Nothing spent: none.
create or replace function private.value_tier(
  p_spend bigint, p_p30 double precision, p_p50 double precision, p_p70 double precision, p_p90 double precision
)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when p_spend is null or p_spend <= 0 or p_p50 is null then null
    when p_spend >= p_p90 and p_spend > p_p50 then 'vip'
    when p_spend >= p_p70 and p_spend > p_p50 then 'high'
    when p_spend >= p_p30 then 'medium'
    else 'low'
  end;
$$;


-- -----------------------------------------------------------------------------
-- 1.2 Refreshing: a whole business (nightly), one customer (on every change)
-- -----------------------------------------------------------------------------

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

  -- No honored visit any more (cancelled or deleted): no insight.
  delete from public.customer_insights ci
   where ci.business_id = p_business_id
     and not exists (
       select 1 from public.visits v
        where v.contact_id = ci.contact_id and v.status = 'completed' and v.completed_at is not null
     );
  return coalesce(v_count, 0);
end;
$$;

-- One customer, right after their visits or bookings changed: the business's
-- rhythm and spending percentiles as last refreshed in full.
create or replace function private.refresh_contact_insight(p_contact_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_business  uuid;
  v_stats     private.insight_stats;
  v_fact      record;
  v_n         integer;
  v_le        integer;
  v_score     smallint;
begin
  if p_contact_id is null then
    return;
  end if;
  -- A business in use only: not one suspended, nor one being deleted (its rows go in bulk).
  select ct.business_id into v_business
    from public.contacts ct
    join public.businesses b on b.id = ct.business_id
   where ct.id = p_contact_id
     and b.status = 'active';
  if not found then
    return;
  end if;

  select * into v_stats from private.insight_stats st where st.business_id = v_business;
  select * into v_fact from private.customer_insight_facts(v_business, p_contact_id, v_stats.usual_gap_days);
  if not found then
    delete from public.customer_insights ci where ci.contact_id = p_contact_id;
    return;
  end if;

  if v_fact.spend_12m > 0 then
    select count(*) + 1, count(*) filter (where ci.spend_12m <= v_fact.spend_12m) + 1
      into v_n, v_le
      from public.customer_insights ci
     where ci.business_id = v_business
       and ci.spend_12m > 0
       and ci.contact_id <> p_contact_id;
    v_score := round(100.0 * v_le / v_n);
  end if;

  insert into public.customer_insights as ci (
    contact_id, business_id, visits_12m, spend_12m, first_visit_at, anchor_at, usual_gap_days, gap_basis, gaps_seen,
    next_booking_at, expected_back_at, risk_level, risk_score, value_score, value_tier, refreshed_at
  )
  values (
    p_contact_id, v_business, v_fact.visits_12m, v_fact.spend_12m, v_fact.first_visit_at, v_fact.anchor_at,
    v_fact.usual_gap_days, v_fact.gap_basis, v_fact.gaps_seen, v_fact.next_booking_at, v_fact.expected_back_at,
    v_fact.risk_level, v_fact.risk_score, v_score,
    private.value_tier(v_fact.spend_12m, v_stats.spend_p30, v_stats.spend_p50, v_stats.spend_p70, v_stats.spend_p90), now()
  )
  on conflict (contact_id) do update
     set visits_12m = excluded.visits_12m, spend_12m = excluded.spend_12m, first_visit_at = excluded.first_visit_at,
         anchor_at = excluded.anchor_at, usual_gap_days = excluded.usual_gap_days, gap_basis = excluded.gap_basis,
         gaps_seen = excluded.gaps_seen, next_booking_at = excluded.next_booking_at,
         expected_back_at = excluded.expected_back_at, risk_level = excluded.risk_level, risk_score = excluded.risk_score,
         value_score = excluded.value_score, value_tier = excluded.value_tier, refreshed_at = excluded.refreshed_at;
end;
$$;

-- Every 5 minutes: the businesses not refreshed in full since their local
-- midnight, the least recent first, for about p_budget (at least one). Each
-- run is its own transaction, so a business's rows are held only briefly, at
-- night where it is. One that fails is left for the next night.
create or replace function private.refresh_due_insights(p_budget interval default interval '5 seconds')
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_started   timestamptz := clock_timestamp();
  v_business  uuid;
  v_done      integer := 0;
begin
  for v_business in
    select b.id
      from public.businesses b
      join public.business_settings s on s.business_id = b.id
      left join private.insight_stats st on st.business_id = b.id
     where b.status = 'active'
       and (st.refreshed_at is null
            or st.refreshed_at < (date_trunc('day', now() at time zone s.timezone) at time zone s.timezone))
     order by st.refreshed_at nulls first, b.id
  loop
    exit when v_done > 0 and clock_timestamp() - v_started > p_budget;
    begin
      perform private.refresh_business_insights(v_business);
    exception when others then
      raise warning 'customer insights of business % could not be refreshed: %', v_business, sqlerrm;
      insert into private.insight_stats (business_id, refreshed_at) values (v_business, now())
      on conflict (business_id) do update set refreshed_at = excluded.refreshed_at;
    end;
    v_done := v_done + 1;
  end loop;
  return v_done;
end;
$$;


-- -----------------------------------------------------------------------------
-- 1.3 After each statement that changes visits, their items or bookings: each
--     customer concerned, once
-- -----------------------------------------------------------------------------

create or replace function private.on_visits_refresh_insights()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_contact uuid;
begin
  if tg_op = 'INSERT' then
    for v_contact in select distinct r.contact_id from new_rows r loop
      perform private.refresh_contact_insight(v_contact);
    end loop;
  elsif tg_op = 'DELETE' then
    for v_contact in select distinct r.contact_id from old_rows r loop
      perform private.refresh_contact_insight(v_contact);
    end loop;
  else
    for v_contact in
      select n.contact_id
        from new_rows n
        join old_rows o on o.id = n.id
       where (n.status, n.completed_at, n.checked_in_at, n.amount_paid, n.discount_amount, n.contact_id)
             is distinct from (o.status, o.completed_at, o.checked_in_at, o.amount_paid, o.discount_amount, o.contact_id)
      union
      select o.contact_id
        from new_rows n
        join old_rows o on o.id = n.id
       where n.contact_id is distinct from o.contact_id
    loop
      perform private.refresh_contact_insight(v_contact);
    end loop;
  end if;
  return null;
end;
$$;

create trigger refresh_customer_insights_insert after insert on public.visits
  referencing new table as new_rows for each statement execute function private.on_visits_refresh_insights();
create trigger refresh_customer_insights_update after update on public.visits
  referencing old table as old_rows new table as new_rows for each statement execute function private.on_visits_refresh_insights();
create trigger refresh_customer_insights_delete after delete on public.visits
  referencing old table as old_rows for each statement execute function private.on_visits_refresh_insights();

create or replace function private.on_visit_items_refresh_insights()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_contact uuid;
begin
  -- Only an honored visit's items count (a visit being filled in is refreshed when it completes).
  if tg_op = 'DELETE' then
    for v_contact in
      select distinct v.contact_id from public.visits v where v.id in (select r.visit_id from old_rows r) and v.status = 'completed'
    loop
      perform private.refresh_contact_insight(v_contact);
    end loop;
  else
    for v_contact in
      select distinct v.contact_id from public.visits v where v.id in (select r.visit_id from new_rows r) and v.status = 'completed'
    loop
      perform private.refresh_contact_insight(v_contact);
    end loop;
  end if;
  return null;
end;
$$;

create trigger refresh_customer_insights_insert after insert on public.visit_items
  referencing new table as new_rows for each statement execute function private.on_visit_items_refresh_insights();
create trigger refresh_customer_insights_update after update on public.visit_items
  referencing new table as new_rows for each statement execute function private.on_visit_items_refresh_insights();
create trigger refresh_customer_insights_delete after delete on public.visit_items
  referencing old table as old_rows for each statement execute function private.on_visit_items_refresh_insights();

create or replace function private.on_appointments_refresh_insights()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_contact uuid;
begin
  if tg_op = 'INSERT' then
    for v_contact in select distinct r.contact_id from new_rows r loop
      perform private.refresh_contact_insight(v_contact);
    end loop;
  elsif tg_op = 'DELETE' then
    for v_contact in select distinct r.contact_id from old_rows r loop
      perform private.refresh_contact_insight(v_contact);
    end loop;
  else
    for v_contact in
      select n.contact_id
        from new_rows n
        join old_rows o on o.id = n.id
       where (n.status, n.start_time, n.contact_id) is distinct from (o.status, o.start_time, o.contact_id)
      union
      select o.contact_id
        from new_rows n
        join old_rows o on o.id = n.id
       where n.contact_id is distinct from o.contact_id
    loop
      perform private.refresh_contact_insight(v_contact);
    end loop;
  end if;
  return null;
end;
$$;

create trigger refresh_customer_insights_insert after insert on public.appointments
  referencing new table as new_rows for each statement execute function private.on_appointments_refresh_insights();
create trigger refresh_customer_insights_update after update on public.appointments
  referencing old table as old_rows new table as new_rows for each statement execute function private.on_appointments_refresh_insights();
create trigger refresh_customer_insights_delete after delete on public.appointments
  referencing old table as old_rows for each statement execute function private.on_appointments_refresh_insights();


-- =============================================================================
-- 2. Smart groups
-- =============================================================================

create or replace function private.is_group_key(p_key text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select p_key in ('vip', 'regular', 'new', 'due', 'at_risk', 'lost', 'never');
$$;

-- A whole number written as one (10, not 10.0) within bounds, or absent.
create or replace function private.is_rule_number(p_rules jsonb, p_key text, p_min numeric, p_max numeric)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select not (p_rules ? p_key)
      or (jsonb_typeof(p_rules -> p_key) = 'number'
          and (p_rules ->> p_key) ~ '^[0-9]{1,12}$'
          and (p_rules ->> p_key)::numeric between p_min and p_max);
$$;

-- A list of 1 to 50 different strings (each one of p_allowed, or a uuid, or up to 50 characters), or absent.
create or replace function private.is_rule_list(p_rules jsonb, p_key text, p_kind text, p_allowed text[] default null)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select not (p_rules ? p_key)
      or (jsonb_typeof(p_rules -> p_key) = 'array'
          and jsonb_array_length(p_rules -> p_key) between 1 and 50
          and not exists (
            select 1 from jsonb_array_elements(p_rules -> p_key) e
             where jsonb_typeof(e) <> 'string'
                or case p_kind
                     when 'uuid' then (e #>> '{}') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                     when 'choice' then not ((e #>> '{}') = any (p_allowed))
                     else btrim(e #>> '{}') = '' or char_length(e #>> '{}') > 50
                   end
          )
          and (select count(distinct e) from jsonb_array_elements(p_rules -> p_key) e) = jsonb_array_length(p_rules -> p_key));
$$;

create or replace function private.is_smart_group_rules(p_rules jsonb)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select jsonb_typeof(p_rules) = 'object'
     and p_rules <> '{}'::jsonb
     and not exists (
       select 1 from jsonb_object_keys(p_rules) k
        where k not in ('visited_min_days', 'visited_max_days', 'min_visits', 'min_spend_12m',
                        'bought_category_ids', 'bought_item_ids', 'bought_min_days', 'bought_max_days',
                        'value_tiers', 'risk_levels', 'tags', 'sources')
     )
     and private.is_rule_number(p_rules, 'visited_min_days', 0, 3650)
     and private.is_rule_number(p_rules, 'visited_max_days', 0, 3650)
     and private.is_rule_number(p_rules, 'min_visits', 1, 1000)
     and private.is_rule_number(p_rules, 'min_spend_12m', 1, 100000000000)
     and private.is_rule_number(p_rules, 'bought_min_days', 0, 3650)
     and private.is_rule_number(p_rules, 'bought_max_days', 0, 3650)
     and private.is_rule_list(p_rules, 'bought_category_ids', 'uuid')
     and private.is_rule_list(p_rules, 'bought_item_ids', 'uuid')
     and private.is_rule_list(p_rules, 'value_tiers', 'choice', array['vip', 'high', 'medium', 'low'])
     and private.is_rule_list(p_rules, 'risk_levels', 'choice', array['booked', 'on_track', 'due', 'at_risk', 'lost'])
     and private.is_rule_list(p_rules, 'tags', 'text')
     and private.is_rule_list(p_rules, 'sources', 'text')
     and coalesce((p_rules ->> 'visited_min_days')::numeric <= (p_rules ->> 'visited_max_days')::numeric, true)
     and coalesce((p_rules ->> 'bought_min_days')::numeric <= (p_rules ->> 'bought_max_days')::numeric, true)
     -- A time window for a purchase needs what was bought.
     and (not (p_rules ? 'bought_min_days' or p_rules ? 'bought_max_days')
          or p_rules ? 'bought_category_ids' or p_rules ? 'bought_item_ids');
$$;

create table public.smart_groups (
  id           uuid primary key default gen_random_uuid(),
  business_id  uuid not null default private.current_business_id() references public.businesses (id) on delete cascade,
  name         text not null,
  rules        jsonb not null,
  -- Deleted from the app: kept for the campaigns and automations that used it.
  archived_at  timestamptz,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),

  constraint smart_groups_business_id_id_key unique (business_id, id),
  constraint smart_groups_name_valid check (btrim(name) <> '' and char_length(btrim(name)) <= 60),
  constraint smart_groups_rules_valid check (private.is_smart_group_rules(rules))
);

create unique index smart_groups_name_key on public.smart_groups (business_id, lower(btrim(name))) where archived_at is null;
create trigger set_updated_at before update on public.smart_groups for each row execute function private.set_updated_at();
create trigger keep_business before update of business_id on public.smart_groups
  for each row when (new.business_id is distinct from old.business_id) execute function private.keep_business();

comment on table public.smart_groups is
  'Customer groups by rules (all must hold), evaluated whenever they are used; built-in groups are not stored. Deleting archives.';

-- What customers spent is the owners' to see: only an owner sets or changes a spending rule.
create or replace function private.smart_groups_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user <> 'authenticated' or not (new.rules ? 'min_spend_12m') then
    return new;
  end if;
  if tg_op = 'UPDATE' then
    if new.rules -> 'min_spend_12m' is not distinct from old.rules -> 'min_spend_12m' then
      return new; -- the rule as an owner set it (a staff member may rename the group)
    end if;
  end if;
  if not (new.business_id = any (private.owned_business_ids())) then
    raise exception 'Only an owner can group customers by what they spent' using errcode = 'insufficient_privilege';
  end if;
  return new;
end;
$$;

create trigger smart_groups_guard
  before insert or update of rules on public.smart_groups
  for each row execute function private.smart_groups_guard();

alter table public.smart_groups enable row level security;
create policy "Members manage smart groups"
  on public.smart_groups for all to authenticated
  using (business_id = any ((select private.business_ids())::uuid[]))
  with check (business_id = any ((select private.business_ids())::uuid[]));

revoke all on table public.smart_groups from public, anon, authenticated;
grant select, insert (name, rules), update (name, rules, archived_at) on table public.smart_groups to authenticated;
grant all on table public.smart_groups to service_role;

alter table public.smart_groups alter column name set statistics 0;


-- -----------------------------------------------------------------------------
-- 2.1 Who is in a group
-- -----------------------------------------------------------------------------

create or replace function private.rule_texts(p_rules jsonb, p_key text)
returns text[]
language sql
immutable
set search_path = ''
as $$
  select coalesce(array(select jsonb_array_elements_text(p_rules -> p_key)), '{}'::text[]);
$$;

-- The built-in groups a customer is in (p_insight: their insight row, null
-- without an honored visit).
create or replace function private.builtin_groups(p_contact public.contacts, p_insight public.customer_insights)
returns text[]
language sql
stable
set search_path = ''
as $$
  select array_remove(array[
    case when p_insight.value_tier = 'vip' then 'vip' end,
    case when p_insight.visits_12m >= 3 and p_insight.risk_level in ('booked', 'on_track', 'due') then 'regular' end,
    case when p_insight.first_visit_at > now() - interval '30 days' then 'new' end,
    case when p_insight.risk_level = 'due' then 'due' end,
    case when p_insight.risk_level = 'at_risk' then 'at_risk' end,
    case when p_insight.risk_level = 'lost' then 'lost' end,
    case when p_contact.total_visits_count = 0 then 'never' end
  ], null);
$$;

-- The customers who bought what a group's rules name (within its days), all at
-- once: the business's (p_business_ids; members pass private.business_ids()),
-- or one of them (p_contact_id). Nothing when the rules name no purchase.
create or replace function private.group_buyers(p_business_ids uuid[], p_rules jsonb, p_contact_id uuid default null)
returns table (contact_id uuid)
language plpgsql
stable
set search_path = ''
as $fn$
begin
  if p_rules is null or not (p_rules ? 'bought_category_ids' or p_rules ? 'bought_item_ids') then
    return;
  end if;
  return query execute format($q$
    select distinct v.contact_id
      from public.visits v
      join public.visit_items vi on vi.visit_id = v.id
      left join public.catalog_items ci on ci.id = vi.catalog_item_id
     where v.business_id = any ($1)
       and v.status = 'completed'
       and v.completed_at is not null %s
       and (vi.catalog_item_id = any ($2) or coalesce(vi.category_id, ci.category_id) = any ($3))
       -- Whole days, as "between 330 and 365 days ago" reads.
       and ($4::integer is null or v.completed_at <= now() - make_interval(days => $4::integer))
       and ($5::integer is null or v.completed_at > now() - make_interval(days => $5::integer + 1))
  $q$, case when p_contact_id is null then 'and $6::uuid is null' else 'and v.contact_id = $6' end)
  using p_business_ids,
        private.rule_texts(p_rules, 'bought_item_ids')::uuid[],
        private.rule_texts(p_rules, 'bought_category_ids')::uuid[],
        (p_rules ->> 'bought_min_days')::integer,
        (p_rules ->> 'bought_max_days')::integer,
        p_contact_id;
end;
$fn$;

-- p_group: a built-in key, or 'custom' with p_rules. p_insight: the customer's
-- insight row (null without an honored visit). p_bought: whether they are among
-- the group's buyers (private.group_buyers), for rules that name a purchase.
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
begin
  if p_group is distinct from 'custom' then
    return coalesce(p_group = any (private.builtin_groups(p_contact, p_insight)), false);
  end if;
  -- The rules were checked when the group was saved (smart_groups_rules_valid).
  if p_rules is null then
    return false;
  end if;

  if p_rules ? 'visited_min_days' or p_rules ? 'visited_max_days' then
    if p_contact.last_visit_at is null then
      return false;
    end if;
    v_days := floor(extract(epoch from now() - p_contact.last_visit_at) / 86400);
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

-- The members' view: the current business's contacts in a group (built-in key,
-- or a custom group's id). PostgREST filters, sorts and pages the result.
create or replace function public.smart_group_contacts(p_group text default null, p_group_id uuid default null)
returns setof public.contacts
language sql
stable
set search_path = ''
as $$
  with g as (
    select case when p_group_id is not null then 'custom' else p_group end as key,
           (select s.rules from public.smart_groups s where s.id = p_group_id) as rules
  ),
  buyers as materialized (
    select b.contact_id from g, private.group_buyers(private.business_ids(), g.rules) b
  )
  select ct.*
    from g
   cross join public.contacts ct
    left join public.customer_insights ci on ci.contact_id = ct.id
    left join buyers b on b.contact_id = ct.id
   where private.in_smart_group(ct, ci, g.key, g.rules, b.contact_id is not null);
$$;

comment on function public.smart_group_contacts(text, uuid) is
  'Contacts page: the contacts in a built-in group (p_group) or a custom one (p_group_id). Row-Level Security keeps it to the current business.';

-- How many contacts each group has, and how many of them can get marketing messages.
create or replace function public.smart_group_counts()
returns table (group_key text, group_id uuid, contacts bigint, reachable bigint)
language sql
stable
set search_path = ''
as $$
  with base as materialized (
    select ct, ci, ct.marketing_opt_in and ct.marketing_stopped_at is null as reachable
      from public.contacts ct
      left join public.customer_insights ci on ci.contact_id = ct.id
  ),
  custom as (
    select g.id, g.rules from public.smart_groups g where g.archived_at is null
  ),
  buyers as materialized (
    select c.id as group_id, b.contact_id
      from custom c, private.group_buyers(private.business_ids(), c.rules) b
  )
  select k.key, null::uuid, count(*), count(*) filter (where base.reachable)
    from base
   cross join lateral unnest(private.builtin_groups(base.ct, base.ci)) as k(key)
   group by k.key
  union all
  select 'custom', c.id,
         count(*) filter (where m.yes),
         count(*) filter (where m.yes and m.reachable)
    from custom c
   cross join lateral (
     select private.in_smart_group(base.ct, base.ci, 'custom', c.rules, bu.contact_id is not null) as yes, base.reachable
       from base
       left join buyers bu on bu.group_id = c.id and bu.contact_id = (base.ct).id
   ) m
   group by c.id;
$$;

comment on function public.smart_group_counts() is
  'Smart groups page: members of each built-in and custom group of the current business, and how many have marketing consent.';

-- The groups one contact is in (its page).
create or replace function public.contact_smart_groups(p_contact_id uuid)
returns table (group_key text, group_id uuid)
language sql
stable
set search_path = ''
as $$
  with c as (
    select ct, ci
      from public.contacts ct
      left join public.customer_insights ci on ci.contact_id = ct.id
     where ct.id = p_contact_id
  )
  select k.key, null::uuid
    from c
   cross join lateral unnest(private.builtin_groups(c.ct, c.ci)) as k(key)
  union all
  select 'custom', g.id
    from c
   cross join public.smart_groups g
   where g.archived_at is null
     and private.in_smart_group(c.ct, c.ci, 'custom', g.rules,
           exists (select 1 from private.group_buyers(array[(c.ct).business_id], g.rules, (c.ct).id)));
$$;

comment on function public.contact_smart_groups(uuid) is
  'Contact page: the built-in and custom groups the contact is in (current business only, by Row-Level Security).';

-- Where the current business's customers came from (for a group's rules).
create or replace function public.contact_acquisition_sources()
returns table (source text)
language sql
stable
set search_path = ''
as $$
  select distinct c.acquisition_source
    from public.contacts c
   where c.acquisition_source is not null
   order by 1
   limit 200;
$$;

-- As in 20261202115525_settings_and_contacts_tools.sql, and the smart groups
-- that pick the tag follow it to its new name.
create or replace function public.rename_contact_tag(p_from text, p_to text)
returns integer
language plpgsql
set search_path = ''
as $$
declare
  v_to     text := btrim(coalesce(p_to, ''));
  v_count  integer;
begin
  if v_to = '' then
    raise exception 'the new tag name cannot be empty' using errcode = 'invalid_parameter_value';
  end if;
  update public.contacts c
     set tags = array_replace(c.tags, p_from, v_to)
   where c.business_id = private.current_business_id()
     and c.tags @> array[p_from];
  get diagnostics v_count = row_count;

  update public.smart_groups g
     set rules = jsonb_set(g.rules, '{tags}', (
           select jsonb_agg(distinct case when t.value = p_from then v_to else t.value end)
             from jsonb_array_elements_text(g.rules -> 'tags') as t(value)
         ))
   where g.business_id = private.current_business_id()
     and g.rules -> 'tags' ? p_from;
  return v_count;
end;
$$;


-- =============================================================================
-- 3. Campaigns to a smart group
-- =============================================================================

alter table public.campaigns
  add column target_group     text,
  add column target_group_id  uuid,
  add constraint campaigns_target_group_valid check (target_group is null or private.is_group_key(target_group)),
  add constraint campaigns_one_target_group check (target_group is null or target_group_id is null),
  add constraint campaigns_target_group_id_fkey foreign key (business_id, target_group_id)
    references public.smart_groups (business_id, id);

create index campaigns_target_group_id_idx on public.campaigns (target_group_id) where target_group_id is not null;

comment on column public.campaigns.target_group is
  'A built-in smart group the recipients must be in (with target_tags, if any). target_group_id: a custom one.';

grant insert (target_group, target_group_id), update (target_group, target_group_id) on table public.campaigns to authenticated;

-- As campaigns_guard does for the tags: the audience is fixed once sending starts.
create or replace function private.campaigns_group_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.status not in ('draft', 'scheduled')
     and (new.target_group, new.target_group_id) is distinct from (old.target_group, old.target_group_id) then
    raise exception 'This campaign has started: its template, values, audience and schedule can no longer change'
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

create trigger campaigns_group_guard
  before update of target_group, target_group_id on public.campaigns
  for each row execute function private.campaigns_group_guard();

-- The builder's count, now with the group.
drop function public.campaign_audience(text[]);

create function public.campaign_audience(p_target_tags text[] default '{}', p_group text default null, p_group_id uuid default null)
returns table (recipients bigint, excluded bigint)
language sql
stable
set search_path = ''
as $$
  with g as (
    select case when p_group_id is not null then 'custom' else p_group end as key,
           (select s.rules from public.smart_groups s where s.id = p_group_id) as rules
  ),
  buyers as materialized (
    select b.contact_id from g, private.group_buyers(private.business_ids(), g.rules) b
  )
  select count(*) filter (where ct.marketing_opt_in),
         count(*) filter (where not ct.marketing_opt_in)
    from g
   cross join public.contacts ct
    left join public.customer_insights ci on ci.contact_id = ct.id
    left join buyers b on b.contact_id = ct.id
   where (cardinality(coalesce(p_target_tags, '{}')) = 0 or ct.tags && p_target_tags)
     and (g.key is null or private.in_smart_group(ct, ci, g.key, g.rules, b.contact_id is not null));
$$;

comment on function public.campaign_audience(text[], text, uuid) is
  'Campaign builder: recipients (opted-in contacts in the group, with any of the tags) and contacts excluded for lack of marketing consent.';

-- start_campaign as in 20261204230000_plans_and_payments.sql, with the group.
create or replace function public.start_campaign(p_campaign_id uuid)
returns table (started boolean, recipients integer, error text)
language plpgsql
set search_path = ''
set statement_timeout = '25s' -- PostgREST applies it to the call
as $$
#variable_conflict use_column
declare
  v_campaign    record;
  v_template    record;
  v_count       integer;
  v_error       text;
  v_plan        public.plans;
  v_month       date;
  v_left        integer;
  v_extra       integer;
  v_from_plan   integer;
  v_from_packs  integer;
  v_group       text;
  v_rules       jsonb;
begin
  select c.id, c.business_id, c.template_id, c.target_tags, c.target_group, c.target_group_id into v_campaign
    from public.campaigns c
    join public.businesses b on b.id = c.business_id
   where c.id = p_campaign_id
     and c.status = 'scheduled'
     and c.scheduled_for <= now()
     and b.status = 'active'
     for update of c skip locked;
  if not found then
    return;
  end if;

  select t.name, t.status, t.category into v_template
    from public.whatsapp_templates t
   where t.id = v_campaign.template_id;

  v_error := case
    when v_template.status <> 'approved' then
      format('Template "%s" is not approved (status: %s)', v_template.name, v_template.status)
    when v_template.category = 'authentication' then
      format('Template "%s" is an authentication template; campaigns need a marketing or utility template', v_template.name)
  end;

  if v_error is not null then
    update public.campaigns c set status = 'failed', last_error = v_error where c.id = v_campaign.id;
    return query select false, 0, v_error;
    return;
  end if;

  -- The smart group, as it is now (a custom one even if deleted since: its rules are kept).
  if v_campaign.target_group_id is not null then
    v_group := 'custom';
    select g.rules into v_rules
      from public.smart_groups g
     where g.id = v_campaign.target_group_id and g.business_id = v_campaign.business_id;
  else
    v_group := v_campaign.target_group;
  end if;

  -- One campaign of a business at a time past this point: the month's messages are counted once.
  select bp.extra_messages into v_extra from public.business_plans bp where bp.business_id = v_campaign.business_id for update;
  v_extra := coalesce(v_extra, 0);
  v_plan := private.plan_in_effect(v_campaign.business_id);
  v_month := private.business_month(v_campaign.business_id, now());

  if v_plan.campaign_messages is not null then
    select count(*) into v_count
      from public.contacts ct
      left join public.customer_insights ci on ci.contact_id = ct.id
      left join private.group_buyers(array[v_campaign.business_id], v_rules) b on b.contact_id = ct.id
     where ct.business_id = v_campaign.business_id
       and ct.marketing_opt_in
       and (cardinality(v_campaign.target_tags) = 0 or ct.tags && v_campaign.target_tags)
       and (v_group is null or private.in_smart_group(ct, ci, v_group, v_rules, b.contact_id is not null));
    v_left := greatest(v_plan.campaign_messages - private.campaign_messages_used(v_campaign.business_id, v_month), 0);
    if v_count > v_left + v_extra then
      v_error := format(
        'Not enough campaign messages: this campaign has %s recipients, and %s are left (%s this month on the %s plan, %s extra). '
        'Buy extra messages or a bigger plan in Plan & billing, then duplicate the campaign to send it.',
        v_count, v_left + v_extra, v_left, v_plan.name, v_extra);
      update public.campaigns c set status = 'failed', last_error = v_error where c.id = v_campaign.id;
      return query select false, 0, v_error;
      return;
    end if;
  end if;

  insert into public.campaign_recipients (campaign_id, contact_id)
  select v_campaign.id, ct.id
    from public.contacts ct
    left join public.customer_insights ci on ci.contact_id = ct.id
    left join private.group_buyers(array[v_campaign.business_id], v_rules) b on b.contact_id = ct.id
   where ct.business_id = v_campaign.business_id
     and ct.marketing_opt_in
     and (cardinality(v_campaign.target_tags) = 0 or ct.tags && v_campaign.target_tags)
     and (v_group is null or private.in_smart_group(ct, ci, v_group, v_rules, b.contact_id is not null))
  on conflict on constraint campaign_recipients_campaign_contact_key do nothing;
  get diagnostics v_count = row_count;

  if v_plan.campaign_messages is null then
    v_from_plan := v_count;
    v_from_packs := 0;
  else
    v_from_plan := least(v_count, v_left);
    -- The audience can only have grown by a few since it was counted; packs never go below 0.
    v_from_packs := least(v_count - v_from_plan, v_extra);
  end if;

  if v_from_packs > 0 then
    update public.business_plans bp set extra_messages = bp.extra_messages - v_from_packs where bp.business_id = v_campaign.business_id;
  end if;
  if v_from_plan > 0 then
    insert into public.plan_usage (business_id, month, campaign_messages) values (v_campaign.business_id, v_month, v_from_plan)
    on conflict (business_id, month) do update set campaign_messages = public.plan_usage.campaign_messages + excluded.campaign_messages;
  end if;

  update public.campaigns c
     set status = 'sending', started_at = now(), last_error = null,
         usage_month = v_month, messages_from_plan = v_from_plan, messages_from_packs = v_from_packs
   where c.id = v_campaign.id;

  return query select true, v_count, null::text;
end;
$$;


-- =============================================================================
-- 4. The "smart group" automation
-- =============================================================================

alter table public.automation_routines
  add column target_group       text,
  add column target_group_id    uuid,
  -- Days before the same customer may get it again; null: once only.
  add column repeat_after_days  integer,
  drop constraint automation_routines_trigger_config,
  add constraint automation_routines_trigger_config check (
    case
      when type in ('birthday', 'special_date', 'inactivity_winback', 'smart_group') then send_time is not null
      else offset_hours is not null
    end
  ),
  add constraint automation_routines_target_group_valid check (target_group is null or private.is_group_key(target_group)),
  add constraint automation_routines_group_valid check (
    case
      when type = 'smart_group' then (target_group is null) <> (target_group_id is null)
      else target_group is null and target_group_id is null and repeat_after_days is null
    end
  ),
  add constraint automation_routines_repeat_valid check (repeat_after_days is null or repeat_after_days between 7 and 365),
  add constraint automation_routines_target_group_id_fkey foreign key (business_id, target_group_id)
    references public.smart_groups (business_id, id);

create index automation_routines_target_group_id_idx on public.automation_routines (target_group_id)
  where target_group_id is not null;

grant insert (target_group, target_group_id, repeat_after_days), update (target_group, target_group_id, repeat_after_days)
  on table public.automation_routines to authenticated;

-- Who a smart-group automation messages now: once a day from its send_time, the
-- group's customers with marketing consent that it has not messaged within
-- repeat_after_days (business-local days; never again when empty), within the
-- plan's campaign messages. A deleted group sends nothing.
create or replace function private.smart_group_targets(p_routine public.automation_routines, p_limit integer)
returns table (contact_id uuid, appointment_id uuid, dedupe_key text, context jsonb)
language plpgsql
stable
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_settings  public.business_settings;
  v_language  text;
  v_today     date;
  v_group     text;
  v_rules     jsonb;
  v_plan      public.plans;
  v_month     date;
  v_extra     integer;
  v_limit     integer := p_limit;
begin
  select * into v_settings from public.business_settings s where s.business_id = p_routine.business_id;
  if not found or not private.daily_routine_is_due(p_routine, v_settings.timezone) then
    return;
  end if;
  select left(t.language, 2) into v_language from public.whatsapp_templates t where t.id = p_routine.template_id;
  v_language := coalesce(v_language, v_settings.customer_language, 'en');
  v_today := (now() at time zone v_settings.timezone)::date;

  if p_routine.target_group_id is not null then
    v_group := 'custom';
    select g.rules into v_rules
      from public.smart_groups g
     where g.id = p_routine.target_group_id
       and g.business_id = p_routine.business_id
       and g.archived_at is null;
    if not found then
      return;
    end if;
  else
    v_group := p_routine.target_group;
  end if;

  -- Like the win-back: each message is one of the plan's campaign messages (the month's, then extra ones).
  v_plan := private.plan_in_effect(p_routine.business_id);
  if v_plan.campaign_messages is not null then
    v_month := private.business_month(p_routine.business_id, now());
    select coalesce(bp.extra_messages, 0) into v_extra from public.business_plans bp where bp.business_id = p_routine.business_id;
    v_limit := least(
      p_limit,
      greatest(v_plan.campaign_messages - private.campaign_messages_used(p_routine.business_id, v_month), 0) + coalesce(v_extra, 0)
    );
    if v_limit <= 0 then
      return;
    end if;
  end if;

  return query
  select ct.id,
         null::uuid,
         k.key,
         private.routine_context(ct, null, v_settings, v_language) || jsonb_build_object(
           'last_visit_date', case when ct.last_visit_at is not null
                                   then private.customer_day(ct.last_visit_at at time zone v_settings.timezone, v_language) end,
           'weeks_since_last_visit', case when ct.last_visit_at is not null
                                          then floor(extract(epoch from now() - ct.last_visit_at) / 604800)::integer end
         )
    from public.contacts ct
    left join public.customer_insights ci on ci.contact_id = ct.id
    left join private.group_buyers(array[p_routine.business_id], v_rules) b on b.contact_id = ct.id
   cross join lateral (
     select format('group:%s:%s:%s', p_routine.id, ct.id, to_char(v_today, 'YYYYMMDD')) as key
   ) k
   where ct.business_id = p_routine.business_id
     and ct.marketing_opt_in
     and ct.marketing_stopped_at is null
     and private.in_smart_group(ct, ci, v_group, v_rules, b.contact_id is not null)
     and not exists (
       select 1
         from public.messages m
         join public.conversations c on c.id = m.conversation_id
        where m.automation_routine_id = p_routine.id
          and c.contact_id = ct.id
          -- Sent (Meta took it, even if it failed later), or being sent now; a send that failed before
          -- Meta took it, or a reservation left past its lease, is tried again (as dedupe_key_taken).
          and (m.wamid is not null or (m.status = 'pending' and m.updated_at >= now() - interval '5 minutes'))
          and (p_routine.repeat_after_days is null
               or (m.created_at at time zone v_settings.timezone)::date > v_today - p_routine.repeat_after_days)
     )
     and not private.dedupe_key_taken(p_routine.business_id, k.key)
   order by ct.id
   limit v_limit;
end;
$$;

-- routine_targets: the smart-group automation here, every other type as before
-- (the 20261207100100 function, moved to private.routine_targets_before_groups).
-- A later change to any routine type's targeting goes into that function, or
-- replaces this one keeping the smart_group branch.
alter function public.routine_targets(uuid, integer) rename to routine_targets_before_groups;
alter function public.routine_targets_before_groups(uuid, integer) set schema private;

comment on function private.routine_targets_before_groups(uuid, integer) is
  'Who a birthday, special-date, reminder, review or win-back automation messages now (as of 20261207100100); called by public.routine_targets.';

create function public.routine_targets(p_routine_id uuid, p_limit integer default 50)
returns table (contact_id uuid, appointment_id uuid, dedupe_key text, context jsonb)
language plpgsql
stable
set search_path = ''
as $$
declare
  v_routine public.automation_routines;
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
  if v_routine.type = 'smart_group' then
    return query select * from private.smart_group_targets(v_routine, p_limit);
  else
    return query select * from private.routine_targets_before_groups(p_routine_id, p_limit);
  end if;
end;
$$;

comment on function public.routine_targets(uuid, integer) is
  'Worker: who an automation messages now, with the dedupe key and the values its template can use. Service role only.';

-- due_routines and complete_routine_run as in 20261205100100_visits_catalog_and_winback.sql, with the
-- smart-group automation run like a birthday: due from its send_time, done for the day once run.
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
      if v_routine.type in ('birthday', 'special_date', 'smart_group') then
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
       (r.type in ('birthday', 'special_date', 'smart_group') and private.daily_routine_is_due(r, s.timezone))
       or (r.type = 'inactivity_winback' and private.winback_routine_is_due(r, s.timezone))
       or r.type not in ('birthday', 'special_date', 'inactivity_winback', 'smart_group')
     )
     and not exists (
       select 1 from public.messages m
        where m.automation_routine_id = p_routine_id and m.status = 'pending' and m.wamid is null
     );
  return found;
end;
$$;

-- A smart-group message Meta accepted takes one campaign message: the month's,
-- else an extra one (as record_winback_sent does for the win-back).
create or replace function private.count_smart_group_message()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_type      public.routine_type;
  v_business  uuid;
  v_plan      public.plans;
  v_month     date;
  v_left      integer;
begin
  select r.type, r.business_id into v_type, v_business
    from public.automation_routines r
   where r.id = new.automation_routine_id;
  if v_type is distinct from 'smart_group' then
    return null;
  end if;

  v_plan := private.plan_in_effect(v_business);
  v_month := private.business_month(v_business, now());
  if v_plan.campaign_messages is null then
    insert into public.plan_usage (business_id, month, campaign_messages) values (v_business, v_month, 1)
    on conflict (business_id, month) do update set campaign_messages = public.plan_usage.campaign_messages + 1;
  else
    perform 1 from public.business_plans bp where bp.business_id = v_business for update;
    v_left := greatest(v_plan.campaign_messages - private.campaign_messages_used(v_business, v_month), 0);
    if v_left > 0 then
      insert into public.plan_usage (business_id, month, campaign_messages) values (v_business, v_month, 1)
      on conflict (business_id, month) do update set campaign_messages = public.plan_usage.campaign_messages + 1;
    else
      update public.business_plans bp
         set extra_messages = greatest(bp.extra_messages - 1, 0)
       where bp.business_id = v_business;
    end if;
  end if;
  return null;
end;
$$;

create trigger count_smart_group_message
  after update of wamid on public.messages
  for each row
  when (old.wamid is null and new.wamid is not null and new.automation_routine_id is not null)
  execute function private.count_smart_group_message();


-- =============================================================================
-- 5. Privileges and the nightly refresh
-- =============================================================================

revoke all on function
  private.customer_insight_facts(uuid, uuid, numeric),
  private.value_tier(bigint, double precision, double precision, double precision, double precision),
  private.refresh_business_insights(uuid),
  private.refresh_contact_insight(uuid),
  private.refresh_due_insights(interval),
  private.on_visits_refresh_insights(),
  private.on_visit_items_refresh_insights(),
  private.on_appointments_refresh_insights(),
  private.is_group_key(text),
  private.is_rule_number(jsonb, text, numeric, numeric),
  private.is_rule_list(jsonb, text, text, text[]),
  private.is_smart_group_rules(jsonb),
  private.smart_groups_guard(),
  private.rule_texts(jsonb, text),
  private.builtin_groups(public.contacts, public.customer_insights),
  private.group_buyers(uuid[], jsonb, uuid),
  private.in_smart_group(public.contacts, public.customer_insights, text, jsonb, boolean),
  private.campaigns_group_guard(),
  private.smart_group_targets(public.automation_routines, integer),
  private.routine_targets_before_groups(uuid, integer),
  private.count_smart_group_message()
from public;

-- The tables' checks, and group membership (members through Row-Level Security; the worker as the service role).
grant execute on function
  private.is_group_key(text),
  private.is_rule_number(jsonb, text, numeric, numeric),
  private.is_rule_list(jsonb, text, text, text[]),
  private.is_smart_group_rules(jsonb),
  private.rule_texts(jsonb, text),
  private.builtin_groups(public.contacts, public.customer_insights),
  private.group_buyers(uuid[], jsonb, uuid),
  private.in_smart_group(public.contacts, public.customer_insights, text, jsonb, boolean)
to authenticated, service_role;
grant execute on function
  private.smart_group_targets(public.automation_routines, integer),
  private.routine_targets_before_groups(uuid, integer)
to service_role;

-- Members only: which rows they see is up to Row-Level Security, which the service role bypasses.
revoke all on function
  public.smart_group_contacts(text, uuid),
  public.smart_group_counts(),
  public.contact_smart_groups(uuid),
  public.contact_acquisition_sources(),
  public.campaign_audience(text[], text, uuid)
from public, anon, service_role;
grant execute on function
  public.smart_group_contacts(text, uuid),
  public.smart_group_counts(),
  public.contact_smart_groups(uuid),
  public.contact_acquisition_sources(),
  public.campaign_audience(text[], text, uuid)
to authenticated;

revoke all on function public.routine_targets(uuid, integer) from public, anon, authenticated;
grant execute on function public.routine_targets(uuid, integer) to service_role;

-- Every 5 minutes, the businesses past their local midnight since their last
-- full refresh (and, the first time, every business: no refresh in this migration).
select cron.schedule('hub-customer-insights', '*/5 * * * *', $job$ select private.refresh_due_insights() $job$);
