-- Reward rules: what a business gives its customers (or its resellers) for coming back, written as rules the
-- business sets itself, e.g. "3 hair visits within 3 months earn a free nails job".
--
-- A rule counts visits (those with a service, or with nothing recorded on them; optionally of one category or service) or items bought (by
-- quantity, optionally of one category or item), up to a number, optionally within a time: of the first counted
-- visit (a card that is not finished in time starts again at the next visit), or of a calendar month, quarter or
-- year. When the number is reached the customer earns a reward, which keeps the terms it was earned with.
--   * Only visits from the day a rule is switched on count (and from the day its conditions last changed).
--   * One reward of a rule at a time: visits do not count while the customer has an unused one; the next card
--     starts after it is used, or has run out.
--   * A visit that is cancelled afterwards, or removed, withdraws the unused reward it earned (while it is still
--     valid). A reward taken back by hand stays taken back: the next card begins after it.
--   * Using a reward at checkout (and moving the old loyalty card over) is in the next migration.

-- Resellers are customers the business trades with in volume (the rules of "resellers" apply to them only).
alter table public.contacts add column is_reseller boolean not null default false;
comment on column public.contacts.is_reseller is
  'A reseller: the business sells to them to sell on. Reward rules for resellers apply to them, those for customers do not.';
-- The team marks them like the rest of a customer's details (the other columns are granted the same way).
grant update (is_reseller) on table public.contacts to authenticated;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table public.reward_rules (
  id                  uuid primary key default gen_random_uuid(),
  business_id         uuid not null default private.current_business_id() references public.businesses (id) on delete cascade,
  -- who: customers, or resellers
  audience            text not null default 'customers',
  -- what counts: visits (with a service) or items bought (by quantity)
  kind                text not null default 'visits',
  target_category_id  uuid,
  target_item_id      uuid,
  needed              integer not null,
  -- when: none (all visits since the rule began), from_first (within window_months of the first counted visit),
  -- calendar (within one calendar month, quarter or year)
  window_kind         text not null default 'none',
  window_months       integer,
  calendar_period     text,
  -- the reward: a percent or an amount off the next visit, a free item, or something else handed over by hand
  reward_kind         text not null,
  reward_percent      integer,
  reward_amount       integer,
  reward_item_id      uuid,
  reward_text         text,
  reward_valid_days   integer not null default 60,
  active              boolean not null default false,
  -- The day (business time) it was switched on, or last changed in what it counts: only later visits count.
  starts_on           date,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),

  constraint reward_rules_business_id_id_key unique (business_id, id),
  constraint reward_rules_category_fkey foreign key (business_id, target_category_id)
    references public.catalog_categories (business_id, id) on delete restrict,
  constraint reward_rules_item_fkey foreign key (business_id, target_item_id)
    references public.catalog_items (business_id, id) on delete restrict,
  constraint reward_rules_reward_item_fkey foreign key (business_id, reward_item_id)
    references public.catalog_items (business_id, id) on delete restrict,
  constraint reward_rules_audience_valid check (audience in ('customers', 'resellers')),
  constraint reward_rules_kind_valid check (kind in ('visits', 'items')),
  constraint reward_rules_target_valid check (num_nonnulls(target_category_id, target_item_id) <= 1),
  constraint reward_rules_needed_valid check (needed between 1 and 1000),
  constraint reward_rules_window_valid check (
    window_kind in ('none', 'from_first', 'calendar')
    and (window_kind = 'from_first') = (window_months is not null)
    and (window_months is null or window_months between 1 and 36)
    and (window_kind = 'calendar') = (calendar_period is not null)
    and (calendar_period is null or calendar_period in ('month', 'quarter', 'year'))
  ),
  constraint reward_rules_reward_valid check (
    case reward_kind
      -- (coalesce: a missing number must fail the check, not pass as unknown)
      when 'percent'   then coalesce(reward_percent between 1 and 100, false) and num_nonnulls(reward_amount, reward_item_id, reward_text) = 0
      when 'amount'    then coalesce(reward_amount between 1 and 100000000, false) and num_nonnulls(reward_percent, reward_item_id, reward_text) = 0
      when 'free_item' then reward_item_id is not null and num_nonnulls(reward_percent, reward_amount) = 0
      when 'other'     then btrim(coalesce(reward_text, '')) <> '' and num_nonnulls(reward_percent, reward_amount, reward_item_id) = 0
      else false
    end
  ),
  constraint reward_rules_text_valid check (reward_text is null or char_length(reward_text) <= 120),
  constraint reward_rules_valid_days check (reward_valid_days between 1 and 730),
  constraint reward_rules_started check (not active or starts_on is not null)
);

create index reward_rules_active_idx on public.reward_rules (business_id) where active;

create table public.reward_grants (
  id                uuid primary key default gen_random_uuid(),
  business_id       uuid not null default private.current_business_id() references public.businesses (id) on delete cascade,
  contact_id        uuid not null,
  rule_id           uuid,
  code              text not null,
  -- The terms as they were when it was earned (the rule may change afterwards).
  reward_kind       text not null,
  reward_percent    integer,
  reward_amount     integer,
  reward_item_id    uuid,
  reward_item_name  text,
  reward_text       text,
  earned_at         timestamptz not null default now(),
  valid_until       date not null,
  -- available (until valid_until), used, withdrawn
  status            text not null default 'available',
  used_at           timestamptz,
  used_visit_id     uuid,
  withdrawn_at      timestamptz,
  withdrawn_reason  text,
  -- Taken back by the team (not because its visits stopped counting): the next card begins after it.
  taken_back        boolean not null default false,
  -- The visits it was earned with: how many, and the last of them.
  source_count      integer not null,
  earned_by_visit   uuid,
  -- Moved over from the old loyalty card: it has no visits of its own, so none can take it back.
  imported          boolean not null default false,

  constraint reward_grants_business_id_id_key unique (business_id, id),
  constraint reward_grants_code_key unique (business_id, code),
  constraint reward_grants_contact_fkey foreign key (business_id, contact_id)
    references public.contacts (business_id, id) on delete cascade,
  constraint reward_grants_rule_fkey foreign key (business_id, rule_id)
    references public.reward_rules (business_id, id) on delete set null (rule_id),
  constraint reward_grants_used_visit_fkey foreign key (business_id, used_visit_id)
    references public.visits (business_id, id) on delete set null (used_visit_id),
  constraint reward_grants_status_valid check (status in ('available', 'used', 'withdrawn')),
  constraint reward_grants_state_valid check (
    case status
      when 'used' then used_at is not null and withdrawn_at is null
      when 'withdrawn' then withdrawn_at is not null and used_at is null
      else used_at is null and withdrawn_at is null
    end
  ),
  constraint reward_grants_sources_valid check (source_count >= 1)
);

create index reward_grants_contact_idx on public.reward_grants (business_id, contact_id, earned_at desc);
create index reward_grants_contact_status_idx on public.reward_grants (contact_id, status);
create index reward_grants_used_visit_idx on public.reward_grants (used_visit_id) where used_visit_id is not null;
create index reward_grants_rule_idx on public.reward_grants (rule_id, contact_id) where status <> 'withdrawn';
-- The same card cannot be earned twice.
create unique index reward_grants_earned_once_idx on public.reward_grants (rule_id, contact_id, earned_by_visit) where status <> 'withdrawn' and earned_by_visit is not null;

create table public.reward_grant_sources (
  grant_id     uuid not null references public.reward_grants (id) on delete cascade,
  business_id  uuid not null,
  visit_id     uuid not null,

  primary key (grant_id, visit_id),
  constraint reward_grant_sources_visit_fkey foreign key (business_id, visit_id)
    references public.visits (business_id, id) on delete cascade
);

comment on table public.reward_rules is 'What a business gives for visits or purchases, as rules it sets (owner). See the migration for how they count.';
comment on table public.reward_grants is 'Rewards earned by customers, with the terms they were earned with. Written by the database only.';
comment on table public.reward_grant_sources is 'The visits a reward was earned with: if one stops counting, an unused reward is withdrawn.';

create trigger set_updated_at before update on public.reward_rules for each row execute function private.set_updated_at();
create trigger keep_business before update of business_id on public.reward_rules
  for each row when (new.business_id is distinct from old.business_id) execute function private.keep_business();

-- ---------------------------------------------------------------------------
-- Rules begin counting on the day they are switched on or changed
-- ---------------------------------------------------------------------------

create or replace function private.reward_rule_starts()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tz text;
begin
  if not new.active then
    return new;
  end if;
  select s.timezone into v_tz from public.business_settings s where s.business_id = new.business_id;
  if tg_op = 'INSERT'
     or not old.active
     or (old.audience, old.kind, old.target_category_id, old.target_item_id, old.needed, old.window_kind, old.window_months, old.calendar_period)
        is distinct from
        (new.audience, new.kind, new.target_category_id, new.target_item_id, new.needed, new.window_kind, new.window_months, new.calendar_period)
  then
    new.starts_on := (now() at time zone coalesce(v_tz, 'UTC'))::date;
  else
    new.starts_on := old.starts_on;
  end if;
  return new;
end;
$$;

create trigger reward_rule_starts before insert or update on public.reward_rules
  for each row execute function private.reward_rule_starts();

-- ---------------------------------------------------------------------------
-- Counting
-- ---------------------------------------------------------------------------

-- The moment a counting window that began at p_start ends (exclusive); never for no window.
create or replace function private.reward_window_end(p_rule public.reward_rules, p_start timestamptz, p_tz text)
returns timestamptz
language sql
stable
set search_path = ''
as $$
  select case p_rule.window_kind
    when 'from_first' then ((p_start at time zone p_tz) + make_interval(months => p_rule.window_months)) at time zone p_tz
    when 'calendar' then (
      case p_rule.calendar_period
        when 'month'   then date_trunc('month', p_start at time zone p_tz) + interval '1 month'
        when 'quarter' then date_trunc('quarter', p_start at time zone p_tz) + interval '3 months'
        else date_trunc('year', p_start at time zone p_tz) + interval '1 year'
      end
    ) at time zone p_tz
    else 'infinity'::timestamptz
  end;
$$;

-- The completed visits of a customer after a moment that a rule counts, with what each counts for.
create or replace function private.reward_qualifying(p_rule public.reward_rules, p_contact uuid, p_after timestamptz)
returns table (visit_id uuid, done_at timestamptz, weight integer)
language sql
stable
security definer
set search_path = ''
as $$
  select v.id, v.completed_at,
         case p_rule.kind
           when 'visits' then 1
           else coalesce((
             select sum(i.quantity)::integer from public.visit_items i
              where i.visit_id = v.id
                and (p_rule.target_category_id is null or i.category_id = p_rule.target_category_id)
                and (p_rule.target_item_id is null or i.catalog_item_id = p_rule.target_item_id)
           ), 0)
         end
    from public.visits v
   where v.contact_id = p_contact
     and v.status = 'completed'
     and v.completed_at is not null
     and v.completed_at > p_after
     and (
       (p_rule.kind = 'visits' and (
          exists (
            select 1 from public.visit_items i
             where i.visit_id = v.id and i.item_type = 'service'
               and (p_rule.target_category_id is null or i.category_id = p_rule.target_category_id)
               and (p_rule.target_item_id is null or i.catalog_item_id = p_rule.target_item_id))
          -- (a visit with nothing recorded on it, as the old loyalty card counted them, is a visit of any service)
          or (p_rule.target_category_id is null and p_rule.target_item_id is null
              and not exists (select 1 from public.visit_items i where i.visit_id = v.id))))
       or (p_rule.kind = 'items' and exists (
          select 1 from public.visit_items i
           where i.visit_id = v.id
             and (p_rule.target_category_id is null or i.category_id = p_rule.target_category_id)
             and (p_rule.target_item_id is null or i.catalog_item_id = p_rule.target_item_id)))
     );
$$;

-- The card a customer is on: the visits counted since the last card ended (older ones whose time ran out do not
-- count), how many it counts for, when it began and ends, and whether it is full.
create or replace function private.reward_card(p_rule public.reward_rules, p_contact uuid, p_after timestamptz, p_tz text)
returns table (counted integer, started_at timestamptz, window_end timestamptz, visit_ids uuid[], full boolean)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  r       record;
  v_start timestamptz;
  v_end   timestamptz;
  v_count integer := 0;
  v_ids   uuid[] := '{}';
begin
  for r in select * from private.reward_qualifying(p_rule, p_contact, p_after) order by done_at, visit_id loop
    if v_start is not null and r.done_at >= v_end then
      v_start := null; v_count := 0; v_ids := '{}';
    end if;
    if v_start is null then
      v_start := r.done_at;
      v_end := private.reward_window_end(p_rule, r.done_at, p_tz);
    end if;
    v_count := v_count + r.weight;
    v_ids := v_ids || r.visit_id;
    if v_count >= p_rule.needed then
      return query select v_count, v_start, v_end, v_ids, true;
      return;
    end if;
  end loop;
  return query select v_count, v_start, v_end, v_ids, false;
end;
$$;

-- After when a rule counts a customer's visits: its beginning, and the end of the last reward of it that was used
-- (at the visit it was used on), taken back by the team (when) or ran out (at the end of its last day).
create or replace function private.reward_after(p_rule public.reward_rules, p_contact uuid, p_tz text)
returns timestamptz
language sql
stable
security definer
set search_path = ''
as $$
  select greatest(
    (p_rule.starts_on::timestamp at time zone p_tz) - interval '1 microsecond',
    coalesce((
      select max(case g.status
                   when 'used' then coalesce((select v.completed_at from public.visits v where v.id = g.used_visit_id), g.used_at)
                   when 'withdrawn' then g.withdrawn_at
                   else ((g.valid_until + 1)::timestamp at time zone p_tz) - interval '1 microsecond'
                 end)
        from public.reward_grants g
       where g.rule_id = p_rule.id and g.contact_id = p_contact and (g.status in ('used', 'available') or (g.status = 'withdrawn' and g.taken_back))
    ), '-infinity'::timestamptz)
  );
$$;

-- Whether a rule applies to a contact (customers, or resellers).
create or replace function private.reward_applies(p_rule public.reward_rules, p_contact public.contacts)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select p_rule.audience = case when p_contact.is_reseller then 'resellers' else 'customers' end;
$$;

-- ---------------------------------------------------------------------------
-- Earning
-- ---------------------------------------------------------------------------

-- Withdraws the unused rewards whose visits no longer count, then gives the rewards now earned. One customer at a
-- time. Returns how many were given. Runs after a visit is saved (deferred, below).
create or replace function private.evaluate_rewards(p_contact_id uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_contact  public.contacts;
  v_tz       text;
  v_today    date;
  v_rule     public.reward_rules;
  v_grant    public.reward_grants;
  v_card     record;
  v_made     integer := 0;
  v_new      uuid;
  v_item     text;
  v_code     text;
  v_try      integer;
begin
  select c.* into v_contact
    from public.contacts c join public.businesses b on b.id = c.business_id
   where c.id = p_contact_id and b.status = 'active';
  if not found then
    return 0;
  end if;
  select s.timezone into v_tz from public.business_settings s where s.business_id = v_contact.business_id;
  v_tz := coalesce(v_tz, 'UTC');
  -- Cheap exit for the many businesses with no rules, before any lock.
  if not exists (select 1 from public.reward_rules r where r.business_id = v_contact.business_id and r.active)
     and not exists (select 1 from public.reward_grants g where g.contact_id = p_contact_id and g.status = 'available') then
    return 0;
  end if;

  perform pg_advisory_xact_lock(hashtextextended('rewards:' || p_contact_id::text, 0));
  v_today := (now() at time zone v_tz)::date;

  -- A reward whose visits do not all count any more (cancelled, removed) is withdrawn if it was not used and has not
  -- run out (one that ran out already ended its card: cancelling an old visit does not give a new reward), and if it
  -- has visits of its own (one moved over from the old loyalty card has none).
  for v_grant in
    select * from public.reward_grants g
     where g.contact_id = p_contact_id and g.status = 'available' and g.valid_until >= v_today and not g.imported
  loop
    if (select count(*) from public.reward_grant_sources s join public.visits v on v.id = s.visit_id
         where s.grant_id = v_grant.id and v.status = 'completed') < v_grant.source_count then
      update public.reward_grants
         set status = 'withdrawn', withdrawn_at = now(), withdrawn_reason = 'A visit it was earned with no longer counts'
       where id = v_grant.id;
    end if;
  end loop;

  for v_rule in
    select * from public.reward_rules r where r.business_id = v_contact.business_id and r.active order by r.created_at, r.id
  loop
    continue when not private.reward_applies(v_rule, v_contact);
    -- One reward of a rule at a time.
    continue when exists (
      select 1 from public.reward_grants g
       where g.rule_id = v_rule.id and g.contact_id = p_contact_id and g.status = 'available' and g.valid_until >= v_today
    );
    select * into v_card from private.reward_card(v_rule, p_contact_id, private.reward_after(v_rule, p_contact_id, v_tz), v_tz);
    continue when not v_card.full;

    select i.name into v_item from public.catalog_items i where i.id = v_rule.reward_item_id;
    -- A code nobody has in this business (a clash is a few in millions: try again).
    for v_try in 1..8 loop
      v_code := 'RW' || upper(substr(md5(random()::text || clock_timestamp()::text), 1, 6));
      exit when not exists (select 1 from public.reward_grants g where g.business_id = v_contact.business_id and g.code = v_code);
    end loop;
    insert into public.reward_grants (
      business_id, contact_id, rule_id, code, reward_kind, reward_percent, reward_amount, reward_item_id, reward_item_name,
      reward_text, valid_until, source_count, earned_by_visit
    )
    values (
      v_contact.business_id, p_contact_id, v_rule.id, v_code,
      v_rule.reward_kind, v_rule.reward_percent, v_rule.reward_amount, v_rule.reward_item_id, v_item, v_rule.reward_text,
      v_today + v_rule.reward_valid_days, cardinality(v_card.visit_ids), v_card.visit_ids[cardinality(v_card.visit_ids)]
    )
    returning id into v_new;
    insert into public.reward_grant_sources (grant_id, business_id, visit_id)
    select v_new, v_contact.business_id, unnest(v_card.visit_ids);
    v_made := v_made + 1;
  end loop;
  return v_made;
end;
$$;

create or replace function private.on_visit_rewards()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.evaluate_rewards(new.contact_id);
  return null;
end;
$$;

-- At the end of the transaction that saves a visit (its items are saved by then); also when it is cancelled.
create constraint trigger evaluate_rewards
  after insert or update of status on public.visits
  deferrable initially deferred
  for each row
  execute function private.on_visit_rewards();

-- A visit removed altogether: the same, for the customer it was.
create or replace function private.on_visit_removed_rewards()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.evaluate_rewards(old.contact_id);
  return null;
end;
$$;

create constraint trigger evaluate_rewards_removed
  after delete on public.visits
  deferrable initially deferred
  for each row
  execute function private.on_visit_removed_rewards();

-- Marking a customer as a reseller (or not) changes which rules apply to them.
create or replace function private.on_reseller_changed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.evaluate_rewards(new.id);
  return null;
end;
$$;

create trigger reseller_changed after update of is_reseller on public.contacts
  for each row when (new.is_reseller is distinct from old.is_reseller)
  execute function private.on_reseller_changed();

-- ---------------------------------------------------------------------------
-- What customers and the team see
-- ---------------------------------------------------------------------------

-- Where a customer stands on each active rule that applies to them:
--   counting (a card is under way), waiting (an unused reward of the rule), idle (nothing counted yet, or the
--   last card ran out of time).
create or replace function private.reward_progress(p_contact_id uuid)
returns table (
  rule_id      uuid,
  state        text,
  counted      integer,
  needed       integer,
  started_at   timestamptz,
  -- The last day the card counts (business time); null for a rule with no time limit.
  window_end   date,
  grant_id     uuid
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_contact public.contacts;
  v_tz      text;
  v_today   date;
  v_rule    public.reward_rules;
  v_open    public.reward_grants;
  v_card    record;
begin
  select c.* into v_contact from public.contacts c where c.id = p_contact_id;
  if not found then
    return;
  end if;
  select s.timezone into v_tz from public.business_settings s where s.business_id = v_contact.business_id;
  v_tz := coalesce(v_tz, 'UTC');
  v_today := (now() at time zone v_tz)::date;
  for v_rule in
    select * from public.reward_rules r where r.business_id = v_contact.business_id and r.active order by r.created_at, r.id
  loop
    continue when not private.reward_applies(v_rule, v_contact);
    select * into v_open from public.reward_grants g
     where g.rule_id = v_rule.id and g.contact_id = p_contact_id and g.status = 'available' and g.valid_until >= v_today
     order by g.earned_at desc limit 1;
    if found then
      return query select v_rule.id, 'waiting'::text, v_rule.needed, v_rule.needed, null::timestamptz, null::date, v_open.id;
      continue;
    end if;
    select * into v_card from private.reward_card(v_rule, p_contact_id, private.reward_after(v_rule, p_contact_id, v_tz), v_tz);
    if v_card.started_at is null or v_card.window_end <= now() then
      return query select v_rule.id, 'idle'::text, 0, v_rule.needed, null::timestamptz, null::date, null::uuid;
    else
      return query select v_rule.id, 'counting'::text, least(v_card.counted, v_rule.needed), v_rule.needed, v_card.started_at,
                          case when v_card.window_end = 'infinity' then null else ((v_card.window_end - interval '1 microsecond') at time zone v_tz)::date end,
                          null::uuid;
    end if;
  end loop;
end;
$$;

-- The same for the team, for one of their customers.
create or replace function public.reward_progress(p_contact_id uuid)
returns table (rule_id uuid, state text, counted integer, needed integer, started_at timestamptz, window_end date, grant_id uuid)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_business uuid;
begin
  select c.business_id into v_business from public.contacts c where c.id = p_contact_id;
  if v_business is null then
    return;
  end if;
  if not (v_business = any (private.business_ids()) or private.is_service_role()) then
    raise exception 'Not your customer' using errcode = 'insufficient_privilege';
  end if;
  return query select * from private.reward_progress(p_contact_id);
end;
$$;

-- For the rewards page: who is on the way to a reward (the closest first), and the rewards earned lately.
create or replace function public.reward_board()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_business uuid := private.current_business_id();
  v_close    jsonb;
  v_earned   jsonb;
  v_tz       text;
begin
  if v_business is null or not (v_business = any (private.business_ids())) then
    raise exception 'No business' using errcode = 'insufficient_privilege';
  end if;
  select coalesce(s.timezone, 'UTC') into v_tz from public.business_settings s where s.business_id = v_business;
  select coalesce(jsonb_agg(closest.entry order by closest.share desc, closest.window_end nulls last), '[]'::jsonb) into v_close
    from (
      select jsonb_build_object('contact_id', c.id, 'name', coalesce(nullif(btrim(c.full_name), ''), c.whatsapp_profile_name, c.phone_e164),
               'rule_id', p.rule_id, 'counted', p.counted, 'needed', p.needed, 'window_end', p.window_end) as entry,
             p.counted::numeric / p.needed as share, p.window_end
        from public.contacts c
        cross join lateral private.reward_progress(c.id) p
       where c.business_id = v_business and p.state = 'counting' and p.counted > 0
         -- (only customers with a visit since the first active rule began: the others cannot be counting)
         and exists (
           select 1 from public.visits v
            where v.contact_id = c.id and v.status = 'completed'
              and v.completed_at >= (select min(r.starts_on) from public.reward_rules r where r.business_id = v_business and r.active)::timestamp - interval '1 day'
         )
       order by p.counted::numeric / p.needed desc
       limit 100
    ) closest;
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', g.id, 'contact_id', g.contact_id, 'name', coalesce(nullif(btrim(c.full_name), ''), c.whatsapp_profile_name, c.phone_e164),
           'rule_id', g.rule_id, 'code', g.code, 'status', g.status, 'earned_at', g.earned_at, 'earned_on', (g.earned_at at time zone coalesce(v_tz, 'UTC'))::date,
           'valid_until', g.valid_until,
           'used_at', g.used_at, 'withdrawn_reason', g.withdrawn_reason, 'reward_kind', g.reward_kind, 'reward_percent', g.reward_percent,
           'reward_amount', g.reward_amount, 'reward_item_name', g.reward_item_name, 'reward_text', g.reward_text
         ) order by g.earned_at desc), '[]'::jsonb) into v_earned
    from (select * from public.reward_grants where business_id = v_business order by earned_at desc limit 100) g
    join public.contacts c on c.id = g.contact_id;
  return jsonb_build_object('close', v_close, 'earned', v_earned);
end;
$$;

-- The team takes back a reward that should not have been given (an unused one).
create or replace function public.withdraw_reward_grant(p_grant_id uuid, p_reason text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_grant public.reward_grants;
begin
  select * into v_grant from public.reward_grants g where g.id = p_grant_id for update;
  if not found or not (v_grant.business_id = any (private.business_ids()) or private.is_service_role()) then
    raise exception 'No such reward' using errcode = 'no_data_found';
  end if;
  if v_grant.status <> 'available' then
    raise exception 'This reward is not waiting any more' using errcode = 'check_violation', hint = 'not_available';
  end if;
  update public.reward_grants
     set status = 'withdrawn', withdrawn_at = now(), taken_back = true,
         withdrawn_reason = coalesce(nullif(left(btrim(coalesce(p_reason, '')), 200), ''), 'Taken back by the team')
   where id = p_grant_id;
end;
$$;

-- What a signed-in customer sees of their rewards (for the server, after it has checked the session; like
-- customer_home): where they stand on each rule, and the rewards waiting for them. No amounts they paid, only what
-- the rules say. Null when the customer is not this business's, or the business is not active or has sign-in off.
create or replace function public.customer_rewards(p_business_id uuid, p_contact_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_tz    text;
  v_today date;
begin
  select s.timezone into v_tz
    from public.business_settings s
    join public.businesses b on b.id = s.business_id
    join public.contacts c on c.business_id = s.business_id
   where s.business_id = p_business_id and c.id = p_contact_id and b.status = 'active' and s.customer_app_enabled;
  if not found then
    return null;
  end if;
  v_today := (now() at time zone v_tz)::date;
  return jsonb_build_object(
    'cards', coalesce((
      select jsonb_agg(jsonb_build_object(
               'state', p.state, 'counted', p.counted, 'needed', p.needed, 'window_end', p.window_end,
               'kind', r.kind, 'target', coalesce(cat.name, itm.name), 'window_kind', r.window_kind, 'window_months', r.window_months,
               'calendar_period', r.calendar_period,
               'reward', jsonb_build_object('kind', r.reward_kind, 'percent', r.reward_percent, 'amount', r.reward_amount,
                                            'item', ri.name, 'text', r.reward_text)
             ) order by r.created_at, r.id)
        from private.reward_progress(p_contact_id) p
        join public.reward_rules r on r.id = p.rule_id
        left join public.catalog_categories cat on cat.id = r.target_category_id
        left join public.catalog_items itm on itm.id = r.target_item_id
        left join public.catalog_items ri on ri.id = r.reward_item_id
    ), '[]'::jsonb),
    'available', coalesce((
      select jsonb_agg(jsonb_build_object(
               'code', g.code, 'valid_until', g.valid_until,
               'reward', jsonb_build_object('kind', g.reward_kind, 'percent', g.reward_percent, 'amount', g.reward_amount,
                                            'item', g.reward_item_name, 'text', g.reward_text)
             ) order by g.valid_until, g.id)
        from public.reward_grants g
       where g.contact_id = p_contact_id and g.status = 'available' and g.valid_until >= v_today
    ), '[]'::jsonb)
  );
end;
$$;

comment on function public.customer_rewards(uuid, uuid) is
  'A signed-in customer''s progress on the reward rules and the rewards waiting. Service role only, after the session is checked.';

-- ---------------------------------------------------------------------------
-- Privileges and row-level security
-- ---------------------------------------------------------------------------

alter table public.reward_rules enable row level security;
alter table public.reward_grants enable row level security;
alter table public.reward_grant_sources enable row level security;

create policy "Members see the reward rules"
  on public.reward_rules for select to authenticated
  using (business_id = any ((select private.business_ids())::uuid[]));
create policy "Owners write the reward rules"
  on public.reward_rules for all to authenticated
  using (business_id = any ((select private.owned_business_ids())::uuid[]))
  with check (business_id = any ((select private.owned_business_ids())::uuid[]));
create policy "Members see the rewards earned"
  on public.reward_grants for select to authenticated
  using (business_id = any ((select private.business_ids())::uuid[]));
create policy "Members see what rewards were earned with"
  on public.reward_grant_sources for select to authenticated
  using (business_id = any ((select private.business_ids())::uuid[]));

revoke all on table public.reward_rules, public.reward_grants, public.reward_grant_sources from public, anon, authenticated;
grant select, insert, update, delete on table public.reward_rules to authenticated;
grant select on table public.reward_grants, public.reward_grant_sources to authenticated;
grant all on table public.reward_rules, public.reward_grants, public.reward_grant_sources to service_role;

revoke all on function
  private.reward_rule_starts(), private.reward_window_end(public.reward_rules, timestamptz, text),
  private.reward_qualifying(public.reward_rules, uuid, timestamptz), private.reward_card(public.reward_rules, uuid, timestamptz, text),
  private.reward_after(public.reward_rules, uuid, text), private.reward_applies(public.reward_rules, public.contacts),
  private.evaluate_rewards(uuid), private.on_visit_rewards(), private.on_visit_removed_rewards(), private.on_reseller_changed(),
  private.reward_progress(uuid),
  public.reward_progress(uuid), public.reward_board(), public.withdraw_reward_grant(uuid, text), public.customer_rewards(uuid, uuid)
from public, anon, authenticated;
grant execute on function public.reward_progress(uuid), public.reward_board(), public.withdraw_reward_grant(uuid, text) to authenticated, service_role;
grant execute on function public.customer_rewards(uuid, uuid) to service_role;
