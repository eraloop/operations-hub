\set ON_ERROR_STOP on
-- Sales from an earlier day are the owner's to change; a deposit stays with its finished sale; a sold product keeps its cost price (migration
-- 20261216210000). Run after 40_owner_deletes_a_customer.sql (the helpers of 35_owes.sql: business O in UTC with owner 0c, manager 0a and staff 0b,
-- t.ow_visit, t.ow_ask, t.ow_do, t.ow_set, t.ow_add, t.ow_pay; t.ex_item and t.ex_cost of 38; t.newcomer; business B with owner 0f).
-- Every block runs in a transaction that is rolled back.
set timezone = 'UTC';

create or replace function t.ps_status(p_who text, p_visit uuid, p_status text) returns text language sql as $$
  select t.ow_do(p_who, format('update public.visits set status = %L where id = %L', p_status, p_visit))
$$;
create or replace function t.ps_save(p_who text, p_visit uuid, p_price integer, p_paid integer) returns text language sql as $$
  select t.ow_do(p_who, format(
    'select public.save_staff_visit(%L, %L, ''completed'', %L::jsonb, p_payment_method => ''cash'', p_amount_paid => %s)',
    p_visit, (select contact_id from public.visits where id = p_visit),
    jsonb_build_array(jsonb_build_object('item_type', 'service', 'item_name', 'Braids', 'quantity', 1, 'unit_price', p_price)), p_paid))
$$;
-- A booking of O, finished p_ago ago, and its sale: the booking's id. The deposit is ticked when an amount is given.
create or replace function t.ps_booking(p_contact uuid, p_ago interval, p_deposit integer default null) returns uuid language plpgsql as $$
declare a uuid := gen_random_uuid(); v_at timestamptz := now() - p_ago;
begin
  insert into public.appointments (id, business_id, contact_id, start_time, end_time, status, completed_at, deposit_amount, deposit_paid, service_name)
  values (a, t.ow(), p_contact, v_at - interval '1 hour', v_at, 'completed', v_at, p_deposit, p_deposit is not null, 'Braids');
  assert exists (select 1 from public.visits where appointment_id = a and status = 'completed' and completed_at = v_at), 'the booking has its sale';
  return a;
end $$;
create or replace function t.ps_sale_of(p_booking uuid) returns public.visits language sql as $$
  select * from public.visits where appointment_id = p_booking
$$;
-- What End of day says the visit collected.
create or replace function t.ps_took(p_visit uuid) returns bigint language sql as $$
  select amount from private.day_visit_money(t.ow(), 'UTC', date '2000-01-01', date '2100-01-01') where visit_id = p_visit
$$;
grant execute on all functions in schema t to public;

\echo '== S0 privileges and triggers'
do $$
declare f text;
begin
  foreach f in array array['private.sale_is_over(uuid, timestamptz)', 'private.sale_is_the_owners(uuid, timestamptz)', 'private.visit_past_sale()',
                           'private.visit_line_past_sale()', 'private.owed_past_sale()', 'private.checkout_payment_past_sale()', 'private.booking_past_sale()',
                           'private.sold_product_stays()'] loop
    assert not has_function_privilege('authenticated', f, 'execute') and not has_function_privilege('anon', f, 'execute'), f;
  end loop;
  assert exists (select 1 from pg_trigger where tgrelid = 'public.visits'::regclass and tgname = 'visits_past_sale' and tgenabled = 'O');
  assert exists (select 1 from pg_trigger where tgrelid = 'public.visit_items'::regclass and tgname = 'visit_items_past_sale' and tgenabled = 'O');
  assert exists (select 1 from pg_trigger where tgrelid = 'public.owed_entries'::regclass and tgname = 'owed_entries_past_sale' and tgenabled = 'O');
  assert exists (select 1 from pg_trigger where tgrelid = 'public.checkout_payments'::regclass and tgname = 'checkout_payments_past_sale' and tgenabled = 'O');
  assert exists (select 1 from pg_trigger where tgrelid = 'public.appointments'::regclass and tgname = 'appointments_past_sale' and tgenabled = 'O');
  assert exists (select 1 from pg_trigger where tgrelid = 'public.catalog_items'::regclass and tgname = 'catalog_items_sold_product_stays' and tgenabled = 'O');
end $$;

\echo '== S1 when a sale is over: the day is done in the business''s time zone, and an hour has passed'
begin;
do $$
declare midnight timestamptz := date_trunc('day', now());
begin
  perform t.as_service();
  assert not private.sale_is_over(t.ow(), null), 'never finished';
  assert not private.sale_is_over(t.ow(), now()), 'just now';
  assert not private.sale_is_over(t.ow(), now() - interval '59 minutes'), 'within the hour, whatever the day';
  assert private.sale_is_over(t.ow(), midnight - interval '2 hours') = (midnight - interval '2 hours' <= now() - interval '1 hour'), 'yesterday';
  assert private.sale_is_over(t.ow(), now() - interval '40 days');
  if now() - midnight > interval '61 minutes' then
    assert not private.sale_is_over(t.ow(), midnight + interval '1 second'), 'earlier today';
  end if;
  -- The day is the business's own: a moment that is today at UTC+14 can be yesterday at UTC-12, never the other way round.
  update public.business_settings set timezone = 'Etc/GMT+12' where business_id = t.ow();
  assert private.sale_is_over(t.ow(), ((now() at time zone 'Etc/GMT+12')::date::timestamp at time zone 'Etc/GMT+12') - interval '61 minutes');
  update public.business_settings set timezone = 'Etc/GMT-14' where business_id = t.ow();
  assert private.sale_is_over(t.ow(), ((now() at time zone 'Etc/GMT-14')::date::timestamp at time zone 'Etc/GMT-14') - interval '61 minutes');
end $$;
rollback;

\echo '== S2 cancelling or opening again a sale from last month: not staff, not a manager, the owner'
begin;
do $$
declare c uuid; v uuid;
begin
  perform t.as_service();
  c := t.newcomer('Ada Past', '+237699700001', t.ow());
  v := t.ow_visit(c, 15000, 15000, interval '40 days');
  assert t.ps_status('0b', v, 'cancelled') = '42501:owner_changes_past_sales', 'staff cancels';
  assert t.ps_status('0a', v, 'cancelled') = '42501:owner_changes_past_sales', 'a manager cancels';
  assert t.ps_status('0b', v, 'in_progress') = '42501:owner_changes_past_sales', 'staff opens it again';
  assert t.ps_status('0a', v, 'checked_in') = '42501:owner_changes_past_sales', 'a manager puts it back in the queue';
  assert (select status = 'completed' and completed_at < now() - interval '39 days' and first_completed_at is null from public.visits where id = v), 'as it was';
  assert t.ps_status('0c', v, 'cancelled') = 'no error', 'the owner';
  assert (select status = 'cancelled' from public.visits where id = v);
end $$;
rollback;

\echo '== S3 what was paid: the amount, the discount, the way of paying'
begin;
do $$
declare c uuid; v uuid; who text; what text;
begin
  perform t.as_service();
  c := t.newcomer('Bea Past', '+237699700002', t.ow());
  v := t.ow_visit(c, 15000, 15000, interval '40 days');
  foreach who in array array['0b', '0a'] loop
    foreach what in array array['amount_paid = 0', 'amount_paid = null', 'discount_amount = 15000', 'subtotal_amount = 1', 'payment_method = ''mtn_momo'''] loop
      assert t.ow_do(who, format('update public.visits set %s where id = %L', what, v)) = '42501:owner_changes_past_sales', who || ' ' || what;
    end loop;
  end loop;
  assert t.ow_do('0c', format('update public.visits set amount_paid = 14000 where id = %L', v)) = 'no error', 'the owner';
end $$;
rollback;

\echo '== S4 what is not money stays anybody''s: notes, who served, the receipt, the photos'' yes, and saying again what it says'
begin;
do $$
declare c uuid; v uuid;
begin
  perform t.as_service();
  c := t.newcomer('Cy Past', '+237699700003', t.ow());
  v := t.ow_visit(c, 15000, 15000, interval '40 days');
  assert t.ow_do('0b', format('update public.visits set staff_notes = ''likes it looser'', request_notes = ''no heat'' where id = %L', v)) = 'no error', 'notes';
  assert t.ow_do('0b', format('update public.visits set served_by = %L where id = %L', t.u('0b'), v)) = 'no error', 'who served';
  assert t.ow_do('0b', format('update public.visits set receipt_sent_at = now() where id = %L', v)) = 'no error', 'the receipt';
  assert t.ow_do('0b', format('update public.visits set photos_shareable = true where id = %L', v)) = 'no error', 'the photos';
  assert t.ow_do('0b', format('update public.visits set payment_reference = ''TX-1'' where id = %L', v)) = 'no error', 'a reference';
  assert t.ow_do('0b', format('update public.visits set status = ''completed'', amount_paid = 15000 where id = %L', v)) = 'no error', 'the same again';
end $$;
rollback;

\echo '== S5 a sale of today is still the team''s: put right, cancelled, opened again'
begin;
do $$
declare c uuid; v uuid;
begin
  perform t.as_service();
  c := t.newcomer('Di Today', '+237699700004', t.ow());
  v := t.ow_visit(c, 15000, 15000);
  assert t.ow_do('0b', format('update public.visits set amount_paid = 14000 where id = %L', v)) = 'no error', 'the amount';
  assert t.ps_save('0b', v, 16000, 16000) = 'no error', 'the lines, by the checkout';
  assert t.ps_status('0b', v, 'in_progress') = 'no error', 'opened again';
  assert t.ps_status('0b', v, 'completed') = 'no error', 'finished again';
  assert t.ps_status('0b', v, 'cancelled') = 'no error', 'cancelled';
end $$;
rollback;

\echo '== S6 a visit left open for weeks was never a sale: the team finishes it or cancels it'
begin;
do $$
declare c uuid; v uuid;
begin
  perform t.as_service();
  c := t.newcomer('Eve Open', '+237699700005', t.ow());
  v := t.ow_visit(c, 15000, null, interval '40 days', 'checked_in');
  assert t.ps_save('0b', v, 15000, 15000) = 'no error', 'finished today';
  perform t.as_service();
  v := t.ow_visit(c, 15000, null, interval '40 days', 'in_progress');
  assert t.ps_status('0b', v, 'cancelled') = 'no error', 'cancelled';
end $$;
rollback;

\echo '== S7 the checkout''s own function on an old sale: refused whole, nothing half changed'
begin;
do $$
declare c uuid; v uuid; line uuid; v_stock integer; item uuid;
begin
  perform t.as_service();
  c := t.newcomer('Fay Past', '+237699700006', t.ow());
  v := t.ow_visit(c, 15000, 15000, interval '40 days');
  select id into line from public.visit_items where visit_id = v;
  assert t.ps_save('0b', v, 1, 1) = '42501:owner_changes_past_sales', 'staff';
  assert t.ps_save('0a', v, 15000, 15000) = '42501:owner_changes_past_sales', 'a manager, even with the same figures';
  assert (select count(*) = 1 and bool_and(id = line and unit_price = 15000) from public.visit_items where visit_id = v), 'the line is the same line';
  assert (select amount_paid = 15000 from public.visits where id = v);

  -- with a product on it: the stock the save puts back first is not left put back
  item := t.ex_item('Shea butter');
  update public.catalog_items set stock_quantity = 10 where id = item;
  insert into public.visits (id, business_id, contact_id, status) values ('c7410000-0000-4000-8000-000000000001', t.ow(), c, 'checked_in');
  insert into public.visit_items (business_id, visit_id, catalog_item_id, item_type, item_name, unit_price, quantity) values (t.ow(), 'c7410000-0000-4000-8000-000000000001', item, 'product', 'Shea butter', 4000, 2);
  update public.visits set status = 'completed', completed_at = now() - interval '40 days' where id = 'c7410000-0000-4000-8000-000000000001';
  select stock_quantity into v_stock from public.catalog_items where id = item;
  assert v_stock = 8, 'two sold';
  assert t.ps_save('0b', 'c7410000-0000-4000-8000-000000000001', 1, 1) = '42501:owner_changes_past_sales';
  assert (select stock_quantity = 8 from public.catalog_items where id = item), 'the shelf is as it was';
  assert t.ps_save('0c', v, 15500, 15500) = 'no error', 'the owner';
  perform t.as_service();
  assert (select unit_price = 15500 from public.visit_items where visit_id = v);
end $$;
rollback;

\echo '== S8 a sale the owner opened again is as old as it was: the team does not cancel it, or finish it'
begin;
do $$
declare c uuid; v uuid;
begin
  perform t.as_service();
  c := t.newcomer('Gus Past', '+237699700007', t.ow());
  v := t.ow_visit(c, 15000, 15000, interval '40 days');
  assert t.ps_status('0c', v, 'in_progress') = 'no error';
  assert (select first_completed_at < now() - interval '39 days' and completed_at is null from public.visits where id = v);
  assert t.ps_status('0b', v, 'cancelled') = '42501:owner_changes_past_sales', 'staff cancels';
  assert t.ps_status('0b', v, 'completed') = '42501:owner_changes_past_sales', 'staff finishes';
  assert t.ps_status('0c', v, 'completed') = 'no error', 'the owner finishes';
  assert t.ps_status('0a', v, 'cancelled') = '42501:owner_changes_past_sales', 'finished today, but a sale of last month';
  -- cancelled by the owner: the team does not bring it back into that month
  assert t.ps_status('0c', v, 'cancelled') = 'no error';
  assert t.ps_status('0b', v, 'completed') = '42501:owner_changes_past_sales', 'staff brings it back';
end $$;
rollback;

\echo '== S9 what it left owing: written down, raised, lowered or taken off by the owner only; paying it, and a debt of its own, as ever'
begin;
do $$
declare c uuid; v uuid;
begin
  perform t.as_service();
  c := t.newcomer('Hal Owes', '+237699700008', t.ow());
  v := t.ow_visit(c, 15000, 6000, interval '40 days');
  assert t.ow_set(v, 5000) = '42501:owner_changes_past_sales', 'staff writes one';
  assert t.ow_set(v, 5000, '0a') = '42501:owner_changes_past_sales', 'a manager writes one';
  assert t.ow_set(v, 0) = 'no error', 'saying it owes nothing, as it does';
  assert t.ow_bal(c) = 0;
  assert t.ow_set(v, 5000, '0c') = 'no error', 'the owner writes it';
  assert t.ow_set(v, 50000000) = '42501:owner_changes_past_sales', 'staff puts it up';
  assert t.ow_set(v, 5001, '0a') = '42501:owner_changes_past_sales', 'a manager puts it up';
  assert t.ow_set(v, 4000, '0a') = '42501:owner_changes_past_sales', 'a manager lowers it';
  assert t.ow_set(v, 0, '0a') = '42501:owner_changes_past_sales', 'a manager takes it off';
  assert t.ow_bal(c) = 5000, 'as it was';
  assert t.ow_set(v, 5000, '0b', t.ow_today() + 7) = 'no error', 'the day they will pay by is not money';
  assert t.ow_pay(c, 2000) = 'no error', 'the customer pays some of it, to staff';
  assert t.ow_add(c, 1000) = 'no error', 'a debt that is not of a visit';
  assert t.ow_set(v, 4500, '0c') = 'no error', 'the owner lowers it';
  assert t.ow_set(v, 0, '0c') = '23514:paid_already', 'the rules about what was paid still hold for the owner';
end $$;
rollback;

\echo '== S9b the owner cancels an old sale: what it left owing goes with it; taken off by the owner, the team does not put it back'
begin;
do $$
declare c uuid; v uuid; w uuid;
begin
  perform t.as_service();
  c := t.newcomer('Hana Owes', '+237699700021', t.ow());
  v := t.ow_visit(c, 15000, 10000, interval '40 days');
  w := t.ow_visit(c, 9000, 6000, interval '41 days');
  assert t.ow_set(v, 5000, '0c') = 'no error';
  assert t.ps_status('0c', v, 'cancelled') = 'no error';
  assert (select voided_why = 'visit' from public.owed_entries where visit_id = v);
  assert t.ow_set(w, 3000, '0c') = 'no error' and t.ow_set(w, 0, '0c') = 'no error';
  assert t.ow_set(w, 3000) = '42501:owner_changes_past_sales', 'back on again';
end $$;
rollback;

\echo '== S9c what an earlier sale left owing is still the team''s on the day of the sale'
begin;
do $$
declare c uuid; v uuid;
begin
  perform t.as_service();
  c := t.newcomer('Hugo Owes', '+237699700022', t.ow());
  v := t.ow_visit(c, 15000, 10000);
  assert t.ow_set(v, 5000) = 'no error';
  assert t.ow_set(v, 6000) = 'no error';
  assert t.ow_set(v, 4000, '0a') = 'no error';
end $$;
rollback;

\echo '== S10 the booking behind an old sale: cancelling it, a no-show, or making it "confirmed" again'
begin;
do $$
declare c uuid; a uuid; st text;
begin
  perform t.as_service();
  c := t.newcomer('Ida Booked', '+237699700009', t.ow());
  a := t.ps_booking(c, interval '40 days');
  foreach st in array array['cancelled', 'no_show', 'confirmed', 'pending'] loop
    assert t.ow_do('0b', format('update public.appointments set status = %L where id = %L', st, a)) = '42501:owner_changes_past_sales', 'staff: ' || st;
    assert t.ow_do('0a', format('update public.appointments set status = %L where id = %L', st, a)) = '42501:owner_changes_past_sales', 'manager: ' || st;
  end loop;
  assert (select status = 'completed' from public.appointments where id = a) and (t.ps_sale_of(a)).status = 'completed', 'both as they were';
  assert t.ow_do('0b', format('update public.appointments set notes = ''came with her sister'' where id = %L', a)) = 'no error', 'a note on it';
  assert t.ow_do('0c', format('update public.appointments set status = ''cancelled'' where id = %L', a)) = 'no error', 'the owner';
  assert (t.ps_sale_of(a)).status = 'cancelled';
end $$;
rollback;

\echo '== S11 the booking behind a sale of today is still the team''s'
begin;
do $$
declare c uuid; a uuid;
begin
  perform t.as_service();
  c := t.newcomer('Joy Booked', '+237699700010', t.ow());
  a := t.ps_booking(c, interval '0 seconds');
  assert t.ow_do('0b', format('update public.appointments set status = ''cancelled'' where id = %L', a)) = 'no error';
  assert (t.ps_sale_of(a)).status = 'cancelled';
end $$;
rollback;

\echo '== S12 a booking whose deposit came off a finished sale is not deleted, by anybody'
begin;
do $$
declare c uuid; a uuid; v uuid; who text;
begin
  perform t.as_service();
  c := t.newcomer('Kim Deposit', '+237699700011', t.ow());
  a := t.ps_booking(c, interval '40 days', 5000);
  v := (t.ps_sale_of(a)).id;
  update public.visits set amount_paid = 20000 where id = v;
  assert t.ps_took(v) = 15000, 'End of day: the bill less the deposit';
  foreach who in array array['0b', '0a', '0c'] loop
    assert t.ow_do(who, format('delete from public.appointments where id = %L', a)) = '23514:deposit_of_a_sale', who;
  end loop;
  assert t.ps_took(v) = 15000;

  -- the owner opened the sale again: it will be finished again, with its deposit
  assert t.ps_status('0c', v, 'in_progress') = 'no error';
  assert t.ow_do('0b', format('delete from public.appointments where id = %L', a)) = '23514:deposit_of_a_sale', 'opened again';
  -- the sale cancelled: nothing to keep right
  assert t.ps_status('0c', v, 'cancelled') = 'no error';
  assert t.ow_do('0b', format('delete from public.appointments where id = %L', a)) = 'no error', 'its sale was cancelled';
  assert not exists (select 1 from public.appointments where id = a);
end $$;
rollback;

\echo '== S13 a deposit paid online holds the booking too'
begin;
do $$
declare c uuid; a uuid;
begin
  perform t.as_service();
  c := t.newcomer('Lou Online', '+237699700012', t.ow());
  a := t.ps_booking(c, interval '40 days');
  insert into public.appointment_deposits (business_id, appointment_id, amount, status, mode, account_ref, due_at, paid_at) values (t.ow(), a, 7000, 'paid', 'live', 'svc-test', now() - interval '41 days', now() - interval '41 days');
  assert private.deposit_paid_ahead(a) = 7000;
  assert t.ow_do('0b', format('delete from public.appointments where id = %L', a)) = '23514:deposit_of_a_sale';
end $$;
rollback;

\echo '== S14 unticking the deposit, ticking one afterwards, changing its amount'
begin;
do $$
declare c uuid; a uuid; bare uuid; v uuid;
begin
  perform t.as_service();
  c := t.newcomer('Mel Deposit', '+237699700013', t.ow());
  a := t.ps_booking(c, interval '40 days', 5000);
  bare := t.ps_booking(c, interval '41 days');
  v := (t.ps_sale_of(a)).id;
  update public.visits set amount_paid = 20000 where id = v;
  assert t.ow_do('0b', format('update public.appointments set deposit_paid = false where id = %L', a)) = '42501:owner_changes_past_sales', 'staff unticks';
  assert t.ow_do('0a', format('update public.appointments set deposit_paid = false where id = %L', a)) = '42501:owner_changes_past_sales', 'a manager unticks';
  assert t.ow_do('0b', format('update public.appointments set deposit_amount = 19000 where id = %L', a)) = '42501:owner_changes_past_sales', 'staff puts the amount up';
  assert t.ow_do('0b', format('update public.appointments set deposit_amount = null where id = %L', a)) = '42501:owner_changes_past_sales', 'staff takes the amount away';
  assert t.ow_do('0b', format('update public.appointments set deposit_paid = true, deposit_amount = 8000 where id = %L', bare)) = '42501:owner_changes_past_sales', 'staff ticks one afterwards';
  assert t.ps_took(v) = 15000, 'End of day as it was';
  assert t.ow_do('0b', format('update public.appointments set deposit_amount = 8000 where id = %L', bare)) = 'no error', 'an amount that was never paid counts for nothing';
  assert t.ow_do('0b', format('update public.appointments set deposit_paid = true, deposit_amount = 5000 where id = %L', a)) = 'no error', 'saying what it says';
  assert t.ow_do('0c', format('update public.appointments set deposit_paid = false where id = %L', a)) = 'no error', 'the owner';
  assert t.ps_took(v) = 20000;
end $$;
rollback;

\echo '== S15 the deposit of a booking with no sale yet, or a sale of today, is still the team''s'
begin;
do $$
declare c uuid; a uuid := gen_random_uuid(); today uuid;
begin
  perform t.as_service();
  c := t.newcomer('Nia Deposit', '+237699700014', t.ow());
  insert into public.appointments (id, business_id, contact_id, start_time, end_time, deposit_amount, deposit_paid) values (a, t.ow(), c, now() + interval '3 days', now() + interval '3 days 1 hour', 5000, true);
  assert t.ow_do('0b', format('update public.appointments set deposit_paid = false where id = %L', a)) = 'no error', 'no sale yet';
  assert t.ow_do('0b', format('update public.appointments set deposit_paid = true where id = %L', a)) = 'no error';
  assert t.ow_do('0b', format('delete from public.appointments where id = %L', a)) = 'no error', 'no sale: it can be deleted';
  perform t.as_service();
  today := t.ps_booking(c, interval '0 seconds', 5000);
  assert t.ow_do('0b', format('update public.appointments set deposit_paid = false where id = %L', today)) = 'no error', 'a sale of today';
  assert t.ow_do('0b', format('delete from public.appointments where id = %L', today)) = 'no error', 'no deposit counted any more';
end $$;
rollback;

\echo '== S15b an old booking whose sale has no lines is still edited, and its service still deleted; neither writes a line into the sale'
begin;
do $$
declare c uuid; a uuid; v uuid; svc uuid;
begin
  perform t.as_service();
  c := t.newcomer('Noa Lineless', '+237699700023', t.ow());
  svc := t.ex_item('Knotless', 'service');
  a := t.ps_booking(c, interval '40 days');
  update public.appointments set catalog_item_id = svc where id = a;
  v := (t.ps_sale_of(a)).id;
  delete from public.visit_items where visit_id = v;
  assert t.ow_do('0b', format('update public.appointments set notes = ''paid at the door'', service_name = service_name, catalog_item_id = catalog_item_id, assigned_to = assigned_to where id = %L', a)) = 'no error', 'staff edits it';
  assert t.ow_do('0c', format('update public.appointments set notes = ''paid at the door'', service_name = service_name where id = %L', a)) = 'no error', 'the owner edits it';
  assert t.ow_do('0a', format('delete from public.catalog_items where id = %L', svc)) = 'no error', 'a manager deletes the service';
  perform t.as_service();
  assert (select catalog_item_id is null from public.appointments where id = a);
  assert not exists (select 1 from public.visit_items where visit_id = v), 'the sale is as it was';
  assert t.ow_do('0b', format('select to_jsonb(public.save_staff_visit(%L, %L, ''completed'', ''[{"item_type":"service","item_name":"Extra","quantity":1,"unit_price":1}]''))', v, c)) = '42501:owner_changes_past_sales', 'a line by the checkout is still refused';

  -- a booking finished today still gets its line
  perform t.as_service();
  a := t.ps_booking(c, interval '0 seconds');
  v := (t.ps_sale_of(a)).id;
  delete from public.visit_items where visit_id = v;
  assert t.ow_do('0b', format('update public.appointments set service_name = ''Twists'' where id = %L', a)) = 'no error';
  perform t.as_service();
  assert (select count(*) = 1 from public.visit_items where visit_id = v), 'today''s';
end $$;
rollback;

\echo '== S15c a Mobile Money payment is not put on an old sale by the team, also when the sale already says that way of paying'
begin;
do $$
declare c uuid; v uuid; pay uuid := gen_random_uuid();
begin
  perform t.as_service();
  c := t.newcomer('Ola Momo', '+237699700024', t.ow());
  v := t.ow_visit(c, 15000, 15000, interval '40 days');
  update public.visits set payment_method = 'mtn_momo', payment_reference = 'tr-past-1' where id = v;
  insert into public.checkout_payments (id, business_id, contact_id, amount, status, mode, account_ref, fapshi_trans_id, method, paid_at)
  values (pay, t.ow(), c, 15000, 'paid', 'live', 'svc-test', 'tr-past-1', 'mtn_momo', now());
  assert t.ow_do('0b', format('select public.attach_checkout_payment(%L, %L)', pay, v)) = '42501:owner_changes_past_sales', 'staff';
  assert t.ow_do('0a', format('select public.attach_checkout_payment(%L, %L)', pay, v)) = '42501:owner_changes_past_sales', 'a manager';
  assert (select visit_id is null from public.checkout_payments where id = pay), 'it is on no sale';
  assert (select method = 'mtn_momo' from private.day_visit_money(t.ow(), 'UTC', date '2000-01-01', date '2100-01-01') where visit_id = v), 'End of day as it was';
  assert t.ow_do('0c', format('select public.attach_checkout_payment(%L, %L)', pay, v)) = 'no error', 'the owner';
  assert (select method = 'fapshi' from private.day_visit_money(t.ow(), 'UTC', date '2000-01-01', date '2100-01-01') where visit_id = v);

  -- on a sale of today it is the team's
  perform t.as_service();
  v := t.ow_visit(c, 8000, 8000);
  pay := gen_random_uuid();
  insert into public.checkout_payments (id, business_id, contact_id, amount, status, mode, account_ref, fapshi_trans_id, method, paid_at)
  values (pay, t.ow(), c, 8000, 'paid', 'live', 'svc-test', 'tr-today-1', 'orange_money', now());
  assert t.ow_do('0b', format('select public.attach_checkout_payment(%L, %L)', pay, v)) = 'no error', 'today';
end $$;
rollback;

\echo '== S16 the owner deletes a customer, and their bookings with deposits and their old sales go with them'
begin;
do $$
declare c uuid; a uuid;
begin
  perform t.as_service();
  c := t.newcomer('Oli Gone', '+237699700015', t.ow());
  a := t.ps_booking(c, interval '40 days', 5000);
  assert t.ow_do('0c', format('delete from public.contacts where id = %L', c)) = 'no error';
  perform t.as_service();
  assert not exists (select 1 from public.appointments where id = a) and not exists (select 1 from public.visits where contact_id = c);
end $$;
rollback;

\echo '== S17 the server''s own work is not asked'
begin;
do $$
declare c uuid; v uuid; a uuid; item uuid;
begin
  perform t.as_service();
  c := t.newcomer('Pat Server', '+237699700016', t.ow());
  v := t.ow_visit(c, 15000, 15000, interval '40 days');
  update public.visits set amount_paid = 14000 where id = v;
  update public.visit_items set unit_price = 14000 where visit_id = v;
  update public.visits set status = 'cancelled' where id = v;
  a := t.ps_booking(c, interval '41 days', 5000);
  update public.appointments set deposit_paid = false where id = a;
  update public.appointments set deposit_paid = true where id = a;
  delete from public.appointments where id = a;
  item := t.ex_item('Wig cap');
  v := t.ow_visit(c, 3000, 3000, interval '40 days');
  update public.visit_items set catalog_item_id = item, item_type = 'product' where visit_id = v;
  delete from public.catalog_items where id = item;
  assert not exists (select 1 from public.catalog_items where id = item);
end $$;
rollback;

\echo '== S18 a product that has been sold is not deleted, by the owner or a manager; its cost price stays'
begin;
do $$
declare c uuid; v uuid; item uuid;
begin
  perform t.as_service();
  c := t.newcomer('Quin Buys', '+237699700017', t.ow());
  item := t.ex_item('Hair oil');
  assert t.ex_cost(item, 2500) = 'no error';
  perform t.as_service();
  v := t.ow_visit(c, 6000, 6000, interval '40 days');
  update public.visit_items set catalog_item_id = item, item_type = 'product', item_name = 'Hair oil' where visit_id = v;
  assert t.ow_do('0a', format('delete from public.catalog_items where id = %L', item)) = '23514:item_sold', 'a manager';
  assert t.ow_do('0c', format('delete from public.catalog_items where id = %L', item)) = '23514:item_sold', 'the owner';
  assert exists (select 1 from public.product_costs where catalog_item_id = item and amount = 2500), 'the cost price is there';
  assert t.ow_do('0a', format('update public.catalog_items set archived_at = now() where id = %L', item)) = 'no error', 'archiving is how it goes';
end $$;
rollback;

\echo '== S19 on an open visit, or a sale cancelled since: not deleted either; only ever on a visit that came to nothing, or on none: deleted'
begin;
do $$
declare c uuid; v uuid; item uuid;
begin
  perform t.as_service();
  c := t.newcomer('Ray Buys', '+237699700018', t.ow());
  item := t.ex_item('Edge control');
  v := t.ow_visit(c, 6000, null, '0 seconds', 'checked_in');
  update public.visit_items set catalog_item_id = item, item_type = 'product' where visit_id = v;
  assert t.ow_do('0a', format('delete from public.catalog_items where id = %L', item)) = '23514:item_sold', 'open';
  perform t.as_service();
  update public.visits set status = 'completed' where id = v;
  update public.visits set status = 'cancelled' where id = v;
  assert t.ow_do('0a', format('delete from public.catalog_items where id = %L', item)) = '23514:item_sold', 'sold once, cancelled since';

  perform t.as_service();
  item := t.ex_item('Bonnet');
  v := t.ow_visit(c, 6000, null, '0 seconds', 'cancelled');
  update public.visit_items set catalog_item_id = item, item_type = 'product' where visit_id = v;
  assert t.ow_do('0a', format('delete from public.catalog_items where id = %L', item)) = 'no error', 'on a visit that came to nothing';
  perform t.as_service();
  assert (select catalog_item_id is null from public.visit_items where visit_id = v), 'the line lets go of it';

  item := t.ex_item('Comb');
  assert t.ex_cost(item, 300) = 'no error';
  assert t.ow_do('0a', format('delete from public.catalog_items where id = %L', item)) = 'no error', 'never on a visit';
end $$;
rollback;

\echo '== S20 a heading deleted from the catalog lets go of an old sale''s lines, whoever deletes it'
begin;
do $$
declare c uuid; v uuid; cat uuid := gen_random_uuid();
begin
  perform t.as_service();
  c := t.newcomer('Sam Buys', '+237699700019', t.ow());
  insert into public.catalog_categories (id, business_id, name, kind) values (cat, t.ow(), 'Gone soon', 'service');
  v := t.ow_visit(c, 6000, 6000, interval '40 days');
  update public.visit_items set category_id = cat where visit_id = v;
  assert t.ow_do('0a', format('delete from public.catalog_categories where id = %L', cat)) = 'no error';
  perform t.as_service();
  assert (select category_id is null from public.visit_items where visit_id = v);
end $$;
rollback;

\echo '== S21 an owner is the owner of their own business only'
begin;
do $$
declare c uuid; v uuid;
begin
  perform t.as_service();
  c := t.newcomer('Tia Past', '+237699700020', t.ow());
  v := t.ow_visit(c, 15000, 15000, interval '40 days');
  insert into public.business_members (business_id, user_id, role) values (t.ow(), t.u('0f'), 'staff');
  assert t.ps_status('0f', v, 'cancelled') = '42501:owner_changes_past_sales', 'owner of B, staff of O';
  perform t.ow_do('0f', format('update public.visits set status = ''cancelled'' where id = %L', v), t.b());
  assert (select status = 'completed' from public.visits where id = v), 'asked from their own business';
end $$;
rollback;

\echo '41_past_sales: all passed'
