\set ON_ERROR_STOP on
-- Paying the platform for a plan (the founder board's condition: plan billing tested). Run after 51_campaigns.sql (t.as_user,
-- t.as_service, t.u, t.team, t.hint_of; owner 0c, staff 0b). The server's side with Fapshi is tests/unit/plan-billing.test.mjs. Its own
-- business P. Every block runs in a transaction that is rolled back.
set timezone = 'UTC';

create or replace function t.pb() returns uuid language sql immutable as $$ select 'e7d00000-0000-4000-8000-0000000000dc'::uuid $$;
-- Payments switched on (the platform's Fapshi keys are in Vault), for one transaction.
create or replace function t.pb_payments_on() returns void language sql as $$
  update public.platform_settings set fapshi_api_user_vault_id = gen_random_uuid(), fapshi_api_key_vault_id = gen_random_uuid() where id = 1
$$;
-- The owner (or another of the team) starts paying.
create or replace function t.pb_begin(p_who text, p_purpose text, p_plan text default null, p_period text default null, p_pack uuid default null)
returns public.payments language plpgsql as $$
declare r public.payments;
begin
  set local role authenticated;
  perform t.as_user(p_who, t.pb());
  select * into r from public.begin_payment(t.pb(), p_purpose::public.payment_purpose, p_plan, p_period::public.plan_period, p_pack);
  reset role;
  return r;
end $$;
-- The server: Fapshi's page kept, then what Fapshi said.
create or replace function t.pb_page(p_payment uuid) returns void language plpgsql as $$
begin
  set local role service_role;
  perform public.attach_checkout(p_payment, 'TX' || left(replace(p_payment::text, '-', ''), 10), 'https://checkout.fapshi.test/' || p_payment);
  reset role;
end $$;
create or replace function t.pb_settle(p_payment uuid, p_status text, p_amount integer default null) returns public.payments language plpgsql as $$
declare r public.payments;
begin
  set local role service_role;
  select * into r from public.settle_payment(p_payment, p_status, p_amount);
  reset role;
  return r;
end $$;
grant execute on all functions in schema t to public;

insert into public.businesses (id, name) values (t.pb(), 'Salon P');
insert into public.business_members (business_id, user_id, role) values (t.pb(), t.u('0c'), 'owner'), (t.pb(), t.u('0b'), 'staff');

\echo '== P0 privileges: an owner starts a payment; only the server keeps Fapshi''s page and records what Fapshi said'
do $$
begin
  assert has_function_privilege('authenticated', 'public.begin_payment(uuid, public.payment_purpose, text, public.plan_period, uuid, uuid)', 'execute')
     and not has_function_privilege('anon', 'public.begin_payment(uuid, public.payment_purpose, text, public.plan_period, uuid, uuid)', 'execute')
     and has_function_privilege('service_role', 'public.settle_payment(uuid, text, integer, text)', 'execute')
     and not has_function_privilege('authenticated', 'public.settle_payment(uuid, text, integer, text)', 'execute')
     and not has_function_privilege('authenticated', 'public.attach_checkout(uuid, text, text)', 'execute')
     and not has_table_privilege('authenticated', 'public.payments', 'update')
     and not has_table_privilege('authenticated', 'public.business_plans', 'update');
end $$;

\echo '== P1 starting: not before payments are set up; the owner only; the price of the moment; a plan not for sale refused; one page per thing'
begin;
do $$
declare p public.payments; again public.payments;
begin
  assert t.hint_of('select t.pb_begin(''0c'', ''plan'', ''standard'', ''month'')') = 'HB503:', 'payments not set up yet';
  perform t.pb_payments_on();
  assert t.hint_of('select t.pb_begin(''0b'', ''plan'', ''standard'', ''month'')') = '42501:', 'staff do not pay';
  assert t.hint_of('select t.pb_begin(''0c'', ''plan'', ''free'', ''month'')') = '22023:', 'Free is not sold';
  assert t.hint_of('select t.pb_begin(''0c'', ''plan'', ''standard'', null)') = '22023:', 'a period is needed';

  p := t.pb_begin('0c', 'plan', 'standard', 'month');
  assert p.status = 'pending' and p.amount = 9900 and p.description = 'Standard plan, 1 month' and p.business_id = t.pb() and p.method = 'fapshi', p::text;
  assert p.provider_ref ~ '^[0-9a-f]{32}$' and p.expires_at > now() + interval '23 hours' and p.created_by_email = 'owner@test.example';
  assert (t.pb_begin('0c', 'plan', 'standard', 'year')).amount = 99000, 'a year is sold at its own price';
  assert (t.pb_begin('0c', 'plan', 'pro', 'month')).amount = 24900;
  -- The price is the database's of the moment.
  update public.plans set price_month = 12000 where code = 'standard';
  assert (t.pb_begin('0c', 'plan', 'standard', 'month')).amount = 12000;
  update public.plans set price_month = 9900 where code = 'standard';

  -- Its page made: the same thing asked again gives the same payment.
  perform t.pb_page(p.id);
  again := t.pb_begin('0c', 'plan', 'standard', 'month');
  assert again.id = p.id and again.checkout_url = 'https://checkout.fapshi.test/' || p.id, 'the page still open';
  -- A page is kept once; a page that is not https is none.
  assert t.hint_of(format('select t.pb_page(%L)', p.id)) = '23514:';
  again := t.pb_begin('0c', 'plan', 'pro', 'year');
  set local role service_role;
  assert t.hint_of(format('select public.attach_checkout(%L, %L, %L)', again.id, 'TX9', 'http://insecure.test')) = '22023:';
  reset role;
end $$;
rollback;

\echo '== P2 paid: only Fapshi''s SUCCESSFUL for the amount asked applies the plan, once; failed and expired are recorded'
begin;
do $$
declare p public.payments; r public.payments; v_until timestamptz;
begin
  perform t.pb_payments_on();
  p := t.pb_begin('0c', 'plan', 'standard', 'month');
  perform t.pb_page(p.id);

  -- Another amount: not applied, the platform admin is told.
  r := t.pb_settle(p.id, 'SUCCESSFUL', 5000);
  assert r.status = 'pending' and r.error like 'Fapshi reports 5000 XAF paid instead of 9900%', r::text;
  assert (select plan_code from public.business_plans where business_id = t.pb()) = 'free';

  r := t.pb_settle(p.id, 'SUCCESSFUL', 9900);
  assert r.status = 'paid' and r.paid_at is not null and r.receipt_number is not null and r.error is null and r.next_check_at is null, r::text;
  select paid_until into v_until from public.business_plans where business_id = t.pb() and plan_code = 'standard';
  assert v_until between now() + interval '1 month' - interval '1 minute' and now() + interval '1 month' + interval '1 minute', v_until::text;
  assert (private.plan_in_effect(t.pb())).code = 'standard';

  -- Told again (the webhook, the return page and the worker may all ask): nothing more.
  r := t.pb_settle(p.id, 'SUCCESSFUL', 9900);
  assert r.status = 'paid';
  assert (select paid_until from public.business_plans where business_id = t.pb()) = v_until, 'applied once';

  -- Failed: kept open while its page takes payments, asked again later; expired: over.
  p := t.pb_begin('0c', 'plan', 'pro', 'month');
  perform t.pb_page(p.id);
  r := t.pb_settle(p.id, 'FAILED');
  assert r.status = 'failed' and r.next_check_at > now(), r::text;
  r := t.pb_settle(p.id, 'EXPIRED');
  assert r.status = 'expired' and r.next_check_at is null;
  assert (select plan_code from public.business_plans where business_id = t.pb()) = 'standard', 'nothing paid, nothing changed';
end $$;
rollback;

\echo '== P3 renewing adds a month to the time left; moving up credits the time left at the new price; a year is a year'
begin;
do $$
declare p public.payments; v_until timestamptz;
begin
  perform t.pb_payments_on();
  -- Standard until ten days from now.
  update public.business_plans set plan_code = 'standard', paid_until = now() + interval '10 days' where business_id = t.pb();
  p := t.pb_begin('0c', 'plan', 'standard', 'month');
  perform t.pb_page(p.id);
  perform t.pb_settle(p.id, 'SUCCESSFUL', 9900);
  select paid_until into v_until from public.business_plans where business_id = t.pb();
  assert abs(extract(epoch from v_until - (now() + interval '10 days' + interval '1 month'))) < 60, 'after the ten days: ' || v_until::text;

  -- Ten days of Standard (9,900) left, then Pro (24,900): a month of Pro plus ten days × 9,900 / 24,900 (about 3.98 days).
  update public.business_plans set plan_code = 'standard', paid_until = now() + interval '10 days' where business_id = t.pb();
  p := t.pb_begin('0c', 'plan', 'pro', 'month');
  perform t.pb_page(p.id);
  perform t.pb_settle(p.id, 'SUCCESSFUL', 24900);
  select paid_until into v_until from public.business_plans where business_id = t.pb() and plan_code = 'pro';
  assert abs(extract(epoch from v_until - (now() + interval '1 month' + make_interval(secs => 10 * 86400 * 9900.0 / 24900)))) < 60, v_until::text;

  -- A year of Standard from Free.
  update public.business_plans set plan_code = 'free', paid_until = null where business_id = t.pb();
  p := t.pb_begin('0c', 'plan', 'standard', 'year');
  perform t.pb_page(p.id);
  perform t.pb_settle(p.id, 'SUCCESSFUL', 99000);
  assert abs(extract(epoch from (select paid_until from public.business_plans where business_id = t.pb()) - (now() + interval '1 year'))) < 60;
end $$;
rollback;

\echo '== P4 a pack of messages adds its messages; a plan that ran out is Free again'
begin;
do $$
declare p public.payments; v_pack uuid;
begin
  perform t.pb_payments_on();
  select id into v_pack from public.message_packs where messages = 1000 and for_sale;
  p := t.pb_begin('0c', 'messages', null, null, v_pack);
  assert p.amount = 2500 and p.description = '1,000 extra campaign messages', p::text;
  perform t.pb_page(p.id);
  perform t.pb_settle(p.id, 'SUCCESSFUL', 2500);
  assert (select extra_messages from public.business_plans where business_id = t.pb()) = 1000;

  update public.business_plans set plan_code = 'pro', paid_until = now() - interval '1 minute' where business_id = t.pb();
  assert (private.plan_in_effect(t.pb())).code = 'free', 'the time paid for is over';
end $$;
rollback;

\echo '== all passed'
