\set ON_ERROR_STOP on
-- A payment of a debt from an earlier day is the owner's to undo, and the customer's page is told which lines are the owner's (migration
-- 20261216230000). Run after 42_past_months.sql (the helpers of 35_owes.sql: business O in UTC with owner 0c, manager 0a and staff 0b, t.ow_ask, t.ow_do,
-- t.ow_add, t.ow_pay, t.ow_bal, t.ow_nameless; t.pm_first, t.pm_undo and t.pm_let_off of 42). Every block runs in a transaction that is rolled back.
set timezone = 'UTC';

-- A payment of O: p_amount in cash, taken at p_at by one of the team.
create or replace function t.pp_paid(p_contact uuid, p_amount integer, p_at timestamptz) returns uuid language plpgsql as $$
declare v uuid := gen_random_uuid();
begin
  insert into public.owed_entries (id, business_id, contact_id, kind, amount, method, at, settle_at, created_at, recorded_by)
  values (v, t.ow(), p_contact, 'paid', p_amount, 'cash', p_at, p_at, p_at, t.u('0b'));
  return v;
end $$;
-- What End of day says was paid towards debts on the day that holds p_at.
create or replace function t.pp_took(p_at timestamptz) returns bigint language sql as $$
  select coalesce(sum(amount), 0)::bigint from private.day_owed_money(t.ow(), 'UTC', (p_at at time zone 'UTC')::date, (p_at at time zone 'UTC')::date + 1)
$$;
-- What the customer's page is told about a line: whether undoing it is the owner's alone.
create or replace function t.pp_owners(p_contact uuid, p_entry uuid, p_who text default '0a') returns boolean language sql as $$
  select (e ->> 'owners')::boolean
    from jsonb_array_elements(t.ow_ask(p_who, format('select public.contact_owed(%L)', p_contact)) -> 'entries') e
   where e ->> 'id' = p_entry::text
$$;
grant execute on all functions in schema t to public;

\echo '== P0 privileges and the trigger'
do $$
begin
  assert not has_function_privilege('authenticated', 'private.owed_payment_past_day()', 'execute') and not has_function_privilege('anon', 'private.owed_payment_past_day()', 'execute');
  assert exists (select 1 from pg_trigger where tgrelid = 'public.owed_entries'::regclass and tgname = 'owed_entries_past_payment' and tgenabled = 'O');
  -- written again, and still the team's to call and nobody else's
  assert has_function_privilege('authenticated', 'public.contact_owed(uuid)', 'execute') and not has_function_privilege('anon', 'public.contact_owed(uuid)', 'execute');
end $$;

\echo '== P1 a payment from months ago: not staff, not a manager, the owner; the day keeps its takings until the owner does'
begin;
do $$
declare c uuid; p uuid; at timestamptz := now() - interval '90 days';
begin
  perform t.as_service();
  c := t.ow_nameless('Brigitte');
  assert t.ow_add(c, 80000, (now() - interval '200 days')::date) = 'no error';
  p := t.pp_paid(c, 50000, at);
  assert t.pp_took(at) = 50000 and t.ow_bal(c) = 30000;

  assert t.pm_undo('0a', p) = '42501:owner_undoes_past_payments';
  assert t.pm_undo('0b', p) = '42501:manager_only';
  assert t.pm_undo('0f', p) like '42501:%', 'nor somebody from another business';
  assert t.ow_do('0a', format('update public.owed_entries set voided_at = now(), voided_why = ''undone'' where id = %L', p)) like '42501:%', 'nor by hand';
  assert exists (select 1 from public.owed_entries where id = p and voided_at is null);
  assert t.pp_took(at) = 50000, 'the money is still in that day';
  assert t.ow_bal(c) = 30000, 'and they owe what they owed';

  assert t.pm_undo('0c', p) = 'no error', 'the owner';
  assert t.pp_took(at) = 0 and t.ow_bal(c) = 80000;
  assert t.pm_undo('0a', p) = 'no error', 'undone already: nothing is changed, and nothing refused';
end $$;
rollback;

\echo '== P2 yesterday''s is the owner''s; one taken just now is a manager''s, whatever the hour'
begin;
do $$
declare c uuid; p uuid; q uuid; r uuid;
begin
  perform t.as_service();
  c := t.ow_nameless('Alain');
  assert t.ow_add(c, 80000, (now() - interval '200 days')::date) = 'no error';

  -- a day and two hours ago is an earlier day at any hour of today
  p := t.pp_paid(c, 10000, now() - interval '26 hours');
  assert t.pm_undo('0a', p) = '42501:owner_undoes_past_payments';

  -- within the hour, also when that was before midnight
  q := t.pp_paid(c, 10000, now() - interval '59 minutes');
  assert t.pm_undo('0a', q) = 'no error';

  -- as the team takes them
  assert t.ow_pay(c, 5000) = 'no error';
  select id into r from public.owed_entries where contact_id = c and kind = 'paid' and amount = 5000;
  assert t.pm_undo('0a', r) = 'no error';
end $$;
rollback;

\echo '== P3 the day is the business''s own'
begin;
do $$
declare c uuid; p uuid; midnight timestamptz;
begin
  perform t.as_service();
  c := t.ow_nameless('Sylvie');
  assert t.ow_add(c, 80000, (now() - interval '200 days')::date) = 'no error';
  update public.business_settings set timezone = 'Africa/Douala' where business_id = t.ow();
  midnight := (now() at time zone 'Africa/Douala')::date::timestamp at time zone 'Africa/Douala';
  p := t.pp_paid(c, 10000, midnight - interval '61 minutes');
  assert t.pm_undo('0a', p) = '42501:owner_undoes_past_payments', 'before the business''s midnight, and more than an hour ago';
  if now() - midnight > interval '61 minutes' then
    p := t.pp_paid(c, 10000, midnight + interval '1 second');
    assert t.pm_undo('0a', p) = 'no error', 'just after it: today there, whatever day it is elsewhere';
  end if;
end $$;
rollback;

\echo '== P4 a debt that an older payment has gone to stays, payment and debt'
begin;
do $$
declare c uuid; p uuid; debt uuid;
begin
  perform t.as_service();
  c := t.ow_nameless('Denis');
  assert t.ow_add(c, 40000, (now() - interval '200 days')::date) = 'no error';
  select id into debt from public.owed_entries where contact_id = c and kind = 'owed';
  p := t.pp_paid(c, 40000, now() - interval '30 days');
  assert t.pm_undo('0a', debt) = '23514:paid_already', 'the debt is paid';
  assert t.pm_undo('0a', p) = '42501:owner_undoes_past_payments', 'and the way round that is closed';
  assert (select count(*) from public.owed_entries where contact_id = c and voided_at is null) = 2;
end $$;
rollback;

\echo '== P5 the customer''s page is told which lines are the owner''s to undo'
begin;
do $$
declare c uuid; debt uuid; old_paid uuid; new_paid uuid; old_off uuid; new_off uuid;
begin
  perform t.as_service();
  c := t.ow_nameless('Odette');
  assert t.ow_add(c, 500000, (now() - interval '400 days')::date) = 'no error';
  select id into debt from public.owed_entries where contact_id = c and kind = 'owed';
  old_paid := t.pp_paid(c, 50000, now() - interval '90 days');
  new_paid := t.pp_paid(c, 5000, now() - interval '5 minutes');
  old_off := t.pm_let_off(c, 30000, (t.pm_first()::timestamp at time zone 'UTC') - interval '10 days');
  new_off := t.pm_let_off(c, 7000, t.pm_first()::timestamp at time zone 'UTC');

  assert t.pp_owners(c, old_paid), 'a payment from months ago';
  assert not t.pp_owners(c, new_paid), 'a payment just taken';
  assert t.pp_owners(c, old_off), 'let off last month';
  assert not t.pp_owners(c, new_off), 'let off this month';
  assert not t.pp_owners(c, debt), 'a debt, however old';
  assert t.pp_owners(c, old_paid, '0c'), 'it says the same to everybody: the page knows who is looking';

  assert t.pm_undo('0c', old_paid) = 'no error';
  assert not t.pp_owners(c, old_paid), 'a line that is undone has nothing left to lock';
end $$;
rollback;

\echo '== P6 the server''s own work is not asked'
begin;
do $$
declare c uuid; p uuid;
begin
  perform t.as_service();
  c := t.ow_nameless('Roger');
  p := t.pp_paid(c, 30000, now() - interval '90 days');
  update public.owed_entries set voided_at = now(), voided_why = 'undone' where id = p;
end $$;
rollback;

\echo '43_past_payments: all passed'
