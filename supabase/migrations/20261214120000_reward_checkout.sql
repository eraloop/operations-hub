-- Rewards at checkout, and the old loyalty card moved into a reward rule.
--
--   * A reward is used when a visit is completed with it: save_visit_with_reward wraps the checkout function (it
--     saves the visit, checks the discount is not more than the reward gives, and marks the reward used: all or
--     nothing). A reward and an offer cannot both be used on one visit, whichever is chosen first.
--   * A visit that is cancelled or reopened gives its reward back (a reward that ran out meanwhile gets a week more).
--   * The old loyalty card ("every Nth visit: a percent off") becomes a rule of the same shape, with the same
--     progress; the reward it had issued and not yet used moves over too. The old card is then turned off, and
--     cannot be switched on again (rewards are the one place for it).

-- ---------------------------------------------------------------------------
-- A reward whose visit is cancelled or reopened is given back
-- ---------------------------------------------------------------------------

create or replace function private.reward_back_on_reopen()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_today date;
begin
  select (now() at time zone coalesce(s.timezone, 'UTC'))::date into v_today from public.business_settings s where s.business_id = new.business_id;
  -- (one that ran out while the visit stood gets a week to be used again; it is not given back to be shown as waiting
  -- on a day already gone)
  update public.reward_grants
     set status = 'available', used_at = null, used_visit_id = null, valid_until = greatest(valid_until, coalesce(v_today, current_date) + 7)
   where used_visit_id = new.id and status = 'used';
  return null;
end;
$$;

create trigger reward_back_on_reopen after update of status on public.visits
  for each row when (old.status = 'completed' and new.status <> 'completed')
  execute function private.reward_back_on_reopen();

-- ---------------------------------------------------------------------------
-- One benefit on a visit: a reward or an offer
-- ---------------------------------------------------------------------------

create or replace function private.offer_not_with_reward()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (select 1 from public.reward_grants g where g.used_visit_id = new.redeemed_visit_id and g.status = 'used') then
    raise exception 'A reward and an offer cannot both be used on one visit' using errcode = 'check_violation', hint = 'one_benefit';
  end if;
  return new;
end;
$$;

create trigger offer_not_with_reward before insert or update of redeemed_visit_id on public.winback_offers
  for each row when (new.redeemed_visit_id is not null)
  execute function private.offer_not_with_reward();

-- ---------------------------------------------------------------------------
-- Checkout
-- ---------------------------------------------------------------------------

-- What a reward is worth on a saved visit: at most this much off. A percent or an amount comes off what is to pay
-- (the subtotal less what packages pay); a free item is the price of it on the visit (not a line a package pays);
-- "something else" is handed over by hand and takes nothing off.
create or replace function private.reward_value(p_grant public.reward_grants, p_visit_id uuid)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  with base as (
    select greatest(coalesce(v.subtotal_amount, 0) - coalesce(v.package_amount, 0), 0) as to_pay
      from public.visits v where v.id = p_visit_id
  )
  select coalesce(case p_grant.reward_kind
    when 'percent' then round(b.to_pay::bigint * p_grant.reward_percent / 100.0)::integer
    when 'amount' then least(p_grant.reward_amount, b.to_pay)
    -- (a line a package pays for is not the free one: the package already gave it)
    when 'free_item' then least(coalesce((
      select max(i.unit_price) from public.visit_items i
       where i.visit_id = p_visit_id and i.catalog_item_id = p_grant.reward_item_id and i.customer_package_id is null
    ), 0), b.to_pay)
    else 0
  end, 0)
  from base b;
$$;

-- Saves a visit as save_staff_visit does, using a reward the customer earned. Raises (and saves nothing), by hint:
-- reward_gone (no such reward), reward_not_theirs, reward_unavailable (used, taken back or run out), one_benefit
-- (an offer, or another reward, is on the visit), reward_later (earned after the visit), reward_worth_nothing (it would
-- take nothing off this visit: it is not used up for that), reward_discount_too_high.
create or replace function public.save_visit_with_reward(
  p_reward_grant_id    uuid,
  p_visit_id           uuid,
  p_contact_id         uuid,
  p_status             public.visit_status,
  p_items              jsonb                 default '[]'::jsonb,
  p_request_notes      text                  default null,
  p_staff_notes        text                  default null,
  p_served_by          uuid                  default null,
  p_payment_method     public.visit_payment_method default null,
  p_amount_paid        integer               default null,
  p_discount_amount    integer               default null,
  p_payment_reference  text                  default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_business uuid := private.current_business_id();
  v_grant    public.reward_grants;
  v_today    date;
  v_visit    uuid;
  v_contact  uuid;
  v_discount integer;
  v_value    integer;
  v_done_at  timestamptz;
  v_already  boolean;
begin
  if v_business is null or not (v_business = any (private.business_ids())) then
    raise exception 'Only members of the business can record visits' using errcode = 'insufficient_privilege';
  end if;
  -- The visit first, then the reward: the order the cancelling of a visit takes them in.
  if p_visit_id is not null then
    perform 1 from public.visits v where v.id = p_visit_id and v.business_id = v_business for update;
  end if;
  select * into v_grant from public.reward_grants g where g.id = p_reward_grant_id and g.business_id = v_business for update;
  if not found then
    raise exception 'No such reward' using errcode = 'no_data_found', hint = 'reward_gone';
  end if;
  v_today := (now() at time zone coalesce((select s.timezone from public.business_settings s where s.business_id = v_business), 'UTC'))::date;
  if p_contact_id is not null and v_grant.contact_id <> p_contact_id then
    raise exception 'This reward is another customer''s' using errcode = 'check_violation', hint = 'reward_not_theirs';
  end if;
  -- One benefit on a visit: not an offer, not another reward.
  if p_visit_id is not null and (
    exists (select 1 from public.winback_offers o where o.redeemed_visit_id = p_visit_id and o.status = 'redeemed')
    or exists (select 1 from public.reward_grants g where g.used_visit_id = p_visit_id and g.status = 'used' and g.id <> v_grant.id)
  ) then
    raise exception 'A visit has one reward or one offer, not both or two' using errcode = 'check_violation', hint = 'one_benefit';
  end if;
  -- Saving again a visit that already used it is fine; otherwise it must be waiting, and not run out.
  v_already := v_grant.status = 'used' and p_visit_id is not null and v_grant.used_visit_id = p_visit_id;
  if not v_already and (v_grant.status <> 'available' or v_grant.valid_until < v_today) then
    raise exception 'This reward cannot be used any more' using errcode = 'check_violation', hint = 'reward_unavailable';
  end if;

  v_visit := public.save_staff_visit(p_visit_id, p_contact_id, p_status, p_items, p_request_notes, p_staff_notes, null, p_served_by,
                                     p_payment_method, p_amount_paid, p_discount_amount, p_payment_reference);
  if p_status = 'completed' then
    select v.contact_id, coalesce(v.discount_amount, 0), v.completed_at into v_contact, v_discount, v_done_at from public.visits v where v.id = v_visit;
    if v_contact <> v_grant.contact_id then
      raise exception 'This reward is another customer''s' using errcode = 'check_violation', hint = 'reward_not_theirs';
    end if;
    v_value := private.reward_value(v_grant, v_visit);
    if v_discount > v_value then
      raise exception 'The discount is more than this reward gives' using errcode = 'check_violation', hint = 'reward_discount_too_high';
    end if;
    if not v_already then
      if v_done_at is not null and v_grant.earned_at > v_done_at then
        raise exception 'This reward was earned after this visit' using errcode = 'check_violation', hint = 'reward_later';
      end if;
      -- Not used up for nothing (the item is not on the visit, nothing is priced): "something else" is handed over.
      if v_value = 0 and v_grant.reward_kind <> 'other' then
        raise exception 'This reward takes nothing off this visit' using errcode = 'check_violation', hint = 'reward_worth_nothing';
      end if;
    end if;
    update public.reward_grants set status = 'used', used_at = coalesce(used_at, now()), used_visit_id = v_visit where id = v_grant.id;
  end if;
  return v_visit;
end;
$$;

-- ---------------------------------------------------------------------------
-- The old loyalty card, moved
-- ---------------------------------------------------------------------------

-- Makes a business's old loyalty card a reward rule, with the same progress, and turns the old card off. The
-- rule: "N-1 visits earn the percent" (the Nth visit gets it, as before), counted from the day the card began.
-- Its rewards: those used become used (a new card begins after their visit, as before); the latest one issued
-- and not used moves over as a waiting reward (the old offers are cancelled, so nothing is given twice); older
-- unused ones are not needed. Returns the rule made, or null when there was no card on. Called by migrations
-- only (not granted to anyone).
create or replace function private.migrate_legacy_loyalty(p_business_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_settings public.business_settings;
  v_rule     uuid := gen_random_uuid();
begin
  select * into v_settings from public.business_settings s where s.business_id = p_business_id for update;
  if not found or not v_settings.loyalty_enabled or v_settings.loyalty_started_at is null then
    return null;
  end if;
  -- A rule begins counting the day it is switched on; this one counts from the day the card began.
  alter table public.reward_rules disable trigger reward_rule_starts;
  insert into public.reward_rules (id, business_id, audience, kind, needed, window_kind, reward_kind, reward_percent, reward_valid_days, active, starts_on)
  values (v_rule, p_business_id, 'customers', 'visits', v_settings.loyalty_every - 1, 'none', 'percent', v_settings.loyalty_discount_percent,
          v_settings.loyalty_valid_days, true, (v_settings.loyalty_started_at at time zone v_settings.timezone)::date);
  alter table public.reward_rules enable trigger reward_rule_starts;

  insert into public.reward_grants (business_id, contact_id, rule_id, code, reward_kind, reward_percent, earned_at, valid_until, status, used_at,
                                    used_visit_id, source_count, imported)
  -- (A used one is not tied to its visit: that visit keeps its old offer, shown as before, and can be edited as any
  -- visit; the card begins again after that visit, as before.)
  select o.business_id, o.contact_id, v_rule, o.code, 'percent', o.discount_percent, o.created_at, o.valid_until,
         case o.status when 'redeemed' then 'used' else 'available' end,
         case o.status when 'redeemed' then coalesce(rv.completed_at, o.redeemed_at, o.created_at) end,
         null,
         1, true
    from public.winback_offers o
    left join public.visits rv on rv.id = o.redeemed_visit_id
   where o.business_id = p_business_id and o.kind = 'loyalty'
     and (o.status = 'redeemed'
          or (o.status = 'issued'
              and o.id = (select o2.id from public.winback_offers o2
                           where o2.business_id = p_business_id and o2.contact_id = o.contact_id and o2.kind = 'loyalty' and o2.status in ('issued', 'redeemed')
                           order by o2.created_at desc, o2.id desc limit 1)))
  on conflict (business_id, code) do nothing;

  update public.winback_offers set status = 'cancelled' where business_id = p_business_id and kind = 'loyalty' and status = 'issued';
  update public.business_settings set loyalty_enabled = false where business_id = p_business_id;
  return v_rule;
end;
$$;

-- Every business with a card on moves over now.
do $$
declare
  v_business uuid;
begin
  for v_business in select s.business_id from public.business_settings s where s.loyalty_enabled loop
    perform private.migrate_legacy_loyalty(v_business);
  end loop;
end;
$$;

-- The old card's settings are no longer the team's to change (its columns stay, with what it was).
revoke update (loyalty_enabled, loyalty_every, loyalty_discount_percent, loyalty_valid_days) on table public.business_settings from authenticated;

revoke all on function
  private.reward_back_on_reopen(), private.offer_not_with_reward(), private.reward_value(public.reward_grants, uuid), private.migrate_legacy_loyalty(uuid),
  public.save_visit_with_reward(uuid, uuid, uuid, public.visit_status, jsonb, text, text, uuid, public.visit_payment_method, integer, integer, text)
from public, anon, authenticated, service_role;
grant execute on function
  public.save_visit_with_reward(uuid, uuid, uuid, public.visit_status, jsonb, text, text, uuid, public.visit_payment_method, integer, integer, text)
to authenticated, service_role;
