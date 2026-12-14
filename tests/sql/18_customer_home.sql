\set ON_ERROR_STOP on
-- "My space" (migration 20261214100000). Run after 17_customer_sign_in.sql (t.as_service, t.hint_of; business A: owner 0c,
-- customers Ada …0001 and Bo …0002; B: customer Cy).
set timezone = 'UTC';

\echo '== M0 privileges: the server only'
do $$
begin
  assert has_function_privilege('service_role', 'public.customer_home(uuid, uuid)', 'execute')
     and not has_function_privilege('authenticated', 'public.customer_home(uuid, uuid)', 'execute')
     and not has_function_privilege('anon', 'public.customer_home(uuid, uuid)', 'execute');
end $$;

\echo '== M1 nothing for a customer who is not this business''s, an unknown one, a business that is off or not active'
begin;
do $$
begin
  perform t.as_service();
  update public.business_settings set customer_app_enabled = false where business_id = t.a();
  assert public.customer_home(t.a(), t.ada()) is null, 'sign-in off';
  update public.business_settings set customer_app_enabled = true where business_id = t.a();
  assert public.customer_home(t.a(), t.ada()) is not null;
  assert public.customer_home(t.b(), t.ada()) is null, 'Ada is not B''s customer';
  assert public.customer_home(t.a(), t.cy()) is null, 'Cy is not A''s customer';
  assert public.customer_home(t.a(), gen_random_uuid()) is null and public.customer_home(t.a(), null) is null;
  update public.businesses set status = 'suspended' where id = t.a();
  assert public.customer_home(t.a(), t.ada()) is null, 'a suspended business';
end $$;
rollback;

\echo '== M2 a new customer: empty lists, the card (when on) at nothing'
begin;
update public.business_settings set customer_app_enabled = true, loyalty_enabled = true, loyalty_every = 3, loyalty_discount_percent = 15, loyalty_valid_days = 60,
       loyalty_started_at = now() - interval '1 year' where business_id = t.a();
do $$
declare r jsonb;
begin
  perform t.as_service();
  r := public.customer_home(t.a(), t.bo());
  assert r #>> '{visits,total}' = '0' and r #> '{visits,recent}' = '[]'::jsonb and r -> 'upcoming' = '[]'::jsonb
     and r -> 'offers' = '[]'::jsonb and r -> 'packages' = '[]'::jsonb, r::text;
  assert r #>> '{loyalty,every}' = '3' and r #>> '{loyalty,visits}' = '0' and r #> '{loyalty,reward}' = 'null'::jsonb, r::text;
  update public.business_settings set loyalty_enabled = false where business_id = t.a();
  assert public.customer_home(t.a(), t.bo()) -> 'loyalty' = 'null'::jsonb, 'no card when the business has none';
end $$;
rollback;

\echo '== M3 visits and bookings: the latest five completed, services only, no prices; only booked and to come'
begin;
update public.business_settings set customer_app_enabled = true, loyalty_enabled = false where business_id = t.a();
do $$
declare r jsonb; v uuid; i int;
begin
  perform t.as_service();
  for i in 1..7 loop
    insert into public.visits (business_id, contact_id, status, completed_at) values (t.a(), t.ada(), 'completed', now() - (i || ' days')::interval) returning id into v;
    insert into public.visit_items (business_id, visit_id, item_type, item_name, quantity, unit_price)
    values (t.a(), v, 'service', 'Braids ' || i, 1, 20000 + i), (t.a(), v, 'product', 'Secret product ' || i, 1, 3500);
  end loop;
  insert into public.visits (business_id, contact_id, status, cancelled_at) values (t.a(), t.ada(), 'cancelled', now());
  insert into public.visits (business_id, contact_id, status) values (t.a(), t.ada(), 'checked_in');
  -- Another customer's visit.
  insert into public.visits (business_id, contact_id, status, completed_at) values (t.a(), t.bo(), 'completed', now());

  r := public.customer_home(t.a(), t.ada());
  assert r #>> '{visits,total}' = '7', 'seven completed, not the cancelled or the open one: ' || (r #>> '{visits,total}');
  assert jsonb_array_length(r #> '{visits,recent}') = 5, 'the latest five';
  assert r #>> '{visits,recent,0,services,0}' = 'Braids 1' and r #>> '{visits,recent,4,services,0}' = 'Braids 5', 'newest first';
  assert jsonb_array_length(r #> '{visits,recent,0,services}') = 1, 'services only, no products';
  assert r::text !~* 'Secret product|price|unit_price|20001|3500', 'no money, no products';

  insert into public.appointments (business_id, contact_id, service_name, start_time, end_time, status) values
    (t.a(), t.ada(), 'Past one', now() - interval '2 days', now() - interval '2 days' + interval '1 hour', 'confirmed'),
    (t.a(), t.ada(), 'Cancelled one', now() + interval '3 days', now() + interval '3 days' + interval '1 hour', 'cancelled'),
    (t.a(), t.ada(), 'Next week', now() + interval '7 days', now() + interval '7 days' + interval '1 hour', 'pending'),
    (t.a(), t.ada(), 'Tomorrow', now() + interval '1 day', now() + interval '1 day' + interval '1 hour', 'confirmed'),
    (t.a(), t.bo(), 'Bo''s', now() + interval '2 days', now() + interval '2 days' + interval '1 hour', 'confirmed');
  r := public.customer_home(t.a(), t.ada());
  assert jsonb_array_length(r -> 'upcoming') = 2, 'only booked and to come: ' || (r -> 'upcoming')::text;
  assert r #>> '{upcoming,0,service}' = 'Tomorrow' and (r #>> '{upcoming,0,confirmed}')::boolean and not (r #>> '{upcoming,1,confirmed}')::boolean;
  assert r::text !~ 'Past one|Cancelled one|Bo''s';
end $$;
rollback;

\echo '== M4 the card: progress toward the reward, then the reward waiting; offers; the same as the team sees'
begin;
update public.business_settings set customer_app_enabled = true, loyalty_enabled = true, loyalty_every = 3, loyalty_discount_percent = 15, loyalty_valid_days = 60,
       loyalty_started_at = now() - interval '1 year', timezone = 'UTC' where business_id = t.a();
do $$
declare r jsonb; v uuid; i int; c record;
begin
  perform t.as_service();
  for i in 1..2 loop
    insert into public.visits (business_id, contact_id, status, completed_at) values (t.a(), t.ada(), 'completed', now() - (i || ' days')::interval);
  end loop;
  r := public.customer_home(t.a(), t.ada());
  assert r #>> '{loyalty,visits}' = '2' and r #> '{loyalty,reward}' = 'null'::jsonb, r::text;

  insert into public.visits (business_id, contact_id, status, completed_at) values (t.a(), t.ada(), 'completed', now());
  r := public.customer_home(t.a(), t.ada());
  assert r #>> '{loyalty,visits}' = '3' and r #> '{loyalty,reward}' = 'null'::jsonb, 'three visits counted; the reward is made at checkout: ' || r::text;
  -- The checkout made it: now it waits, and the visits count starts again after its use.
  insert into public.winback_offers (business_id, contact_id, code, discount_percent, service_or_category, valid_from, valid_until, status, kind)
  values (t.a(), t.ada(), 'LOY-1', 15, 'Any service', current_date, current_date + 60, 'issued', 'loyalty');
  r := public.customer_home(t.a(), t.ada());
  assert r #> '{loyalty,visits}' = 'null'::jsonb and r #>> '{loyalty,reward,discount_percent}' = '15' and r #>> '{loyalty,reward,code}' = 'LOY-1', 'a reward waits: ' || r::text;
  assert (r #>> '{loyalty,reward,valid_until}')::date = current_date + 60;

  -- Other offers: sent, valid now, not used.
  insert into public.winback_offers (business_id, contact_id, code, discount_percent, service_or_category, valid_from, valid_until, status, kind) values
    (t.a(), t.ada(), 'WB-OK', 20, 'Braids', current_date - 1, current_date + 10, 'issued', 'winback'),
    (t.a(), t.ada(), 'WB-OLD', 20, 'Braids', current_date - 20, current_date - 1, 'issued', 'winback'),
    (t.a(), t.ada(), 'WB-USED', 20, 'Braids', current_date - 2, current_date + 10, 'redeemed', 'winback'),
    (t.a(), t.ada(), 'WB-LATER', 20, 'Braids', current_date + 2, current_date + 10, 'issued', 'winback'),
    (t.a(), t.bo(), 'WB-BO', 20, 'Braids', current_date - 1, current_date + 10, 'issued', 'winback');
  r := public.customer_home(t.a(), t.ada());
  assert jsonb_array_length(r -> 'offers') = 1 and r #>> '{offers,0,code}' = 'WB-OK' and r #>> '{offers,0,for}' = 'Braids', 'only a sent, valid, unused offer of theirs, not the card''s reward: ' || (r -> 'offers')::text;

  -- What the team sees of the same card.
  select * into c from public.contact_loyalty(t.ada());
  assert c.reward_code = r #>> '{loyalty,reward,code}' and c.discount_percent = (r #>> '{loyalty,reward,discount_percent}')::int;
end $$;
rollback;

\echo '== M5 packages: with uses left, soonest to end first; not used up, cancelled or past'
begin;
update public.business_settings set customer_app_enabled = true, loyalty_enabled = false where business_id = t.a();
do $$
declare r jsonb; p1 uuid; p2 uuid; v uuid; cat uuid := gen_random_uuid();
begin
  perform t.as_service();
  insert into public.catalog_categories (id, business_id, name, kind) values (cat, t.a(), 'Package services', 'service');
  insert into public.customer_packages (business_id, contact_id, category_id, name, uses_total, price_paid, payment_method, expires_on) values (t.a(), t.ada(), cat, 'Braids x5', 5, 90000, 'cash', current_date + 60) returning id into p1;
  insert into public.customer_packages (business_id, contact_id, category_id, name, uses_total, price_paid, payment_method, expires_on) values (t.a(), t.ada(), cat, 'Nails x3', 3, 30000, 'cash', current_date + 10) returning id into p2;
  insert into public.customer_packages (business_id, contact_id, category_id, name, uses_total, price_paid, payment_method, expires_on) values (t.a(), t.ada(), cat, 'Old one', 3, 30000, 'cash', current_date - 1);
  insert into public.customer_packages (business_id, contact_id, category_id, name, uses_total, price_paid, payment_method, expires_on, cancelled_at) values (t.a(), t.ada(), cat, 'Cancelled one', 3, 30000, 'cash', current_date + 30, now());
  insert into public.customer_packages (business_id, contact_id, category_id, name, uses_total, price_paid, payment_method, expires_on) values (t.a(), t.bo(), cat, 'Bo''s', 3, 30000, 'cash', current_date + 30);
  r := public.customer_home(t.a(), t.ada());
  assert jsonb_array_length(r -> 'packages') = 2 and r #>> '{packages,0,name}' = 'Nails x3' and r #>> '{packages,1,name}' = 'Braids x5', (r -> 'packages')::text;
  assert r #>> '{packages,1,uses_left}' = '5' and r #>> '{packages,1,uses_total}' = '5';

  -- Two uses of the braids package, then all three of the nails package.
  insert into public.visits (business_id, contact_id, status, completed_at) values (t.a(), t.ada(), 'completed', now() - interval '1 day') returning id into v;
  insert into public.visit_items (business_id, visit_id, item_type, item_name, quantity, customer_package_id) values (t.a(), v, 'service', 'Braids', 2, p1), (t.a(), v, 'service', 'Nails', 3, p2);
  r := public.customer_home(t.a(), t.ada());
  assert jsonb_array_length(r -> 'packages') = 1 and r #>> '{packages,0,uses_left}' = '3', 'used up is gone, the other shows what is left: ' || (r -> 'packages')::text;
  assert r::text !~* 'price|90000|30000|paid|cash';
end $$;
rollback;

\echo 'customer home: all passed'
