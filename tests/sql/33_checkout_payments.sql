\set ON_ERROR_STOP on
-- Mobile Money payment at checkout (migration 20261215100000). Run after 32_day_close.sql (t.as_user, t.as_service, t.hint_of, t.team, t.ada/t.bo,
-- t.dc_day, t.dc_visit, t.dc_as, t.dc_method, t.dc_appt; business A: owner 0c, staff 0b, in Douala here; B: owner 0f). The manager of A is 0a.
-- Every block runs in a transaction that is rolled back.
set timezone = 'UTC';

-- A request (and the page Fapshi gave it) for a customer of A, as the server makes it.
create or replace function t.cp_begin(p_amount integer default 12000, p_contact uuid default null, p_mode text default 'live') returns public.checkout_payments language plpgsql as $$
declare r public.checkout_payments;
begin
  perform t.as_service();
  select * into r from public.begin_checkout_payment(t.a(), coalesce(p_contact, t.ada()), p_amount, t.u('0b'), p_mode, 'acct-' || p_mode);
  return r;
end $$;
create or replace function t.cp_page(p_id uuid, p_trans text default null) returns text language plpgsql as $$
declare v text := coalesce(p_trans, 'cp-' || replace(gen_random_uuid()::text, '-', ''));
begin
  perform t.as_service();
  perform public.attach_checkout_page(p_id, v, 'https://checkout.fapshi.test/' || v);
  return v;
end $$;
-- A payment that came in (Fapshi said SUCCESSFUL with the amount).
create or replace function t.cp_paid(p_amount integer default 12000, p_contact uuid default null, p_mode text default 'live', p_medium text default 'mobile money') returns uuid language plpgsql as $$
declare r public.checkout_payments;
begin
  r := t.cp_begin(p_amount, p_contact, p_mode);
  perform t.cp_page(r.id);
  perform public.settle_checkout_payment(r.id, 'SUCCESSFUL', p_amount, p_medium);
  return r.id;
end $$;
create or replace function t.cp(p_id uuid) returns public.checkout_payments language sql as $$ select * from public.checkout_payments where id = p_id $$;
-- Use a payment on a visit, as one of the staff: what it says ('no error' or the hint).
create or replace function t.cp_attach(p_payment uuid, p_visit uuid, p_who text default '0b', p_business uuid default null) returns text language plpgsql as $$
begin
  return t.team(p_who, coalesce(p_business, t.a()), format('select public.attach_checkout_payment(%L, %L)', p_payment, p_visit));
end $$;
create or replace function t.cp_check(p_payment uuid, p_visit uuid, p_contact uuid, p_amount integer, p_who text default '0b') returns text language plpgsql as $$
begin
  return t.team(p_who, t.a(), format('select public.check_checkout_payment_use(%L, %L, %L, %L)', p_payment, p_visit, p_contact, p_amount));
end $$;
create or replace function t.cp_clear() returns void language plpgsql as $$
begin
  perform t.as_service();
  update public.business_settings set timezone = 'Africa/Douala' where business_id = t.a();
  delete from public.checkout_payments;
  delete from public.visits where business_id = t.a();
  delete from public.customer_packages where business_id = t.a();
  delete from public.appointment_deposits where business_id = t.a();
end $$;
grant execute on all functions in schema t to public;

\echo '== P0 privileges: the server asks and settles, the team checks and uses; the table is read by owners and managers only, written by nobody by hand'
do $$
begin
  assert has_function_privilege('service_role', 'public.begin_checkout_payment(uuid, uuid, integer, uuid, text, text)', 'execute')
     and has_function_privilege('service_role', 'public.attach_checkout_page(uuid, text, text)', 'execute')
     and has_function_privilege('service_role', 'public.settle_checkout_payment(uuid, text, integer, text, text)', 'execute')
     and has_function_privilege('service_role', 'public.claim_checkout_stale(integer)', 'execute')
     and has_function_privilege('service_role', 'public.cancel_checkout_payment(uuid)', 'execute')
     and has_function_privilege('service_role', 'public.claim_checkout_check(uuid, integer)', 'execute')
     and has_function_privilege('service_role', 'public.checkout_payment_failed(uuid, text)', 'execute');
  assert not has_function_privilege('authenticated', 'public.begin_checkout_payment(uuid, uuid, integer, uuid, text, text)', 'execute')
     and not has_function_privilege('authenticated', 'public.attach_checkout_page(uuid, text, text)', 'execute')
     and not has_function_privilege('authenticated', 'public.settle_checkout_payment(uuid, text, integer, text, text)', 'execute')
     and not has_function_privilege('authenticated', 'public.claim_checkout_stale(integer)', 'execute')
     and not has_function_privilege('authenticated', 'public.cancel_checkout_payment(uuid)', 'execute')
     and not has_function_privilege('authenticated', 'public.claim_checkout_check(uuid, integer)', 'execute')
     and not has_function_privilege('authenticated', 'public.checkout_payment_failed(uuid, text)', 'execute')
     and not has_function_privilege('anon', 'public.settle_checkout_payment(uuid, text, integer, text, text)', 'execute');
  assert has_function_privilege('authenticated', 'public.check_checkout_payment_use(uuid, uuid, uuid, integer)', 'execute')
     and has_function_privilege('authenticated', 'public.attach_checkout_payment(uuid, uuid)', 'execute')
     and has_function_privilege('authenticated', 'public.visit_checkout_payments(uuid[])', 'execute')
     and has_function_privilege('authenticated', 'public.unlinked_checkout_payments(integer)', 'execute')
     and not has_function_privilege('anon', 'public.attach_checkout_payment(uuid, uuid)', 'execute')
     and not has_function_privilege('anon', 'public.check_checkout_payment_use(uuid, uuid, uuid, integer)', 'execute')
     and not has_function_privilege('anon', 'public.visit_checkout_payments(uuid[])', 'execute')
     and not has_function_privilege('anon', 'public.unlinked_checkout_payments(integer)', 'execute')
     and not has_function_privilege('authenticated', 'private.checkout_payment_problem(public.checkout_payments, uuid, uuid, integer)', 'execute');
  assert has_table_privilege('authenticated', 'public.checkout_payments', 'select') and not has_table_privilege('authenticated', 'public.checkout_payments', 'insert')
     and not has_table_privilege('authenticated', 'public.checkout_payments', 'update') and not has_table_privilege('authenticated', 'public.checkout_payments', 'delete')
     and not has_table_privilege('anon', 'public.checkout_payments', 'select') and not has_table_privilege('service_role', 'public.checkout_payments', 'insert')
     and not has_table_privilege('service_role', 'public.checkout_payments', 'update');
end $$;

\echo '== P1 asking: an amount Fapshi takes, a real customer, the same request again is the same request, not too many waiting'
begin;
do $$
declare
  r public.checkout_payments;
  r2 public.checkout_payments;
begin
  perform t.cp_clear();
  r := t.cp_begin(12000);
  assert r.status = 'pending' and r.amount = 12000 and r.mode = 'live' and r.link is null and r.contact_id = t.ada() and r.visit_id is null and r.account_ref = 'acct-live', r::text;
  r2 := t.cp_begin(12000);
  assert r2.id = r.id, 'a double tap, or the window opened again: the same request';
  assert (t.cp_begin(12500)).id <> r.id and (t.cp_begin(12000, t.bo())).id <> r.id, 'another amount, or another customer: another request';
  assert (t.cp_begin(12000, null, 'sandbox')).id <> r.id, 'a sandbox page is not the live one';
  perform t.as_service();
  assert t.hint_of(format('select public.begin_checkout_payment(%L, %L, 99, null, %L, %L)', t.a(), t.ada(), 'live', 'x')) = '22023:bad_amount', 'Fapshi takes 100 at least';
  assert t.hint_of(format('select public.begin_checkout_payment(%L, %L, 10000001, null, %L, %L)', t.a(), t.ada(), 'live', 'x')) = '22023:bad_amount';
  assert t.hint_of(format('select public.begin_checkout_payment(%L, %L, null, null, %L, %L)', t.a(), t.ada(), 'live', 'x')) = '22023:bad_amount';
  assert t.hint_of(format('select public.begin_checkout_payment(%L, %L, 5000, null, %L, %L)', t.a(), t.ada(), 'weird', 'x')) like '22023:%';
  assert t.hint_of(format('select public.begin_checkout_payment(%L, %L, 5000, null, %L, %L)', t.a(), t.ada(), 'live', '')) like '22023:%', 'no account';
  assert t.hint_of(format('select public.begin_checkout_payment(%L, %L, 5000, null, %L, %L)', t.a(), 'c2000000-0000-4000-8000-000000000001', 'live', 'x')) = 'P0002:no_customer', 'another business''s customer';
  assert t.hint_of(format('select public.begin_checkout_payment(%L, %L, 5000, null, %L, %L)', t.a(), gen_random_uuid(), 'live', 'x')) = 'P0002:no_customer';
  assert t.hint_of(format('select public.begin_checkout_payment(%L, null, 5000, null, %L, %L)', t.a(), 'live', 'x')) = 'no error', 'no customer named: a walk-in';
  -- A suspended business asks for nothing.
  update public.businesses set status = 'suspended' where id = t.a();
  assert t.hint_of(format('select public.begin_checkout_payment(%L, %L, 5000, null, %L, %L)', t.a(), t.ada(), 'live', 'x')) like 'P0002:%', 'not active';
  update public.businesses set status = 'active' where id = t.a();
  -- Twenty waiting is the most.
  for i in 1..(20 - (select count(*)::int from public.checkout_payments where status = 'pending' and business_id = t.a())) loop
    perform public.begin_checkout_payment(t.a(), t.ada(), 20000 + i, null, 'live', 'x');
  end loop;
  assert (select count(*) from public.checkout_payments where status = 'pending' and business_id = t.a()) = 20;
  assert t.hint_of(format('select public.begin_checkout_payment(%L, %L, 30000, null, %L, %L)', t.a(), t.ada(), 'live', 'x')) = '23514:too_many';
  -- Staff and anon cannot ask.
  assert t.team('0b', t.a(), format('select public.begin_checkout_payment(%L, %L, 5000, null, %L, %L)', t.a(), t.ada(), 'live', 'x')) like '42501:%';
end $$;
rollback;

\echo '== P2 Fapshi''s page: attached once, to a request still waiting; an address that is not https is refused; no page at all ends the request'
begin;
do $$
declare
  r public.checkout_payments;
begin
  perform t.cp_clear();
  r := t.cp_begin();
  perform t.as_service();
  assert t.hint_of(format('select public.attach_checkout_page(%L, %L, %L)', r.id, 'tr-1', 'http://not-secure.example/x')) like '23514:%', 'https only';
  perform t.cp_page(r.id, 'tr-1');
  assert (t.cp(r.id)).fapshi_trans_id = 'tr-1' and (t.cp(r.id)).link = 'https://checkout.fapshi.test/tr-1';
  assert t.hint_of(format('select public.attach_checkout_page(%L, %L, %L)', r.id, 'tr-2', 'https://x.example/2')) = '23514:ended', 'a page once';
  assert (t.cp_begin()).id = r.id, 'asked again: the same request with its page';
  -- Fapshi's reference is one payment's.
  assert t.hint_of(format('select public.attach_checkout_page(%L, %L, %L)', (t.cp_begin(7000)).id, 'tr-1', 'https://x.example/3')) like '23505:%', 'a reference is one payment''s';
  -- No page: the request ends, and says why.
  perform public.checkout_payment_failed((select id from public.checkout_payments where amount = 7000), 'Fapshi did not answer');
  assert (select (status, last_error, closed_at is not null) from public.checkout_payments where amount = 7000) = ('failed'::text, 'Fapshi did not answer'::text, true);
  -- A request with a page does not fail afterwards.
  perform public.checkout_payment_failed(r.id, 'late');
  assert (t.cp(r.id)).status = 'pending';
  assert t.hint_of(format('select public.attach_checkout_page(%L, %L, %L)', gen_random_uuid(), 'tr-9', 'https://x.example/9')) = 'P0002:';
end $$;
rollback;

\echo '== P3 what Fapshi says: only SUCCESSFUL with exactly the amount is paid; paid stays paid; a late payment of a closed request is still money'
begin;
do $$
declare
  r public.checkout_payments;
begin
  perform t.cp_clear();
  perform t.as_service();
  r := t.cp_begin(12000);
  perform t.cp_page(r.id);
  r := public.settle_checkout_payment(r.id, 'PENDING', null, null);
  assert r.status = 'pending' and r.fapshi_status = 'PENDING' and r.last_error is null, r::text;
  r := public.settle_checkout_payment(r.id, 'FAILED', null, null);
  assert r.status = 'pending' and r.fapshi_status = 'FAILED' and r.last_error like 'A payment attempt failed%', 'a failed try can be repeated on the same page';
  r := public.settle_checkout_payment(r.id, 'SUCCESSFUL', 11999, 'mobile money');
  assert r.status = 'pending' and r.last_error like 'Fapshi says 11999 XAF were paid, not 12000%', 'less is not paid: ' || r.last_error;
  r := public.settle_checkout_payment(r.id, 'SUCCESSFUL', 12001, 'mobile money');
  assert r.status = 'pending', 'more is not paid either: it is looked at by a person';
  r := public.settle_checkout_payment(r.id, 'SUCCESSFUL', null, 'mobile money');
  assert r.status = 'pending' and r.last_error like 'Fapshi said paid without an amount%';
  r := public.settle_checkout_payment(r.id, 'who knows', 12000, null);
  assert r.status = 'pending' and r.fapshi_status = 'SUCCESSFUL', 'an answer that is not one changes nothing (the last known stays): ' || r.fapshi_status;
  r := public.settle_checkout_payment(r.id, 'successful', 12000, 'Mobile Money');
  assert r.status = 'paid' and r.method = 'mtn_momo' and r.medium = 'Mobile Money' and r.paid_at is not null and r.closed_at is not null and r.last_error is null and r.fapshi_status = 'SUCCESSFUL', r::text;
  -- Paid is paid: whatever is said later.
  r := public.settle_checkout_payment(r.id, 'EXPIRED', null, null);
  assert r.status = 'paid' and r.fapshi_status = 'SUCCESSFUL';
  r := public.settle_checkout_payment(r.id, 'SUCCESSFUL', 5, 'orange money');
  assert r.status = 'paid' and r.method = 'mtn_momo' and r.amount = 12000;
  -- The way it was paid, from what Fapshi says.
  assert (t.cp(t.cp_paid(5000, null, 'live', 'orange money'))).method = 'orange_money';
  assert (t.cp(t.cp_paid(5001, null, 'live', 'ORANGE MONEY'))).method = 'orange_money';
  assert (t.cp(t.cp_paid(5002, null, 'live', 'MTN'))).method = 'mtn_momo';
  assert (t.cp(t.cp_paid(5003, null, 'live', 'something new'))).method = 'other', 'a way not known is not guessed';
  assert (t.cp(t.cp_paid(5004, null, 'live', null))).method = 'other';
  -- The page ended unpaid; then, closed by the team, a payment still came: money is money.
  r := t.cp_begin(8000);
  perform t.cp_page(r.id);
  assert (public.settle_checkout_payment(r.id, 'EXPIRED', null, null)).status = 'expired';
  assert (public.settle_checkout_payment(r.id, 'SUCCESSFUL', 8000, 'mobile money')).status = 'paid', 'paid after the page ended';
  r := t.cp_begin(9000);
  perform t.cp_page(r.id);
  perform public.cancel_checkout_payment(r.id);
  assert (t.cp(r.id)).status = 'cancelled' and (t.cp(r.id)).closed_at is not null;
  assert (public.settle_checkout_payment(r.id, 'SUCCESSFUL', 9000, 'mobile money')).status = 'paid', 'paid after the team closed it';
  -- A request cancelled is not paid by an answer that says it is not.
  r := t.cp_begin(9500);
  perform public.cancel_checkout_payment(r.id);
  assert (public.settle_checkout_payment(r.id, 'EXPIRED', null, null)).status = 'cancelled';
  -- Cancelling what is paid changes nothing.
  assert (public.cancel_checkout_payment(t.cp_paid(6000))).status = 'paid';
  assert t.hint_of(format('select public.settle_checkout_payment(%L, %L, 1, null)', gen_random_uuid(), 'SUCCESSFUL')) = 'P0002:';
end $$;
rollback;

\echo '== P4 one question at a time: Fapshi allows six a minute for a payment'
begin;
do $$
declare
  r public.checkout_payments := t.cp_begin();
begin
  perform t.as_service();
  assert public.claim_checkout_check(r.id, 10), 'the first asks';
  assert not public.claim_checkout_check(r.id, 10), 'the next, at once, waits';
  update public.checkout_payments set asked_at = now() - interval '11 seconds' where id = r.id;
  assert public.claim_checkout_check(r.id, 10), 'after ten seconds again';
  assert not public.claim_checkout_check(gen_random_uuid(), 10), 'no such payment';
  assert t.hint_of(format('select public.claim_checkout_check(%L, 10)', r.id)) = 'no error';
  assert t.team('0b', t.a(), format('select public.claim_checkout_check(%L, 10)', r.id)) like '42501:%';
end $$;
rollback;

\echo '== P5 using a payment on a visit: the right customer, the bill''s own figures (less a deposit paid ahead), once, live money only'
begin;
do $$
declare
  p uuid;
  v uuid;
  w uuid;
  a uuid;
begin
  perform t.cp_clear();
  p := t.cp_paid(12000);
  -- The visit says cash and 12,000 in all; the payment makes it Mobile Money, with Fapshi's reference.
  v := t.dc_visit(t.ada(), 0, '12:00', 12000, 'cash');
  assert t.cp_check(p, v, t.ada(), 12000) = 'no error', 'usable (before saving)';
  assert t.cp_check(p, null, t.ada(), 12000) = 'no error', 'usable on a visit not yet made';
  assert t.cp_check(p, v, t.ada(), 11000) = '23514:amount_differs', 'the bill is not what was paid';
  assert t.cp_check(p, v, t.ada(), null) = '23514:amount_differs';
  assert t.cp_check(p, v, t.bo(), 12000) = '23514:not_theirs', 'another customer';
  assert t.cp_attach(p, v) = 'no error';
  assert (t.cp(p)).visit_id = v;
  assert (select (payment_method, payment_reference) from public.visits where id = v) = ('mtn_momo'::public.visit_payment_method, (t.cp(p)).fapshi_trans_id), 'the visit says how and with which reference';
  assert t.cp_attach(p, v) = 'no error', 'again for the same visit: fine';
  assert t.cp_check(p, v, t.ada(), 12000) = 'no error', 'and still usable on it (the visit saved again)';
  -- Once.
  w := t.dc_visit(t.ada(), 0, '13:00', 12000, 'cash');
  assert t.cp_attach(p, w) = '23514:already_used';
  assert t.cp_check(p, w, t.ada(), 12000) = '23514:already_used';
  -- A visit paid by one payment only.
  assert t.cp_attach(t.cp_paid(12000), v) = '23514:visit_has_payment';
  -- Not paid yet, or a test.
  assert t.cp_attach((t.cp_begin(12000, t.ada(), 'live')).id, w) = '23514:payment_not_paid';
  assert t.cp_attach(t.cp_paid(12000, t.ada(), 'sandbox'), w) = '23514:test_payment', 'a sandbox page is never money';
  assert t.cp_check(t.cp_paid(12000, t.ada(), 'sandbox'), null, t.ada(), 12000) = '23514:test_payment';
  -- A visit that is not finished, or not there, or someone else's.
  assert t.cp_attach(t.cp_paid(12000, t.bo()), t.dc_visit(t.bo(), 0, '14:00', 12000, 'cash', null, 'in_progress')) = '23514:visit_not_completed';
  assert t.cp_attach(t.cp_paid(12000, t.bo()), gen_random_uuid()) = '23514:visit_gone';
  assert t.cp_attach(t.cp_paid(12000, t.bo()), w) = '23514:not_theirs', 'Bo''s payment on Ada''s visit';
  assert t.cp_attach(gen_random_uuid(), w) = '23514:payment_gone';
  -- A deposit paid ahead was not collected: the payment is what remains.
  a := t.dc_appt(t.bo(), 20, 4000, true);
  w := t.dc_visit(t.bo(), 0, '15:00', 12000, 'cash', null, 'completed', a);
  assert t.cp_attach(t.cp_paid(12000, t.bo()), w) = '23514:amount_differs', '12,000 paid in all, 4,000 of it ahead: 8,000 was to pay';
  assert t.cp_check(t.cp_paid(8000, t.bo()), w, t.bo(), 12000) = 'no error', 'checked as the screen does, with the bill in all';
  assert t.cp_attach(t.cp_paid(8000, t.bo()), w) = 'no error';
  assert (select amount_paid from public.visits where id = w) = 12000;
  -- A payment with no customer named is anyone's (a walk-in).
  perform t.as_service();
  insert into public.checkout_payments (business_id, contact_id, amount, status, mode, account_ref, fapshi_trans_id, link, method, medium, paid_at, closed_at)
  values (t.a(), null, 3000, 'paid', 'live', 'acct-live', 'walkin-1', 'https://x.example/w', 'orange_money', 'orange money', now(), now()) returning id into p;
  assert t.cp_check(p, t.dc_visit(t.ada(), 0, '15:30', 3000, 'cash'), t.bo(), 3000) = '23514:not_theirs', 'a visit that is not the customer named';
  assert t.cp_attach(p, t.dc_visit(t.bo(), 0, '16:00', 3000, 'cash')) = 'no error';
  assert (select payment_method from public.visits where payment_reference = 'walkin-1') = 'orange_money';
end $$;
rollback;

\echo '== P5c a visit that a payment paid keeps what the payment fixed: whatever saves it again cannot move its amount or its way of paying'
begin;
do $$
declare
  p uuid;
  v uuid;
  w uuid;
  a uuid;
  v_cat uuid;
  v_item uuid;
  v_lines jsonb;
begin
  perform t.cp_clear();
  perform t.as_service();
  insert into public.catalog_categories (business_id, name, kind) values (t.a(), 'Keep braids', 'service') returning id into v_cat;
  insert into public.catalog_items (business_id, category_id, name, price_amount, price_display) values (t.a(), v_cat, 'Keep braid', 6000, 'fixed') returning id into v_item;
  v_lines := jsonb_build_array(jsonb_build_object('catalog_item_id', v_item, 'quantity', 2));
  -- Saved as the team does it, the payment on it.
  p := t.cp_paid(12000);
  v := (t.dc_as('0b', t.a(), format('select to_jsonb(public.save_staff_visit(null, %L, %L, %L::jsonb, null, null, null, null, %L, 12000, null, null))', t.ada(), 'completed', v_lines, 'mtn_momo')) #>> '{}')::uuid;
  assert t.cp_attach(p, v) = 'no error';
  -- Saved again as it is (an edit of notes, the receipt…): fine. With another amount or another way: refused, and nothing changes.
  assert t.team('0b', t.a(), format('select public.save_staff_visit(%L, %L, %L, %L::jsonb, null, %L, null, null, %L, 12000, null, null)', v, t.ada(), 'completed', v_lines, 'a note', 'mtn_momo')) = 'no error';
  assert t.team('0b', t.a(), format('select public.save_staff_visit(%L, %L, %L, %L::jsonb, null, null, null, null, %L, 11000, null, null)', v, t.ada(), 'completed', v_lines, 'mtn_momo')) = '23514:amount_differs', 'another amount';
  assert t.team('0b', t.a(), format('select public.save_staff_visit(%L, %L, %L, %L::jsonb, null, null, null, null, %L, 12000, null, null)', v, t.ada(), 'completed', v_lines, 'cash')) = '23514:amount_differs', 'another way';
  assert (select (amount_paid, payment_method) from public.visits where id = v) = (12000, 'mtn_momo'::public.visit_payment_method), 'nothing changed';
  -- By hand too (whatever the route).
  assert t.hint_of(format('update public.visits set amount_paid = 5 where id = %L', v)) = '23514:amount_differs';
  assert t.hint_of(format('update public.visits set payment_method = %L where id = %L', 'orange_money', v)) = '23514:amount_differs';
  assert t.hint_of(format('update public.visits set staff_notes = %L where id = %L', 'x', v)) = 'no error', 'anything else is free';
  -- Reopened (the figures are free while it is open), and finished again: what the payment fixed again.
  assert t.team('0b', t.a(), format('select public.save_staff_visit(%L, %L, %L, %L::jsonb, null, null, null, null, null, null, null, null)', v, t.ada(), 'in_progress', v_lines)) = 'no error', 'reopened';
  assert t.team('0b', t.a(), format('select public.save_staff_visit(%L, %L, %L, %L::jsonb, null, null, null, null, %L, 9000, null, null)', v, t.ada(), 'completed', v_lines, 'mtn_momo')) = '23514:amount_differs';
  assert t.team('0b', t.a(), format('select public.save_staff_visit(%L, %L, %L, %L::jsonb, null, null, null, null, %L, 12000, null, null)', v, t.ada(), 'completed', v_lines, 'mtn_momo')) = 'no error', 'finished again with the same';
  assert (t.cp(p)).visit_id = v, 'still its payment';
  -- A deposit paid ahead is part of the bill: 8,000 by Mobile Money is a 12,000 bill with 4,000 paid before.
  a := t.dc_appt(t.bo(), 20, 4000, true);
  w := t.dc_visit(t.bo(), 0, '15:00', 12000, 'cash', null, 'completed', a);
  p := t.cp_paid(8000, t.bo());
  assert t.cp_attach(p, w) = 'no error';
  assert t.hint_of(format('update public.visits set amount_paid = 8000 where id = %L', w)) = '23514:amount_differs', 'the bill is 12,000 in all';
  assert t.hint_of(format('update public.visits set amount_paid = 12000, staff_notes = %L where id = %L', 'ok', w)) = 'no error';
  -- A visit with no payment is as free as before.
  assert t.hint_of(format('update public.visits set amount_paid = 7 where id = %L', t.dc_visit(t.ada(), 0, '16:00', 100, 'cash'))) = 'no error';
  -- A payment that is not on a visit holds nothing.
  perform t.cp_paid(5000, t.ada());
  assert exists (select 1 from pg_trigger where tgname = 'visit_keeps_its_payment');
end $$;
rollback;

\echo '== P5b who: staff of the business only; another business''s people see nothing of it'
begin;
do $$
declare
  p uuid;
  v uuid;
begin
  perform t.cp_clear();
  p := t.cp_paid(12000);
  v := t.dc_visit(t.ada(), 0, '12:00', 12000, 'cash');
  assert t.cp_attach(p, v, '0f', t.b()) = '42501:' or t.cp_attach(p, v, '0f', t.b()) like '23514:%', 'the other business cannot use it (payment_gone or visit_gone): ' || t.cp_attach(p, v, '0f', t.b());
  assert t.cp_attach(p, v, '0f', t.a()) like '42501:%', 'nor naming ours';
  assert t.team('0f', t.b(), format('select public.check_checkout_payment_use(%L, null, null, 12000)', p)) = '23514:payment_gone', 'A''s payment is not B''s to check';
  assert t.team('0f', t.b(), format('select public.check_checkout_payment_use(%L, null, null, 12000)', gen_random_uuid())) = '23514:payment_gone';
  assert t.team('0b', t.a(), format('select public.check_checkout_payment_use(%L, null, null, 12000)', p)) = 'no error', 'while A''s own staff can';
  assert t.cp_attach(p, v, '0e', t.a()) like '42501:%', 'a platform admin is not of the business';
  assert (t.cp(p)).visit_id is null;
  perform t.as_service();
  assert t.hint_of(format('select public.attach_checkout_payment(%L, %L)', p, v)) like '42501:%', 'the server does not use payments for the team';
  assert t.cp_attach(p, v) = 'no error';
end $$;
rollback;

\echo '== P6 what the floor shows, and what is left to sort out'
begin;
do $$
declare
  p uuid;
  p2 uuid;
  p3 uuid;
  p4 uuid;
  p5 uuid;
  v uuid;
  v2 uuid;
  r jsonb;
begin
  perform t.cp_clear();
  perform t.as_service();
  insert into auth.users (id, email) values (t.u('0a'), 'manager@test.example');
  insert into public.business_members (business_id, user_id, role) values (t.a(), t.u('0a'), 'manager');
  p := t.cp_paid(12000);
  v := t.dc_visit(t.ada(), 0, '12:00', 12000, 'cash');
  perform t.cp_attach(p, v);
  -- The floor: the payment of a visit.
  r := t.dc_as('0b', t.a(), format('select to_jsonb(array(select to_jsonb(x) from public.visit_checkout_payments(array[%L, %L]::uuid[]) x))', v, gen_random_uuid()));
  assert jsonb_array_length(r) = 1 and r -> 0 ->> 'payment_id' = p::text and (r -> 0 ->> 'amount')::int = 12000 and r -> 0 ->> 'method' = 'mtn_momo' and r -> 0 ->> 'reference' = (t.cp(p)).fapshi_trans_id, r::text;
  assert jsonb_array_length(t.dc_as('0f', t.b(), format('select to_jsonb(array(select to_jsonb(x) from public.visit_checkout_payments(array[%L]::uuid[]) x))', v))) = 0, 'not another business''s';
  assert t.team('0b', null, format('select public.visit_checkout_payments(array[%L]::uuid[])', v)) like '42501:%';
  -- Left to sort out: live money paid and on no visit, or on a visit that did not end completed; money Fapshi says it took that does not match; not a paid
  -- one on a completed visit, not one still waiting, not a test one.
  p2 := t.cp_paid(7000);
  p3 := t.cp_paid(8000, t.bo());
  v2 := t.dc_visit(t.bo(), 0, '13:00', 8000, 'cash');
  perform t.cp_attach(p3, v2);
  update public.visits set status = 'cancelled', cancelled_at = now() where id = v2;
  p4 := t.cp_paid(9000, t.ada(), 'sandbox');
  perform t.cp_begin(4000);
  p5 := (t.cp_begin(5500)).id;
  perform t.cp_page(p5);
  perform public.settle_checkout_payment(p5, 'SUCCESSFUL', 5400, 'mobile money');
  r := t.dc_as('0c', t.a(), 'select to_jsonb(array(select to_jsonb(x) from public.unlinked_checkout_payments(30) x))');
  assert jsonb_array_length(r) = 3, 'three: ' || r::text;
  assert exists (select 1 from jsonb_array_elements(r) e where e ->> 'payment_id' = p2::text and (e ->> 'amount')::int = 7000 and e ->> 'visit_status' is null and e ->> 'note' is null and e ->> 'customer' like 'Ada%'), 'paid, no visit';
  assert exists (select 1 from jsonb_array_elements(r) e where e ->> 'payment_id' = p3::text and e ->> 'visit_status' = 'cancelled'), 'paid, the visit was cancelled';
  assert exists (select 1 from jsonb_array_elements(r) e where e ->> 'payment_id' = p5::text and e ->> 'note' like 'Fapshi says 5400 XAF were paid, not 5500%'), 'Fapshi took money that does not match: said, with why';
  assert not exists (select 1 from jsonb_array_elements(r) e where e ->> 'payment_id' in (p::text, p4::text)), 'neither the one on a finished visit nor a test one';
  assert jsonb_array_length(t.dc_as('0a', t.a(), 'select to_jsonb(array(select to_jsonb(x) from public.unlinked_checkout_payments(30) x))')) = 3, 'a manager too';
  assert t.team('0b', t.a(), 'select public.unlinked_checkout_payments(30)') like '42501:%', 'not staff';
  assert jsonb_array_length(t.dc_as('0f', t.b(), 'select to_jsonb(array(select to_jsonb(x) from public.unlinked_checkout_payments(30) x))')) = 0, 'not another business''s';
  assert t.team('0c', t.a(), 'select public.unlinked_checkout_payments(0)') like '22023:%' and t.team('0c', t.a(), 'select public.unlinked_checkout_payments(91)') like '22023:%';
  -- Dealt with: it leaves the list (the owner or a manager, once; what is not money that came in cannot be).
  assert t.dc_as('0a', t.a(), format('select to_jsonb(public.sort_out_checkout_payment(%L, %L))', p2, '  refunded in Fapshi  ')) = 'true'::jsonb;
  assert (select (sorted_by, sorted_note) from public.checkout_payments where id = p2) = (t.u('0a'), 'refunded in Fapshi'::text);
  assert t.dc_as('0c', t.a(), format('select to_jsonb(public.sort_out_checkout_payment(%L, null))', p2)) = 'false'::jsonb, 'once';
  assert t.dc_as('0c', t.a(), format('select to_jsonb(public.sort_out_checkout_payment(%L, null))', (t.cp_begin(1500)).id)) = 'false'::jsonb, 'a request waiting has nothing to sort';
  assert t.team('0b', t.a(), format('select public.sort_out_checkout_payment(%L, null)', p3)) like '42501:%', 'not staff';
  assert t.team('0f', t.b(), format('select public.sort_out_checkout_payment(%L, null)', p3)) = 'no error' and (select sorted_at is null from public.checkout_payments where id = p3), 'not another business''s';
  assert jsonb_array_length(t.dc_as('0c', t.a(), 'select to_jsonb(array(select to_jsonb(x) from public.unlinked_checkout_payments(30) x))')) = 2;
  -- Old ones drop off the list.
  perform t.as_service();
  update public.checkout_payments set paid_at = now() - interval '31 days' where id = p3;
  assert jsonb_array_length(t.dc_as('0c', t.a(), 'select to_jsonb(array(select to_jsonb(x) from public.unlinked_checkout_payments(30) x))')) = 1;
  assert jsonb_array_length(t.dc_as('0c', t.a(), 'select to_jsonb(array(select to_jsonb(x) from public.unlinked_checkout_payments(60) x))')) = 2;
  -- A deleted visit or customer leaves the money on record, to sort out.
  delete from public.visits where id = v;
  assert (t.cp(p)).visit_id is null and (t.cp(p)).status = 'paid', 'the visit went: the payment stays';
  delete from public.contacts where id = t.bo();
  assert (t.cp(p3)).contact_id is null and (t.cp(p3)).status = 'paid', 'the customer went: the payment stays';
end $$;
rollback;

\echo '== P7 the sweep: requests nobody finished are looked at once in a while; old ones are over'
begin;
do $$
declare
  fresh uuid;
  old1 uuid;
  old2 uuid;
  ancient uuid;
  done_ uuid;
  got uuid[];
begin
  perform t.cp_clear();
  perform t.as_service();
  fresh := (t.cp_begin(1000)).id;
  old1 := (t.cp_begin(2000)).id;
  old2 := (t.cp_begin(3000)).id;
  ancient := (t.cp_begin(4000)).id;
  done_ := t.cp_paid(5000);
  update public.checkout_payments set created_at = now() - interval '29 minutes' where id = fresh;
  update public.checkout_payments set created_at = now() - interval '31 minutes' where id in (old1, old2, done_);
  update public.checkout_payments set created_at = now() - interval '27 hours' where id = ancient;
  select array_agg(id order by amount) into got from public.claim_checkout_stale(20);
  assert got = array[old1, old2], 'the two waiting over half an hour: ' || got::text;
  assert (t.cp(ancient)).status = 'expired' and (t.cp(ancient)).last_error like 'Fapshi ends its links%', 'past a day the link is over';
  assert (t.cp(fresh)).status = 'pending' and (t.cp(done_)).status = 'paid';
  assert (t.cp(old1)).swept_at is not null;
  assert not exists (select 1 from public.claim_checkout_stale(20)), 'not again for five minutes';
  update public.checkout_payments set swept_at = now() - interval '6 minutes' where id = old1;
  select array_agg(id) into got from public.claim_checkout_stale(1);
  assert got = array[old1], 'five minutes later, one at a time as asked';
  assert t.team('0b', t.a(), 'select public.claim_checkout_stale(5)') like '42501:%';
  assert exists (select 1 from cron.job where jobname = 'hub-checkout-payments'), 'the sweep is scheduled';
end $$;
rollback;

\echo '== P7b a request that ended is looked at once more; what Fapshi said about money that did not match is never erased; a payment too old is not used'
begin;
do $$
declare
  ended uuid;
  expired_ uuid;
  fresh uuid;
  old uuid;
  mism uuid;
  got uuid[];
  w uuid;
begin
  perform t.cp_clear();
  perform t.as_service();
  ended := (t.cp_begin(1000)).id;
  expired_ := (t.cp_begin(2000)).id;
  fresh := (t.cp_begin(3000)).id;
  mism := (t.cp_begin(4000)).id;
  old := (t.cp_begin(5000)).id;
  perform t.cp_page(ended); perform t.cp_page(expired_); perform t.cp_page(fresh); perform t.cp_page(mism); perform t.cp_page(old);
  perform public.cancel_checkout_payment(ended);
  perform public.settle_checkout_payment(expired_, 'EXPIRED', null, null);
  perform public.cancel_checkout_payment(fresh);
  update public.checkout_payments set closed_at = now() - interval '11 minutes' where id in (ended, expired_);
  update public.checkout_payments set closed_at = now() - interval '2 minutes' where id = fresh;
  select array_agg(id order by amount) into got from public.claim_checkout_stale(20);
  assert got = array[ended, expired_], 'the two that ended ten minutes ago, not the one that ended just now: ' || got::text;
  perform public.checkout_second_look_done(ended);
  update public.checkout_payments set swept_at = now() - interval '6 minutes';
  select array_agg(id order by amount) into got from public.claim_checkout_stale(20);
  assert got = array[expired_], 'the one looked at is not looked at again; the one whose look got no answer is: ' || got::text;
  assert t.hint_of(format('select public.checkout_second_look_done(%L)', fresh)) = 'no error';
  assert t.team('0b', t.a(), format('select public.checkout_second_look_done(%L)', ended)) like '42501:%';
  perform t.as_service();
  -- Past a day: not looked at again, however it ended.
  update public.checkout_payments set created_at = now() - interval '27 hours', swept_at = null where id = expired_;
  assert not exists (select 1 from public.claim_checkout_stale(20) where id = expired_);
  -- Money that did not match: the evidence stays when the request expires.
  perform public.settle_checkout_payment(mism, 'SUCCESSFUL', 3999, 'mobile money');
  update public.checkout_payments set created_at = now() - interval '27 hours' where id = mism;
  perform public.claim_checkout_stale(20);
  assert (t.cp(mism)).status = 'expired' and (t.cp(mism)).last_error like 'Fapshi says 3999 XAF were paid, not 4000%', 'kept: ' || coalesce((t.cp(mism)).last_error, 'nothing');
  update public.checkout_payments set created_at = now() - interval '27 hours' where id = old;
  perform public.claim_checkout_stale(20);
  assert (t.cp(old)).last_error = 'Fapshi ends its links after 24 hours', 'a plain expiry says so';
  -- A payment that came in long ago is not used on a new bill (one already on a visit stays usable on it).
  perform t.cp_clear();
  old := t.cp_paid(6000);
  w := t.dc_visit(t.ada(), 0, '12:00', 6000, 'cash');
  assert t.cp_attach(old, w) = 'no error';
  perform t.as_service();
  update public.checkout_payments set paid_at = now() - interval '31 days' where id = old;
  assert t.cp_check(old, w, t.ada(), 6000) = 'no error', 'still usable on its own visit';
  perform t.cp_clear();
  old := t.cp_paid(6000);
  update public.checkout_payments set paid_at = now() - interval '31 days' where id = old;
  assert t.cp_attach(old, t.dc_visit(t.ada(), 0, '12:00', 6000, 'cash')) = '23514:payment_old';
  assert t.cp_check(old, null, t.ada(), 6000) = '23514:payment_old';
  update public.checkout_payments set paid_at = now() - interval '29 days' where id = old;
  assert t.cp_check(old, null, t.ada(), 6000) = 'no error';
end $$;
rollback;

\echo '== P7c the deposit taken off is kept with the payment: the booking changing later moves nothing; what Fapshi collected is what the count says'
begin;
do $$
declare
  p uuid;
  w uuid;
  a uuid;
  d jsonb;
begin
  perform t.cp_clear();
  a := t.dc_appt(t.bo(), 20, 4000, true);
  w := t.dc_visit(t.bo(), 0, '15:00', 12000, 'cash', null, 'completed', a);
  p := t.cp_paid(8000, t.bo());
  assert t.cp_attach(p, w) = 'no error';
  assert (t.cp(p)).deposit_ahead = 4000, 'kept with the payment';
  -- The booking's deposit tick is taken off later (a mistake put right): the visit is saved all the same, and the count still says what Fapshi took.
  perform t.as_service();
  update public.appointments set deposit_paid = false where id = a;
  assert t.hint_of(format('update public.visits set staff_notes = %L where id = %L', 'again', w)) = 'no error', 'the visit can still be saved';
  assert t.hint_of(format('update public.visits set amount_paid = 12000, payment_method = %L where id = %L', 'mtn_momo', w)) = 'no error';
  assert t.hint_of(format('update public.visits set amount_paid = 8000 where id = %L', w)) = '23514:amount_differs', 'and 12,000 is still the bill';
  assert t.cp_check(p, w, t.bo(), 12000) = 'no error';
  d := t.dc_as('0c', t.a(), format('select public.day_takings(%L)', t.dc_day()));
  assert (t.dc_method(d, 'fapshi') ->> 'takings')::bigint = 8000, 'what Fapshi collected: ' || (d -> 'methods')::text;
  -- Whatever the visit says in the bill, the count takes what Fapshi took.
  update public.visits set amount_paid = 12000 where id = w;
  assert (t.dc_method(t.dc_as('0c', t.a(), format('select public.day_takings(%L)', t.dc_day())), 'fapshi') ->> 'takings')::bigint = 8000;
end $$;
rollback;

\echo '== P7d whether the counter can take Mobile Money: the state of the account, no keys'
begin;
do $$
begin
  perform t.cp_clear();
  perform t.as_service();
  delete from public.deposit_accounts where business_id = t.a();
  assert (select count(*) from jsonb_array_elements(t.dc_as('0b', t.a(), 'select to_jsonb(array(select to_jsonb(x) from public.deposit_account_status() x))'))) = 0, 'no account';
  perform t.as_service();
  perform public.save_deposit_account(t.a(), 'sandbox', 'user-x', 'key-x', 'Salon A', t.u('0c'));
  assert (t.dc_as('0b', t.a(), 'select to_jsonb(array(select to_jsonb(x) from public.deposit_account_status() x))') -> 0) = '{"test": true, "can_ask": true}'::jsonb, 'a test account';
  perform t.as_service();
  perform public.save_deposit_account(t.a(), 'live', 'user-x', 'key-x', 'Salon A', t.u('0c'));
  assert (t.dc_as('0b', t.a(), 'select to_jsonb(array(select to_jsonb(x) from public.deposit_account_status() x))') -> 0) = '{"test": false, "can_ask": true}'::jsonb;
  -- Another business has its own account (a test one): it is not what A's people are told, nor the other way round.
  perform t.as_service();
  perform public.save_deposit_account(t.b(), 'sandbox', 'user-b', 'key-b', 'Laptops B', t.u('0f'));
  assert jsonb_array_length(t.dc_as('0b', t.a(), 'select to_jsonb(array(select to_jsonb(x) from public.deposit_account_status() x))')) = 1, 'one account: theirs';
  assert (t.dc_as('0b', t.a(), 'select to_jsonb(array(select to_jsonb(x) from public.deposit_account_status() x))') -> 0 ->> 'test')::boolean = false;
  assert (t.dc_as('0f', t.b(), 'select to_jsonb(array(select to_jsonb(x) from public.deposit_account_status() x))') -> 0 ->> 'test')::boolean = true, 'and B''s is B''s';
  assert t.team('0f', t.a(), 'select public.deposit_account_status()') like '42501:%', 'not another business''s people';
  assert t.team('0b', null, 'select public.deposit_account_status()') like '42501:%';
  assert not has_function_privilege('anon', 'public.deposit_account_status()', 'execute');
end $$;
rollback;

\echo '== P8 the end-of-day count: what Fapshi took has a way of its own'
begin;
do $$
declare
  p uuid;
  v uuid;
  today date := t.dc_day();
  d jsonb;
  r jsonb;
begin
  perform t.cp_clear();
  -- One visit paid through Fapshi (12,000), one by MTN Mobile Money straight to the owner's phone (5,000), one in cash (3,000).
  p := t.cp_paid(12000);
  v := t.dc_visit(t.ada(), 0, '12:00', 12000, 'mtn_momo');
  assert t.cp_attach(p, v) = 'no error';
  perform t.dc_visit(t.bo(), 0, '13:00', 5000, 'mtn_momo', 'MP1');
  perform t.dc_visit(t.bo(), 0, '14:00', 3000, 'cash');
  d := t.dc_as('0c', t.a(), format('select public.day_takings(%L)', today));
  assert (t.dc_method(d, 'fapshi') ->> 'takings')::bigint = 12000 and (t.dc_method(d, 'fapshi') ->> 'visits')::int = 1, 'through Fapshi: ' || (d -> 'methods')::text;
  assert (t.dc_method(d, 'mtn_momo') ->> 'takings')::bigint = 5000, 'MTN: only what went to the owner''s phone';
  assert (t.dc_method(d, 'cash') ->> 'takings')::bigint = 3000;
  assert exists (select 1 from jsonb_array_elements(d -> 'payments') e where e ->> 'method' = 'fapshi' and e ->> 'reference' = (t.cp(p)).fapshi_trans_id and (e ->> 'amount')::int = 12000), 'in the list with Fapshi''s reference';
  -- Counted against the Fapshi dashboard.
  r := t.dc_as('0c', t.a(), format('select public.save_day_close(%L, 0, 0, null, %L)', today, '{"cash": 3000, "mtn_momo": 5000, "fapshi": 11000}'));
  assert (r ->> 'difference')::bigint = -1000, r::text;
  d := t.dc_as('0c', t.a(), format('select public.day_takings(%L)', today));
  assert (t.dc_line(d, 'fapshi') ->> 'expected')::bigint = 12000 and (t.dc_line(d, 'fapshi') ->> 'counted')::bigint = 11000 and (t.dc_line(d, 'fapshi') ->> 'takings')::bigint = 12000, t.dc_line(d, 'fapshi');
  -- A payment that is not on a visit is not in the count (the count says what visits took).
  perform t.cp_paid(7000, t.ada());
  assert (t.dc_method(t.dc_as('0c', t.a(), format('select public.day_takings(%L)', today)), 'fapshi') ->> 'takings')::bigint = 12000;
  -- A visit that went back to cash (the payment is not on it any more) is cash again.
  perform t.as_service();
  update public.checkout_payments set visit_id = null where id = p;
  assert (t.dc_method(t.dc_as('0c', t.a(), format('select public.day_takings(%L)', today)), 'fapshi')) is null, 'no payment on it: the way the visit says';
  assert (t.dc_method(t.dc_as('0c', t.a(), format('select public.day_takings(%L)', today)), 'mtn_momo') ->> 'takings')::bigint = 17000;
end $$;
rollback;

\echo '== P9 a payment is a business''s own: its customers, its visits, its account; nothing crosses'
begin;
do $$
declare
  p uuid;
begin
  perform t.cp_clear();
  perform t.as_service();
  p := t.cp_paid(12000);
  assert t.hint_of(format('select public.begin_checkout_payment(%L, %L, 5000, null, %L, %L)', t.b(), t.ada(), 'live', 'x')) = 'P0002:no_customer', 'B cannot ask for A''s customer';
  assert exists (select 1 from public.checkout_payments where id = p and business_id = t.a());
  set local role authenticated;
  perform t.as_user('0c', t.a());
  assert (select count(*) from public.checkout_payments) = 1, 'the owner reads A''s';
  perform t.as_user('0b', t.a());
  assert (select count(*) from public.checkout_payments) = 0, 'staff read none: they see their visit''s payment through the floor''s function';
  perform t.as_user('0f', t.b());
  assert (select count(*) from public.checkout_payments) = 0, 'B reads none of A''s';
  reset role;
end $$;
rollback;

\echo 'all passed'
