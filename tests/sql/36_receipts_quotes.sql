\set ON_ERROR_STOP on
-- Receipt pages and quotes (migration 20261216130000). Run after 35_owes.sql (its helpers, and business O: owner 0c, staff 0b, manager 0a, UTC).
-- Every block runs in a transaction that is rolled back.
set timezone = 'UTC';

create or replace function t.rq_key(p_visit uuid, p_who text default '0b') returns uuid language plpgsql as $$
begin
  return (t.ow_ask(p_who, format('select to_jsonb(public.visit_receipt_link(%L))', p_visit)) #>> '{}')::uuid;
end $$;
create or replace function t.rq_receipt(p_key uuid) returns jsonb language plpgsql as $$
declare r jsonb;
begin
  set local role service_role;
  perform t.as_service();
  r := public.public_receipt(p_key);
  reset role;
  return r;
end $$;
create or replace function t.rq_quote(p_key uuid) returns jsonb language plpgsql as $$
declare r jsonb;
begin
  set local role service_role;
  perform t.as_service();
  r := public.public_quote(p_key);
  reset role;
  return r;
end $$;
create or replace function t.rq_save(p_contact uuid, p_items jsonb, p_until date default null, p_who text default '0b') returns text language sql as $$
  select t.ow_do(p_who, format('select public.save_quote(%L, %L, null, %L)', p_contact, p_items, p_until))
$$;
grant execute on all functions in schema t to public;

\echo '== R0 privileges: a visitor reads nothing; the pages are read by the app; the team makes and calls off'
do $$
begin
  assert (select relrowsecurity from pg_class where oid = 'public.receipt_links'::regclass) and (select relrowsecurity from pg_class where oid = 'public.quotes'::regclass);
  assert not has_table_privilege('authenticated', 'public.receipt_links', 'select')
     and not has_table_privilege('anon', 'public.receipt_links', 'select')
     and has_table_privilege('authenticated', 'public.quotes', 'select')
     and not has_table_privilege('authenticated', 'public.quotes', 'insert')
     and not has_table_privilege('authenticated', 'public.quotes', 'update')
     and not has_table_privilege('authenticated', 'public.quotes', 'delete')
     and not has_table_privilege('anon', 'public.quotes', 'select');
  assert has_function_privilege('service_role', 'public.public_receipt(uuid)', 'execute')
     and has_function_privilege('service_role', 'public.public_quote(uuid)', 'execute')
     and not has_function_privilege('authenticated', 'public.public_receipt(uuid)', 'execute')
     and not has_function_privilege('authenticated', 'public.public_quote(uuid)', 'execute')
     and not has_function_privilege('anon', 'public.public_receipt(uuid)', 'execute')
     and not has_function_privilege('anon', 'public.public_quote(uuid)', 'execute');
  assert has_function_privilege('authenticated', 'public.visit_receipt_link(uuid)', 'execute')
     and has_function_privilege('authenticated', 'public.save_quote(uuid, jsonb, text, date, uuid)', 'execute')
     and has_function_privilege('authenticated', 'public.cancel_quote(uuid)', 'execute')
     and has_function_privilege('authenticated', 'public.quote_sold(uuid, uuid)', 'execute')
     and not has_function_privilege('anon', 'public.visit_receipt_link(uuid)', 'execute')
     and not has_function_privilege('anon', 'public.save_quote(uuid, jsonb, text, date, uuid)', 'execute')
     and not has_function_privilege('anon', 'public.cancel_quote(uuid)', 'execute')
     and not has_function_privilege('anon', 'public.quote_sold(uuid, uuid)', 'execute');
end $$;

\echo '== R1 a receipt link is for a completed visit of the business, and is the same link every time'
begin;
do $$
declare ada uuid; bea uuid; v uuid; open_v uuid; theirs uuid; k uuid;
begin
  perform t.as_service();
  ada := t.newcomer('Ada Paid', '+237699500001', t.ow());
  bea := t.newcomer('Bea Elsewhere', '+237699500002', t.b());
  v := t.ow_visit(ada, 15000, 15000);
  open_v := t.ow_visit(ada, 15000, null, '0 seconds', 'checked_in');
  insert into public.visits (business_id, contact_id, status, completed_at) values (t.b(), bea, 'completed', now()) returning id into theirs;
  assert t.ow_do('0b', format('select public.visit_receipt_link(%L)', open_v)) = '23514:visit_not_completed';
  assert t.ow_do('0b', format('select public.visit_receipt_link(%L)', theirs)) = 'P0002:visit_gone';
  assert t.ow_do('0f', format('select public.visit_receipt_link(%L)', v)) like '42501:%';
  assert not exists (select 1 from public.receipt_links where business_id = t.ow());
  k := t.rq_key(v);
  assert k is not null;
  assert t.rq_key(v, '0c') = k, 'the same key for anybody in the team, however often';
  assert (select count(*) from public.receipt_links where visit_id = v) = 1;
end $$;
rollback;

\echo '== R2 what a receipt page says: the visit as it is now, with what is still to pay'
begin;
do $$
declare ada uuid; v uuid; k uuid; r jsonb;
begin
  perform t.as_service();
  ada := t.newcomer('Ada Paid', '+237699500001', t.ow());
  v := t.ow_visit(ada, 15000, 10000, interval '2 hours');
  update public.visits set subtotal_amount = 15000, discount_amount = 500 where id = v;
  k := t.rq_key(v);
  r := t.rq_receipt(k);
  assert r = jsonb_build_object(
    'valid', true, 'business_id', t.ow(), 'business_name', 'Shop O', 'language', 'en', 'time_zone', 'UTC',
    'number', upper(left(replace(k::text, '-', ''), 8)), 'customer', 'Ada Paid', 'completed_at', (select completed_at from public.visits where id = v),
    'items', '[{"name": "Braids", "quantity": 1, "unit_price": 15000, "package": false, "serial": null, "warranty_until": null}]'::jsonb,
    'subtotal', 15000, 'package_amount', 0, 'discount', 500, 'paid', 10000, 'method', 'cash', 'left_to_pay', 0), r::text;
  assert t.ow_set(v, 4500, '0c') = 'no error';
  assert (t.rq_receipt(k) ->> 'left_to_pay')::int = 4500, 'owing shows';
  assert t.ow_pay(ada, 1500) = 'no error';
  assert (t.rq_receipt(k) ->> 'left_to_pay')::int = 3000, 'and goes down as they pay';
  assert t.ow_pay(ada, 3000) = 'no error';
  assert (t.rq_receipt(k) ->> 'left_to_pay')::int = 0;
  assert t.rq_receipt(gen_random_uuid()) is null, 'a key nobody made';
  assert t.rq_receipt(null) is null;
  assert t.ow_ask('0c', format('select public.public_receipt(%L)', k)) ->> 'error' like '42501:%', 'not for a signed-in browser to call';
end $$;
rollback;

\echo '== R3 a receipt of a visit that is no longer completed says only that; one of a business being removed says nothing'
begin;
do $$
declare ada uuid; v uuid; k uuid;
begin
  perform t.as_service();
  ada := t.newcomer('Ada Paid', '+237699500001', t.ow());
  v := t.ow_visit(ada, 15000, 15000);
  k := t.rq_key(v);
  update public.visits set status = 'cancelled' where id = v;
  assert t.rq_receipt(k) = jsonb_build_object('valid', false, 'business_id', t.ow(), 'business_name', 'Shop O', 'language', 'en'), 'no customer, no items, no amounts';
  update public.visits set status = 'completed' where id = v;
  assert (t.rq_receipt(k) ->> 'valid')::boolean;
  update public.businesses set status = 'deleting' where id = t.ow();
  assert t.rq_receipt(k) is null;
end $$;
rollback;

\echo '== R4 making a quote: the lines are checked and the total is worked out here'
begin;
do $$
declare ada uuid; bea uuid; mine uuid; theirs uuid; cat uuid; their_cat uuid; q public.quotes; r jsonb; press uuid := gen_random_uuid(); ok jsonb := '[{"name": "Braids", "quantity": 1, "unit_price": 15000}]';
begin
  perform t.as_service();
  ada := t.newcomer('Ada Asks', '+237699500001', t.ow());
  bea := t.newcomer('Bea Elsewhere', '+237699500002', t.b());
  insert into public.catalog_categories (business_id, name, kind) values (t.ow(), 'Care', 'product') returning id into cat;
  insert into public.catalog_items (business_id, category_id, item_type, name, price_amount, price_display) values (t.ow(), cat, 'product', 'Oil', 4000, 'fixed') returning id into mine;
  insert into public.catalog_categories (business_id, name, kind) values (t.b(), 'Theirs', 'product') returning id into their_cat;
  insert into public.catalog_items (business_id, category_id, item_type, name, price_amount, price_display) values (t.b(), their_cat, 'product', 'Their oil', 4000, 'fixed') returning id into theirs;
  assert t.rq_save(bea, ok) = 'P0002:contact_gone';
  assert t.rq_save(ada, ok, null, '0f') like '42501:%';
  assert t.rq_save(ada, null) = '22023:bad_items';
  assert t.rq_save(ada, '[]') = '22023:bad_items';
  assert t.rq_save(ada, '{"name": "x"}') = '22023:bad_items';
  assert t.rq_save(ada, '["Braids"]') = '22023:bad_items';
  assert t.rq_save(ada, '[{"name": "   ", "quantity": 1, "unit_price": 1}]') = '22023:bad_items';
  assert t.rq_save(ada, jsonb_build_array(jsonb_build_object('name', repeat('x', 121), 'quantity', 1, 'unit_price', 1))) = '22023:bad_items';
  assert t.rq_save(ada, '[{"name": "Braids", "quantity": 0, "unit_price": 1}]') = '22023:bad_items';
  assert t.rq_save(ada, '[{"name": "Braids", "quantity": 101, "unit_price": 1}]') = '22023:bad_items';
  assert t.rq_save(ada, '[{"name": "Braids", "quantity": 1.5, "unit_price": 1}]') = '22023:bad_items';
  assert t.rq_save(ada, '[{"name": "Braids", "quantity": "2", "unit_price": 1}]') = '22023:bad_items';
  assert t.rq_save(ada, '[{"name": "Braids", "quantity": 1, "unit_price": -1}]') = '22023:bad_items';
  assert t.rq_save(ada, '[{"name": "Braids", "quantity": 1, "unit_price": 0.5}]') = '22023:bad_items';
  assert t.rq_save(ada, '[{"name": "Braids", "quantity": 1, "unit_price": 1000000001}]') = '22023:bad_items';
  assert t.rq_save(ada, '[{"name": "Braids", "quantity": 1}]') = '22023:bad_items';
  assert t.rq_save(ada, (select jsonb_agg(ok -> 0) from generate_series(1, 31))) = '22023:bad_items';
  assert t.rq_save(ada, ok, t.ow_today() - 1) = '22023:bad_until';
  assert t.rq_save(ada, ok, t.ow_today() + 367) = '22023:bad_until';
  assert not exists (select 1 from public.quotes where business_id = t.ow());

  r := t.ow_ask('0b', format('select to_jsonb(public.save_quote(%L, %L, ''  deposit first  '', null, %L))', ada,
    jsonb_build_array(
      jsonb_build_object('name', '  Braids ', 'quantity', 2, 'unit_price', 15000),
      jsonb_build_object('name', 'Oil', 'quantity', 3, 'unit_price', 4000, 'catalog_item_id', mine),
      jsonb_build_object('name', 'Not ours', 'quantity', 1, 'unit_price', 0, 'catalog_item_id', theirs),
      jsonb_build_object('name', 'Junk id', 'quantity', 1, 'unit_price', 500, 'catalog_item_id', 'nope', 'extra', 'dropped')), press));
  select * into q from public.quotes where business_id = t.ow();
  assert (r #>> '{}')::uuid = q.id, r::text;
  assert q.total = 42500 and q.note = 'deposit first' and q.contact_id = ada and q.created_by = t.u('0b') and q.valid_until = t.ow_today() + 14, 'the total, and two weeks when no day is said';
  assert q.items = jsonb_build_array(
    jsonb_build_object('name', 'Braids', 'quantity', 2, 'unit_price', 15000, 'catalog_item_id', null),
    jsonb_build_object('name', 'Oil', 'quantity', 3, 'unit_price', 4000, 'catalog_item_id', mine),
    jsonb_build_object('name', 'Not ours', 'quantity', 1, 'unit_price', 0, 'catalog_item_id', null),
    jsonb_build_object('name', 'Junk id', 'quantity', 1, 'unit_price', 500, 'catalog_item_id', null)), q.items::text;
  r := t.ow_ask('0b', format('select to_jsonb(public.save_quote(%L, %L, null, null, %L))', ada, ok, press));
  assert (r #>> '{}')::uuid = q.id and (select count(*) from public.quotes where business_id = t.ow()) = 1, 'the same press again makes nothing';
  assert t.rq_save(ada, ok, t.ow_today()) = 'no error', 'good for today only';
  assert t.rq_save(ada, ok, t.ow_today() + 366) = 'no error', 'good for a year';
end $$;
rollback;

\echo '== R5 calling a quote off, and a quote becoming a visit'
begin;
do $$
declare ada uuid; bo uuid; v uuid; w uuid; open_v uuid; bos uuid; q1 uuid; q2 uuid; r jsonb; ok jsonb := '[{"name": "Braids", "quantity": 1, "unit_price": 15000}]';
begin
  perform t.as_service();
  ada := t.newcomer('Ada Asks', '+237699500001', t.ow());
  bo := t.newcomer('Bo Other', '+237699500003', t.ow());
  v := t.ow_visit(ada, 15000, 15000);
  w := t.ow_visit(ada, 15000, 15000, interval '1 hour');
  open_v := t.ow_visit(ada, 15000, null, '0 seconds', 'checked_in');
  bos := t.ow_visit(bo, 15000, 15000);
  q1 := (t.ow_ask('0b', format('select to_jsonb(public.save_quote(%L, %L))', ada, ok)) #>> '{}')::uuid;
  q2 := (t.ow_ask('0b', format('select to_jsonb(public.save_quote(%L, %L))', ada, ok)) #>> '{}')::uuid;
  assert t.ow_do('0f', format('select public.cancel_quote(%L)', q1), t.b()) = 'P0002:quote_gone', 'another business''s quote';
  assert t.ow_do('0f', format('select public.cancel_quote(%L)', q1)) like '42501:%';
  assert t.ow_do('0b', format('select public.cancel_quote(%L)', gen_random_uuid())) = 'P0002:quote_gone';
  assert t.ow_do('0b', format('select public.quote_sold(%L, %L)', q1, bos)) = 'P0002:visit_gone', 'not another customer''s visit';
  assert t.ow_do('0b', format('select public.quote_sold(%L, %L)', q1, open_v)) = 'P0002:visit_gone', 'not a visit that is not finished';
  assert t.ow_do('0f', format('select public.quote_sold(%L, %L)', q1, v), t.b()) = 'P0002:quote_gone';
  r := t.ow_ask('0b', format('select to_jsonb(public.quote_sold(%L, %L))', q1, v));
  assert r = 'true'::jsonb and (select visit_id from public.quotes where id = q1) = v, r::text;
  r := t.ow_ask('0b', format('select to_jsonb(public.quote_sold(%L, %L))', q1, w));
  assert r = 'false'::jsonb and (select visit_id from public.quotes where id = q1) = v, 'the first visit stays';
  assert t.ow_do('0c', format('select public.cancel_quote(%L)', q1)) = '23514:quote_sold';
  assert t.ow_do('0b', format('select public.cancel_quote(%L)', q2)) = 'no error';
  assert (select cancelled_at is not null from public.quotes where id = q2);
  update public.quotes set cancelled_at = now() - interval '1 day' where id = q2;
  assert t.ow_do('0b', format('select public.cancel_quote(%L)', q2)) = 'no error', 'twice is fine';
  assert (select cancelled_at from public.quotes where id = q2) = now() - interval '1 day', 'and keeps when it was first called off';
  assert t.ow_do('0b', format('select public.quote_sold(%L, %L)', q2, w)) = 'P0002:quote_gone', 'a quote called off does not become a visit';
  -- a visit that is removed leaves its quote behind, without it
  delete from public.visits where id = v;
  assert (select (visit_id is null, business_id = t.ow()) from public.quotes where id = q1) = (true, true);
end $$;
rollback;

\echo '== R6 what a quote''s page says'
begin;
do $$
declare ada uuid; v uuid; q public.quotes; id1 uuid; r jsonb;
begin
  perform t.as_service();
  ada := t.newcomer('Ada Asks', '+237699500001', t.ow());
  id1 := (t.ow_ask('0b', format('select to_jsonb(public.save_quote(%L, %L, ''Bring your own hair'', %L))', ada,
    '[{"name": "Braids", "quantity": 1, "unit_price": 15000}, {"name": "Oil", "quantity": 2, "unit_price": 4000}]'::jsonb, t.ow_today() + 7)) #>> '{}')::uuid;
  select * into q from public.quotes where id = id1;
  r := t.rq_quote(q.key);
  assert r = jsonb_build_object(
    'state', 'open', 'business_id', t.ow(), 'business_name', 'Shop O', 'language', 'en', 'time_zone', 'UTC',
    'number', upper(left(replace(q.key::text, '-', ''), 8)), 'customer', 'Ada Asks', 'created_at', q.created_at, 'valid_until', t.ow_today() + 7,
    'items', '[{"name": "Braids", "quantity": 1, "unit_price": 15000}, {"name": "Oil", "quantity": 2, "unit_price": 4000}]'::jsonb,
    'total', 23000, 'note', 'Bring your own hair'), r::text;
  update public.quotes set valid_until = t.ow_today() where id = id1;
  assert t.rq_quote(q.key) ->> 'state' = 'open', 'its last day is still good';
  update public.quotes set valid_until = t.ow_today() - 1 where id = id1;
  assert t.rq_quote(q.key) ->> 'state' = 'expired';
  update public.quotes set cancelled_at = now() where id = id1;
  assert t.rq_quote(q.key) ->> 'state' = 'cancelled';
  v := t.ow_visit(ada, 23000, 23000);
  update public.quotes set cancelled_at = null, visit_id = v where id = id1;
  assert t.rq_quote(q.key) ->> 'state' = 'accepted';
  assert t.rq_quote(q.id) is null, 'the id is not the key';
  assert t.rq_quote(gen_random_uuid()) is null;
  assert t.ow_ask('0c', format('select public.public_quote(%L)', q.key)) ->> 'error' like '42501:%';
  update public.businesses set status = 'deleting' where id = t.ow();
  assert t.rq_quote(q.key) is null;
end $$;
rollback;

\echo '== R7 the team sees its own quotes only; a customer who is removed takes theirs'
begin;
do $$
declare ada uuid;
begin
  perform t.as_service();
  ada := t.newcomer('Ada Asks', '+237699500001', t.ow());
  assert t.rq_save(ada, '[{"name": "Braids", "quantity": 1, "unit_price": 15000}]') = 'no error';
  assert t.ow_ask('0b', 'select to_jsonb(count(*)) from public.quotes') = '1'::jsonb;
  assert t.ow_ask('0f', 'select to_jsonb(count(*)) from public.quotes', t.b()) = '0'::jsonb;
  delete from public.contacts where id = ada;
  assert not exists (select 1 from public.quotes where business_id = t.ow());
end $$;
rollback;

\echo 'receipts and quotes: all passed'
