\set ON_ERROR_STOP on
-- Only the owner deletes a customer who has bought something (migration 20261216200000). Run after 39_row_estimates.sql (the helpers of
-- 35_owes.sql: its business O in UTC with owner 0c, manager 0a and staff 0b, t.ow_visit, t.ow_ask, t.ow_do, t.ow_add; t.ex_item of 38; business B
-- with owner 0f).
-- Every block runs in a transaction that is rolled back.
set timezone = 'UTC';

create or replace function t.del(p_who text, p_contact uuid) returns text language sql as $$
  select t.ow_do(p_who, format('delete from public.contacts where id = %L', p_contact))
$$;
create or replace function t.bought(p_contact uuid, p_who text default '0b', p_business uuid default null) returns text language sql as $$
  select t.ow_ask(p_who, format('select to_jsonb(public.contact_has_bought(%L))', p_contact), p_business) #>> '{}'
$$;
create or replace function t.there(p_contact uuid) returns boolean language sql as $$
  select exists (select 1 from public.contacts where id = p_contact)
$$;
grant execute on all functions in schema t to public;

\echo '== D0 privileges'
do $$
begin
  assert has_function_privilege('authenticated', 'public.contact_has_bought(uuid)', 'execute')
     and not has_function_privilege('anon', 'public.contact_has_bought(uuid)', 'execute')
     and not has_function_privilege('authenticated', 'private.contact_has_bought(uuid)', 'execute')
     and not has_function_privilege('anon', 'private.contact_has_bought(uuid)', 'execute')
     and not has_function_privilege('authenticated', 'private.contact_delete_by_owner()', 'execute');
  assert exists (select 1 from pg_trigger where tgrelid = 'public.contacts'::regclass and tgname = 'contacts_deleted_by_owner' and tgenabled = 'O');
end $$;

\echo '== D1 a customer who never bought anything is deleted by anyone on the team'
begin;
do $$
declare c uuid;
begin
  perform t.as_service();
  c := t.newcomer('Wrong Number', '+237699600001', t.ow());
  assert t.bought(c) = 'false';
  assert t.del('0b', c) = 'no error' and not t.there(c), 'somebody who only wrote in';

  perform t.as_service();
  c := t.newcomer('Waiting Now', '+237699600002', t.ow());
  perform t.ow_visit(c, 15000, null, '0 seconds', 'checked_in');
  assert t.bought(c) = 'false';
  assert t.del('0b', c) = 'no error' and not t.there(c), 'checked in, nothing finished or paid';

  perform t.as_service();
  c := t.newcomer('Never Came', '+237699600003', t.ow());
  perform t.ow_visit(c, 15000, null, '0 seconds', 'cancelled');
  insert into public.appointments (business_id, contact_id, start_time, end_time) values (t.ow(), c, now() + interval '2 days', now() + interval '2 days 1 hour');
  assert t.bought(c) = 'false';
  assert t.del('0a', c) = 'no error' and not t.there(c), 'a cancelled visit and a booking with no deposit';
end $$;
rollback;

\echo '== D2 a finished visit: not staff, not a manager, the owner'
begin;
do $$
declare c uuid; v uuid;
begin
  perform t.as_service();
  c := t.newcomer('Ada Buys', '+237699600004', t.ow());
  v := t.ow_visit(c, 15000, 15000, interval '40 days');
  assert t.bought(c) = 'true' and t.bought(c, '0a') = 'true' and t.bought(c, '0c') = 'true';
  assert t.del('0b', c) = '42501:owner_deletes_buyers', 'staff';
  assert t.del('0a', c) = '42501:owner_deletes_buyers', 'a manager';
  assert t.there(c) and exists (select 1 from public.visits where id = v), 'the customer and the sale are still there';
  assert t.del('0c', c) = 'no error', 'the owner';
  assert not t.there(c) and not exists (select 1 from public.visits where id = v);
end $$;
rollback;

\echo '== D3 opening the visit again, or cancelling it, is not a way round'
begin;
do $$
declare c uuid; v uuid;
begin
  perform t.as_service();
  c := t.newcomer('Ada Buys', '+237699600005', t.ow());
  v := t.ow_visit(c, 15000, null);
  update public.visits set payment_method = null where id = v;
  update public.visits set status = 'checked_in', completed_at = null where id = v;
  assert (select first_completed_at is not null and completed_at is null from public.visits where id = v);
  assert t.del('0b', c) = '42501:owner_deletes_buyers', 'opened again';
  update public.visits set status = 'cancelled' where id = v;
  assert t.del('0b', c) = '42501:owner_deletes_buyers', 'cancelled since';
  assert t.there(c);
end $$;
rollback;

\echo '== D4 a package, a debt, a deposit paid on a booking'
begin;
do $$
declare c uuid;
begin
  perform t.as_service();
  c := t.newcomer('Bea Packages', '+237699600006', t.ow());
  insert into public.customer_packages (business_id, contact_id, catalog_item_id, name, uses_total, price_paid, payment_method, expires_on) values (t.ow(), c, t.ex_item('Braids', 'service'), 'Five braids', 5, 60000, 'cash', current_date + 90);
  assert t.del('0b', c) = '42501:owner_deletes_buyers', 'a package';

  c := t.newcomer('Cy Owes', '+237699600007', t.ow());
  assert t.ow_add(c, 5000) = 'no error';
  perform t.as_service();
  assert t.del('0b', c) = '42501:owner_deletes_buyers', 'a debt';

  c := t.newcomer('Di Deposits', '+237699600008', t.ow());
  insert into public.appointments (business_id, contact_id, start_time, end_time, deposit_amount, deposit_paid) values (t.ow(), c, now() + interval '3 days', now() + interval '3 days 1 hour', 5000, true);
  assert t.del('0a', c) = '42501:owner_deletes_buyers', 'a deposit paid';
end $$;
rollback;

\echo '== D5 a debt that was undone was never owed'
begin;
do $$
declare c uuid;
begin
  perform t.as_service();
  c := t.newcomer('Eve Mistake', '+237699600009', t.ow());
  assert t.ow_add(c, 5000) = 'no error';
  perform t.as_service();
  assert t.ow_do('0c', format('select public.undo_owed_entry(%L)', (select id from public.owed_entries where contact_id = c))) = 'no error';
  perform t.as_service();
  assert t.bought(c) = 'false';
  assert t.del('0b', c) = 'no error' and not t.there(c);
end $$;
rollback;

\echo '== D6 selling for the business or bringing it a friend is not buying'
begin;
do $$
declare buyer uuid; seller uuid; inviter uuid; friend uuid; v uuid;
begin
  perform t.as_service();
  buyer := t.newcomer('Fay Buys', '+237699600010', t.ow());
  seller := t.newcomer('Gus Sells', '+237699600011', t.ow());
  update public.contacts set is_reseller = true where id = seller;
  v := t.ow_visit(buyer, 15000, 15000);
  insert into public.attributions (business_id, referrer_id, visit_id) values (t.ow(), seller, v);
  assert t.bought(seller) = 'false';
  assert t.del('0b', seller) = 'no error' and not t.there(seller), 'a reseller who has sold and never bought';
  assert t.there(buyer) and exists (select 1 from public.visits where id = v), 'the sale they made stays';

  perform t.as_service();
  inviter := t.newcomer('Ines Invites', '+237699600017', t.ow());
  friend := t.newcomer('Flo New', '+237699600018', t.ow());
  assert t.ow_do('0b', format('select public.set_contact_invited_by(%L, %L)', friend, inviter)) = 'no error';
  perform t.as_service();
  assert exists (select 1 from public.attributions where referrer_id = inviter and kind = 'invite'), 'recorded as having brought a friend';
  assert t.bought(inviter) = 'false';
  assert t.del('0b', inviter) = 'no error' and not t.there(inviter);
end $$;
rollback;

\echo '== D7 several at once: if one of them has bought, staff delete none'
begin;
do $$
declare a uuid; b uuid;
begin
  perform t.as_service();
  a := t.newcomer('Hal Nothing', '+237699600012', t.ow());
  b := t.newcomer('Ida Buys', '+237699600013', t.ow());
  perform t.ow_visit(b, 15000, 15000);
  assert t.ow_do('0b', format('delete from public.contacts where id in (%L, %L)', a, b)) = '42501:owner_deletes_buyers';
  assert t.there(a) and t.there(b);
end $$;
rollback;

\echo '== D8 another business is told nothing and deletes nothing'
begin;
do $$
declare c uuid;
begin
  perform t.as_service();
  c := t.newcomer('Joy Buys', '+237699600014', t.ow());
  perform t.ow_visit(c, 15000, 15000);
  assert t.bought(c, '0f', t.b()) = 'false', 'asked from their own business';
  assert t.bought(c, '0f') = 'false', 'asked naming this one';
  perform t.ow_do('0f', format('delete from public.contacts where id = %L', c), t.b());
  assert t.there(c);
end $$;
rollback;

\echo '== D9 the server''s own work, and a business being removed, are not held up'
begin;
do $$
declare c uuid;
begin
  perform t.as_service();
  c := t.newcomer('Kim Buys', '+237699600015', t.ow());
  perform t.ow_visit(c, 15000, 15000);
  delete from public.contacts where id = c;
  assert not t.there(c), 'the server';

  c := t.newcomer('Lou Buys', '+237699600016', t.ow());
  perform t.ow_visit(c, 15000, 15000);
  update public.businesses set status = 'deleting' where id = t.ow();
  delete from public.contacts where id = c;
  assert not t.there(c), 'a business being removed';
end $$;
rollback;

\echo '40_owner_deletes_a_customer: all passed'
