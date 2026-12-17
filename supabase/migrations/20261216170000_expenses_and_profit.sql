-- Expenses and profit: what the business spends, what its products cost it, and whether a month made money.
--
-- Three things are kept:
--   expenses       money spent, on a day, for something (rent, supplies, a taxi), paid in some way. "From the drawer" is cash out of the till:
--                  End of day takes it off what should be in the drawer by itself.
--   product_costs  what one of a product costs the business, from a day on. A first price holds for all the sales before it too; a price
--                  that changes holds from that day, so last month's profit does not move when the supplier's price does.
--   unit_costs     what one particular unit cost (a laptop with its own serial number). It comes before the product's price.
--
-- A month's profit is: what was sold (finished visits, what a customer left owing included, and prepaid packages), less what the products
-- sold cost, less the month's expenses, less what customers were let off. Stock bought to sell is not taken off as an expense (it comes off
-- as each thing sells, at its cost), and neither is money the owner took for themselves.
--
-- All of it is for the owner and managers: staff see none of it, neither wages nor margins. Everything is written through the functions below.

create table public.expenses (
  id          uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  -- The business's own day (its time zone).
  day         date not null,
  amount      integer not null,
  category    text not null,
  paid_from   text not null,
  note        text,
  created_at  timestamptz not null default now(),
  recorded_by uuid references auth.users (id) on delete set null,
  -- An expense taken off again stays, to be put back or looked up; it counts nowhere.
  voided_at   timestamptz,
  voided_by   uuid references auth.users (id) on delete set null,
  -- The screen's own id for one press of a button: a second request with it records nothing.
  request_id  uuid,

  constraint expenses_amount_valid check (amount between 1 and 1000000000),
  constraint expenses_category_valid check (category in ('supplies', 'rent', 'wages', 'transport', 'utilities', 'phone', 'advertising', 'taxes', 'other', 'stock', 'owner')),
  constraint expenses_paid_from_valid check (paid_from in ('drawer', 'cash', 'mtn_momo', 'orange_money', 'bank_transfer', 'card', 'other')),
  constraint expenses_note_valid check (note is null or char_length(note) <= 200)
);

create unique index expenses_request_once on public.expenses (business_id, request_id) where request_id is not null;
create index expenses_day_idx on public.expenses (business_id, day desc, created_at desc) where voided_at is null;

comment on table public.expenses is 'Money the business spent, day by day (owners and managers). Written through add_expense and set_expense_removed only.';

-- Postgres plans with statistics taken over every business's rows, and the API will say how many rows it expects a query to find. Without
-- this, anybody signed in could try amounts one by one and learn which salaries are paid, row security or not.
alter table public.expenses
  alter column note set statistics 0,
  alter column amount set statistics 0,
  alter column category set statistics 0,
  alter column paid_from set statistics 0;

alter table public.expenses enable row level security;
create policy "Owners and managers read the expenses"
  on public.expenses for select to authenticated
  using (business_id = any ((select private.managed_business_ids())::uuid[]));
revoke all on table public.expenses from public, anon, authenticated;
grant select on table public.expenses to authenticated;
grant all on table public.expenses to service_role;

-- What a product costs the business. Its own table, because the catalog and the units are read by the whole team and margins are not theirs.
create table public.product_costs (
  id              uuid primary key default gen_random_uuid(),
  business_id     uuid not null references public.businesses (id) on delete cascade,
  catalog_item_id uuid not null,
  -- Null: from this day on nobody says what it costs (the price was taken off).
  amount          integer,
  -- From this day on, until a later line. The first line of a product is from 1 January 2000: it holds for everything before it.
  from_day        date not null,
  set_by          uuid references auth.users (id) on delete set null,
  set_at          timestamptz not null default now(),

  constraint product_costs_day_once unique (catalog_item_id, from_day),
  constraint product_costs_amount_valid check (amount between 0 and 100000000),
  constraint product_costs_item_fkey foreign key (business_id, catalog_item_id)
    references public.catalog_items (business_id, id) on delete cascade
);

create index product_costs_business_idx on public.product_costs (business_id);

comment on table public.product_costs is 'What one of a product costs the business, from a day on (owners and managers). Written through set_product_cost only.';

create table public.unit_costs (
  unit_id     uuid primary key,
  business_id uuid not null references public.businesses (id) on delete cascade,
  amount      integer not null,
  set_by      uuid references auth.users (id) on delete set null,
  set_at      timestamptz not null default now(),

  constraint unit_costs_amount_valid check (amount between 0 and 100000000),
  constraint unit_costs_unit_fkey foreign key (business_id, unit_id)
    references public.product_units (business_id, id) on delete cascade
);

create index unit_costs_business_idx on public.unit_costs (business_id);

comment on table public.unit_costs is 'What one unit in stock cost the business (owners and managers). Written through set_unit_cost only.';

-- (as for the expenses: what a thing costs is not to be found out from the planner's estimates)
alter table public.product_costs
  alter column amount set statistics 0;
alter table public.unit_costs
  alter column amount set statistics 0;

alter table public.product_costs enable row level security;
alter table public.unit_costs enable row level security;
create policy "Owners and managers read what products cost"
  on public.product_costs for select to authenticated
  using (business_id = any ((select private.managed_business_ids())::uuid[]));
create policy "Owners and managers read what units cost"
  on public.unit_costs for select to authenticated
  using (business_id = any ((select private.managed_business_ids())::uuid[]));
revoke all on table public.product_costs, public.unit_costs from public, anon, authenticated;
grant select on table public.product_costs, public.unit_costs to authenticated;
grant all on table public.product_costs, public.unit_costs to service_role;

-- ---------------------------------------------------------------------------
-- Writing an expense down
-- ---------------------------------------------------------------------------

-- Returns the expense's id. The same press again (p_request_id) returns the one already kept; if it asks for something else by then (the
-- answer was lost and the form was changed), or the kept one has been removed since, that is refused and said. Raises, by hint: manager_only,
-- bad_amount, bad_category, bad_paid_from, bad_day, already_saved (the detail says what is kept).
create or replace function public.add_expense(
  p_amount     integer,
  p_category   text,
  p_paid_from  text,
  p_day        date default null,
  p_note       text default null,
  p_request_id uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_business uuid := private.current_business_id();
  v_today    date;
  v_day      date;
  v_id       uuid;
  v_kept     public.expenses;
  v_note     text := left(nullif(btrim(p_note), ''), 200);
begin
  if v_business is null or not (v_business = any (private.managed_business_ids())) then
    raise exception 'Only the owner or a manager writes down expenses' using errcode = 'insufficient_privilege', hint = 'manager_only';
  end if;
  if p_amount is null or p_amount not between 1 and 1000000000 then
    raise exception 'An amount is a whole number of francs' using errcode = 'invalid_parameter_value', hint = 'bad_amount';
  end if;
  if p_category is null or p_category not in ('supplies', 'rent', 'wages', 'transport', 'utilities', 'phone', 'advertising', 'taxes', 'other', 'stock', 'owner') then
    raise exception 'Choose what it was for' using errcode = 'invalid_parameter_value', hint = 'bad_category';
  end if;
  if p_paid_from is null or p_paid_from not in ('drawer', 'cash', 'mtn_momo', 'orange_money', 'bank_transfer', 'card', 'other') then
    raise exception 'Choose how it was paid' using errcode = 'invalid_parameter_value', hint = 'bad_paid_from';
  end if;
  v_today := (now() at time zone coalesce((select s.timezone from public.business_settings s where s.business_id = v_business), 'UTC'))::date;
  v_day := coalesce(p_day, v_today);
  if v_day > v_today or v_day < v_today - 730 then
    raise exception 'Choose a day, up to today' using errcode = 'invalid_parameter_value', hint = 'bad_day';
  end if;

  insert into public.expenses (business_id, day, amount, category, paid_from, note, recorded_by, request_id)
  values (v_business, v_day, p_amount, p_category, p_paid_from, v_note, auth.uid(), p_request_id)
  on conflict (business_id, request_id) where request_id is not null do nothing
  returning id into v_id;
  if v_id is null then
    select e.* into v_kept from public.expenses e where e.business_id = v_business and e.request_id = p_request_id;
    if v_kept.voided_at is not null or (v_kept.amount, v_kept.category, v_kept.paid_from, v_kept.day, v_kept.note) is distinct from (p_amount, p_category, p_paid_from, v_day, v_note) then
      raise exception 'This was saved already, as it was then' using errcode = 'unique_violation', hint = 'already_saved',
        detail = jsonb_build_object('amount', v_kept.amount, 'category', v_kept.category, 'removed', v_kept.voided_at is not null)::text;
    end if;
    v_id := v_kept.id;
  end if;
  return v_id;
end;
$$;

-- Takes an expense off (p_removed) or puts it back. Both show under Activity, with what the expense was. Raises, by hint: manager_only, gone.
create or replace function public.set_expense_removed(p_id uuid, p_removed boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_business uuid := private.current_business_id();
  v_row      public.expenses;
  v_what     jsonb;
begin
  if v_business is null or not (v_business = any (private.managed_business_ids())) then
    raise exception 'Only the owner or a manager changes the expenses' using errcode = 'insufficient_privilege', hint = 'manager_only';
  end if;
  select e.* into v_row from public.expenses e where e.id = p_id and e.business_id = v_business for update;
  if not found then
    raise exception 'This expense is not there' using errcode = 'no_data_found', hint = 'gone';
  end if;
  if (v_row.voided_at is not null) = coalesce(p_removed, false) then
    return;
  end if;
  update public.expenses e
     set voided_at = case when p_removed then now() end,
         voided_by = case when p_removed then auth.uid() end
   where e.id = v_row.id;
  if auth.uid() is not null then
    v_what := jsonb_build_object('category', v_row.category, 'amount', v_row.amount, 'paid_from', v_row.paid_from, 'day', v_row.day);
    insert into public.audit_log (business_id, actor_id, actor_email, entity, entity_id, label, action, changes)
    values (
      v_business, auth.uid(), (select u.email::text from auth.users u where u.id = auth.uid()), 'expenses', v_row.id, left(v_row.note, 120),
      case when p_removed then 'removed' else 'added' end,
      (select jsonb_object_agg(k.key, case when p_removed then jsonb_build_array(k.value, null::text) else jsonb_build_array(null::text, k.value) end) from jsonb_each(v_what) k)
    );
  end if;
end;
$$;

-- Who wrote an expense down shows under Activity (taking one off and putting it back are written by set_expense_removed, with what it was).
create trigger audit after insert on public.expenses for each row
  execute function private.audit_change('note', 'category', 'amount', 'paid_from', 'day');

-- ---------------------------------------------------------------------------
-- What products cost
-- ---------------------------------------------------------------------------

-- What one of a product cost on a day; null when nobody has said.
create or replace function private.product_cost_on(p_item uuid, p_day date)
returns integer
language sql
stable
set search_path = ''
as $$
  select c.amount from public.product_costs c where c.catalog_item_id = p_item and c.from_day <= p_day order by c.from_day desc limit 1;
$$;

-- Says what one of a product costs. The first time, or with p_always (it was always this: a mistake put right), it holds for every sale
-- there has been; otherwise from today, and the sales before today keep what it cost then. A null amount takes the price off in the same two
-- ways: from today, or with p_always as if there had never been one. Raises, by hint: manager_only, gone, bad_amount.
create or replace function public.set_product_cost(p_item_id uuid, p_amount integer, p_always boolean default false)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_business uuid := private.current_business_id();
  v_today    date;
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
  v_today := (now() at time zone coalesce((select s.timezone from public.business_settings s where s.business_id = v_business), 'UTC'))::date;

  if coalesce(p_always, false) or not exists (select 1 from public.product_costs c where c.catalog_item_id = p_item_id) then
    delete from public.product_costs c where c.catalog_item_id = p_item_id;
    if p_amount is not null then
      insert into public.product_costs (business_id, catalog_item_id, amount, from_day, set_by) values (v_business, p_item_id, p_amount, date '2000-01-01', auth.uid());
    end if;
  elsif private.product_cost_on(p_item_id, v_today) is distinct from p_amount then
    insert into public.product_costs (business_id, catalog_item_id, amount, from_day, set_by) values (v_business, p_item_id, p_amount, v_today, auth.uid())
    on conflict (catalog_item_id, from_day) do update set amount = excluded.amount, set_by = excluded.set_by, set_at = now();
  end if;
end;
$$;

-- Says what one unit cost (null: nothing said, the product's price holds). Raises, by hint: manager_only, gone, bad_amount.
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
  if not exists (select 1 from public.product_units u where u.id = p_unit_id and u.business_id = v_business) then
    raise exception 'This unit is not there' using errcode = 'no_data_found', hint = 'gone';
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
-- A month's profit
-- ---------------------------------------------------------------------------

-- Opening a finished visit again clears completed_at, and finishing it once more sets today's: for profit it is still the sale it was.
alter table public.visits
  add column first_completed_at timestamptz;

comment on column public.visits.first_completed_at is 'When a visit that was opened again had first been finished; null for one never opened again. Profit counts the sale on this day.';

create or replace function private.visits_keep_first_completion()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.first_completed_at := coalesce(old.first_completed_at, old.completed_at);
  return new;
end;
$$;

create trigger visits_keep_first_completion
  before update of status on public.visits
  for each row when (old.status = 'completed' and new.status <> 'completed')
  execute function private.visits_keep_first_completion();

-- The figures of the business days [p_from, p_to). A finished visit is worth what was collected at it plus what it left owing, never past the
-- bill when every line has a price (an amount put up when the rest was paid is not a second sale); without an amount collected, what its
-- lines come to, less a package's share and the discount. A package counts on the day it was sold, and what a
-- cancelled one gave back on the day it was cancelled, as at End of day.
create or replace function private.profit_figures(p_business uuid, p_tz text, p_from date, p_to date)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with done as (
    select v.id,
           (coalesce(v.first_completed_at, v.completed_at) at time zone p_tz)::date as day,
           case
             when v.amount_paid is null then greatest(coalesce(l.total, 0::bigint) - v.package_amount - v.discount_amount, 0::bigint)
             when o.amount is not null and l.priced then greatest(v.amount_paid::bigint, least(v.amount_paid::bigint + o.amount, l.total - v.package_amount - v.discount_amount))
             else v.amount_paid::bigint + coalesce(o.amount, 0)
           end as worth
      from public.visits v
      left join public.owed_entries o on o.visit_id = v.id and o.voided_at is null
      left join lateral (
        select sum(i.unit_price::bigint * i.quantity)::bigint as total, count(*) > 0 and bool_and(i.unit_price is not null) as priced
          from public.visit_items i
         where i.visit_id = v.id) l on true
     where v.business_id = p_business and v.status = 'completed'
       and coalesce(v.first_completed_at, v.completed_at) >= (p_from::timestamp at time zone p_tz)
       and coalesce(v.first_completed_at, v.completed_at) < (p_to::timestamp at time zone p_tz)),
  visits_total as (
    select count(*)::bigint as n, coalesce(sum(worth), 0)::bigint as amount from done),
  unpaid as (
    select coalesce(sum(o.left_to_pay), 0)::bigint as amount from private.owed_open(p_business) o where o.visit_id in (select d.id from done d)),
  packages as (
    select coalesce(sum(pm.amount) filter (where pm.kind = 'package'), 0)::bigint as sold,
           coalesce(sum(pm.amount) filter (where pm.kind = 'refund'), 0)::bigint as refunded
      from private.day_package_money(p_business, p_tz, p_from, p_to) pm),
  products as (
    select coalesce(sum(i.quantity::bigint * coalesce(uc.amount, private.product_cost_on(i.catalog_item_id, d.day))), 0)::bigint as cost
      from done d
      join public.visit_items i on i.visit_id = d.id and i.item_type = 'product'
      left join public.unit_costs uc on uc.unit_id = i.product_unit_id),
  let_go as (
    select coalesce(sum(e.amount), 0)::bigint as amount
      from public.owed_entries e
     where e.business_id = p_business and e.kind = 'forgiven' and e.voided_at is null
       and e.at >= (p_from::timestamp at time zone p_tz) and e.at < (p_to::timestamp at time zone p_tz)),
  spent as (
    select e.category, sum(e.amount)::bigint as amount
      from public.expenses e
     where e.business_id = p_business and e.voided_at is null and e.day >= p_from and e.day < p_to
     group by e.category),
  spent_total as (
    select coalesce(sum(amount) filter (where category not in ('stock', 'owner')), 0)::bigint as counted from spent)
  select jsonb_build_object(
           'visits', vt.amount,
           'visit_count', vt.n,
           'packages', pk.sold,
           'refunds', pk.refunded,
           'sales', vt.amount + pk.sold - pk.refunded,
           'unpaid', up.amount,
           'cost', pr.cost,
           'let_go', lg.amount,
           'expenses', st.counted,
           'categories', coalesce((select jsonb_agg(jsonb_build_object('category', s.category, 'amount', s.amount) order by s.amount desc, s.category) from spent s), '[]'::jsonb),
           'profit', vt.amount + pk.sold - pk.refunded - pr.cost - st.counted - lg.amount)
    from visits_total vt, unpaid up, packages pk, products pr, let_go lg, spent_total st;
$$;

-- The products sold in [p_from, p_to) that nobody has said the cost of: their whole price is counted as profit until somebody does. The
-- largest first; a line with no product behind it any more is known by its name.
create or replace function private.profit_without_cost(p_business uuid, p_tz text, p_from date, p_to date)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with lines as (
    select i.catalog_item_id as item_id,
           coalesce(ci.name, i.item_name) as name,
           i.quantity,
           coalesce(i.unit_price, 0)::bigint * i.quantity as amount
      from public.visits v
      join public.visit_items i on i.visit_id = v.id and i.item_type = 'product'
      left join public.catalog_items ci on ci.id = i.catalog_item_id
      left join public.unit_costs uc on uc.unit_id = i.product_unit_id
     where v.business_id = p_business and v.status = 'completed'
       and coalesce(v.first_completed_at, v.completed_at) >= (p_from::timestamp at time zone p_tz)
       and coalesce(v.first_completed_at, v.completed_at) < (p_to::timestamp at time zone p_tz)
       and uc.unit_id is null
       and private.product_cost_on(i.catalog_item_id, (coalesce(v.first_completed_at, v.completed_at) at time zone p_tz)::date) is null),
  grouped as (
    select l.item_id, l.name, sum(l.quantity)::bigint as quantity, sum(l.amount)::bigint as amount
      from lines l
     group by l.item_id, l.name)
  select jsonb_build_object(
           'products', count(*),
           'quantity', coalesce(sum(g.quantity), 0),
           'amount', coalesce(sum(g.amount), 0),
           'items', coalesce((
             select jsonb_agg(jsonb_build_object('item_id', x.item_id, 'name', x.name, 'quantity', x.quantity, 'amount', x.amount) order by x.amount desc, x.name)
               from (select * from grouped order by amount desc, name limit 8) x), '[]'::jsonb))
    from grouped g;
$$;

-- One month (p_month: its first day) with the month before it beside it, for the owner and managers. Raises, by hint: bad_month.
create or replace function public.profit_month(p_month date)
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
begin
  if v_business is null or not (v_business = any (private.managed_business_ids())) then
    raise exception 'Only the owner or a manager sees the profit' using errcode = 'insufficient_privilege', hint = 'manager_only';
  end if;
  select coalesce(s.timezone, 'UTC') into v_tz from public.business_settings s where s.business_id = v_business;
  v_tz := coalesce(v_tz, 'UTC');
  v_today := (now() at time zone v_tz)::date;
  v_this := date_trunc('month', v_today)::date;
  if p_month is null or p_month <> date_trunc('month', p_month)::date or p_month > v_this or p_month < (v_this - interval '23 months')::date then
    raise exception 'Choose a month of the last two years' using errcode = 'invalid_parameter_value', hint = 'bad_month';
  end if;
  v_next := (p_month + interval '1 month')::date;
  return jsonb_build_object(
    'month', p_month,
    'today', v_today,
    'time_zone', v_tz,
    'now', private.profit_figures(v_business, v_tz, p_month, v_next),
    'before', private.profit_figures(v_business, v_tz, (p_month - interval '1 month')::date, p_month),
    'without_cost', private.profit_without_cost(v_business, v_tz, p_month, v_next));
end;
$$;

-- ---------------------------------------------------------------------------
-- End of day: what was paid from the drawer is taken off by itself
-- ---------------------------------------------------------------------------

-- How much of a count's "taken out" was expenses written down (the rest was typed as anything else).
alter table public.day_closes
  add column paid_out_expenses bigint not null default 0,
  add constraint day_closes_paid_out_expenses_valid check (paid_out_expenses between 0 and cash_paid_out);

alter table public.day_closes
  alter column cash_paid_out set statistics 0,
  alter column paid_out_expenses set statistics 0;

comment on column public.day_closes.paid_out_expenses is 'The part of cash_paid_out that was expenses paid from the drawer on that day, as they stood when the day was counted.';

create or replace function private.drawer_expenses(p_business uuid, p_day date)
returns bigint
language sql
stable
set search_path = ''
as $$
  select coalesce(sum(e.amount), 0)::bigint
    from public.expenses e
   where e.business_id = p_business and e.day = p_day and e.paid_from = 'drawer' and e.voided_at is null;
$$;

-- What was paid from the drawer on a day, and what that came to when the day was last counted (null: not counted).
create or replace function public.day_drawer(p_day date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_business uuid := private.current_business_id();
  v_today    date;
begin
  if v_business is null or not (v_business = any (private.managed_business_ids())) then
    raise exception 'No business' using errcode = 'insufficient_privilege';
  end if;
  v_today := (now() at time zone coalesce((select s.timezone from public.business_settings s where s.business_id = v_business), 'UTC'))::date;
  if p_day is null or p_day > v_today or p_day < v_today - 730 then
    raise exception 'Choose a day, up to today' using errcode = 'invalid_parameter_value', hint = 'bad_day';
  end if;
  return jsonb_build_object(
    'day', p_day,
    'total', private.drawer_expenses(v_business, p_day),
    'lines', coalesce((
      select jsonb_agg(jsonb_build_object('id', e.id, 'category', e.category, 'note', e.note, 'amount', e.amount) order by e.created_at, e.id)
        from public.expenses e
       where e.business_id = v_business and e.day = p_day and e.paid_from = 'drawer' and e.voided_at is null), '[]'::jsonb),
    'counted', (select c.paid_out_expenses from public.day_closes c where c.business_id = v_business and c.day = p_day order by c.version desc limit 1));
end;
$$;

-- As in 20261215090000_day_close.sql, plus: a day whose payments from the drawer are not what they were when it was counted has changed too.
create or replace function public.day_close_overview(p_days integer default 14)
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
  v_first    date;
begin
  if v_business is null or not (v_business = any (private.managed_business_ids())) then
    raise exception 'No business' using errcode = 'insufficient_privilege';
  end if;
  if p_days is null or p_days not between 1 and 60 then
    raise exception 'Between 1 and 60 days' using errcode = 'invalid_parameter_value';
  end if;
  select coalesce(s.timezone, 'UTC') into v_tz from public.business_settings s where s.business_id = v_business;
  v_tz := coalesce(v_tz, 'UTC');
  v_today := (now() at time zone v_tz)::date;
  v_first := v_today - (p_days - 1);

  return coalesce((
    with live as (
      select m.day, m.method, sum(case when m.kind = 'refund' then -m.amount else m.amount end)::bigint as takings, sum(m.n)::bigint as payments
        from private.day_money(v_business, v_tz, v_first, v_today + 1) m
       group by m.day, m.method)
    select jsonb_agg(
             jsonb_build_object(
               'day', d.day,
               'takings', coalesce((select sum(lv.takings) from live lv where lv.day = d.day), 0),
               'payments', coalesce((select sum(lv.payments) from live lv where lv.day = d.day), 0),
               'version', c.version,
               'counted_at', c.counted_at,
               'counted_by', c.counted_by,
               'difference', case when c.id is null then null else (select coalesce(sum(l.counted - l.expected), 0) from public.day_close_lines l where l.close_id = c.id and l.counted is not null) end,
               'off', case when c.id is null then 0 else (select count(*) from public.day_close_lines l where l.close_id = c.id and l.counted is not null and l.counted <> l.expected) end,
               'not_counted', case when c.id is null then 0 else (
                 select count(*) from live lv
                  where lv.day = d.day and lv.method <> 'none' and lv.takings <> 0
                    and not exists (select 1 from public.day_close_lines l where l.close_id = c.id and l.method = lv.method and l.counted is not null)) end,
               'changed', case when c.id is null then false else c.paid_out_expenses <> private.drawer_expenses(v_business, d.day) or exists (
                 select 1
                   from (select l.method, l.takings from public.day_close_lines l where l.close_id = c.id) a
                   full join (select lv.method, lv.takings from live lv where lv.day = d.day) b on a.method = b.method
                  where coalesce(a.takings, 0) <> coalesce(b.takings, 0)) end)
             order by d.day desc)
      from (select (v_first + g)::date as day from generate_series(0, p_days - 1) g) d
      left join lateral (
        select x.* from public.day_closes x where x.business_id = v_business and x.day = d.day order by x.version desc limit 1) c on true
  ), '[]'::jsonb);
end;
$$;

-- Keeps one count of a day: what save_day_close did in 20261215100000_checkout_payments.sql. p_paid_out is everything taken out of the drawer
-- and p_expenses the part of it that is expenses written down. Only the two functions below call it, once they know who is asking.
create or replace function private.keep_day_count(
  p_business uuid,
  p_day      date,
  p_opening  bigint,
  p_paid_out bigint,
  p_expenses bigint,
  p_left     bigint,
  p_counted  jsonb,
  p_note     text
)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_business uuid := p_business;
  v_tz       text;
  v_today    date;
  v_methods  constant text[] := array['cash', 'mtn_momo', 'orange_money', 'fapshi', 'card', 'bank_transfer', 'other'];
  v_key      text;
  v_value    jsonb;
  v_number   numeric;
  v_counted  jsonb := '{}'::jsonb;
  v_cash     bigint;
  v_left     bigint := p_left;
  v_version  integer;
  v_close    uuid;
  v_row      record;
  v_expected bigint;
  v_diff     bigint := 0;
begin
  select coalesce(s.timezone, 'UTC') into v_tz from public.business_settings s where s.business_id = v_business;
  v_tz := coalesce(v_tz, 'UTC');
  v_today := (now() at time zone v_tz)::date;
  if p_day is null or p_day > v_today or p_day < v_today - 90 then
    raise exception 'Choose a day from the last 90 days, up to today' using errcode = 'invalid_parameter_value', hint = 'bad_day';
  end if;
  if p_opening is null or p_opening not between 0 and 100000000000 or p_paid_out is null or p_paid_out not between 0 and 100000000000
     or (v_left is not null and v_left not between 0 and 100000000000) then
    raise exception 'Amounts are whole numbers from 0' using errcode = 'invalid_parameter_value', hint = 'bad_amount';
  end if;
  if p_counted is null or jsonb_typeof(p_counted) <> 'object' then
    raise exception 'Nothing was counted' using errcode = 'invalid_parameter_value', hint = 'nothing_counted';
  end if;
  for v_key, v_value in select * from jsonb_each(p_counted) loop
    if not (v_key = any (v_methods)) then
      raise exception 'Not a way of paying' using errcode = 'invalid_parameter_value', hint = 'bad_method';
    end if;
    if jsonb_typeof(v_value) = 'null' then
      continue;
    end if;
    if jsonb_typeof(v_value) <> 'number' then
      raise exception 'Amounts are whole numbers from 0' using errcode = 'invalid_parameter_value', hint = 'bad_amount';
    end if;
    v_number := (v_value #>> '{}')::numeric;
    if v_number <> trunc(v_number) or v_number not between 0 and 100000000000 then
      raise exception 'Amounts are whole numbers from 0' using errcode = 'invalid_parameter_value', hint = 'bad_amount';
    end if;
    v_counted := v_counted || jsonb_build_object(v_key, v_number::bigint);
  end loop;
  if v_counted = '{}'::jsonb then
    raise exception 'Nothing was counted' using errcode = 'invalid_parameter_value', hint = 'nothing_counted';
  end if;
  -- What stays in the drawer: all of it unless said, never more than was counted; nothing to say when the cash was not counted.
  v_cash := (v_counted ->> 'cash')::bigint;
  if v_cash is null then
    v_left := null;
  else
    v_left := coalesce(v_left, v_cash);
    if v_left > v_cash then
      raise exception 'More cannot be left in the drawer than was counted' using errcode = 'invalid_parameter_value', hint = 'left_too_much';
    end if;
  end if;

  -- One count of a day at a time: two at the same moment get a version each.
  perform pg_advisory_xact_lock(hashtextextended('day_close:' || v_business::text || ':' || p_day::text, 0));
  select coalesce(max(c.version), 0) + 1 into v_version from public.day_closes c where c.business_id = v_business and c.day = p_day;
  insert into public.day_closes (business_id, day, version, opening_cash, cash_paid_out, paid_out_expenses, cash_left, note, counted_by)
  values (v_business, p_day, v_version, p_opening, p_paid_out, p_expenses, v_left, left(nullif(btrim(p_note), ''), 500), auth.uid())
  returning id into v_close;

  for v_row in
    select x.method, coalesce(t.takings, 0)::bigint as takings
      from unnest(v_methods || array['none']) as x (method)
      left join (
        select m.method, sum(case when m.kind = 'refund' then -m.amount else m.amount end)::bigint as takings
          from private.day_money(v_business, v_tz, p_day, p_day + 1) m
         group by m.method) t on t.method = x.method
  loop
    v_expected := v_row.takings + case when v_row.method = 'cash' then p_opening - p_paid_out else 0 end;
    if v_row.takings <> 0 or (v_counted ->> v_row.method) is not null or (v_row.method = 'cash' and (p_opening <> 0 or p_paid_out <> 0)) then
      insert into public.day_close_lines (close_id, business_id, method, takings, expected, counted)
      values (v_close, v_business, v_row.method, v_row.takings, v_expected, (v_counted ->> v_row.method)::bigint);
      if (v_counted ->> v_row.method) is not null then
        v_diff := v_diff + (v_counted ->> v_row.method)::bigint - v_expected;
      end if;
    end if;
  end loop;
  return jsonb_build_object('id', v_close, 'version', v_version, 'difference', v_diff);
end;
$$;

-- A count, as the app asks for it now: p_other_out is what was taken out of the drawer besides the expenses written down. The day's expenses
-- paid from the drawer are added here, as they stand now, and kept with the count.
create or replace function public.save_day_count(
  p_day       date,
  p_opening   bigint,
  p_other_out bigint,
  p_left      bigint,
  p_counted   jsonb,
  p_note      text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_business uuid := private.current_business_id();
  v_drawer   bigint;
begin
  if v_business is null or not (v_business = any (private.managed_business_ids())) then
    raise exception 'No business' using errcode = 'insufficient_privilege';
  end if;
  if p_other_out is null or p_other_out not between 0 and 100000000000 then
    raise exception 'Amounts are whole numbers from 0' using errcode = 'invalid_parameter_value', hint = 'bad_amount';
  end if;
  v_drawer := private.drawer_expenses(v_business, p_day);
  return private.keep_day_count(v_business, p_day, p_opening, p_other_out + v_drawer, v_drawer, p_left, p_counted, p_note);
end;
$$;

-- The same as it was asked for before: p_paid_out is everything taken out, expenses included. An app from before this change keeps counting
-- right while a release goes out, or if it is put back.
create or replace function public.save_day_close(
  p_day      date,
  p_opening  bigint,
  p_paid_out bigint,
  p_left     bigint,
  p_counted  jsonb,
  p_note     text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_business uuid := private.current_business_id();
begin
  if v_business is null or not (v_business = any (private.managed_business_ids())) then
    raise exception 'No business' using errcode = 'insufficient_privilege';
  end if;
  return private.keep_day_count(v_business, p_day, p_opening, p_paid_out, greatest(least(private.drawer_expenses(v_business, p_day), coalesce(p_paid_out, 0)), 0), p_left, p_counted, p_note);
end;
$$;

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------

revoke all on function
  private.product_cost_on(uuid, date), private.profit_figures(uuid, text, date, date), private.profit_without_cost(uuid, text, date, date),
  private.drawer_expenses(uuid, date), private.visits_keep_first_completion(),
  private.keep_day_count(uuid, date, bigint, bigint, bigint, bigint, jsonb, text),
  public.add_expense(integer, text, text, date, text, uuid), public.set_expense_removed(uuid, boolean),
  public.set_product_cost(uuid, integer, boolean), public.set_unit_cost(uuid, integer),
  public.profit_month(date), public.day_drawer(date),
  public.save_day_count(date, bigint, bigint, bigint, jsonb, text)
from public, anon, authenticated, service_role;

grant execute on function
  public.add_expense(integer, text, text, date, text, uuid), public.set_expense_removed(uuid, boolean),
  public.set_product_cost(uuid, integer, boolean), public.set_unit_cost(uuid, integer),
  public.profit_month(date), public.day_drawer(date),
  public.save_day_count(date, bigint, bigint, bigint, jsonb, text)
to authenticated;
