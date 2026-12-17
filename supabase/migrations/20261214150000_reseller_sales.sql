-- Resellers sell for the shop (step 13). At checkout the team says who sold: a sale is recorded under the reseller's name
-- (attributions), the buyer stays the customer of the visit. Rewards for resellers can count those sales ("a reseller who makes
-- 5 sales of Laptops in one calendar year earns 10% off"), and the owner gets a monthly list of each reseller's sales.
--
-- One attribution table for what step 14 adds (invite links): kind 'sale' here. Rules of this table:
--   * the reseller must be marked as one, and cannot be the buyer (nobody earns on their own purchase);
--   * a visit has one seller; changing or removing it is the team's correction, recorded with who did it;
--   * a sale counts only while its visit stays completed and has something priced on it, and only for the reseller it is
--     recorded under (a correction takes it away from the first and gives it to the second).

create table public.attributions (
  id          uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  -- sale: the reseller sold the visit's items
  kind        text not null default 'sale',
  -- who the sale is recorded under
  referrer_id uuid not null,
  visit_id    uuid not null,
  recorded_by uuid references auth.users (id) on delete set null,
  created_at  timestamptz not null default now(),

  constraint attributions_kind_valid check (kind in ('sale')),
  constraint attributions_one_per_visit unique (visit_id, kind),
  constraint attributions_referrer_fkey foreign key (business_id, referrer_id)
    references public.contacts (business_id, id) on delete cascade,
  constraint attributions_visit_fkey foreign key (business_id, visit_id)
    references public.visits (business_id, id) on delete cascade
);

create index attributions_referrer_idx on public.attributions (business_id, referrer_id, created_at desc);

comment on table public.attributions is
  'Who a sale is recorded under (a reseller). Written through set_visit_sold_by only; the team reads it.';

alter table public.attributions enable row level security;
create policy "Members see who sold"
  on public.attributions for select to authenticated
  using (business_id = any ((select private.business_ids())::uuid[]));
revoke all on table public.attributions from public, anon, authenticated;
grant select on table public.attributions to authenticated;
grant all on table public.attributions to service_role;

-- ---------------------------------------------------------------------------
-- Only a reseller can sell, and not to themselves
-- ---------------------------------------------------------------------------

create or replace function private.attribution_valid()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_buyer    uuid;
  v_reseller boolean;
begin
  select v.contact_id into v_buyer from public.visits v where v.id = new.visit_id;
  if new.referrer_id = v_buyer then
    raise exception 'A reseller cannot sell to themselves' using errcode = 'check_violation', hint = 'self_sale';
  end if;
  select c.is_reseller into v_reseller from public.contacts c where c.id = new.referrer_id;
  if not coalesce(v_reseller, false) then
    raise exception 'Only a reseller can have sales under their name' using errcode = 'check_violation', hint = 'not_reseller';
  end if;
  return new;
end;
$$;

create trigger attribution_valid before insert or update of referrer_id, visit_id on public.attributions
  for each row execute function private.attribution_valid();

-- ---------------------------------------------------------------------------
-- "Sold by": its own function (the visit is saved as before)
-- ---------------------------------------------------------------------------

-- Records the visit's sale under a reseller, changes it, or (null) takes it away. Returns whether anything changed.
-- Raises: P0002 (no such visit), check_violation with a hint: not_reseller, self_sale.
create or replace function public.set_visit_sold_by(p_visit_id uuid, p_reseller_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_visit    public.visits;
  v_before   uuid;
  v_business uuid;
begin
  -- Whose visit it is first (nobody waits on another business's visit), then the visit itself, as the checkout does: the lock
  -- that keeps the visit from changing under us but not from being referred to by a reward being earned meanwhile.
  select v.business_id into v_business from public.visits v where v.id = p_visit_id;
  if v_business is null or not (v_business = any (private.business_ids()) or private.is_service_role()) then
    raise exception 'This visit does not exist' using errcode = 'no_data_found';
  end if;
  select v.* into v_visit from public.visits v where v.id = p_visit_id for no key update;
  if not found then
    raise exception 'This visit does not exist' using errcode = 'no_data_found';
  end if;
  select a.referrer_id into v_before from public.attributions a where a.visit_id = p_visit_id and a.kind = 'sale';
  if p_reseller_id is null then
    delete from public.attributions a where a.visit_id = p_visit_id and a.kind = 'sale';
    return v_before is not null;
  end if;
  if v_before = p_reseller_id then
    return false;
  end if;
  insert into public.attributions (business_id, kind, referrer_id, visit_id, recorded_by)
  values (v_visit.business_id, 'sale', p_reseller_id, p_visit_id, auth.uid())
  on conflict (visit_id, kind) do update set referrer_id = excluded.referrer_id, recorded_by = excluded.recorded_by, created_at = now();
  return true;
end;
$$;

-- ---------------------------------------------------------------------------
-- Rewards that count sales
-- ---------------------------------------------------------------------------

alter table public.reward_rules drop constraint reward_rules_kind_valid;
alter table public.reward_rules
  add constraint reward_rules_kind_valid check (kind in ('visits', 'items', 'sales')),
  add constraint reward_rules_sales_for_resellers check (kind <> 'sales' or audience = 'resellers');

-- Whether a visit is worth something: a line with a price, and not wholly discounted or paid by other means (the amount paid, when
-- the checkout has set one, is above nothing). The one test for a sale and for a friend's first visit.
create or replace function private.visit_has_value(p_visit_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.visit_items i where i.visit_id = p_visit_id and coalesce(i.unit_price, 0) > 0)
     and coalesce((
       select coalesce(v.amount_paid::bigint, case when v.subtotal_amount is null then null else greatest(v.subtotal_amount::bigint - coalesce(v.discount_amount, 0), 0) end)
         from public.visits v where v.id = p_visit_id
     ), 1) > 0;
$$;

-- As in 20261214110000_reward_rules.sql, plus sales: for a reseller, the completed visits recorded under their name that have
-- something worth money on them (and, when a category or item is named, a priced line of it), each counting once. Driven by the
-- reseller's own sales, not by every visit of the platform.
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

-- As in 20261214110000_reward_rules.sql, plus: a reward earned with sales is withdrawn (while unused and valid) when a
-- sale it was earned with is no longer recorded under its owner, or is no longer worth anything.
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

  -- A reward whose visits do not all count any more (cancelled, removed, a sale moved to another reseller) is withdrawn if it
  -- was not used and has not run out (one that ran out already ended its card: cancelling an old visit does not give a new
  -- reward), and if it has visits of its own (one moved over from the old loyalty card has none).
  for v_grant in
    select * from public.reward_grants g
     where g.contact_id = p_contact_id and g.status = 'available' and g.valid_until >= v_today and not g.imported
  loop
    -- (A visit counts for the reward if it is still completed and is their own, or a sale still recorded under them that is still worth
    -- something: whatever the rule has become since it was earned.)
    if (select count(*) from public.reward_grant_sources s join public.visits v on v.id = s.visit_id
         where s.grant_id = v_grant.id and v.status = 'completed'
           and (v.contact_id = p_contact_id
                or (exists (select 1 from public.attributions a where a.visit_id = v.id and a.kind = 'sale' and a.referrer_id = p_contact_id)
                    and private.visit_has_value(v.id)))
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

-- Several customers' rewards looked at in one order (smallest id first), so that two visits saved at the same moment, one
-- of which is the other's buyer or seller, never wait for each other in a circle.
create or replace function private.evaluate_rewards_of(p_contacts uuid[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  for v_id in select distinct c from unnest(p_contacts) c where c is not null order by c loop
    perform private.evaluate_rewards(v_id);
  end loop;
end;
$$;

-- As in 20261214110000_reward_rules.sql, plus the reseller a visit's sale is recorded under (a cancelled sale takes it away).
create or replace function private.on_visit_rewards()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.evaluate_rewards_of(
    array_append((select coalesce(array_agg(a.referrer_id), '{}') from public.attributions a where a.visit_id = new.id), new.contact_id)
  );
  return null;
end;
$$;

-- Who a sale is recorded under changing (or being taken away) changes their count, and the old reseller's.
create or replace function private.on_attribution_rewards()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.evaluate_rewards_of(array[case when tg_op <> 'INSERT' then old.referrer_id end, case when tg_op <> 'DELETE' then new.referrer_id end]);
  return null;
end;
$$;

create constraint trigger evaluate_rewards_attribution
  after insert or update of referrer_id or delete on public.attributions
  deferrable initially deferred
  for each row
  execute function private.on_attribution_rewards();

-- As in 20261214110000_reward_rules.sql, plus: a reseller whose count comes from sales (and who may have bought nothing
-- themselves) is on the board too.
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
  v_since    timestamp;
begin
  if v_business is null or not (v_business = any (private.business_ids())) then
    raise exception 'No business' using errcode = 'insufficient_privilege';
  end if;
  select coalesce(s.timezone, 'UTC') into v_tz from public.business_settings s where s.business_id = v_business;
  v_since := (select min(r.starts_on) from public.reward_rules r where r.business_id = v_business and r.active)::timestamp - interval '1 day';
  select coalesce(jsonb_agg(closest.entry order by closest.share desc, closest.window_end nulls last), '[]'::jsonb) into v_close
    from (
      select jsonb_build_object('contact_id', c.id, 'name', coalesce(nullif(btrim(c.full_name), ''), c.whatsapp_profile_name, c.phone_e164),
               'rule_id', p.rule_id, 'counted', p.counted, 'needed', p.needed, 'window_end', p.window_end) as entry,
             p.counted::numeric / p.needed as share, p.window_end
        from public.contacts c
        cross join lateral private.reward_progress(c.id) p
       where c.business_id = v_business and p.state = 'counting' and p.counted > 0
         -- (only customers with a visit, or a sale recorded under them, since the first active rule began: the others cannot be counting)
         and (
           exists (
             select 1 from public.visits v
              where v.contact_id = c.id and v.status = 'completed' and v.completed_at >= v_since
           )
           or exists (
             select 1 from public.attributions a join public.visits v on v.id = a.visit_id
              where a.business_id = v_business and a.referrer_id = c.id and a.kind = 'sale' and v.status = 'completed' and v.completed_at >= v_since
           )
           -- (a customer who has brought friends: they count by their friends' visits, and may have had none of their own)
           or exists (
             select 1 from public.attributions a
              where a.business_id = v_business and a.referrer_id = c.id and a.kind = 'invite'
           )
         )
       order by p.counted::numeric / p.needed desc
       limit 100
    ) closest;
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', g.id, 'contact_id', g.contact_id, 'name', coalesce(nullif(btrim(c.full_name), ''), c.whatsapp_profile_name, c.phone_e164),
           'rule_id', g.rule_id, 'code', case when g.status = 'pending' then null else g.code end, 'status', g.status, 'earned_at', g.earned_at, 'earned_on', (g.earned_at at time zone coalesce(v_tz, 'UTC'))::date,
           'valid_until', g.valid_until,
           'used_at', g.used_at, 'withdrawn_reason', g.withdrawn_reason, 'reward_kind', g.reward_kind, 'reward_percent', g.reward_percent,
           'reward_amount', g.reward_amount, 'reward_item_name', g.reward_item_name, 'reward_text', g.reward_text
         ) order by g.earned_at desc), '[]'::jsonb) into v_earned
    from (select * from public.reward_grants where business_id = v_business order by earned_at desc limit 100) g
    join public.contacts c on c.id = g.contact_id;
  return jsonb_build_object('close', v_close, 'earned', v_earned);
end;
$$;

-- ---------------------------------------------------------------------------
-- The monthly list: each reseller's sales in a period (the team's: the owner pays commission from it)
-- ---------------------------------------------------------------------------

-- (For the owner.) The sales recorded under resellers whose visit was completed from p_from (included) to p_to (excluded), days of the
-- business's own time zone, newest first. A period of more than a year is refused.
create or replace function public.reseller_sales(p_from date, p_to date)
returns table (reseller_id uuid, reseller_name text, visit_id uuid, sold_at timestamptz, buyer_name text, items text, subtotal bigint, discount bigint, paid bigint)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_business uuid := private.current_business_id();
  v_tz       text;
begin
  -- The owner's: what is sold, discounted and paid is what staff do not see in the analytics either.
  if v_business is null or not (v_business = any (private.owned_business_ids())) then
    raise exception 'No business' using errcode = 'insufficient_privilege';
  end if;
  if p_from is null or p_to is null or p_to <= p_from or p_to - p_from > 366 then
    raise exception 'A period of one year at most' using errcode = 'invalid_parameter_value';
  end if;
  select coalesce(s.timezone, 'UTC') into v_tz from public.business_settings s where s.business_id = v_business;
  v_tz := coalesce(v_tz, 'UTC');
  return query
  select a.referrer_id,
         coalesce(nullif(btrim(r.full_name), ''), r.whatsapp_profile_name, r.phone_e164, case when r.whatsapp_username is not null then '@' || r.whatsapp_username end, 'A reseller'),
         v.id, v.completed_at,
         coalesce(nullif(btrim(b.full_name), ''), b.whatsapp_profile_name, b.phone_e164, case when b.whatsapp_username is not null then '@' || b.whatsapp_username end, 'A customer'),
         (select string_agg(i.item_name || case when i.quantity > 1 then ' x' || i.quantity else '' end, ', ' order by i.created_at, i.id)
            from public.visit_items i where i.visit_id = v.id),
         coalesce(v.subtotal_amount::bigint, (select sum(i.unit_price::bigint * i.quantity)::bigint from public.visit_items i where i.visit_id = v.id), 0::bigint),
         coalesce(v.discount_amount, 0)::bigint,
         v.amount_paid::bigint
    from public.attributions a
    join public.visits v on v.id = a.visit_id and v.status = 'completed'
    join public.contacts r on r.id = a.referrer_id
    join public.contacts b on b.id = v.contact_id
   where a.business_id = v_business and a.kind = 'sale'
     and v.completed_at >= (p_from::timestamp at time zone v_tz)
     and v.completed_at < (p_to::timestamp at time zone v_tz)
   order by v.completed_at desc, v.id
   limit 5000;
end;
$$;

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------

revoke all on function
  private.attribution_valid(), private.evaluate_rewards_of(uuid[]), private.on_attribution_rewards(), private.visit_has_value(uuid),
  public.set_visit_sold_by(uuid, uuid), public.reseller_sales(date, date)
from public, anon, authenticated;

grant execute on function public.set_visit_sold_by(uuid, uuid), public.reseller_sales(date, date) to authenticated, service_role;
