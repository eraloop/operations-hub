-- End of day: the count of the till and of Mobile Money, one business day at a time.
--
-- What the app expects for a day is worked out here from what the team recorded: visits finished that day (what was collected, by the way of paying
-- chosen at checkout; what a deposit paid ahead already covered is not collected again), prepaid packages sold that day, and what a cancelled package
-- gave back (on the day it was cancelled, by the way it was paid). The owner or a manager types what they counted (the drawer, the Mobile Money
-- statement) and the difference is shown. Every count is kept, as it was: counting again adds a new version and changes nothing of the earlier ones.
--
-- Owners and managers only (they see the money; staff do not). Nothing is written but through save_day_close(), which works the expected figures out
-- again itself: the browser's idea of them is never kept.

create table public.day_closes (
  id            uuid primary key default gen_random_uuid(),
  business_id   uuid not null references public.businesses (id) on delete cascade,
  -- The business's own day (its time zone).
  day           date not null,
  -- 1 for the first count of the day, 2 when it was counted again, and so on.
  version       integer not null,
  -- What was in the drawer when the day began, what was taken out of it for the business during the day (supplies, a taxi), and what was left in it
  -- for tomorrow (null when the cash was not counted).
  opening_cash  bigint not null default 0,
  cash_paid_out bigint not null default 0,
  cash_left     bigint,
  note          text,
  counted_by    uuid references auth.users (id) on delete set null,
  counted_at    timestamptz not null default now(),

  constraint day_closes_business_id_id_key unique (business_id, id),
  constraint day_closes_version_key unique (business_id, day, version),
  constraint day_closes_version_valid check (version >= 1),
  constraint day_closes_amounts_valid check (
    opening_cash between 0 and 100000000000 and cash_paid_out between 0 and 100000000000 and (cash_left is null or cash_left between 0 and 100000000000)
  ),
  constraint day_closes_note_valid check (note is null or char_length(note) <= 500)
);

create index day_closes_day_idx on public.day_closes (business_id, day desc, version desc);

comment on table public.day_closes is 'Each count of the till and of Mobile Money at the end of a business day (owners and managers). Never changed once written: a recount is a new version.';
comment on column public.day_closes.cash_left is 'What stays in the drawer for tomorrow: tomorrow''s opening cash. Null when the cash was not counted.';

create table public.day_close_lines (
  close_id    uuid not null,
  business_id uuid not null,
  -- cash, mtn_momo, orange_money, card, bank_transfer, other, or none (visits finished with no way of paying recorded: they cannot be counted).
  method      text not null,
  -- The day's money in by this way, after what was given back.
  takings     bigint not null,
  -- What should be there: the takings, and for cash the drawer's morning figure less what was paid out.
  expected    bigint not null,
  -- What was counted (null: this way was not counted).
  counted     bigint,

  primary key (close_id, method),
  constraint day_close_lines_close_fkey foreign key (business_id, close_id) references public.day_closes (business_id, id) on delete cascade,
  constraint day_close_lines_method_valid check (method in ('cash', 'mtn_momo', 'orange_money', 'card', 'bank_transfer', 'other', 'none')),
  constraint day_close_lines_amounts_valid check (takings between -100000000000 and 100000000000 and expected between -100000000000 and 100000000000),
  constraint day_close_lines_counted_valid check (counted is null or (counted between 0 and 100000000000 and method <> 'none'))
);

create index day_close_lines_business_idx on public.day_close_lines (business_id);

comment on table public.day_close_lines is 'What each way of paying should have held, and what was counted, in one count of a day.';

-- Looked up by day: what was given back and what deposits came in.
create index customer_packages_cancelled_idx on public.customer_packages (business_id, cancelled_at desc) where cancelled_at is not null;
create index appointment_deposits_paid_idx on public.appointment_deposits (business_id, paid_at) where status = 'paid';

-- How a cancelled package's refund was paid, when it was not the way the package was paid (null: the same way). The owner says it when cancelling:
-- a package paid in cash may be refunded by Mobile Money. The refund counts on the day the package was cancelled.
alter table public.customer_packages
  add column refund_method public.visit_payment_method,
  add constraint customer_packages_refund_method_valid check (refund_method is null or cancelled_at is not null);

create or replace function public.set_package_refund_method(p_customer_package_id uuid, p_method public.visit_payment_method)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.customer_packages;
begin
  select cp.* into v_row from public.customer_packages cp where cp.id = p_customer_package_id for no key update;
  if not found or not (v_row.business_id = any (private.owned_business_ids())) then
    raise exception 'Only the business owner can say how a package was refunded' using errcode = 'insufficient_privilege';
  end if;
  if v_row.cancelled_at is null then
    return false;
  end if;
  update public.customer_packages cp set refund_method = p_method where cp.id = v_row.id;
  return true;
end;
$$;

-- A count is kept as it was. Deleting a business, or a login, is the foreign keys' own work, one level down: only that is let through, and only
-- when what it hangs from is really gone (so nothing else that runs inside another trigger can change or delete a count).
create or replace function private.day_closes_keep()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if pg_trigger_depth() > 1 then
    -- (each table's own columns only where it is that table: the two have different ones)
    if tg_table_name = 'day_closes' then
      if tg_op = 'DELETE' then
        if not exists (select 1 from public.businesses b where b.id = old.business_id) then
          return old;
        end if;
      -- a login that goes: its name is taken off the count, nothing else
      elsif old.counted_by is not null and new.counted_by is null and (to_jsonb(new) - 'counted_by') = (to_jsonb(old) - 'counted_by')
            and not exists (select 1 from auth.users u where u.id = old.counted_by) then
        return new;
      end if;
    elsif tg_op = 'DELETE' then
      if not exists (select 1 from public.day_closes c where c.id = old.close_id) then
        return old;
      end if;
    end if;
  end if;
  raise exception 'A count of the day is kept as it was: count again to correct it' using errcode = 'insufficient_privilege';
end;
$$;

create trigger day_closes_keep before update or delete on public.day_closes for each row execute function private.day_closes_keep();
create trigger day_close_lines_keep before update or delete on public.day_close_lines for each row execute function private.day_closes_keep();

alter table public.day_closes enable row level security;
alter table public.day_close_lines enable row level security;

create policy "Owners and managers read the day counts"
  on public.day_closes for select to authenticated
  using (business_id = any ((select private.managed_business_ids())::uuid[]));
create policy "Owners and managers read the lines of the day counts"
  on public.day_close_lines for select to authenticated
  using (business_id = any ((select private.managed_business_ids())::uuid[]));

revoke all on table public.day_closes, public.day_close_lines from public, anon, authenticated, service_role;
grant select on table public.day_closes, public.day_close_lines to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- What the day held (private: the public functions below check who is asking)
-- ---------------------------------------------------------------------------

-- A deposit the customer paid ahead for a booking: what was paid online (real money), else what the team ticked as received by hand. It is part of
-- "Amount paid in all" at checkout but was not collected then.
create or replace function private.deposit_paid_ahead(p_appointment_id uuid)
returns bigint
language sql
stable
security definer
set search_path = ''
as $$
  select case
           when p_appointment_id is null then 0::bigint
           else coalesce(
                  nullif((select sum(d.amount)::bigint from public.appointment_deposits d where d.appointment_id = p_appointment_id and d.status = 'paid' and d.mode = 'live'), 0),
                  (select case when a.deposit_paid and coalesce(a.deposit_amount, 0) > 0 then a.deposit_amount::bigint end from public.appointments a where a.id = p_appointment_id),
                  0::bigint)
         end;
$$;

-- What each visit finished in [p_from, p_to) (business days) collected: what was paid in all (else what its lines come to, less a package's share and
-- the discount), less a deposit paid ahead; never below nothing.
create or replace function private.day_visit_money(p_business uuid, p_tz text, p_from date, p_to date)
returns table (visit_id uuid, day date, method text, amount bigint, at timestamptz, contact_id uuid, reference text)
language sql
stable
security definer
set search_path = ''
as $$
  select v.id,
         (v.completed_at at time zone p_tz)::date,
         coalesce(v.payment_method::text, 'none'),
         greatest(
           coalesce(
             v.amount_paid::bigint,
             greatest(coalesce((select sum(i.unit_price::bigint * i.quantity) from public.visit_items i where i.visit_id = v.id), 0::bigint) - v.package_amount - v.discount_amount, 0::bigint))
           - private.deposit_paid_ahead(v.appointment_id),
           0::bigint),
         v.completed_at, v.contact_id, v.payment_reference
    from public.visits v
   where v.business_id = p_business and v.status = 'completed'
     and v.completed_at >= (p_from::timestamp at time zone p_tz)
     and v.completed_at < (p_to::timestamp at time zone p_tz);
$$;

-- Prepaid packages: the sale on its day, what was given back on the day it was cancelled (by the way the owner said it was refunded, else the way it was paid).
create or replace function private.day_package_money(p_business uuid, p_tz text, p_from date, p_to date)
returns table (package_id uuid, kind text, day date, method text, amount bigint, at timestamptz, contact_id uuid, reference text, name text)
language sql
stable
security definer
set search_path = ''
as $$
  select cp.id, 'package'::text, (cp.sold_at at time zone p_tz)::date, cp.payment_method::text, cp.price_paid::bigint, cp.sold_at, cp.contact_id, cp.payment_reference, cp.name
    from public.customer_packages cp
   where cp.business_id = p_business
     and cp.sold_at >= (p_from::timestamp at time zone p_tz) and cp.sold_at < (p_to::timestamp at time zone p_tz)
  union all
  select cp.id, 'refund'::text, (cp.cancelled_at at time zone p_tz)::date, coalesce(cp.refund_method, cp.payment_method)::text, cp.refunded_amount::bigint, cp.cancelled_at, cp.contact_id, cp.payment_reference, cp.name
    from public.customer_packages cp
   where cp.business_id = p_business and cp.cancelled_at is not null and coalesce(cp.refunded_amount, 0) > 0
     and cp.cancelled_at >= (p_from::timestamp at time zone p_tz) and cp.cancelled_at < (p_to::timestamp at time zone p_tz);
$$;

-- The money of each day, by way of paying and kind (visit, package, refund): how many payments and how much. A payment of nothing is not one.
create or replace function private.day_money(p_business uuid, p_tz text, p_from date, p_to date)
returns table (day date, method text, kind text, n bigint, amount bigint)
language sql
stable
security definer
set search_path = ''
as $$
  select u.d, u.m, u.k, count(*)::bigint, sum(u.a)::bigint
    from (
      select vm.day as d, vm.method as m, 'visit'::text as k, vm.amount as a from private.day_visit_money(p_business, p_tz, p_from, p_to) vm where vm.amount > 0
      union all
      select pm.day, pm.method, pm.kind, pm.amount from private.day_package_money(p_business, p_tz, p_from, p_to) pm where pm.amount > 0
    ) u
   group by u.d, u.m, u.k;
$$;

-- The day's payments one by one (to tick against a statement): when, how, how much, who from, for what, and the reference typed at checkout.
create or replace function private.day_payment_rows(p_business uuid, p_tz text, p_day date)
returns table (kind text, at timestamptz, method text, amount bigint, who text, what text, reference text)
language sql
stable
security definer
set search_path = ''
as $$
  select r.kind, r.at, r.method, r.amount,
         coalesce(nullif(btrim(c.full_name), ''), c.whatsapp_profile_name, c.phone_e164, case when c.whatsapp_username is not null then '@' || c.whatsapp_username end, 'A customer'),
         r.what, coalesce(r.reference, '')
    from (
      select 'visit'::text as kind, vm.at, vm.method, vm.amount, vm.contact_id, vm.reference,
             (select string_agg(i.item_name || case when i.quantity > 1 then ' x' || i.quantity else '' end, ', ' order by i.created_at, i.id) from public.visit_items i where i.visit_id = vm.visit_id) as what
        from private.day_visit_money(p_business, p_tz, p_day, p_day + 1) vm
       where vm.amount > 0
      union all
      select pm.kind, pm.at, pm.method, pm.amount, pm.contact_id, pm.reference, pm.name
        from private.day_package_money(p_business, p_tz, p_day, p_day + 1) pm
       where pm.amount > 0
    ) r
    left join public.contacts c on c.id = r.contact_id
   order by r.at, r.kind;
$$;

-- ---------------------------------------------------------------------------
-- For the screen: one day, and the last days
-- ---------------------------------------------------------------------------

-- One day: what each way of paying should hold, the payments, the deposits paid online that day (to the business's own Fapshi account: not counted
-- here), the drawer's figure from yesterday's count, the latest count of the day and the earlier ones.
create or replace function public.day_takings(p_day date)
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
  v_current  public.day_closes;
  v_open     bigint;
  v_open_day date;
begin
  if v_business is null or not (v_business = any (private.managed_business_ids())) then
    raise exception 'No business' using errcode = 'insufficient_privilege';
  end if;
  select coalesce(s.timezone, 'UTC') into v_tz from public.business_settings s where s.business_id = v_business;
  v_tz := coalesce(v_tz, 'UTC');
  v_today := (now() at time zone v_tz)::date;
  if p_day is null or p_day > v_today or p_day < v_today - 730 then
    raise exception 'Choose a day, up to today' using errcode = 'invalid_parameter_value', hint = 'bad_day';
  end if;
  select c.* into v_current from public.day_closes c where c.business_id = v_business and c.day = p_day order by c.version desc limit 1;
  -- What the latest earlier count that said left in the drawer, and which day that was.
  select c.cash_left, c.day into v_open, v_open_day
    from public.day_closes c where c.business_id = v_business and c.day < p_day and c.cash_left is not null order by c.day desc, c.version desc limit 1;

  return jsonb_build_object(
    'day', p_day,
    'time_zone', v_tz,
    'methods', coalesce((
      select jsonb_agg(
               jsonb_build_object(
                 'method', g.method, 'visits', g.visits, 'visits_amount', g.visits_amount, 'packages', g.packages, 'packages_amount', g.packages_amount,
                 'refunds', g.refunds, 'refunds_amount', g.refunds_amount, 'takings', g.visits_amount + g.packages_amount - g.refunds_amount)
               order by g.method)
        from (
          select m.method,
                 coalesce(sum(m.n) filter (where m.kind = 'visit'), 0)::bigint as visits,
                 coalesce(sum(m.amount) filter (where m.kind = 'visit'), 0)::bigint as visits_amount,
                 coalesce(sum(m.n) filter (where m.kind = 'package'), 0)::bigint as packages,
                 coalesce(sum(m.amount) filter (where m.kind = 'package'), 0)::bigint as packages_amount,
                 coalesce(sum(m.n) filter (where m.kind = 'refund'), 0)::bigint as refunds,
                 coalesce(sum(m.amount) filter (where m.kind = 'refund'), 0)::bigint as refunds_amount
            from private.day_money(v_business, v_tz, p_day, p_day + 1) m
           group by m.method) g), '[]'::jsonb),
    'payments', coalesce((select jsonb_agg(to_jsonb(p) order by p.at, p.kind) from (select * from private.day_payment_rows(v_business, v_tz, p_day) r order by r.at, r.kind limit 400) p), '[]'::jsonb),
    'payments_total', (select count(*) from private.day_payment_rows(v_business, v_tz, p_day)),
    'online_deposits', (
      select jsonb_build_object('count', count(*), 'amount', coalesce(sum(d.amount), 0))
        from public.appointment_deposits d
       where d.business_id = v_business and d.status = 'paid' and d.mode = 'live'
         and d.paid_at >= (p_day::timestamp at time zone v_tz) and d.paid_at < ((p_day + 1)::timestamp at time zone v_tz)),
    'suggested_opening', v_open,
    'suggested_opening_day', v_open_day,
    'current', case when v_current.id is null then null else jsonb_build_object(
      'id', v_current.id,
      'version', v_current.version,
      'opening_cash', v_current.opening_cash,
      'cash_paid_out', v_current.cash_paid_out,
      'cash_left', v_current.cash_left,
      'note', v_current.note,
      'counted_by', v_current.counted_by,
      'counted_at', v_current.counted_at,
      'lines', (select coalesce(jsonb_agg(jsonb_build_object('method', l.method, 'takings', l.takings, 'expected', l.expected, 'counted', l.counted) order by l.method), '[]'::jsonb)
                  from public.day_close_lines l where l.close_id = v_current.id)) end,
    'versions', coalesce((
      select jsonb_agg(
               jsonb_build_object(
                 'version', c.version, 'counted_at', c.counted_at, 'counted_by', c.counted_by,
                 'difference', (select coalesce(sum(l.counted - l.expected), 0) from public.day_close_lines l where l.close_id = c.id and l.counted is not null),
                 -- how many ways of paying were counted and did not match, and how many that took money were not counted at all
                 'off', (select count(*) from public.day_close_lines l where l.close_id = c.id and l.counted is not null and l.counted <> l.expected),
                 'not_counted', (select count(*) from public.day_close_lines l where l.close_id = c.id and l.counted is null and l.takings <> 0 and l.method <> 'none'))
               order by c.version desc)
        from public.day_closes c where c.business_id = v_business and c.day = p_day), '[]'::jsonb));
end;
$$;

-- The last days, newest first: the takings of each, and whether and how it was counted.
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
               -- the ways of paying counted that did not match; the ways that took money and were not counted; whether the takings are no longer
               -- what they were when it was counted (a visit or a package changed since)
               'off', case when c.id is null then 0 else (select count(*) from public.day_close_lines l where l.close_id = c.id and l.counted is not null and l.counted <> l.expected) end,
               'not_counted', case when c.id is null then 0 else (
                 select count(*) from live lv
                  where lv.day = d.day and lv.method <> 'none' and lv.takings <> 0
                    and not exists (select 1 from public.day_close_lines l where l.close_id = c.id and l.method = lv.method and l.counted is not null)) end,
               'changed', case when c.id is null then false else exists (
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

-- ---------------------------------------------------------------------------
-- Counting
-- ---------------------------------------------------------------------------

-- Keeps a count of a day (the first, or one that corrects the last). p_counted: {"cash": 123000, "mtn_momo": 45000, ...}, a way of paying left out or
-- null is not counted. The expected figures are worked out here, now. Raises (hint): bad_day, bad_amount, bad_method, nothing_counted, left_too_much.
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
  v_tz       text;
  v_today    date;
  v_methods  constant text[] := array['cash', 'mtn_momo', 'orange_money', 'card', 'bank_transfer', 'other'];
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
  if v_business is null or not (v_business = any (private.managed_business_ids())) then
    raise exception 'No business' using errcode = 'insufficient_privilege';
  end if;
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
  insert into public.day_closes (business_id, day, version, opening_cash, cash_paid_out, cash_left, note, counted_by)
  values (v_business, p_day, v_version, p_opening, p_paid_out, v_left, left(nullif(btrim(p_note), ''), 500), auth.uid())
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

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------

revoke all on function
  private.day_closes_keep(), private.deposit_paid_ahead(uuid), private.day_visit_money(uuid, text, date, date), private.day_package_money(uuid, text, date, date),
  private.day_money(uuid, text, date, date), private.day_payment_rows(uuid, text, date),
  public.day_takings(date), public.day_close_overview(integer), public.save_day_close(date, bigint, bigint, bigint, jsonb, text)
from public, anon, authenticated;

grant execute on function public.day_takings(date), public.day_close_overview(integer), public.save_day_close(date, bigint, bigint, bigint, jsonb, text) to authenticated, service_role;

revoke all on function public.set_package_refund_method(uuid, public.visit_payment_method) from public, anon, authenticated;
grant execute on function public.set_package_refund_method(uuid, public.visit_payment_method) to authenticated;
