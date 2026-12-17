-- What a customer pays towards a debt is part of the takings of the day they pay it (private.day_owed_money), and a payment that is undone no longer is.
-- So undoing one from months ago takes money out of a day that is over, and leaves the customer owing it again: cash can go missing that way without
-- standing out. A payment is now like a sale (20261216210000): the owner or a manager undoes it on the day it was taken (and for an hour after it
-- was taken, when that runs past midnight), and once that day is over in the business's time zone it is the owner's.
--
-- The rule is on the table, like the others. It holds for somebody signed in who is not the owner; the server's own work is not asked.

create or replace function private.owed_payment_past_day()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if row(new.kind, new.amount, new.method, new.at, new.voided_at is null) is not distinct from row(old.kind, old.amount, old.method, old.at, old.voided_at is null) then
    return new;
  end if;
  if private.sale_is_the_owners(old.business_id, old.at) then
    raise exception 'Only the owner can undo a payment from an earlier day' using errcode = 'insufficient_privilege', hint = 'owner_undoes_past_payments';
  end if;
  return new;
end;
$$;

revoke all on function private.owed_payment_past_day() from public, anon, authenticated;

create trigger owed_entries_past_payment
  before update of kind, amount, method, at, voided_at on public.owed_entries
  for each row when (old.kind = 'paid')
  execute function private.owed_payment_past_day();

-- As in 20261216120000_owes.sql, plus, on each line: "owners", whether undoing it is the owner's alone by now (a payment from an earlier day, a debt
-- let off in a month that is over). The customer's page shows a lock there, by the same clock the rules go by.
create or replace function public.contact_owed(p_contact_id uuid)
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
  v_month    date;
begin
  if v_business is null or not (v_business = any (private.business_ids())) then
    raise exception 'No business' using errcode = 'insufficient_privilege';
  end if;
  if not exists (select 1 from public.contacts c where c.id = p_contact_id and c.business_id = v_business) then
    raise exception 'Customer not found' using errcode = 'no_data_found', hint = 'contact_gone';
  end if;
  select coalesce(s.timezone, 'UTC') into v_tz from public.business_settings s where s.business_id = v_business;
  v_tz := coalesce(v_tz, 'UTC');
  v_today := (now() at time zone v_tz)::date;
  v_month := private.month_start(v_business);
  return jsonb_build_object(
    'today', v_today,
    'manager', v_business = any (private.managed_business_ids()),
    'balance', private.owed_balance(v_business, p_contact_id),
    'due_now', (select coalesce(sum(o.left_to_pay), 0) from private.owed_open(v_business, p_contact_id) o where o.due_on is null or o.due_on <= v_today),
    'due_on', (select min(o.due_on) from private.owed_open(v_business, p_contact_id) o where o.left_to_pay > 0),
    'entries', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', x.id, 'kind', x.kind, 'amount', x.amount, 'day', (x.at at time zone v_tz)::date,
               'visit_id', x.visit_id, 'method', x.method, 'reference', x.reference, 'note', x.note, 'due_on', x.due_on,
               'voided', x.voided_why,
               'owners', x.voided_at is null and case x.kind
                 when 'paid' then private.sale_is_over(v_business, x.at)
                 when 'forgiven' then (x.at at time zone v_tz)::date < v_month
                 else false
               end,
               'what', case when x.visit_id is null then null else (select left(string_agg(i.item_name || case when i.quantity > 1 then ' x' || i.quantity else '' end, ', ' order by i.created_at, i.id), 200) from public.visit_items i where i.visit_id = x.visit_id) end)
             order by x.at desc, x.created_at desc, x.id desc)
        from (select e.* from public.owed_entries e
               where e.business_id = v_business and e.contact_id = p_contact_id
               order by e.at desc, e.created_at desc, e.id desc limit 100) x), '[]'::jsonb));
end;
$$;
