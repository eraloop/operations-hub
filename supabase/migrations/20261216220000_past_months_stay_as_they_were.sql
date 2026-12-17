-- A month's profit is worked out from the expenses, cost prices and let-offs as they are kept now, so changing one of those changes a month that is
-- over. The sales themselves are the owner's once their day is over (20261216210000). These are the other three, which a manager could still do:
--
--   1. take an expense out of a month that is over, or put one back into it;
--   2. change what something sold in a month that is over had cost: a product's cost price ("it was always this", or its first price), or the cost
--      price of one unit that sold then;
--   3. undo a debt that was let off in a month that is over.
--
-- All three stay a manager's for the month that is going. So does writing down an expense for a day in a month that is over: bills come late.
-- They hold for somebody signed in who is not the owner; the server's own work is not asked.
--
-- And, under all of it (and under 20261216210000): where a day and a month begin is read from the business's time zone, so the time zone becomes the
-- owner's too. Otherwise it is moved for a minute, last month is this month again, and it is moved back.

-- The first day of the month it is now, for the business.
create or replace function private.month_start(p_business uuid)
returns date
language sql
stable
security definer
set search_path = ''
as $$
  select date_trunc('month', now() at time zone coalesce((select s.timezone from public.business_settings s where s.business_id = p_business), 'UTC'))::date;
$$;

revoke all on function private.month_start(uuid) from public, anon, authenticated;

-- Whether the months that are over are closed to whoever is asking: somebody signed in who is not the business's owner.
create or replace function private.past_months_are_the_owners(p_business uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or current_setting('role', true) is distinct from 'authenticated' then
    return false;
  end if;
  return not (p_business = any (private.owned_business_ids()));
end;
$$;

revoke all on function private.past_months_are_the_owners(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 1. An expense: taken off (set_expense_removed), or put back
-- ---------------------------------------------------------------------------

create or replace function private.expense_past_month()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (new.voided_at is null) = (old.voided_at is null) then
    return new;
  end if;
  if old.day >= private.month_start(old.business_id) or not private.past_months_are_the_owners(old.business_id) then
    return new;
  end if;
  -- A slip is still theirs to put right: taking off what they wrote down within the last hour (a late bill, typed wrong), and putting back what
  -- they took off within the last hour.
  if new.voided_at is not null and old.recorded_by = auth.uid() and old.created_at > now() - interval '1 hour' then
    return new;
  end if;
  if new.voided_at is null and old.voided_by = auth.uid() and old.voided_at > now() - interval '1 hour' then
    return new;
  end if;
  raise exception 'Only the owner can change a month that is over' using errcode = 'insufficient_privilege', hint = 'owner_changes_past_months';
end;
$$;

revoke all on function private.expense_past_month() from public, anon, authenticated;

create trigger expenses_past_month
  before update of voided_at on public.expenses
  for each row execute function private.expense_past_month();

-- ---------------------------------------------------------------------------
-- 2. Cost prices
-- ---------------------------------------------------------------------------

-- As in 20261216170000_expenses_and_profit.sql, except how far back "every sale there has been" goes when it is a manager who says it and the
-- product was sold in a month that is over: to the first of this month, and those months keep what they had.
create or replace function public.set_product_cost(p_item_id uuid, p_amount integer, p_always boolean default false)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_business uuid := private.current_business_id();
  v_tz       text;
  v_today    date;
  v_month    date;
  v_from     date := date '2000-01-01';
begin
  if v_business is null or not (v_business = any (private.managed_business_ids())) then
    raise exception 'Only the owner or a manager sets cost prices' using errcode = 'insufficient_privilege', hint = 'manager_only';
  end if;
  if p_amount is not null and p_amount not between 0 and 100000000 then
    raise exception 'An amount is a whole number of francs' using errcode = 'invalid_parameter_value', hint = 'bad_amount';
  end if;
  -- (the product's row is held: two people setting its price at once take turns)
  perform 1 from public.catalog_items ci where ci.id = p_item_id and ci.business_id = v_business and ci.item_type = 'product' for no key update;
  if not found then
    raise exception 'This product is not there' using errcode = 'no_data_found', hint = 'gone';
  end if;
  v_tz := coalesce((select s.timezone from public.business_settings s where s.business_id = v_business), 'UTC');
  v_today := (now() at time zone v_tz)::date;

  if coalesce(p_always, false) or not exists (select 1 from public.product_costs c where c.catalog_item_id = p_item_id) then
    v_month := private.month_start(v_business);
    -- A sale counts in the month it was first finished in, also while it is open again. A cancelled one counts nowhere.
    if private.past_months_are_the_owners(v_business) and exists (
      select 1
        from public.visit_items i
        join public.visits v on v.business_id = i.business_id and v.id = i.visit_id
       where i.business_id = v_business and i.catalog_item_id = p_item_id and i.item_type = 'product' and v.status <> 'cancelled'
         and coalesce(v.first_completed_at, v.completed_at) < (v_month::timestamp at time zone v_tz)) then
      v_from := v_month;
    end if;
    delete from public.product_costs c where c.catalog_item_id = p_item_id and c.from_day >= v_from;
    -- (what the lines before v_from leave it at may be the answer already)
    if private.product_cost_on(p_item_id, v_from) is distinct from p_amount then
      insert into public.product_costs (business_id, catalog_item_id, amount, from_day, set_by) values (v_business, p_item_id, p_amount, v_from, auth.uid());
    end if;
  elsif private.product_cost_on(p_item_id, v_today) is distinct from p_amount then
    insert into public.product_costs (business_id, catalog_item_id, amount, from_day, set_by) values (v_business, p_item_id, p_amount, v_today, auth.uid())
    on conflict (catalog_item_id, from_day) do update set amount = excluded.amount, set_by = excluded.set_by, set_at = now();
  end if;
end;
$$;

-- As in 20261216170000_expenses_and_profit.sql, plus: the cost price of a unit that sold in a month that is over is the owner's to change. Raises,
-- by hint, also: owner_changes_past_months.
create or replace function public.set_unit_cost(p_unit_id uuid, p_amount integer)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_business uuid := private.current_business_id();
begin
  if v_business is null or not (v_business = any (private.managed_business_ids())) then
    raise exception 'Only the owner or a manager sets cost prices' using errcode = 'insufficient_privilege', hint = 'manager_only';
  end if;
  if p_amount is not null and p_amount not between 0 and 100000000 then
    raise exception 'An amount is a whole number of francs' using errcode = 'invalid_parameter_value', hint = 'bad_amount';
  end if;
  -- (the unit's row is held: a sale of it and its cost price take turns)
  perform 1 from public.product_units u where u.id = p_unit_id and u.business_id = v_business for no key update;
  if not found then
    raise exception 'This unit is not there' using errcode = 'no_data_found', hint = 'gone';
  end if;
  if private.past_months_are_the_owners(v_business)
     and (select c.amount from public.unit_costs c where c.unit_id = p_unit_id) is distinct from p_amount
     and exists (
       select 1
         from public.visit_items i
         join public.visits v on v.business_id = i.business_id and v.id = i.visit_id
        where i.business_id = v_business and i.product_unit_id = p_unit_id and v.status <> 'cancelled'
          and coalesce(v.first_completed_at, v.completed_at)
              < (private.month_start(v_business)::timestamp at time zone coalesce((select s.timezone from public.business_settings s where s.business_id = v_business), 'UTC'))) then
    raise exception 'Only the owner can change a month that is over' using errcode = 'insufficient_privilege', hint = 'owner_changes_past_months';
  end if;
  if p_amount is null then
    delete from public.unit_costs c where c.unit_id = p_unit_id;
  else
    insert into public.unit_costs (unit_id, business_id, amount, set_by) values (p_unit_id, v_business, p_amount, auth.uid())
    on conflict (unit_id) do update set amount = excluded.amount, set_by = excluded.set_by, set_at = now();
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- 3. A debt that was let off (undo_owed_entry)
-- ---------------------------------------------------------------------------

create or replace function private.let_off_past_month()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if row(new.kind, new.amount, new.at, new.voided_at is null) is not distinct from row(old.kind, old.amount, old.at, old.voided_at is null) then
    return new;
  end if;
  if (old.at at time zone coalesce((select s.timezone from public.business_settings s where s.business_id = old.business_id), 'UTC'))::date
       < private.month_start(old.business_id)
     and private.past_months_are_the_owners(old.business_id) then
    raise exception 'Only the owner can change a month that is over' using errcode = 'insufficient_privilege', hint = 'owner_changes_past_months';
  end if;
  return new;
end;
$$;

revoke all on function private.let_off_past_month() from public, anon, authenticated;

create trigger owed_entries_past_month
  before update of kind, amount, at, voided_at on public.owed_entries
  for each row when (old.kind = 'forgiven')
  execute function private.let_off_past_month();

-- ---------------------------------------------------------------------------
-- 4. The time zone, which says when a day and a month are over
-- ---------------------------------------------------------------------------

create or replace function private.settings_timezone_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.timezone is not distinct from old.timezone
     or auth.uid() is null or current_setting('role', true) is distinct from 'authenticated' then
    return new;
  end if;
  -- (a platform admin sets it while adding a business: create_business)
  if new.business_id = any (private.owned_business_ids()) or private.is_platform_admin() then
    return new;
  end if;
  raise exception 'Only the business owner can change the time zone' using errcode = 'insufficient_privilege', hint = 'owner_changes_time_zone';
end;
$$;

revoke all on function private.settings_timezone_guard() from public, anon, authenticated;

create trigger settings_timezone_guard
  before update of timezone on public.business_settings
  for each row execute function private.settings_timezone_guard();
