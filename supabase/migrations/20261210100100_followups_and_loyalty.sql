-- =============================================================================
-- Follow-ups after a visit, and the loyalty card (step 9a, the beauty pilot)
--
--   1. Loyalty card: a business can reward every Nth visit (a visit with a
--      service, or one with nothing recorded) with a discount. After N-1 such
--      visits the customer gets a reward, kept as an offer (winback_offers,
--      kind 'loyalty') that staff redeem at checkout like a win-back offer; a
--      reward that is due is also given when the customer checks in. One
--      reward at a time; the count starts again after it is used or expires.
--      Visits count from the day the card is first switched on.
--   2. "After a visit" automation: every day at a set time, a template to the
--      customers whose visit (with chosen categories or items, or any service)
--      was N days ago: care tips, a check-in, time to book again. Once per
--      visit; optionally not when they came back or booked since. Utility
--      templates go to every customer, marketing ones only to those with
--      marketing consent (as appointment reminders). Not counted in the plan.
--   3. Using an offer: only on a visit of its own customer that ended after
--      the offer was given, and only through checkout (members no longer
--      change offers by hand). Win-back automations count only win-back
--      offers, not loyalty rewards.
-- =============================================================================


-- =============================================================================
-- 1. The loyalty card
-- =============================================================================

alter table public.business_settings
  add column loyalty_enabled           boolean not null default false,
  -- The Nth visit gets the discount (the reward comes after N-1 visits).
  add column loyalty_every             integer not null default 6,
  add column loyalty_discount_percent  integer not null default 20,
  add column loyalty_valid_days        integer not null default 90,
  -- When the card was first switched on: visits count from then.
  add column loyalty_started_at        timestamptz,
  add constraint business_settings_loyalty_every_range check (loyalty_every between 2 and 50),
  add constraint business_settings_loyalty_discount_range check (loyalty_discount_percent between 1 and 90),
  add constraint business_settings_loyalty_valid_range check (loyalty_valid_days between 14 and 365);

comment on column public.business_settings.loyalty_every is
  'Loyalty card: the Nth visit with a service gets loyalty_discount_percent off (a reward is issued after N-1 visits).';

grant update (loyalty_enabled, loyalty_every, loyalty_discount_percent, loyalty_valid_days)
  on table public.business_settings to authenticated;

-- The first time the card is switched on, its start (that day's start, local
-- time); switching it off and on again keeps the customers' progress.
create or replace function private.loyalty_started()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.loyalty_enabled and new.loyalty_started_at is null then
    new.loyalty_started_at := date_trunc('day', now() at time zone new.timezone) at time zone new.timezone;
  end if;
  return new;
end;
$$;

create trigger loyalty_started
  before insert or update of loyalty_enabled on public.business_settings
  for each row execute function private.loyalty_started();

alter table public.winback_offers
  add column kind text not null default 'winback',
  add constraint winback_offers_kind_valid check (kind in ('winback', 'loyalty'));

comment on column public.winback_offers.kind is
  'winback: sent by an inactive-client automation; loyalty: earned with the loyalty card. Both are redeemed at checkout the same way.';

create index winback_offers_contact_kind_idx on public.winback_offers (contact_id, kind, created_at desc);

-- A visit that counts for the card and the follow-ups: one with a service, or with nothing recorded.
create or replace function private.is_service_visit(p_visit_id uuid)
returns boolean
language sql
stable
set search_path = ''
as $$
  select exists (select 1 from public.visit_items vi where vi.visit_id = p_visit_id and vi.item_type = 'service')
      or not exists (select 1 from public.visit_items vi where vi.visit_id = p_visit_id);
$$;

-- Where a customer stands on the card: the visits counted since the last
-- reward was used (or issued, when it went unused), from the card's start; and
-- the reward waiting, if any.
create or replace function private.loyalty_state(p_contact_id uuid, p_started_at timestamptz, p_today date)
returns table (visits integer, reward_id uuid, reward_code text, reward_valid_until date, reward_percent integer)
language plpgsql
stable
set search_path = ''
as $$
declare
  v_waiting  record;
  v_since    timestamptz;
begin
  -- A reward waiting to be used.
  select o.id, o.code, o.valid_until, o.discount_percent
    into v_waiting
    from public.winback_offers o
   where o.contact_id = p_contact_id
     and o.kind = 'loyalty'
     and o.status = 'issued'
     and o.valid_until >= p_today
   order by o.created_at desc, o.id
   limit 1;
  if found then
    return query select null::integer, v_waiting.id, v_waiting.code, v_waiting.valid_until, v_waiting.discount_percent::integer;
    return;
  end if;

  -- Otherwise: from the latest reward's use (the visit it was used on, or when
  -- it was marked used), or from when it was given if it went unused; from the
  -- card's start.
  select greatest(p_started_at, max(case when o.status = 'redeemed' then coalesce(rv.completed_at, o.redeemed_at, o.created_at) else o.created_at end))
    into v_since
    from public.winback_offers o
    left join public.visits rv on rv.id = o.redeemed_visit_id
   where o.contact_id = p_contact_id
     and o.kind = 'loyalty';

  return query
  select count(*)::integer, null::uuid, null::text, null::date, null::integer
    from public.visits v
   where v.contact_id = p_contact_id
     and v.status = 'completed'
     and v.completed_at > v_since
     and private.is_service_visit(v.id);
end;
$$;

-- The reward once the card is full (one at a time): after a counted visit, or
-- when the customer checks in with a full card (the card was off, N was
-- lowered, or the last reward expired), so that this visit gets it.
create or replace function private.issue_loyalty_reward(p_contact_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_business  uuid;
  v_settings  public.business_settings;
  v_today     date;
  v_state     record;
  v_offer     uuid;
begin
  select ct.business_id into v_business
    from public.contacts ct
    join public.businesses b on b.id = ct.business_id
   where ct.id = p_contact_id
     and b.status = 'active';
  if not found then
    return null;
  end if;
  select * into v_settings from public.business_settings s where s.business_id = v_business;
  if not v_settings.loyalty_enabled or v_settings.loyalty_started_at is null then
    return null;
  end if;

  -- One customer at a time: two saves of their visits cannot both issue a reward.
  perform pg_advisory_xact_lock(hashtextextended('loyalty:' || p_contact_id::text, 0));
  v_today := (now() at time zone v_settings.timezone)::date;
  select * into v_state from private.loyalty_state(p_contact_id, v_settings.loyalty_started_at, v_today);
  if v_state.reward_id is not null or v_state.visits < v_settings.loyalty_every - 1 then
    return null;
  end if;

  insert into public.winback_offers (
    business_id, contact_id, kind, code, discount_percent, service_or_category, valid_from, valid_until
  )
  values (
    v_business, p_contact_id, 'loyalty',
    'FID' || upper(substr(md5(random()::text || clock_timestamp()::text), 1, 5)),
    v_settings.loyalty_discount_percent,
    case when v_settings.customer_language = 'fr' then 'carte de fidélité' else 'loyalty card' end,
    v_today, v_today + v_settings.loyalty_valid_days
  )
  returning id into v_offer;
  return v_offer;
end;
$$;

-- At the end of the transaction that checks a customer in or completes their
-- visit (its items are saved by then).
create or replace function private.on_visit_loyalty()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.issue_loyalty_reward(new.contact_id);
  return null;
end;
$$;

create constraint trigger issue_loyalty_reward
  after insert or update of status on public.visits
  deferrable initially deferred
  for each row
  when (new.status in ('checked_in', 'in_progress', 'completed'))
  execute function private.on_visit_loyalty();

-- The card of one customer, for the screens and the receipt (current business, by Row-Level Security).
create or replace function public.contact_loyalty(p_contact_id uuid)
returns table (
  enabled             boolean,
  every               integer,
  discount_percent    integer,
  visits              integer,
  reward_id           uuid,
  reward_code         text,
  reward_valid_until  date
)
language plpgsql
stable
set search_path = ''
as $$
declare
  v_business  uuid;
  v_settings  public.business_settings;
  v_state     record;
begin
  select ct.business_id into v_business from public.contacts ct where ct.id = p_contact_id;
  if not found then
    return;
  end if;
  select * into v_settings from public.business_settings s where s.business_id = v_business;
  if not found then
    return;
  end if;
  select * into v_state
    from private.loyalty_state(p_contact_id, coalesce(v_settings.loyalty_started_at, 'infinity'::timestamptz),
                               (now() at time zone v_settings.timezone)::date);
  return query
  select v_settings.loyalty_enabled, v_settings.loyalty_every,
         -- A waiting reward keeps the percent it was given with.
         coalesce(v_state.reward_percent, v_settings.loyalty_discount_percent),
         v_state.visits, v_state.reward_id, v_state.reward_code, v_state.reward_valid_until;
end;
$$;

comment on function public.contact_loyalty(uuid) is
  'A customer''s loyalty card: visits counted toward the next reward (null while one waits), and the reward waiting (discount_percent is then its own).';


-- =============================================================================
-- 2. The "after a visit" automation
-- =============================================================================

-- {"days": 1-365, "category_ids": [uuid], "item_ids": [uuid], "skip_if_back": boolean}
create or replace function private.is_followup_config(p_config jsonb)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select jsonb_typeof(p_config) = 'object'
     and not exists (
       select 1 from jsonb_object_keys(p_config) k where k not in ('days', 'category_ids', 'item_ids', 'skip_if_back')
     )
     and (not (p_config ? 'days')
          or (jsonb_typeof(p_config -> 'days') = 'number' and (p_config ->> 'days') ~ '^[0-9]{1,3}$'
              and (p_config ->> 'days')::integer between 1 and 365))
     and (not (p_config ? 'skip_if_back') or jsonb_typeof(p_config -> 'skip_if_back') = 'boolean')
     and private.is_rule_list(p_config, 'category_ids', 'uuid')
     and private.is_rule_list(p_config, 'item_ids', 'uuid');
$$;

alter table public.automation_routines
  add column followup_config jsonb not null default '{}'::jsonb,
  drop constraint automation_routines_trigger_config,
  add constraint automation_routines_trigger_config check (
    case
      when type in ('birthday', 'special_date', 'inactivity_winback', 'smart_group', 'visit_followup') then send_time is not null
      else offset_hours is not null
    end
  ),
  add constraint automation_routines_followup_valid check (
    private.is_followup_config(followup_config)
    and (type = 'visit_followup') = (followup_config ? 'days')
  );

grant insert (followup_config), update (followup_config) on table public.automation_routines to authenticated;

-- A text cut to p_max characters at a word, with an ellipsis.
create or replace function private.cut_words(p_text text, p_max integer)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
           when p_text is null or char_length(p_text) <= p_max then p_text
           else coalesce(
                  nullif(regexp_replace(regexp_replace(left(p_text, p_max - 1), '\s+\S*$', ''), '[\s·,;:]+$', ''), ''),
                  left(p_text, p_max - 1)
                ) || '…'
         end;
$$;

-- Who an "after a visit" automation messages now: once a day from its
-- send_time, for visits completed N days ago (the 2 days before too, should a
-- day have been missed), once per visit day: one message per customer in a
-- run, none for a visit of a day already followed up.
create or replace function private.visit_followup_targets(p_routine public.automation_routines, p_limit integer)
returns table (contact_id uuid, appointment_id uuid, dedupe_key text, context jsonb)
language plpgsql
stable
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_settings   public.business_settings;
  v_marketing  boolean;
  v_language   text;
  v_today      date;
  v_days       integer := (p_routine.followup_config ->> 'days')::integer;
  v_cats       uuid[] := private.rule_texts(p_routine.followup_config, 'category_ids')::uuid[];
  v_items      uuid[] := private.rule_texts(p_routine.followup_config, 'item_ids')::uuid[];
  v_skip       boolean := coalesce((p_routine.followup_config ->> 'skip_if_back')::boolean, true);
begin
  select * into v_settings from public.business_settings s where s.business_id = p_routine.business_id;
  if not found or v_days is null or not private.daily_routine_is_due(p_routine, v_settings.timezone) then
    return;
  end if;
  select t.category = 'marketing', left(t.language, 2) into v_marketing, v_language
    from public.whatsapp_templates t where t.id = p_routine.template_id;
  v_marketing := coalesce(v_marketing, true);
  v_language := coalesce(v_language, v_settings.customer_language, 'en');
  v_today := (now() at time zone v_settings.timezone)::date;

  return query
  select f.contact_id, null::uuid, f.dedupe_key, f.context
    from (
  select distinct on (ct.id)
         ct.id as contact_id,
         v.id as visit_id,
         v.completed_at,
         format('followup:%s:%s', p_routine.id, v.id) as dedupe_key,
         private.routine_context(ct, null, v_settings, v_language) || jsonb_build_object(
           'visit_services', coalesce(it.services, it.anything, ''),
           'visit_date', private.customer_day(v.completed_at at time zone v_settings.timezone, v_language),
           -- A template value is one line: the notes of the visit's items, joined,
           -- kept short so that the message stays within WhatsApp's limits.
           'aftercare_notes', coalesce(private.cut_words(it.aftercare, 500), '')
         ) as context
    from public.visits v
    join public.contacts ct on ct.id = v.contact_id
   cross join lateral (
     select left(string_agg(distinct vi.item_name, ', ') filter (where vi.item_type = 'service'), 200) as services,
            left(string_agg(distinct vi.item_name, ', '), 200) as anything,
            btrim(regexp_replace(string_agg(distinct nullif(btrim(ci.aftercare_notes), ''), ' · '), '\s+', ' ', 'g')) as aftercare,
            bool_or(vi.catalog_item_id = any (v_items) or coalesce(vi.category_id, ci.category_id) = any (v_cats)) as chosen,
            bool_or(vi.item_type = 'service') as has_service,
            count(*) as n
       from public.visit_items vi
       left join public.catalog_items ci on ci.id = vi.catalog_item_id
      where vi.visit_id = v.id
   ) it
   where v.business_id = p_routine.business_id
     and v.status = 'completed'
     and v.completed_at is not null
     and (v.completed_at at time zone v_settings.timezone)::date between v_today - v_days - 2 and v_today - v_days
     and case
           when cardinality(v_cats) + cardinality(v_items) = 0 then coalesce(it.has_service, false) or it.n = 0
           else coalesce(it.chosen, false)
         end
     and (not v_marketing or (ct.marketing_opt_in and ct.marketing_stopped_at is null))
     and (not v_skip or (
           not exists (
             select 1 from public.visits w
              where w.contact_id = ct.id and w.status = 'completed' and w.completed_at > v.completed_at
           )
           and not exists (
             select 1 from public.appointments a
              where a.contact_id = ct.id and a.status in ('pending', 'confirmed') and a.start_time > now()
           )
         ))
     and not private.dedupe_key_taken(p_routine.business_id, format('followup:%s:%s', p_routine.id, v.id))
     -- Another visit of the same day already followed up: that day is done.
     and not exists (
       select 1 from public.visits w
        where w.contact_id = ct.id
          and w.id <> v.id
          and w.status = 'completed'
          and w.completed_at >= v.completed_at - interval '1 day'
          and w.completed_at <= v.completed_at + interval '1 day'
          and (w.completed_at at time zone v_settings.timezone)::date = (v.completed_at at time zone v_settings.timezone)::date
          and private.dedupe_key_taken(p_routine.business_id, format('followup:%s:%s', p_routine.id, w.id))
     )
   order by ct.id, v.completed_at, v.id
    ) f
   order by f.completed_at, f.visit_id
   limit p_limit;
end;
$$;

-- routine_targets as in 20261209220100_customer_intelligence.sql, with the after-a-visit automation.
create or replace function public.routine_targets(p_routine_id uuid, p_limit integer default 50)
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
  elsif v_routine.type = 'visit_followup' then
    return query select * from private.visit_followup_targets(v_routine, p_limit);
  else
    return query select * from private.routine_targets_before_groups(p_routine_id, p_limit);
  end if;
end;
$$;

-- due_routines and complete_routine_run as in 20261209220100_customer_intelligence.sql, with the
-- after-a-visit automation run like a birthday: due from its send_time, done for the day once run.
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
      if v_routine.type in ('birthday', 'special_date', 'smart_group', 'visit_followup') then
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
       (r.type in ('birthday', 'special_date', 'smart_group', 'visit_followup') and private.daily_routine_is_due(r, s.timezone))
       or (r.type = 'inactivity_winback' and private.winback_routine_is_due(r, s.timezone))
       or r.type not in ('birthday', 'special_date', 'inactivity_winback', 'smart_group', 'visit_followup')
     )
     and not exists (
       select 1 from public.messages m
        where m.automation_routine_id = p_routine_id and m.status = 'pending' and m.wamid is null
     );
  return found;
end;
$$;


-- =============================================================================
-- 3. Using an offer
-- =============================================================================

-- An offer is used on a visit of its own customer that ended after the offer
-- was given (or is still open): never on the visit that earned a loyalty
-- reward, nor on an older one.
create or replace function private.winback_offer_use_valid()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.redeemed_visit_id is not null
     and new.redeemed_visit_id is distinct from old.redeemed_visit_id
     and not exists (
       select 1 from public.visits v
        where v.id = new.redeemed_visit_id
          and v.contact_id = new.contact_id
          and (v.completed_at is null or v.completed_at > new.created_at)
     ) then
    raise exception 'This offer can only be used on a later visit of the same customer' using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

create trigger winback_offer_use_valid
  before update of redeemed_visit_id on public.winback_offers
  for each row execute function private.winback_offer_use_valid();

-- Offers change only through checkout (save_staff_visit) and redeem_winback_offer:
-- members can no longer mark one unused again, or move it, by hand.
drop policy "Members can update win-back offers" on public.winback_offers;
revoke update on table public.winback_offers from authenticated;

-- The win-back targeting of 20261207100100_checkout_analytics_booking_and_inbox.sql
-- (moved to private.routine_targets_before_groups by 20261209220100), where the
-- cooldown and the unanswered offers count win-back offers only: a loyalty
-- reward is not an answer to wait for.
create or replace function private.routine_targets_before_groups(p_routine_id uuid, p_limit integer default 50)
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
            and o.kind = 'winback'
            and o.status in ('issued', 'redeemed')
            and o.created_at > now() - make_interval(days => v_cooldown_days)
       )
       and (
         select count(*) from public.winback_offers o
          where o.business_id = v_routine.business_id
            and o.contact_id = ct.id
            and o.kind = 'winback'
            and o.created_at > clk.anchor_at
       ) < v_max_unanswered
       and not private.dedupe_key_taken(v_routine.business_id, k.key)
     order by clk.anchor_at asc, ct.id
     limit v_effective_limit;
  end if;
end;
$$;

comment on function private.routine_targets_before_groups(uuid, integer) is
  'Who a birthday, special-date, reminder, review or win-back automation messages now; called by public.routine_targets.';


-- =============================================================================
-- 4. Privileges
-- =============================================================================

revoke all on function
  private.loyalty_started(),
  private.is_service_visit(uuid),
  private.loyalty_state(uuid, timestamptz, date),
  private.issue_loyalty_reward(uuid),
  private.on_visit_loyalty(),
  private.is_followup_config(jsonb),
  private.cut_words(text, integer),
  private.visit_followup_targets(public.automation_routines, integer),
  private.winback_offer_use_valid()
from public;

-- The table's check, and the card as members see it (Row-Level Security decides what they read).
grant execute on function private.is_followup_config(jsonb) to authenticated, service_role;
grant execute on function private.is_service_visit(uuid), private.loyalty_state(uuid, timestamptz, date) to authenticated;
grant execute on function private.cut_words(text, integer), private.visit_followup_targets(public.automation_routines, integer) to service_role;
-- Runs inside checkout and redeem_winback_offer (as their owner), and for the worker.
grant execute on function private.winback_offer_use_valid() to service_role;

revoke all on function public.contact_loyalty(uuid) from public, anon, service_role;
grant execute on function public.contact_loyalty(uuid) to authenticated;
