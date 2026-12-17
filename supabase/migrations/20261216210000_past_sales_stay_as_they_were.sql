-- Profit and End of day are worked out from the sales as they are now, so whatever changes an old sale changes a month or a day that is over. Three
-- ways one of the team could do that without the owner:
--
--   1. cancel a sale from months ago, open it again, or change what was paid, what was sold or what it left owing (also by cancelling the booking
--      behind it, which cancels the sale, or by putting a Mobile Money payment on it, which moves that day's takings);
--   2. delete a booking whose deposit came off a finished sale, or untick that deposit: the day of the sale then shows the deposit as money taken;
--   3. delete a product that has been sold: its cost price goes with it, and the months it sold in show its whole price as profit.
--
-- The rules are on the tables, not in the screens: the data API takes these from a member directly, and the functions that save a sale run for them.
-- They hold for somebody signed in; the server's own work is not asked.

-- A sale is over, for the team, once the day it was finished on is over in the business's time zone and an hour has passed (a sale at five to
-- midnight can still be put right at five past). A sale that was opened again is as old as when it was first finished.
create or replace function private.sale_is_over(p_business uuid, p_finished timestamptz)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_tz text;
begin
  if p_finished is null or p_finished > now() - interval '1 hour' then
    return false;
  end if;
  select s.timezone into v_tz from public.business_settings s where s.business_id = p_business;
  v_tz := coalesce(v_tz, 'UTC');
  return (p_finished at time zone v_tz)::date < (now() at time zone v_tz)::date;
end;
$$;

revoke all on function private.sale_is_over(uuid, timestamptz) from public, anon, authenticated;

-- Whether a sale finished then is closed to whoever is asking: one of the team who is not the owner.
create or replace function private.sale_is_the_owners(p_business uuid, p_finished timestamptz)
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
  if not private.sale_is_over(p_business, p_finished) then
    return false;
  end if;
  return not (p_business = any (private.owned_business_ids()));
end;
$$;

revoke all on function private.sale_is_the_owners(uuid, timestamptz) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 1. The sale itself: whether it is one, whose, and its money. (Notes, photos, who served and sending the receipt stay anybody's.)
-- ---------------------------------------------------------------------------

create or replace function private.visit_past_sale()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if row(new.status, new.contact_id, new.subtotal_amount, new.discount_amount, new.package_amount, new.amount_paid, new.payment_method)
     is not distinct from
     row(old.status, old.contact_id, old.subtotal_amount, old.discount_amount, old.package_amount, old.amount_paid, old.payment_method) then
    return new;
  end if;
  if private.sale_is_the_owners(old.business_id, coalesce(old.first_completed_at, old.completed_at)) then
    raise exception 'Only the owner can change a sale from an earlier day' using errcode = 'insufficient_privilege', hint = 'owner_changes_past_sales';
  end if;
  return new;
end;
$$;

revoke all on function private.visit_past_sale() from public, anon, authenticated;

create trigger visits_past_sale
  before update of status, contact_id, subtotal_amount, discount_amount, package_amount, amount_paid, payment_method on public.visits
  for each row execute function private.visit_past_sale();

-- Its lines. A line whose visit is gone is going with it; a product or a heading deleted from the catalog only lets go of its lines.
create or replace function private.visit_line_past_sale()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row   public.visit_items := case when tg_op = 'INSERT' then new else old end;
  v_visit record;
begin
  if tg_op = 'UPDATE'
     and to_jsonb(new) - array['catalog_item_id', 'category_id'] = to_jsonb(old) - array['catalog_item_id', 'category_id']
     and (new.catalog_item_id is null or new.catalog_item_id is not distinct from old.catalog_item_id)
     and (new.category_id is null or new.category_id is not distinct from old.category_id) then
    return new;
  end if;
  select v.business_id, coalesce(v.first_completed_at, v.completed_at) as finished into v_visit from public.visits v where v.id = v_row.visit_id;
  -- A booking saved again (a note, the service deleted from the catalog) writes a line into its sale when the sale has none. A sale that is over is
  -- left without: nobody meant to change it, and the booking is still saved.
  if found and tg_op = 'INSERT' and pg_trigger_depth() > 1
     and auth.uid() is not null and current_setting('role', true) is not distinct from 'authenticated'
     and private.sale_is_over(v_visit.business_id, v_visit.finished) then
    return null;
  end if;
  if found and private.sale_is_the_owners(v_visit.business_id, v_visit.finished) then
    raise exception 'Only the owner can change a sale from an earlier day' using errcode = 'insufficient_privilege', hint = 'owner_changes_past_sales';
  end if;
  if tg_op = 'UPDATE' and new.visit_id is distinct from old.visit_id then
    select v.business_id, coalesce(v.first_completed_at, v.completed_at) as finished into v_visit from public.visits v where v.id = new.visit_id;
    if found and private.sale_is_the_owners(v_visit.business_id, v_visit.finished) then
      raise exception 'Only the owner can change a sale from an earlier day' using errcode = 'insufficient_privilege', hint = 'owner_changes_past_sales';
    end if;
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;

revoke all on function private.visit_line_past_sale() from public, anon, authenticated;

create trigger visit_items_past_sale
  before insert or update or delete on public.visit_items
  for each row execute function private.visit_line_past_sale();

-- What it left owing is part of what it is worth: writing that down, raising it, lowering it or taking it off is changing the sale. (A debt somebody
-- forgot is written on the customer's page, as a debt of its own. A customer paying, or being let off, is a line of its own on the day it happens.)
create or replace function private.owed_past_sale()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_visit record;
begin
  if new.kind <> 'owed' or new.visit_id is null then
    return new;
  end if;
  if tg_op = 'UPDATE' and new.visit_id is not distinct from old.visit_id
     and ((new.voided_at is null and old.voided_at is null and new.amount = old.amount) or (new.voided_at is not null and old.voided_at is not null)) then
    return new;
  end if;
  select v.business_id, coalesce(v.first_completed_at, v.completed_at) as finished into v_visit from public.visits v where v.id = new.visit_id;
  if found and private.sale_is_the_owners(v_visit.business_id, v_visit.finished) then
    raise exception 'Only the owner can change a sale from an earlier day' using errcode = 'insufficient_privilege', hint = 'owner_changes_past_sales';
  end if;
  return new;
end;
$$;

revoke all on function private.owed_past_sale() from public, anon, authenticated;

create trigger owed_entries_past_sale
  before insert or update of visit_id, amount, voided_at on public.owed_entries
  for each row execute function private.owed_past_sale();

-- How it was paid is also which Mobile Money payment is on it: End of day counts a sale with one as money in Fapshi.
create or replace function private.checkout_payment_past_sale()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_finished timestamptz;
begin
  select coalesce(v.first_completed_at, v.completed_at) into v_finished from public.visits v where v.id = new.visit_id;
  if private.sale_is_the_owners(new.business_id, v_finished) then
    raise exception 'Only the owner can change a sale from an earlier day' using errcode = 'insufficient_privilege', hint = 'owner_changes_past_sales';
  end if;
  return new;
end;
$$;

revoke all on function private.checkout_payment_past_sale() from public, anon, authenticated;

create trigger checkout_payments_past_sale
  before update of visit_id on public.checkout_payments
  for each row when (new.visit_id is not null and new.visit_id is distinct from old.visit_id)
  execute function private.checkout_payment_past_sale();

-- ---------------------------------------------------------------------------
-- 2. The deposit of the booking behind a sale: End of day takes it off what the sale collected.
-- ---------------------------------------------------------------------------

create or replace function private.booking_past_sale()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_finished timestamptz;
  v_online   bigint;
  v_before   bigint;
  v_after    bigint;
begin
  if auth.uid() is null or current_setting('role', true) is distinct from 'authenticated' then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  -- The sale it led to: finished, or finished once and opened again. None, or one that was cancelled: nothing to keep right.
  select coalesce(v.first_completed_at, v.completed_at) into v_finished
    from public.visits v
   where v.business_id = old.business_id and v.appointment_id = old.id and v.status <> 'cancelled';
  if v_finished is null then
    return case when tg_op = 'DELETE' then old else new end;
  end if;

  if tg_op = 'DELETE' then
    -- Deleted with its customer (the owner's to do, once they have bought) or with its business: the sale goes too.
    if not exists (select 1 from public.contacts c where c.id = old.contact_id)
       or not exists (select 1 from public.businesses b where b.id = old.business_id and b.status <> 'deleting') then
      return old;
    end if;
    -- Nobody, the owner neither: the sale would stay and count the deposit as taken on its day. Cancel the sale first.
    if private.deposit_paid_ahead(old.id) > 0 then
      raise exception 'This booking had a deposit and its visit is finished' using errcode = 'check_violation', hint = 'deposit_of_a_sale';
    end if;
    return old;
  end if;

  -- As private.deposit_paid_ahead counts it, before and after: what was paid online, else the ticked amount.
  v_online := coalesce((select sum(d.amount)::bigint from public.appointment_deposits d where d.appointment_id = old.id and d.status = 'paid' and d.mode = 'live'), 0);
  if v_online > 0 then
    return new;
  end if;
  v_before := case when old.deposit_paid then coalesce(old.deposit_amount, 0) else 0 end;
  v_after := case when new.deposit_paid then coalesce(new.deposit_amount, 0) else 0 end;
  if v_after <> v_before and private.sale_is_the_owners(old.business_id, v_finished) then
    raise exception 'Only the owner can change a sale from an earlier day' using errcode = 'insufficient_privilege', hint = 'owner_changes_past_sales';
  end if;
  return new;
end;
$$;

revoke all on function private.booking_past_sale() from public, anon, authenticated;

create trigger appointments_past_sale
  before update of deposit_paid, deposit_amount or delete on public.appointments
  for each row execute function private.booking_past_sale();

-- ---------------------------------------------------------------------------
-- 3. A product that has been sold is archived, not deleted: what it cost is on its row's coat-tails (product_costs), and past profit is counted from it.
-- ---------------------------------------------------------------------------

create or replace function private.sold_product_stays()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or current_setting('role', true) is distinct from 'authenticated'
     or not exists (select 1 from public.businesses b where b.id = old.business_id and b.status <> 'deleting') then
    return old;
  end if;
  -- On a sale, on one that was finished once, or on a visit that is open and may become one.
  if exists (
    select 1
      from public.visit_items i
      join public.visits v on v.id = i.visit_id
     where i.business_id = old.business_id and i.catalog_item_id = old.id and i.item_type = 'product'
       and (v.status <> 'cancelled' or v.first_completed_at is not null)) then
    raise exception 'This product has been sold: archive it instead' using errcode = 'check_violation', hint = 'item_sold';
  end if;
  return old;
end;
$$;

revoke all on function private.sold_product_stays() from public, anon, authenticated;

create trigger catalog_items_sold_product_stays
  before delete on public.catalog_items
  for each row execute function private.sold_product_stays();
