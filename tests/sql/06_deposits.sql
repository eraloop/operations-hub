\set ON_ERROR_STOP on
-- Online deposits (migration 20261210120000). Run after 03_insights.sql (t.contact, t.cid) and 01_assistant.sql (t.as_user, t.as_service).
set timezone = 'UTC';

create or replace function t.appt(p_contact uuid, p_start timestamptz, p_deposit integer, p_status public.appointment_status default 'confirmed')
returns uuid language sql as $$
  insert into public.appointments (business_id, contact_id, service_name, start_time, end_time, status, deposit_amount)
  values ((select business_id from public.contacts where id = p_contact), p_contact, 'Knotless braids', p_start, p_start + interval '30 minutes', p_status, p_deposit)
  returning id;
$$;
-- A deposit asked with a page (as the server does it).
create or replace function t.asked(p_appt uuid, p_trans text) returns public.appointment_deposits language sql as $$
  select public.attach_deposit_page((public.begin_deposit((select business_id from public.appointments where id = p_appt), p_appt)).id, p_trans, 'https://checkout.fapshi.com/' || p_trans);
$$;
-- Its deadline passed.
create or replace function t.overdue(p_id uuid) returns void language sql as $$
  update public.appointment_deposits set due_at = now() - interval '1 minute' where id = p_id;
$$;
grant execute on all functions in schema t to public;

\echo '== D0 privileges'
do $$
begin
  assert has_table_privilege('authenticated', 'public.appointment_deposits', 'select')
     and not has_table_privilege('authenticated', 'public.appointment_deposits', 'insert')
     and not has_table_privilege('authenticated', 'public.appointment_deposits', 'update')
     and not has_table_privilege('authenticated', 'public.appointment_deposits', 'delete'), 'deposits are written by the server';
  assert has_column_privilege('authenticated', 'public.deposit_accounts', 'mode', 'select')
     and not has_column_privilege('authenticated', 'public.deposit_accounts', 'webhook_token', 'select')
     and not has_column_privilege('authenticated', 'public.deposit_accounts', 'api_key_vault_id', 'select')
     and not has_table_privilege('authenticated', 'public.deposit_accounts', 'insert')
     and not has_table_privilege('authenticated', 'public.deposit_accounts', 'update'), 'neither the keys nor the webhook token reach members';
  assert not has_table_privilege('anon', 'public.deposit_accounts', 'select') and not has_table_privilege('anon', 'public.appointment_deposits', 'select');
  assert has_column_privilege('authenticated', 'public.business_settings', 'deposits_online', 'update');
  assert not has_function_privilege('authenticated', 'public.get_deposit_account(uuid)', 'execute')
     and not has_function_privilege('authenticated', 'public.begin_deposit(uuid, uuid, uuid)', 'execute')
     and not has_function_privilege('authenticated', 'public.settle_deposit(uuid, text, integer, text, text)', 'execute')
     and not has_function_privilege('authenticated', 'public.claim_deposits_due(integer)', 'execute')
     and not has_function_privilege('anon', 'public.resolve_deposit(uuid, boolean)', 'execute');
  assert has_function_privilege('authenticated', 'public.resolve_deposit(uuid, boolean)', 'execute');
  assert has_function_privilege('service_role', 'public.claim_deposits_due(integer)', 'execute')
     and has_function_privilege('service_role', 'public.end_unpaid_deposit(uuid, boolean)', 'execute');
  assert exists (select 1 from cron.job where jobname = 'hub-deposits' and command like '%/api/jobs/deposits%');
end $$;

\echo '== D1 the salon''s own Fapshi: keys in Vault for the server only; online deposits need live keys; the owner decides'
begin;
set local role service_role;
do $$
declare r record;
begin
  perform t.as_service();
  perform public.save_deposit_account(t.a(), 'sandbox', 'apiuser-a', 'apikey-a', 'Salon Ama tests', t.u('0c'));
  select * into r from public.get_deposit_account(t.a());
  assert (r.mode, r.api_user, r.api_key, r.can_ask) = ('sandbox'::text, 'apiuser-a'::text, 'apikey-a'::text, true) and r.webhook_token ~ '^[0-9a-f]{64}$', r::text;
  assert r.account_ref = encode(sha256(convert_to('sandbox:apiuser-a', 'UTF8')), 'hex');
  perform set_config('t.token', r.webhook_token, true);
  begin
    perform public.save_deposit_account(t.a(), 'test', 'u', 'k', null, null);
    raise exception 'a mode';
  exception when invalid_parameter_value then null;
  end;
end $$;
reset role;
set local role authenticated;
do $$
begin
  perform t.as_user('0c', t.a());
  begin
    update public.business_settings set deposits_online = true where business_id = t.a();
    raise exception 'online deposits with sandbox keys';
  exception when check_violation then null;
  end;
  perform t.as_user('0b', t.a());
  assert (select mode from public.deposit_accounts where business_id = t.a()) = 'sandbox', 'members see that it is connected';
  begin
    perform webhook_token from public.deposit_accounts;
    raise exception 'members read the webhook token';
  exception when insufficient_privilege then null;
  end;
  begin
    perform * from public.get_deposit_account(t.a());
    raise exception 'members read the keys';
  exception when insufficient_privilege then null;
  end;
  perform t.as_user('0f', t.b());
  assert not exists (select 1 from public.deposit_accounts), 'another business sees nothing';
end $$;
reset role;
set local role service_role;
do $$
begin
  perform t.as_service();
  -- Live keys: the same webhook address stays.
  perform public.save_deposit_account(t.a(), 'live', 'apiuser-live', 'apikey-live', 'Salon Ama', t.u('0c'));
  assert (select (mode, api_key, webhook_token) from public.get_deposit_account(t.a())) = ('live'::text, 'apikey-live'::text, current_setting('t.token'));
end $$;
reset role;
set local role authenticated;
do $$
begin
  perform t.as_user('0b', t.a());
  update public.business_settings set deposits_online = true where business_id = t.a();
  assert not found, 'staff cannot change the deposit settings';
  perform t.as_user('0c', t.a());
  update public.business_settings set deposits_online = true, deposit_pay_minutes = 60 where business_id = t.a();
  assert found;
  begin
    update public.business_settings set deposit_pay_minutes = 1440 where business_id = t.a();
    raise exception 'a day to pay';
  exception when check_violation then null;
  end;
end $$;
reset role;
set local role service_role;
do $$
begin
  perform t.as_service();
  -- Back to sandbox keys: nothing asked online any more.
  perform public.save_deposit_account(t.a(), 'sandbox', 'apiuser-a', 'apikey-a', null, null);
  assert (select deposits_online from public.business_settings where business_id = t.a()) = false;
end $$;
reset role;
rollback;

\echo '== D2 a deposit to ask: its deadline (time to pay, at the latest 15 minutes before); not when there is nothing to ask'
begin;
select public.save_deposit_account(t.a(), 'live', 'u', 'k', 'Ama', null) from (select t.as_service()) x;
update public.business_settings set deposit_pay_minutes = 120 where business_id = t.a();
select t.contact('002001', 'Deposit Dee'), t.contact('002002', 'Close Cleo'), t.contact('002003', 'Small Sam'), t.contact('002004', 'Paid Pat'),
       t.contact('002005', 'Soon Sol'), t.contact('002006', 'In B', true, t.b());
set local role service_role;
do $$
declare v_appt uuid; d public.appointment_deposits; d2 public.appointment_deposits;
begin
  perform t.as_service();
  v_appt := t.appt(t.cid('002001'), now() + interval '2 days' + interval '3 hours', 2000);
  perform set_config('t.dee', v_appt::text, true);
  d := public.begin_deposit(t.a(), v_appt, t.u('0b'));
  assert (d.status, d.amount, d.mode, d.due_at, d.created_by) = ('pending'::text, 2000, 'live'::text, now() + interval '120 minutes', t.u('0b')), d::text;
  assert d.account_ref = encode(sha256(convert_to('live:u', 'UTF8')), 'hex');
  d2 := public.begin_deposit(t.a(), v_appt);
  assert d2.id = d.id, 'the open one again';
  begin
    perform public.begin_deposit(t.b(), v_appt);
    raise exception 'another business''s booking';
  exception when no_data_found then null;
  end;
  d := public.begin_deposit(t.a(), t.appt(t.cid('002005'), now() + interval '1 hour', 2000));
  assert d.due_at = now() + interval '45 minutes', 'an hour away: 15 minutes before';
  begin
    perform public.begin_deposit(t.a(), t.appt(t.cid('002002'), now() + interval '20 minutes', 2000));
    raise exception 'too close';
  exception when check_violation then null;
  end;
  begin
    perform public.begin_deposit(t.a(), t.appt(t.cid('002003'), now() + interval '2 days' + interval '6 hours', 50));
    raise exception 'below what Fapshi takes';
  exception when check_violation then null;
  end;
  v_appt := t.appt(t.cid('002004'), now() + interval '3 days', 2000);
  update public.appointments set deposit_paid = true where id = v_appt;
  begin
    perform public.begin_deposit(t.a(), v_appt);
    raise exception 'already received';
  exception when check_violation then null;
  end;
  begin
    perform public.begin_deposit(t.b(), t.appt(t.cid('002006'), now() + interval '2 days' + interval '9 hours', 2000));
    raise exception 'no account in B';
  exception when check_violation then null;
  end;
  -- An open request whose time is up, or made with other keys: not handed out again.
  v_appt := current_setting('t.dee')::uuid;
  perform t.overdue((select id from public.appointment_deposits where appointment_id = v_appt));
  begin
    perform public.begin_deposit(t.a(), v_appt);
    raise exception 'an overdue link';
  exception when check_violation then null;
  end;
  update public.appointment_deposits set due_at = now() + interval '1 hour', account_ref = 'other' where appointment_id = v_appt;
  begin
    perform public.begin_deposit(t.a(), v_appt);
    raise exception 'a link of other keys';
  exception when check_violation then null;
  end;
end $$;
reset role;
set local role authenticated;
do $$
begin
  perform t.as_user('0b', t.a());
  assert (select count(*) from public.appointment_deposits) = 2;
  perform t.as_user('0f', t.b());
  assert not exists (select 1 from public.appointment_deposits);
end $$;
rollback;

\echo '== D3 what Fapshi says: only SUCCESSFUL with the amount counts; the booking''s deposit received with live money only'
begin;
select public.save_deposit_account(t.a(), 'live', 'u', 'k', 'Ama', null) from (select t.as_service()) x;
select t.contact('002011', 'Payer Pia'), t.contact('002012', 'Tester Tom');
set local role service_role;
do $$
declare v_appt uuid; d public.appointment_deposits;
begin
  perform t.as_service();
  v_appt := t.appt(t.cid('002011'), now() + interval '2 days' + interval '12 hours', 3000);
  d := t.asked(v_appt, 'tx-2011');
  assert (d.fapshi_trans_id, d.link) = ('tx-2011'::text, 'https://checkout.fapshi.com/tx-2011'::text);
  begin
    perform public.attach_deposit_page(d.id, 'tx-other', 'https://checkout.fapshi.com/x');
    raise exception 'a second page';
  exception when no_data_found then null;
  end;
  d := public.settle_deposit(d.id, 'PENDING');
  assert (d.status, d.fapshi_status, d.checks, d.retries) = ('pending'::text, 'PENDING'::text, 1, 0) and d.checked_at = now() and d.check_after > now(), d::text;
  d := public.settle_deposit(d.id, 'FAILED');
  assert d.status = 'pending' and d.last_error like 'A payment attempt failed%', 'a failed attempt can be tried again';
  d := public.settle_deposit(d.id, 'UNKNOWN', null, null, 'Fapshi did not answer in time');
  assert d.status = 'pending' and d.fapshi_status = 'FAILED' and d.retries = 1 and d.last_error = 'Fapshi did not answer in time';
  d := public.settle_deposit(d.id, 'SUCCESSFUL', null, 'mobile money');
  assert d.status = 'pending' and d.last_error like 'Fapshi said paid without an amount%', 'no amount, not paid';
  d := public.settle_deposit(d.id, 'SUCCESSFUL', 1000, 'mobile money');
  assert d.status = 'pending' and d.last_error like 'Fapshi says 1000 XAF%', 'another amount is not this deposit';
  d := public.settle_deposit(d.id, 'SUCCESSFUL', 3000, 'mobile money');
  assert (d.status, d.medium, d.fapshi_status) = ('paid'::text, 'mobile money'::text, 'SUCCESSFUL'::text) and d.paid_at = now() and d.done_at = now(), d::text;
  assert (select deposit_paid from public.appointments where id = v_appt);
  d := public.settle_deposit(d.id, 'SUCCESSFUL', 3000, 'mobile money');
  assert d.status = 'paid', 'once';
  -- Test money (sandbox) does not count as received.
  v_appt := t.appt(t.cid('002012'), now() + interval '3 days', 3000);
  d := t.asked(v_appt, 'tx-2012');
  update public.appointment_deposits set mode = 'sandbox' where id = d.id;
  d := public.settle_deposit(d.id, 'SUCCESSFUL', 3000, 'mobile money');
  assert d.status = 'paid' and not (select deposit_paid from public.appointments where id = v_appt), 'test money';
end $$;
rollback;

\echo '== D4 the deadline: released only when Fapshi said unpaid after the page was closed; kept otherwise; never a booking already started'
begin;
select public.save_deposit_account(t.a(), 'live', 'u', 'k', 'Ama', null) from (select t.as_service()) x;
select t.contact('002021', 'Late Lou'), t.contact('002022', 'Kept Kim'), t.contact('002023', 'Unverified Uma'), t.contact('002024', 'Started Stu');
set local role service_role;
do $$
declare v1 uuid; v2 uuid; v3 uuid; d1 public.appointment_deposits; d2 public.appointment_deposits; d3 public.appointment_deposits;
begin
  perform t.as_service();
  v1 := t.appt(t.cid('002021'), now() + interval '2 days' + interval '15 hours', 2000);
  d1 := t.asked(v1, 'tx-2021');
  assert not public.end_unpaid_deposit(d1.id), 'not yet due';
  perform t.overdue(d1.id);
  -- Not verified: no release, nothing changes.
  assert not public.end_unpaid_deposit(d1.id);
  assert (select status from public.appointment_deposits where id = d1.id) = 'pending';
  perform public.deposit_page_closed(d1.id);
  assert not public.end_unpaid_deposit(d1.id), 'closed but not asked since';
  perform public.settle_deposit(d1.id, 'PENDING');
  assert not public.end_unpaid_deposit(d1.id), 'someone is paying';
  perform public.settle_deposit(d1.id, 'CREATED');
  assert not public.end_unpaid_deposit(d1.id), 'CREATED after the close: the close did not take';
  perform public.settle_deposit(d1.id, 'EXPIRED');
  assert public.end_unpaid_deposit(d1.id), 'released';
  assert (select status from public.appointments where id = v1) = 'cancelled';
  assert (select (status, done_at is not null, last_error) from public.appointment_deposits where id = d1.id)
       = ('released'::text, true, 'Not paid in time: the booking was released'::text), 'the reason said';
  -- Paid after it was released: flagged for the team.
  d1 := public.settle_deposit(d1.id, 'SUCCESSFUL', 2000, 'orange money');
  assert d1.status = 'late';
  assert (select status from public.appointments where id = v1) = 'cancelled', 'the booking stays released';

  -- The owner keeps unpaid bookings: ended, kept; paid later, simply paid.
  update public.business_settings set deposit_release = false where business_id = t.a();
  v2 := t.appt(t.cid('002022'), now() + interval '2 days' + interval '18 hours', 2000);
  d2 := t.asked(v2, 'tx-2022');
  perform t.overdue(d2.id);
  perform public.deposit_page_closed(d2.id);
  perform public.settle_deposit(d2.id, 'EXPIRED');
  assert not public.end_unpaid_deposit(d2.id);
  assert (select status from public.appointments where id = v2) = 'confirmed';
  assert (select status from public.appointment_deposits where id = d2.id) = 'unpaid';
  d2 := public.settle_deposit(d2.id, 'SUCCESSFUL', 2000, 'mobile money');
  assert d2.status = 'paid' and (select deposit_paid from public.appointments where id = v2), 'the booking was kept: paid';
  update public.business_settings set deposit_release = true where business_id = t.a();

  -- Fapshi could not be asked: kept (p_release false), still watched.
  v3 := t.appt(t.cid('002023'), now() + interval '2 days' + interval '21 hours', 2000);
  d3 := t.asked(v3, 'tx-2023');
  perform t.overdue(d3.id);
  assert not public.end_unpaid_deposit(d3.id, false);
  assert (select (status, done_at is null) from public.appointment_deposits where id = d3.id) = ('unpaid'::text, true), 'its page is still looked after';
  assert (select status from public.appointments where id = v3) = 'confirmed';
end $$;
reset role;
-- A booking whose time came is never released.
alter table public.appointments disable trigger appointment_deposit_follows;
set local role service_role;
do $$
declare v uuid; d public.appointment_deposits;
begin
  perform t.as_service();
  v := t.appt(t.cid('002024'), now() + interval '4 days', 2000);
  d := t.asked(v, 'tx-2024');
  perform t.overdue(d.id);
  perform public.deposit_page_closed(d.id);
  perform public.settle_deposit(d.id, 'EXPIRED');
  -- As if it had started already (the job came late).
  update public.appointments set start_time = now() - interval '5 minutes', end_time = now() + interval '25 minutes' where id = v;
  assert not public.end_unpaid_deposit(d.id);
  assert (select status from public.appointments where id = v) = 'confirmed';
  assert (select status from public.appointment_deposits where id = d.id) = 'unpaid';
end $$;
reset role;
rollback;

\echo '== D5 a request follows its booking: cancelled, received by hand, deposit changed, moved too close, deleted'
begin;
select public.save_deposit_account(t.a(), 'live', 'u', 'k', 'Ama', null) from (select t.as_service()) x;
select t.contact('002031', 'Cancel Cara'), t.contact('002032', 'Cash Cam'), t.contact('002033', 'Moved Mo'), t.contact('002034', 'Later Lia'),
       t.contact('002035', 'Waived Wes'), t.contact('002036', 'Deleted Dan');
set local role service_role;
do $$
begin
  perform t.as_service();
  for i in 1..6 loop
    perform set_config('t.v' || i, t.appt(t.cid('00203' || i), now() + interval '2 days' + make_interval(hours => 24 + 3 * i), 2000)::text, true);
    perform t.asked(current_setting('t.v' || i)::uuid, 'tx-203' || i);
  end loop;
end $$;
reset role;
set local role authenticated;
do $$
begin
  perform t.as_user('0b', t.a());
  update public.appointments set status = 'cancelled' where id = current_setting('t.v1')::uuid;
  update public.appointments set deposit_paid = true where id = current_setting('t.v2')::uuid;
  update public.appointments set start_time = now() + interval '20 minutes', end_time = now() + interval '50 minutes' where id = current_setting('t.v3')::uuid;
  update public.appointments set start_time = start_time + interval '3 days', end_time = end_time + interval '3 days' where id = current_setting('t.v4')::uuid;
  update public.appointments set deposit_amount = null where id = current_setting('t.v5')::uuid;
end $$;
reset role;
-- Deleted (as the server or a cascade does it).
delete from public.appointments where id = current_setting('t.v6')::uuid;
set local role service_role;
do $$
begin
  perform t.as_service();
  assert (select (status, last_error) from public.appointment_deposits where appointment_id = current_setting('t.v1')::uuid) = ('cancelled'::text, 'The booking ended'::text);
  assert (select (status, last_error) from public.appointment_deposits where appointment_id = current_setting('t.v2')::uuid) = ('cancelled'::text, 'The deposit was received another way'::text);
  assert (select status from public.appointment_deposits where appointment_id = current_setting('t.v3')::uuid) = 'cancelled', 'moved too close: ended, kept';
  assert (select status from public.appointments where id = current_setting('t.v3')::uuid) = 'confirmed';
  assert (select status from public.appointment_deposits where appointment_id = current_setting('t.v4')::uuid) = 'pending', 'moved later: as it was';
  assert (select (status, last_error) from public.appointment_deposits where appointment_id = current_setting('t.v5')::uuid) = ('cancelled'::text, 'The deposit changed: send a new link'::text);
  assert (select count(*) from public.appointment_deposits where appointment_id is null and status = 'cancelled' and last_error = 'The booking was deleted') = 1, 'kept on record';
  -- Their pages are the job's work.
  assert (select count(*) from public.appointment_deposits d where d.business_id = t.a() and d.status = 'cancelled' and d.done_at is null and d.check_after <= now()) = 5;
end $$;
reset role;
rollback;

\echo '== D6 the job''s turns: five per business at most, each row taken once; closed and over, it leaves the work'
begin;
select public.save_deposit_account(t.a(), 'live', 'u', 'k', 'Ama', null), public.save_deposit_account(t.b(), 'live', 'u-b', 'k-b', 'B', null) from (select t.as_service()) x;
do $$
declare v uuid;
begin
  for i in 1..8 loop
    perform t.contact('0021' || lpad(i::text, 2, '0'), 'A' || i);
    v := t.appt(t.cid('0021' || lpad(i::text, 2, '0')), now() + interval '2 days' + make_interval(hours => i), 2000);
    perform t.asked(v, 'tx-a' || i);
  end loop;
  perform t.contact('002201', 'B1', true, t.b());
  v := t.appt(t.cid('002201'), now() + interval '2 days', 2000);
  perform t.asked(v, 'tx-b1');
  update public.appointment_deposits set check_after = now() - interval '1 minute';
end $$;
set local role service_role;
do $$
declare v_first uuid[]; v_second uuid[]; d uuid;
begin
  perform t.as_service();
  select array_agg(id) into v_first from public.claim_deposits_due(40);
  assert cardinality(v_first) = 6, 'five of A and the one of B: ' || cardinality(v_first);
  assert (select count(*) from public.appointment_deposits where id = any (v_first) and business_id = t.b()) = 1;
  assert (select bool_and(check_after > now()) from public.appointment_deposits where id = any (v_first)), 'held';
  select array_agg(id) into v_second from public.claim_deposits_due(40);
  assert cardinality(v_second) = 3 and not (v_second && v_first), 'the others, each once';
  -- Backoff: 2, then 4 minutes.
  d := v_first[1];
  perform public.deposit_retry_later(d, 'Fapshi answered 502');
  assert (select (retries, check_after > now() + interval '1 minute 59 seconds') from public.appointment_deposits where id = d) = (1, true);
  perform public.deposit_retry_later(d, 'Fapshi answered 502');
  assert (select (retries, check_after > now() + interval '3 minutes 59 seconds') from public.appointment_deposits where id = d) = (2, true);
  -- One question at a time.
  assert public.claim_deposit_check(d, 10) and not public.claim_deposit_check(d, 10);
  -- Ended, closed, over: no more work.
  perform public.end_deposit_request(d, 'The payment link could not be sent on WhatsApp');
  assert (select (status, check_after <= now()) from public.appointment_deposits where id = d) = ('cancelled'::text, true);
  perform public.deposit_page_closed(d);
  perform public.settle_deposit(d, 'EXPIRED');
  perform public.deposit_done(d);
  assert not exists (select 1 from public.claim_deposits_due(40) where id = d);
end $$;
reset role;
rollback;

\echo '== D7 a deposit paid online stays received; sorted out only when no booking needs it; refunds by the owner'
begin;
select public.save_deposit_account(t.a(), 'live', 'u', 'k', 'Ama', null) from (select t.as_service()) x;
select t.contact('002041', 'Refund Rae'), t.contact('002042', 'Gone Gil'), t.contact('002043', 'Late Lena');
set local role service_role;
do $$
declare v uuid; d public.appointment_deposits;
begin
  perform t.as_service();
  v := t.appt(t.cid('002041'), now() + interval '5 days', 2000);
  d := t.asked(v, 'tx-2041');
  perform public.settle_deposit(d.id, 'SUCCESSFUL', 2000, 'mobile money');
  perform set_config('t.v', v::text, true);
  perform set_config('t.d', d.id::text, true);
  v := t.appt(t.cid('002042'), now() + interval '5 days' + interval '3 hours', 2000);
  d := t.asked(v, 'tx-2042');
  perform public.settle_deposit(d.id, 'SUCCESSFUL', 2000, 'mobile money');
  update public.appointments set status = 'cancelled' where id = v;
  perform set_config('t.d2', d.id::text, true);
  -- Paid after its request was cancelled with its booking: late.
  v := t.appt(t.cid('002043'), now() + interval '5 days' + interval '6 hours', 2000);
  d := t.asked(v, 'tx-2043');
  update public.appointments set status = 'cancelled' where id = v;
  d := public.settle_deposit(d.id, 'SUCCESSFUL', 2000, 'mobile money');
  assert d.status = 'late';
  perform set_config('t.d3', d.id::text, true);
end $$;
reset role;
set local role authenticated;
do $$
begin
  perform t.as_user('0b', t.a());
  begin
    update public.appointments set deposit_paid = false where id = current_setting('t.v')::uuid;
    raise exception 'an online payment undone by an edit';
  exception when check_violation then null;
  end;
  -- The list: the late one and the paid deposit of the cancelled booking, not the booking that still needs its deposit.
  assert (select array_agg(id order by id) from public.deposits_to_sort_out())
       = (select array_agg(x order by x) from unnest(array[current_setting('t.d2')::uuid, current_setting('t.d3')::uuid]) x);
  assert not public.resolve_deposit(current_setting('t.d')::uuid, false), 'a booking still needs it';
  begin
    perform public.resolve_deposit(current_setting('t.d2')::uuid, true);
    raise exception 'staff mark a refund';
  exception when insufficient_privilege then null;
  end;
  assert public.resolve_deposit(current_setting('t.d3')::uuid, false), 'kept';
  perform t.as_user('0f', t.b());
  begin
    perform public.resolve_deposit(current_setting('t.d2')::uuid, false);
    raise exception 'another business';
  exception when no_data_found then null;
  end;
  perform t.as_user('0c', t.a());
  assert public.resolve_deposit(current_setting('t.d2')::uuid, true);
  assert (select (status, handled_by) from public.appointment_deposits where id = current_setting('t.d2')::uuid) = ('refunded'::text, t.u('0c'));
  assert not public.resolve_deposit(current_setting('t.d2')::uuid, true), 'once';
  assert not exists (select 1 from public.deposits_to_sort_out()), 'nothing left';
end $$;
reset role;
rollback;

\echo '== D7b a payment on an ended request counts only when its booking still needs exactly it'
begin;
select public.save_deposit_account(t.a(), 'live', 'u', 'k', 'Ama', null) from (select t.as_service()) x;
select t.contact('002061', 'Moved Mia'), t.contact('002062', 'Cash Cora'), t.contact('002063', 'Twice Tess');
set local role service_role;
do $$
declare v uuid; d public.appointment_deposits; d2 public.appointment_deposits;
begin
  perform t.as_service();
  -- Moved too close: the request ended, the booking stays; paid anyway: it counts.
  v := t.appt(t.cid('002061'), now() + interval '7 days', 2000);
  d := t.asked(v, 'tx-2061');
  update public.appointments set start_time = now() + interval '20 minutes', end_time = now() + interval '50 minutes' where id = v;
  assert (select status from public.appointment_deposits where id = d.id) = 'cancelled';
  d := public.settle_deposit(d.id, 'SUCCESSFUL', 2000, 'mobile money');
  assert d.status = 'paid' and (select deposit_paid from public.appointments where id = v), 'counted';
  -- Kept unpaid, then received in cash, then paid online: late (paid twice).
  v := t.appt(t.cid('002062'), now() + interval '7 days' + interval '3 hours', 2000);
  d := t.asked(v, 'tx-2062');
  perform t.overdue(d.id);
  perform public.end_unpaid_deposit(d.id, false);
  update public.appointments set deposit_paid = true where id = v;
  d := public.settle_deposit(d.id, 'SUCCESSFUL', 2000, 'mobile money');
  assert d.status = 'late', 'received in cash already';
  -- Kept unpaid, a new link sent: the old one paid is late, the new one stays open.
  v := t.appt(t.cid('002063'), now() + interval '7 days' + interval '6 hours', 2000);
  d := t.asked(v, 'tx-2063');
  perform t.overdue(d.id);
  perform public.end_unpaid_deposit(d.id, false);
  d2 := t.asked(v, 'tx-2063b');
  d := public.settle_deposit(d.id, 'SUCCESSFUL', 2000, 'mobile money');
  assert d.status = 'late' and (select status from public.appointment_deposits where id = d2.id) = 'pending';
  -- Over already: said again, nothing changes and no error is written.
  d := public.settle_deposit(d.id, 'SUCCESSFUL', 2000, 'mobile money');
  assert d.status = 'late' and coalesce(d.last_error, '') not like 'Fapshi says%', d.last_error;
end $$;
reset role;
rollback;

\echo '== D7c never released: a sandbox request, a suspended business; a retry never passes the deadline'
begin;
select public.save_deposit_account(t.a(), 'live', 'u', 'k', 'Ama', null) from (select t.as_service()) x;
select t.contact('002071', 'Sandbox Sia'), t.contact('002072', 'Suspended Sue'), t.contact('002073', 'Soon Seb');
set local role service_role;
do $$
declare v uuid; d public.appointment_deposits;
begin
  perform t.as_service();
  v := t.appt(t.cid('002071'), now() + interval '8 days', 2000);
  d := t.asked(v, 'tx-2071');
  update public.appointment_deposits set mode = 'sandbox' where id = d.id;
  perform t.overdue(d.id);
  perform public.deposit_page_closed(d.id);
  perform public.settle_deposit(d.id, 'EXPIRED');
  assert not public.end_unpaid_deposit(d.id) and (select status from public.appointments where id = v) = 'confirmed', 'a test link never releases';
  v := t.appt(t.cid('002072'), now() + interval '8 days' + interval '3 hours', 2000);
  d := t.asked(v, 'tx-2072');
  perform t.overdue(d.id);
  perform public.deposit_page_closed(d.id);
  perform public.settle_deposit(d.id, 'EXPIRED');
  perform set_config('t.sue', d.id::text, true);
  perform set_config('t.sue_appt', v::text, true);
  v := t.appt(t.cid('002073'), now() + interval '8 days' + interval '6 hours', 2000);
  d := t.asked(v, 'tx-2073');
  update public.appointment_deposits set due_at = now() + interval '5 minutes', retries = 5 where id = d.id;
  perform public.deposit_retry_later(d.id, 'Fapshi answered 502');
  assert (select check_after from public.appointment_deposits where id = d.id) = now() + interval '5 minutes', 'at the deadline at the latest';
end $$;
reset role;
update public.businesses set status = 'suspended' where id = t.a();
set local role service_role;
do $$
begin
  perform t.as_service();
  assert not public.end_unpaid_deposit(current_setting('t.sue')::uuid);
  assert (select status from public.appointments where id = current_setting('t.sue_appt')::uuid) = 'confirmed', 'suspended: kept';
  assert (select can_ask from public.get_deposit_account(t.a())) = false and (select api_key from public.get_deposit_account(t.a())) = 'k', 'keys still there to check and close';
end $$;
reset role;
rollback;

\echo '== D8 disconnecting: waiting requests end, the keys stay until the pages are over, then go'
begin;
select public.save_deposit_account(t.a(), 'live', 'u', 'k', 'Ama', null) from (select t.as_service()) x;
select t.contact('002051', 'Open Ola');
update public.business_settings set deposits_online = true where business_id = t.a();
set local role service_role;
do $$
declare d public.appointment_deposits;
begin
  perform t.as_service();
  d := t.asked(t.appt(t.cid('002051'), now() + interval '6 days', 2000), 'tx-2051');
  perform public.disconnect_deposit_account(t.a());
  assert (select status from public.appointment_deposits where id = d.id) = 'cancelled';
  assert (select deposits_online from public.business_settings where business_id = t.a()) = false;
  assert not (select can_ask from public.get_deposit_account(t.a())), 'no new pages';
  assert (select api_key from public.get_deposit_account(t.a())) = 'k', 'the keys stay to close the page';
  begin
    perform public.begin_deposit(t.a(), (select appointment_id from public.appointment_deposits where id = d.id));
    raise exception 'a new page while disconnecting';
  exception when check_violation then null;
  end;
  assert public.finish_deposit_disconnects() = 0, 'a page is still out';
  perform public.deposit_page_closed(d.id);
  perform public.settle_deposit(d.id, 'EXPIRED');
  perform public.deposit_done(d.id);
  assert public.finish_deposit_disconnects() = 1;
  assert not exists (select 1 from public.get_deposit_account(t.a()));
end $$;
reset role;
do $$
begin
  assert not exists (select 1 from vault.secrets where name like format('business:%s:fapshi_%%', t.a())), 'the keys are gone';
end $$;
rollback;

\echo '== D9 a deleted business takes its keys along'
begin;
select public.save_deposit_account(t.b(), 'sandbox', 'u-b', 'k-b', 'B', null) from (select t.as_service()) x;
do $$
begin
  delete from public.deposit_accounts where business_id = t.b();
  assert not exists (select 1 from vault.secrets where name like format('business:%s:fapshi_%%', t.b()));
end $$;
rollback;

\echo 'deposits: all passed'
