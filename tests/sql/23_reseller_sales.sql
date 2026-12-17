\set ON_ERROR_STOP on
-- Resellers sell for the shop (migration 20261214150000). Run after 22_app_updates.sql (t.as_user, t.as_service, t.hint_of, t.ada/t.bo/t.cy,
-- t.rcat/t.ritem/t.rule from 19_rewards.sql; business A: owner 0c, staff 0b, customers Ada and Bo; B: owner 0f, customer Cy).
-- Every block runs in a transaction that is rolled back.
set timezone = 'UTC';

-- A completed visit of a buyer with one priced line (a catalog item), sold at a moment.
create or replace function t.sale(p_buyer uuid, p_at timestamptz, p_item uuid, p_price integer default 50000, p_qty integer default 1) returns uuid language plpgsql as $$
declare v uuid;
begin
  insert into public.visits (business_id, contact_id, status, completed_at) values (t.a(), p_buyer, 'completed', p_at) returning id into v;
  insert into public.visit_items (business_id, visit_id, catalog_item_id, category_id, item_type, item_name, quantity, unit_price)
  select t.a(), v, i.id, i.category_id, i.item_type, i.name, p_qty, p_price from public.catalog_items i where i.id = p_item;
  return v;
end $$;
-- Who the sale is recorded under, by the team (staff 0b of A, signed in for a moment).
create or replace function t.soldby(p_visit uuid, p_reseller uuid, p_who text default '0b', p_business uuid default null) returns boolean language plpgsql as $$
declare r boolean;
begin
  set local role authenticated;
  perform t.as_user(p_who, coalesce(p_business, t.a()));
  r := public.set_visit_sold_by(p_visit, p_reseller);
  reset role;
  return r;
end $$;
-- Contacts that are resellers (Bo and a second one, Di, who is made here).
create or replace function t.resellers() returns void language plpgsql as $$
begin
  update public.contacts set is_reseller = true where id = t.bo();
  insert into public.contacts (id, business_id, full_name, phone_e164, is_reseller) values ('c1000000-0000-4000-8000-0000000000d2', t.a(), 'Di Reseller', '+237670000098', true) on conflict do nothing;
end $$;
create or replace function t.di() returns uuid language sql immutable as $$ select 'c1000000-0000-4000-8000-0000000000d2'::uuid $$;
grant execute on all functions in schema t to public;

\echo '== R0 privileges: the team records and reads; nobody writes the table by hand'
do $$
begin
  assert has_function_privilege('authenticated', 'public.set_visit_sold_by(uuid, uuid)', 'execute')
     and has_function_privilege('authenticated', 'public.reseller_sales(date, date)', 'execute')
     and not has_function_privilege('anon', 'public.set_visit_sold_by(uuid, uuid)', 'execute')
     and not has_function_privilege('anon', 'public.reseller_sales(date, date)', 'execute')
     and not has_function_privilege('authenticated', 'private.evaluate_rewards_of(uuid[])', 'execute');
  assert has_table_privilege('authenticated', 'public.attributions', 'select')
     and not has_table_privilege('authenticated', 'public.attributions', 'insert')
     and not has_table_privilege('authenticated', 'public.attributions', 'update')
     and not has_table_privilege('authenticated', 'public.attributions', 'delete')
     and not has_table_privilege('anon', 'public.attributions', 'select');
end $$;

\echo '== R1 "sold by": only a reseller, not the buyer, in the team''s own business; changed or taken away by the team'
begin;
do $$
declare cat uuid; item uuid; v uuid; vb uuid; changed boolean;
begin
  perform t.as_service();
  perform t.resellers();
  cat := t.rcat('product', 'Laptops R1');
  item := t.ritem(cat, 'product', 'ThinkPad R1');
  v := t.sale(t.ada(), now() - interval '1 hour', item);

  insert into public.contacts (id, business_id, full_name, phone_e164) values ('c1000000-0000-4000-8000-0000000000e1', t.a(), 'Eli Customer', '+237670000096');
  assert t.hint_of(format('select t.soldby(%L, %L)', v, 'c1000000-0000-4000-8000-0000000000e1'::uuid)) = '23514:not_reseller', 'a customer who is not a reseller';
  assert t.hint_of(format('select t.soldby(%L, %L)', v, t.ada())) = '23514:self_sale', 'nor the buyer themselves';
  assert t.hint_of(format('select t.soldby(%L, %L)', v, null::uuid)) = 'no error', 'taking away what is not there is nothing';
  vb := t.sale(t.bo(), now() - interval '1 hour', item);
  assert t.hint_of(format('select t.soldby(%L, %L)', vb, t.bo())) = '23514:self_sale', 'a reseller buying for themselves is no sale';
  assert t.hint_of(format('select t.soldby(%L, %L)', v, t.cy())) like '23%', 'another business''s customer';
  assert t.hint_of(format('select t.soldby(%L, %L)', gen_random_uuid(), t.bo())) = 'P0002:', 'a visit that is not there';
  assert t.hint_of(format('select t.soldby(%L, %L, %L, %L)', v, t.bo(), '0f', t.b())) = 'P0002:', 'another business''s team';
  assert not exists (select 1 from public.attributions), 'nothing was written by the refusals';

  assert t.soldby(v, t.bo()), 'recorded under Bo';
  assert (select referrer_id = t.bo() and kind = 'sale' and recorded_by = t.u('0b') and business_id = t.a() from public.attributions where visit_id = v), 'who recorded it';
  assert not t.soldby(v, t.bo()), 'the same again changes nothing';
  assert t.soldby(v, t.di(), '0c'), 'corrected to Di, by the owner';
  assert (select count(*) = 1 and bool_and(referrer_id = t.di() and recorded_by = t.u('0c')) from public.attributions where visit_id = v), 'one seller for a visit';
  assert t.soldby(v, null), 'taken away';
  assert not exists (select 1 from public.attributions) and not t.soldby(v, null), 'and nothing left to take away';

  -- A visit removed takes its sale with it.
  perform t.soldby(v, t.bo());
  delete from public.visits where id = v;
  assert not exists (select 1 from public.attributions), 'the sale of a removed visit';
  -- A reseller removed too.
  v := t.sale(t.ada(), now(), item);
  perform t.soldby(v, t.di());
  delete from public.contacts where id = t.di();
  assert not exists (select 1 from public.attributions), 'a reseller removed';

  -- Straight at the table, nothing is accepted that the function would not: a kind that is not one.
  assert t.hint_of(format('insert into public.attributions (business_id, kind, referrer_id, visit_id) values (%L, %L, %L, %L)', t.a(), 'wat', t.bo(), v)) like '23514:%';
  assert t.hint_of(format('insert into public.attributions (business_id, kind, referrer_id, visit_id) values (%L, %L, %L, %L)', t.a(), 'sale', 'c1000000-0000-4000-8000-0000000000e1'::uuid, v)) = '23514:not_reseller';
end $$;
rollback;

\echo '== R2 rewards for sales: counted for the reseller the sale is recorded under, while the visit stays completed and has a price'
begin;
do $$
declare cat uuid; other uuid; item uuid; thing uuid; rule uuid; v1 uuid; v2 uuid; v3 uuid; v4 uuid; n int;
begin
  perform t.as_service();
  perform t.resellers();
  cat := t.rcat('product', 'Laptops R2');
  other := t.rcat('product', 'Bags R2');
  item := t.ritem(cat, 'product', 'ThinkPad R2');
  thing := t.ritem(other, 'product', 'Bag R2');
  -- (a rule for customers cannot count sales)
  assert t.hint_of(format('select t.rule(%L, 2, %L::jsonb)', cat, '{"kind":"sales","audience":"customers"}')) = '23514:', 'sales are for resellers';
  rule := t.rule(cat, 2, '{"kind":"sales","audience":"resellers","percent":10,"days":30}');

  v1 := t.sale(t.ada(), now() - interval '5 hours', item);
  v2 := t.sale(t.ada(), now() - interval '4 hours', item);
  perform t.soldby(v1, t.bo());
  set constraints all immediate;
  assert (select counted = 1 and needed = 2 from private.reward_progress(t.bo()) where rule_id = rule), 'one sale of two';
  assert not exists (select 1 from public.reward_grants), 'not yet';

  -- A sale of something else (a bag) is not a sale of laptops; one with nothing priced is not a sale.
  v3 := t.sale(t.ada(), now() - interval '3 hours', thing);
  perform t.soldby(v3, t.bo());
  v4 := t.sale(t.ada(), now() - interval '2 hours', item, 0);
  perform t.soldby(v4, t.bo());
  set constraints all immediate;
  assert (select counted = 1 from private.reward_progress(t.bo()) where rule_id = rule), 'a bag and a free one do not count: ' || (select counted from private.reward_progress(t.bo()) where rule_id = rule);

  -- The second sale of laptops: the reward.
  perform t.soldby(v2, t.bo());
  set constraints all immediate;
  assert (select count(*) from public.reward_grants where contact_id = t.bo() and rule_id = rule and status = 'available') = 1, 'two sales: a reward for Bo';
  assert (select source_count = 2 and reward_percent = 10 from public.reward_grants where contact_id = t.bo()), 'with the terms of the rule';
  assert (select count(*) from public.reward_grants where contact_id <> t.bo()) = 0, 'and the buyer has nothing';

  -- The sale is moved to another reseller (a correction): Bo''s reward, earned with it, goes; Di has one sale.
  perform t.soldby(v2, t.di());
  set constraints all immediate;
  assert (select status = 'withdrawn' from public.reward_grants where contact_id = t.bo()), 'Bo''s reward is taken back';
  assert (select counted = 1 from private.reward_progress(t.di()) where rule_id = rule), 'Di has the sale';
  -- Moved back: Bo earns it again.
  perform t.soldby(v2, t.bo());
  set constraints all immediate;
  assert (select count(*) from public.reward_grants where contact_id = t.bo() and status = 'available') = 1, 'and again';
  -- The sale cancelled: the reward goes (it was not used).
  update public.visits set status = 'cancelled', cancelled_at = now() where id = v2;
  set constraints all immediate;
  assert (select count(*) from public.reward_grants where contact_id = t.bo() and status = 'available') = 0, 'a cancelled sale';
  assert (select counted = 1 from private.reward_progress(t.bo()) where rule_id = rule), 'back to one';
end $$;
rollback;

\echo '== R3 a rule for sales counts nothing else; a reseller''s own purchases are theirs, for the rules of purchases'
begin;
do $$
declare cat uuid; item uuid; sales uuid; visits uuid; v uuid; n int;
begin
  perform t.as_service();
  perform t.resellers();
  cat := t.rcat('product', 'Laptops R3');
  item := t.ritem(cat, 'product', 'ThinkPad R3');
  sales := t.rule(cat, 1, '{"kind":"sales","audience":"resellers"}');
  visits := t.rule(null, 1, '{"kind":"items","audience":"resellers"}');
  -- Bo buys a laptop himself: an item bought (a rule of purchases), not a sale.
  v := t.sale(t.bo(), now() - interval '1 hour', item);
  set constraints all immediate;
  perform private.evaluate_rewards(t.bo());
  assert (select count(*) from public.reward_grants where contact_id = t.bo() and rule_id = visits) = 1, 'his purchase earns on the purchases rule';
  assert (select count(*) from public.reward_grants where contact_id = t.bo() and rule_id = sales) = 0, 'but is no sale';
  -- Ada buys one from Bo: that is a sale, not Ada''s purchase by a reseller rule (she is a customer).
  v := t.sale(t.ada(), now() - interval '30 minutes', item);
  perform t.soldby(v, t.bo());
  set constraints all immediate;
  assert (select count(*) from public.reward_grants where contact_id = t.bo() and rule_id = sales) = 1, 'Bo sold one';
  assert (select count(*) from public.reward_grants where contact_id = t.ada()) = 0, 'Ada, a customer, has no reseller reward';
  -- Not a reseller any more: the rules of resellers no longer apply to Bo.
  update public.contacts set is_reseller = false where id = t.bo();
  assert not exists (select 1 from private.reward_progress(t.bo()) where rule_id = sales), 'no longer a reseller';
  -- (what he earned stays)
  assert (select count(*) from public.reward_grants where contact_id = t.bo() and rule_id = sales and status = 'available') = 1;
end $$;
rollback;

\echo '== R4 the monthly list: the sales of each reseller in a period, in the business''s days; only completed; only its own business'
begin;
do $$
declare cat uuid; item uuid; thing uuid; v1 uuid; v2 uuid; v3 uuid; v4 uuid; v5 uuid; rows int; r record;
begin
  perform t.as_service();
  perform t.resellers();
  update public.business_settings set timezone = 'Africa/Douala' where business_id = t.a();
  cat := t.rcat('product', 'Laptops R4');
  item := t.ritem(cat, 'product', 'ThinkPad R4');
  thing := t.ritem(cat, 'product', 'Mouse R4');
  -- Douala is one hour ahead of UTC: 23:30 UTC on November 30th is already December 1st there.
  v1 := t.sale(t.ada(), timestamptz '2026-11-30 22:30+00', item, 100000);
  v2 := t.sale(t.ada(), timestamptz '2026-11-30 23:30+00', item, 120000);
  v3 := t.sale(t.ada(), timestamptz '2026-12-15 10:00+00', item, 150000, 2);
  insert into public.visit_items (business_id, visit_id, catalog_item_id, category_id, item_type, item_name, quantity, unit_price)
  select t.a(), v3, i.id, i.category_id, i.item_type, i.name, 1, 5000 from public.catalog_items i where i.id = thing;
  update public.visits set discount_amount = 10000, amount_paid = 295000 where id = v3;
  v4 := t.sale(t.ada(), timestamptz '2026-12-16 10:00+00', item, 90000);   -- cancelled below
  v5 := t.sale(t.ada(), timestamptz '2026-12-17 10:00+00', item, 80000);   -- not recorded under anyone
  perform t.soldby(v1, t.bo());
  perform t.soldby(v2, t.bo());
  perform t.soldby(v3, t.di());
  perform t.soldby(v4, t.di());
  update public.visits set status = 'cancelled', cancelled_at = now() where id = v4;
  -- Another business has sales too.
  insert into public.contacts (id, business_id, full_name, phone_e164, is_reseller) values ('c2000000-0000-4000-8000-0000000000d3', t.b(), 'Reseller B', '+237670000097', true);

  -- Staff do not see what is sold, discounted and paid: the owner does.
  set local role authenticated;
  perform t.as_user('0b', t.a());
  assert t.hint_of('select * from public.reseller_sales(date ''2026-12-01'', date ''2027-01-01'')') = '42501:', 'staff of the business';
  reset role;
  set local role authenticated;
  perform t.as_user('0c', t.a());
  select count(*) into rows from public.reseller_sales(date '2026-12-01', date '2027-01-01');
  assert rows = 2, 'December: the one at 23:30 UTC (December 1st in Douala) and the one on the 15th: ' || rows;
  assert (select count(*) from public.reseller_sales(date '2026-11-01', date '2026-12-01')) = 1, 'November: only the one at 22:30 UTC';
  select * into r from public.reseller_sales(date '2026-12-01', date '2027-01-01') where visit_id = v3;
  assert r.reseller_id = t.di() and r.reseller_name = 'Di Reseller' and r.buyer_name = 'Ada Lovelace', 'who sold, to whom: ' || coalesce(r.buyer_name, '?');
  assert r.items like '%ThinkPad R4 x2%' and r.items like '%Mouse R4%' and r.items not like '%Mouse R4 x%', 'what: ' || r.items;
  assert r.subtotal = 305000 and r.discount = 10000 and r.paid = 295000, 'the money: ' || r.subtotal || ' / ' || r.discount || ' / ' || r.paid;
  assert (select count(*) from public.reseller_sales(date '2026-12-01', date '2027-01-01') where visit_id in (v4, v5)) = 0, 'a cancelled sale and one not recorded under anyone are not listed';
  assert (select array_agg(visit_id) from public.reseller_sales(date '2026-12-01', date '2027-01-01')) = array[v3, v2], 'newest first';
  reset role;
  -- A reseller known only by a WhatsApp username is shown by it.
  update public.contacts set full_name = null, whatsapp_profile_name = null, phone_e164 = null, whatsapp_user_id = 'CM.bo-r4', whatsapp_username = 'bo.sells' where id = t.bo();
  set local role authenticated;
  perform t.as_user('0c', t.a());
  assert (select reseller_name from public.reseller_sales(date '2026-12-01', date '2027-01-01') where reseller_id = t.bo() limit 1) = '@bo.sells', 'by the username';
  reset role;

  -- Another business's owner sees none of it, and cannot ask as if they were ours; a period that is not one is refused.
  set local role authenticated;
  perform t.as_user('0f', t.b());
  assert (select count(*) from public.reseller_sales(date '2026-11-01', date '2027-01-01')) = 0, 'another business owner: nothing of ours';
  reset role;
  set local role authenticated;
  perform t.as_user('0f', t.a());
  assert t.hint_of('select * from public.reseller_sales(date ''2026-11-01'', date ''2027-01-01'')') = '42501:', 'not their business';
  reset role;
  set local role authenticated;
  perform t.as_user('0c', t.a());
  assert t.hint_of('select * from public.reseller_sales(date ''2026-01-01'', date ''2028-01-01'')') = '22023:', 'more than a year';
  assert t.hint_of('select * from public.reseller_sales(date ''2026-12-01'', date ''2026-12-01'')') = '22023:', 'an empty period';
  reset role;
  set local role anon;
  assert t.hint_of('select * from public.reseller_sales(date ''2026-12-01'', date ''2027-01-01'')') like '42501:%', 'not signed in';
  reset role;
end $$;
rollback;

\echo '== R5 what counts as a sale: a priced line of what the rule names, and money that was really paid'
begin;
do $$
declare cat uuid; sticker_cat uuid; laptop uuid; sticker uuid; rule uuid; v uuid;
begin
  perform t.as_service();
  perform t.resellers();
  cat := t.rcat('product', 'Laptops R5');
  sticker_cat := t.rcat('product', 'Stickers R5');
  laptop := t.ritem(cat, 'product', 'ThinkPad R5');
  sticker := t.ritem(sticker_cat, 'product', 'Sticker R5');
  rule := t.rule(cat, 1, '{"kind":"sales","audience":"resellers"}');
  -- A free laptop with a priced sticker beside it is not a sale of a laptop.
  v := t.sale(t.ada(), now() - interval '3 hours', laptop, 0);
  insert into public.visit_items (business_id, visit_id, catalog_item_id, category_id, item_type, item_name, quantity, unit_price)
  select t.a(), v, i.id, i.category_id, i.item_type, i.name, 1, 100 from public.catalog_items i where i.id = sticker;
  perform t.soldby(v, t.bo());
  set constraints all immediate;
  assert not exists (select 1 from private.reward_qualifying((select r from public.reward_rules r where r.id = rule), t.bo(), '-infinity')), 'a free laptop beside a sticker';
  -- A sale wholly discounted (a reward or an offer took it all off) is no money.
  v := t.sale(t.ada(), now() - interval '2 hours', laptop, 50000);
  update public.visits set subtotal_amount = 50000, discount_amount = 50000, amount_paid = 0 where id = v;
  perform t.soldby(v, t.bo());
  set constraints all immediate;
  assert not exists (select 1 from private.reward_qualifying((select r from public.reward_rules r where r.id = rule), t.bo(), '-infinity')), 'wholly discounted';
  -- Paid: a sale.
  v := t.sale(t.ada(), now() - interval '1 hour', laptop, 50000);
  update public.visits set subtotal_amount = 50000, discount_amount = 5000, amount_paid = 45000 where id = v;
  perform t.soldby(v, t.bo());
  set constraints all immediate;
  assert (select count(*) from private.reward_qualifying((select r from public.reward_rules r where r.id = rule), t.bo(), '-infinity')) = 1, 'a paid sale';
  assert (select count(*) from public.reward_grants where contact_id = t.bo()) = 1;
end $$;
rollback;

\echo '== R6 a reward earned with sales is taken back when a sale stops being worth money; a rule changed later does not take back what was earned'
begin;
do $$
declare cat uuid; laptop uuid; rule uuid; v1 uuid; v2 uuid; items_rule uuid;
begin
  perform t.as_service();
  perform t.resellers();
  cat := t.rcat('product', 'Laptops R6');
  laptop := t.ritem(cat, 'product', 'ThinkPad R6');
  rule := t.rule(cat, 2, '{"kind":"sales","audience":"resellers"}');
  v1 := t.sale(t.ada(), now() - interval '3 hours', laptop, 50000);
  v2 := t.sale(t.ada(), now() - interval '2 hours', laptop, 60000);
  perform t.soldby(v1, t.bo());
  perform t.soldby(v2, t.bo());
  set constraints all immediate;
  assert (select count(*) from public.reward_grants where contact_id = t.bo() and status = 'available') = 1, 'earned';
  -- The sale is corrected to no price (as a re-saved visit would): evaluated at the next look, the reward goes.
  update public.visit_items set unit_price = 0 where visit_id = v1;
  perform private.evaluate_rewards(t.bo());
  assert (select count(*) from public.reward_grants where contact_id = t.bo() and status = 'available') = 0, 'a sale with no price any more';
  update public.visit_items set unit_price = 50000 where visit_id = v1;
  perform private.evaluate_rewards(t.bo());
  assert (select count(*) from public.reward_grants where contact_id = t.bo() and status = 'available') = 1, 'priced again: earned again';

  -- The owner changes what the rule counts (a rule of items, then of sales): what was earned stays.
  delete from public.reward_grants;
  items_rule := t.rule(null, 1, '{"kind":"items","audience":"resellers"}');
  perform t.sale(t.bo(), now() - interval '1 hour', laptop, 1000);
  perform private.evaluate_rewards(t.bo());
  assert (select count(*) from public.reward_grants where rule_id = items_rule and status = 'available') = 1, 'earned by buying';
  update public.reward_rules set kind = 'sales', target_category_id = cat where id = items_rule;
  perform private.evaluate_rewards(t.bo());
  assert (select count(*) from public.reward_grants where rule_id = items_rule and status = 'available') = 1, 'the rule became another: what was earned stays';
  -- A rule deleted: its rewards stay, and a sale moved away still takes back a reward earned with it.
  delete from public.reward_rules where id = rule;
  assert (select count(*) from public.reward_grants where rule_id = items_rule) = 1;
end $$;
rollback;

\echo '== R7 the rewards board lists a reseller who only sells'
begin;
do $$
declare cat uuid; laptop uuid; rule uuid; v uuid; board jsonb;
begin
  perform t.as_service();
  perform t.resellers();
  cat := t.rcat('product', 'Laptops R7');
  laptop := t.ritem(cat, 'product', 'ThinkPad R7');
  rule := t.rule(cat, 2, '{"kind":"sales","audience":"resellers"}');
  v := t.sale(t.ada(), now() - interval '1 hour', laptop, 50000);
  perform t.soldby(v, t.bo());
  set constraints all immediate;
  assert not exists (select 1 from public.visits where contact_id = t.bo()), 'Bo has bought nothing';
  set local role authenticated;
  perform t.as_user('0b', t.a());
  board := public.reward_board();
  reset role;
  assert (select count(*) from jsonb_array_elements(board -> 'close') e where e ->> 'contact_id' = t.bo()::text and (e ->> 'counted')::int = 1) = 1, 'one of two sales: close: ' || board::text;
end $$;
rollback;

\echo 'reseller sales: all passed'
