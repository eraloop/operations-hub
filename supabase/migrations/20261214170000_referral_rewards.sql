-- Rewards for bringing friends (step 15). A rule can count FRIENDS: each friend the customer brought (an invitation recorded in
-- attributions) counts once, with the friend's first visit that is worth something, within the rule's window like any other rule.
--
-- What a business gives for friends it approves first: when the number is reached, the reward waits as PENDING (the customer
-- sees that it is being looked at, nobody can use it) until the owner approves it (it becomes a normal reward, good for its
-- days from that day, and the customer is told) or declines it (the friends it was earned with are not counted again). A
-- pending reward whose friends stop counting (a visit cancelled) goes away by itself, like any other.

alter table public.reward_grants drop constraint reward_grants_status_valid;
alter table public.reward_grants add constraint reward_grants_status_valid check (status in ('pending', 'available', 'used', 'withdrawn'));

alter table public.reward_rules drop constraint reward_rules_kind_valid;
alter table public.reward_rules
  add constraint reward_rules_kind_valid check (kind in ('visits', 'items', 'sales', 'friends')),
  add constraint reward_rules_friends_untargeted check (kind <> 'friends' or (target_category_id is null and target_item_id is null));

-- What a friend's first visit must be worth to count (paid, in francs): nothing asked when empty. For friends only.
alter table public.reward_rules add column min_spend integer;
alter table public.reward_rules add constraint reward_rules_min_spend_valid check (min_spend is null or (kind = 'friends' and min_spend between 1 and 100000000));
comment on column public.reward_rules.min_spend is
  'friends rules: a friend''s first visit counts only if at least this was paid (an invitation is cheap to fake; this is not).';

-- When the owner approved a reward that waited (from then it is the customer's: a friend's visit that stops counting later no longer
-- takes it back), and, for one the owner declined, the moment its card counted up to (friends who came while it waited are for the
-- next card).
alter table public.reward_grants add column approved_at timestamptz, add column counted_until timestamptz;
alter table public.reward_grants add constraint reward_grants_approved_valid check (approved_at is null or status in ('available', 'used', 'withdrawn'));

-- As in 20261214110000_reward_rules.sql, plus: after a reward the owner declined, the card begins after the last friend it counted
-- (not after the day of the decision).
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
                   when 'withdrawn' then coalesce(g.counted_until, g.withdrawn_at)
                   else ((g.valid_until + 1)::timestamp at time zone p_tz) - interval '1 microsecond'
                 end)
        from public.reward_grants g
       where g.rule_id = p_rule.id and g.contact_id = p_contact and (g.status in ('used', 'available') or (g.status = 'withdrawn' and g.taken_back))
    ), '-infinity'::timestamptz)
  );
$$;

-- The last moment a reward's card counted up to: the latest of the visits it was earned with.
create or replace function private.grant_counted_until(p_grant_id uuid)
returns timestamptz
language sql
stable
security definer
set search_path = ''
as $$
  select max(v.completed_at) from public.reward_grant_sources s join public.visits v on v.id = s.visit_id where s.grant_id = p_grant_id;
$$;

-- What was paid for a visit: the amount the checkout set, else what it came to after the discount, else what its lines add up to.
create or replace function private.visit_paid(p_visit_id uuid)
returns bigint
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
           v.amount_paid::bigint,
           case when v.subtotal_amount is null then null else greatest(v.subtotal_amount::bigint - coalesce(v.discount_amount, 0), 0) end,
           (select sum(i.unit_price::bigint * i.quantity)::bigint from public.visit_items i where i.visit_id = v.id),
           0::bigint)
    from public.visits v where v.id = p_visit_id;
$$;

-- As in 20261214110000_reward_rules.sql, plus the minimum spend: changing what a rule counts makes it count from today.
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
     or (old.audience, old.kind, old.target_category_id, old.target_item_id, old.needed, old.window_kind, old.window_months, old.calendar_period, old.min_spend)
        is distinct from
        (new.audience, new.kind, new.target_category_id, new.target_item_id, new.needed, new.window_kind, new.window_months, new.calendar_period, new.min_spend)
  then
    new.starts_on := (now() at time zone coalesce(v_tz, 'UTC'))::date;
  else
    new.starts_on := old.starts_on;
  end if;
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- The engine, with friends
-- ---------------------------------------------------------------------------

-- As in 20261214150000_reseller_sales.sql, plus friends.
create or replace function private.reward_qualifying(p_rule public.reward_rules, p_contact uuid, p_after timestamptz)
returns table (visit_id uuid, done_at timestamptz, weight integer)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if p_rule.kind = 'sales' then
    return query
    select v.id, v.completed_at, 1
      from public.attributions a
      join public.visits v on v.id = a.visit_id and v.business_id = a.business_id
     where a.business_id = p_rule.business_id and a.referrer_id = p_contact and a.kind = 'sale'
       and v.status = 'completed' and v.completed_at is not null and v.completed_at > p_after
       and private.visit_has_value(v.id)
       and exists (
         select 1 from public.visit_items i
          where i.visit_id = v.id and coalesce(i.unit_price, 0) > 0
            and (p_rule.target_category_id is null or i.category_id = p_rule.target_category_id)
            and (p_rule.target_item_id is null or i.catalog_item_id = p_rule.target_item_id));
    return;
  end if;
  if p_rule.kind = 'friends' then
    -- Each friend the customer brought counts once, with their first visit that is worth something (and at least what the rule asks to
    -- be paid), within sixty days of the day they were recorded as brought: the visit the friend counts by.
    return query
    select fv.id, fv.completed_at, 1
      from public.attributions a
      cross join lateral (
        select v.id, v.completed_at from public.visits v
         where v.contact_id = a.invitee_id and v.status = 'completed' and v.completed_at is not null
           and v.completed_at >= a.created_at and v.completed_at <= a.created_at + interval '60 days'
           and private.visit_has_value(v.id)
           and (p_rule.min_spend is null or private.visit_paid(v.id) >= p_rule.min_spend)
         order by v.completed_at, v.id
         limit 1
      ) fv
     where a.business_id = p_rule.business_id and a.referrer_id = p_contact and a.kind = 'invite' and fv.completed_at > p_after;
    return;
  end if;
  return query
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
end;
$$;

-- As in 20261214150000_reseller_sales.sql, plus: a reward earned with friends is withdrawn when a friend's visit no longer counts;
-- one waiting for approval is kept open (it blocks a second card, and is withdrawn the same way); what friends earn starts pending.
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
  v_rkind    text;
  v_rmin     integer;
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
     and not exists (select 1 from public.reward_grants g where g.contact_id = p_contact_id and g.status in ('available', 'pending')) then
    return 0;
  end if;

  perform pg_advisory_xact_lock(hashtextextended('rewards:' || p_contact_id::text, 0));
  v_today := (now() at time zone v_tz)::date;

  -- A reward whose visits do not all count any more (cancelled, removed, a sale moved to another reseller) is withdrawn if it
  -- was not used and has not run out (one that ran out already ended its card: cancelling an old visit does not give a new
  -- reward), and if it has visits of its own (one moved over from the old loyalty card has none).
  for v_grant in
    select * from public.reward_grants g
     where g.contact_id = p_contact_id and not g.imported
       -- (one the owner approved is the customer's: it is not taken back for what happens to a friend's visit afterwards)
       and ((g.status = 'available' and g.valid_until >= v_today and g.approved_at is null) or g.status = 'pending')
  loop
    select r.kind, r.min_spend into v_rkind, v_rmin from public.reward_rules r where r.id = v_grant.rule_id;
    -- (A visit counts for the reward if it is still completed and is their own, or a sale still recorded under them that is still worth
    -- something: whatever the rule has become since it was earned.)
    if (select count(*) from public.reward_grant_sources s join public.visits v on v.id = s.visit_id
         where s.grant_id = v_grant.id and v.status = 'completed'
           and (v.contact_id = p_contact_id
                or (exists (select 1 from public.attributions a where a.visit_id = v.id and a.kind = 'sale' and a.referrer_id = p_contact_id)
                    and private.visit_has_value(v.id))
                -- a friend's visit, for a reward of friends: the friend is still brought by them, and the visit is still worth something (and
                -- what the rule asks to be paid)
                or (coalesce(v_rkind, 'friends') = 'friends'
                    and exists (select 1 from public.attributions a where a.invitee_id = v.contact_id and a.kind = 'invite' and a.referrer_id = p_contact_id)
                    and private.visit_has_value(v.id)
                    and (v_rmin is null or private.visit_paid(v.id) >= v_rmin)))
       ) < v_grant.source_count then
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
       where g.rule_id = v_rule.id and g.contact_id = p_contact_id
         and ((g.status = 'available' and g.valid_until >= v_today) or g.status = 'pending')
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
      reward_text, valid_until, source_count, earned_by_visit, status
    )
    values (
      v_contact.business_id, p_contact_id, v_rule.id, v_code,
      v_rule.reward_kind, v_rule.reward_percent, v_rule.reward_amount, v_rule.reward_item_id, v_item, v_rule.reward_text,
      v_today + v_rule.reward_valid_days, cardinality(v_card.visit_ids), v_card.visit_ids[cardinality(v_card.visit_ids)],
      -- (what friends earn waits for the owner's approval; the days it is good for start then)
      case when v_rule.kind = 'friends' then 'pending' else 'available' end
    )
    returning id into v_new;
    insert into public.reward_grant_sources (grant_id, business_id, visit_id)
    select v_new, v_contact.business_id, unnest(v_card.visit_ids);
    v_made := v_made + 1;
  end loop;
  return v_made;
end;
$$;

-- As in 20261214110000_reward_rules.sql, plus: a reward waiting for approval is a state of its own (pending).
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
     where g.rule_id = v_rule.id and g.contact_id = p_contact_id
       and ((g.status = 'available' and g.valid_until >= v_today) or g.status = 'pending')
     order by g.earned_at desc limit 1;
    if found then
      return query select v_rule.id, case when v_open.status = 'pending' then 'pending' else 'waiting' end, v_rule.needed, v_rule.needed, null::timestamptz, null::date, v_open.id;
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

-- As in 20261214150000_reseller_sales.sql, plus the customer who brought the visit's customer (a friend's visit counts for them).
create or replace function private.on_visit_rewards()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.evaluate_rewards_of(
    array_append(
      array_cat(
        (select coalesce(array_agg(a.referrer_id), '{}') from public.attributions a where a.visit_id = new.id),
        (select coalesce(array_agg(a.referrer_id), '{}') from public.attributions a where a.invitee_id = new.contact_id and a.kind = 'invite')
      ),
      new.contact_id
    )
  );
  return null;
end;
$$;

-- As in 20261214110000_reward_rules.sql, plus the customer who brought them (a friend's visit removed changes their count).
create or replace function private.on_visit_removed_rewards()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.evaluate_rewards_of(
    array_append((select coalesce(array_agg(a.referrer_id), '{}') from public.attributions a where a.invitee_id = old.contact_id and a.kind = 'invite'), old.contact_id)
  );
  return null;
end;
$$;

-- ---------------------------------------------------------------------------
-- The owner's decision
-- ---------------------------------------------------------------------------

-- Approves (the reward becomes usable, for the same number of days as the rule gave, from today; and from then it is the customer's) or
-- declines (it is taken back, and the next card begins after the friends it counted) a reward that waits. The friends it was earned with
-- are looked at again first: if they do not all count any more, it goes away instead and false is returned. Otherwise true. Raises:
-- no_data_found (no such reward, or not the owner's), check_violation with the hint not_pending (it was decided already, or went away
-- earlier), invalid_parameter_value (neither approve nor decline).
create or replace function public.decide_pending_reward(p_grant_id uuid, p_approve boolean, p_reason text default null)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_grant public.reward_grants;
  v_tz    text;
  v_today date;
  v_span  integer;
begin
  if p_approve is null then
    raise exception 'Approve or decline' using errcode = 'invalid_parameter_value';
  end if;
  select * into v_grant from public.reward_grants g where g.id = p_grant_id;
  if not found or not (v_grant.business_id = any (private.owned_business_ids()) or private.is_service_role()) then
    raise exception 'No such reward' using errcode = 'no_data_found';
  end if;
  -- One customer's rewards at a time, as when a visit is saved: that lock first, then the reward (never the other way round).
  perform pg_advisory_xact_lock(hashtextextended('rewards:' || v_grant.contact_id::text, 0));
  select * into v_grant from public.reward_grants g where g.id = p_grant_id for update;
  if v_grant.status <> 'pending' then
    raise exception 'This reward is not waiting for a decision' using errcode = 'check_violation', hint = 'not_pending';
  end if;
  select coalesce(s.timezone, 'UTC') into v_tz from public.business_settings s where s.business_id = v_grant.business_id;
  v_tz := coalesce(v_tz, 'UTC');
  v_today := (now() at time zone v_tz)::date;
  if p_approve then
    -- A friend's visit may have been cancelled since: look again before it becomes the customer's.
    perform private.evaluate_rewards(v_grant.contact_id);
    select * into v_grant from public.reward_grants g where g.id = p_grant_id;
    if v_grant.status <> 'pending' then
      -- (it went away just now: that stays, so no error is raised to undo it)
      return false;
    end if;
    v_span := greatest(v_grant.valid_until - (v_grant.earned_at at time zone v_tz)::date, 1);
    -- (earned now, as far as the customer is concerned: it cannot be applied to a visit that was completed while it waited)
    update public.reward_grants set status = 'available', valid_until = v_today + v_span, earned_at = now(), approved_at = now() where id = p_grant_id;
  else
    update public.reward_grants
       set status = 'withdrawn', withdrawn_at = now(), taken_back = true,
           counted_until = coalesce(private.grant_counted_until(p_grant_id), now()),
           withdrawn_reason = coalesce(nullif(left(btrim(coalesce(p_reason, '')), 200), ''), 'Not approved')
     where id = p_grant_id;
  end if;
  return true;
end;
$$;

-- The customer is told when it is approved, as for a reward earned at once (the trigger of the first one is on insert).
create trigger push_reward_approved after update of status on public.reward_grants
  for each row when (old.status = 'pending' and new.status = 'available' and not new.imported)
  execute function private.push_reward_earned();

-- The rewards waiting for the owner's decision, with who they were earned with: the friends (names, numbers, the day each came to a first
-- visit, what they paid). Days are the business's own. The owner's.
create or replace function public.pending_rewards()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_business uuid := private.current_business_id();
  v_tz       text;
begin
  if v_business is null or not (v_business = any (private.owned_business_ids())) then
    raise exception 'No business' using errcode = 'insufficient_privilege';
  end if;
  select coalesce(s.timezone, 'UTC') into v_tz from public.business_settings s where s.business_id = v_business;
  v_tz := coalesce(v_tz, 'UTC');
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', g.id, 'contact_id', g.contact_id,
             'name', coalesce(nullif(btrim(c.full_name), ''), c.whatsapp_profile_name, c.phone_e164, case when c.whatsapp_username is not null then '@' || c.whatsapp_username end, 'A customer'),
             'phone', c.phone_e164,
             'rule_id', g.rule_id, 'earned_at', g.earned_at, 'earned_on', (g.earned_at at time zone v_tz)::date, 'source_count', g.source_count,
             'reward', jsonb_build_object('kind', g.reward_kind, 'percent', g.reward_percent, 'amount', g.reward_amount, 'item', g.reward_item_name, 'text', g.reward_text),
             'friends', coalesce((
               select jsonb_agg(jsonb_build_object(
                        'contact_id', f.id,
                        'name', coalesce(nullif(btrim(f.full_name), ''), f.whatsapp_profile_name, f.phone_e164, case when f.whatsapp_username is not null then '@' || f.whatsapp_username end, 'A customer'),
                        'phone', f.phone_e164,
                        'at', v.completed_at, 'on', (v.completed_at at time zone v_tz)::date, 'via', a.via, 'paid', private.visit_paid(v.id)
                      ) order by v.completed_at)
                 from public.reward_grant_sources s
                 join public.visits v on v.id = s.visit_id and v.status = 'completed'
                 join public.contacts f on f.id = v.contact_id
                 join public.attributions a on a.invitee_id = f.id and a.kind = 'invite'
                where s.grant_id = g.id and f.id <> g.contact_id
             ), '[]'::jsonb)
           ) order by g.earned_at)
      from public.reward_grants g
      join public.contacts c on c.id = g.contact_id
     where g.business_id = v_business and g.status = 'pending'
  ), '[]'::jsonb);
end;
$$;

-- As in 20261214110000_reward_rules.sql, plus what a friends rule asks to be paid (so that the customer is told).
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
               'calendar_period', r.calendar_period, 'min_spend', r.min_spend,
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

-- The owner is told by the sidebar when a reward waits: the live count reads the grants (rows the team sees), so they are published.
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime' and not puballtables) then
    if not exists (
      select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'reward_grants'
    ) then
      alter publication supabase_realtime add table public.reward_grants;
    end if;
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------

revoke all on function public.decide_pending_reward(uuid, boolean, text), public.pending_rewards(), private.visit_paid(uuid), private.grant_counted_until(uuid), public.customer_rewards(uuid, uuid) from public, anon, authenticated;
grant execute on function public.customer_rewards(uuid, uuid) to service_role;
grant execute on function public.decide_pending_reward(uuid, boolean, text), public.pending_rewards() to authenticated, service_role;
