\set ON_ERROR_STOP on
-- Reward rules (migration 20261214110000). Run after 18_customer_home.sql (t.as_user, t.as_service, t.hint_of; business A:
-- owner 0c, staff 0b, customers Ada …0001 and Bo …0002; B: owner 0f, customer Cy). Every block runs in a transaction
-- that is rolled back; the catalog it needs is made in each.
set timezone = 'UTC';

create or replace function t.rcat(p_kind text, p_name text) returns uuid language plpgsql as $$
declare v uuid := gen_random_uuid();
begin
  insert into public.catalog_categories (id, business_id, name, kind) values (v, t.a(), p_name, p_kind::public.catalog_kind);
  return v;
end $$;
create or replace function t.ritem(p_cat uuid, p_type text, p_name text, p_price integer default 10000) returns uuid language plpgsql as $$
declare v uuid := gen_random_uuid();
begin
  insert into public.catalog_items (id, business_id, category_id, item_type, name, duration_mins, price_amount, price_display, in_stock, stock_quantity, is_active)
  values (v, t.a(), p_cat, p_type::public.catalog_item_type, p_name, case when p_type = 'service' then 60 end, p_price, 'fixed', true, case when p_type = 'product' then 50 end, true);
  return v;
end $$;
-- A completed visit of a customer with one line (a category and an item of it).
create or replace function t.rvisit(p_contact uuid, p_at timestamptz, p_item uuid, p_qty integer default 1) returns uuid language plpgsql as $$
declare v uuid;
begin
  insert into public.visits (business_id, contact_id, status, completed_at) values (t.a(), p_contact, 'completed', p_at) returning id into v;
  insert into public.visit_items (business_id, visit_id, catalog_item_id, category_id, item_type, item_name, quantity)
  select t.a(), v, i.id, i.category_id, i.item_type, i.name, p_qty from public.catalog_items i where i.id = p_item;
  return v;
end $$;
create or replace function t.rule(p_cat uuid, p_needed integer, p_extra jsonb default '{}') returns uuid language plpgsql as $$
declare v uuid := gen_random_uuid();
begin
  insert into public.reward_rules (id, business_id, kind, target_category_id, needed, window_kind, window_months, calendar_period, reward_kind, reward_percent, reward_amount, reward_item_id, reward_text, audience, reward_valid_days, active, starts_on)
  values (v, t.a(), coalesce(p_extra ->> 'kind', 'visits'), p_cat, p_needed, coalesce(p_extra ->> 'window', 'none'), (p_extra ->> 'months')::int, p_extra ->> 'period',
          coalesce(p_extra ->> 'reward', 'percent'), case when coalesce(p_extra ->> 'reward', 'percent') = 'percent' then coalesce((p_extra ->> 'percent')::int, 15) end,
          (p_extra ->> 'amount')::int, (p_extra ->> 'item')::uuid, p_extra ->> 'text', coalesce(p_extra ->> 'audience', 'customers'), coalesce((p_extra ->> 'days')::int, 60), true, current_date);
  return v;
end $$;
grant execute on all functions in schema t to public;

\echo '== W0 privileges: the owner writes rules, everyone of the team reads; rewards are the database''s'
do $$
begin
  assert has_table_privilege('authenticated', 'public.reward_rules', 'insert') and has_table_privilege('authenticated', 'public.reward_rules', 'update');
  assert has_table_privilege('authenticated', 'public.reward_grants', 'select')
     and not has_table_privilege('authenticated', 'public.reward_grants', 'insert')
     and not has_table_privilege('authenticated', 'public.reward_grants', 'update')
     and not has_table_privilege('authenticated', 'public.reward_grants', 'delete')
     and not has_table_privilege('authenticated', 'public.reward_grant_sources', 'insert')
     and not has_table_privilege('anon', 'public.reward_rules', 'select');
  assert has_function_privilege('authenticated', 'public.reward_progress(uuid)', 'execute')
     and has_function_privilege('authenticated', 'public.reward_board()', 'execute')
     and has_function_privilege('authenticated', 'public.withdraw_reward_grant(uuid, text)', 'execute')
     and not has_function_privilege('anon', 'public.reward_board()', 'execute')
     and not has_function_privilege('authenticated', 'private.evaluate_rewards(uuid)', 'execute');
end $$;

\echo '== W1 who writes rules: only the owner of that business; the team reads them'
begin;
do $$
declare v uuid; n int;
begin
  perform t.as_service();
  v := t.rule(null, 3);
end $$;
set local role authenticated;
do $$
declare n int; v uuid;
begin
  perform t.as_user('0b', t.a());
  assert (select count(*) from public.reward_rules) = 1, 'staff read the rules';
  assert t.hint_of(format('insert into public.reward_rules (business_id, needed, reward_kind, reward_percent) values (%L, 2, %L, 10)', t.a(), 'percent')) like '42501:%', 'staff cannot add one';
  update public.reward_rules set needed = 9;
  get diagnostics n = row_count;
  assert n = 0, 'nor change one';
  perform t.as_user('0f', t.b());
  assert (select count(*) from public.reward_rules) = 0, 'another business sees none';
  perform t.as_user('0c', t.a());
  insert into public.reward_rules (business_id, needed, reward_kind, reward_percent) values (t.a(), 2, 'percent', 10) returning id into v;
  update public.reward_rules set needed = 4 where id = v;
  get diagnostics n = row_count;
  assert n = 1, 'the owner can';
  delete from public.reward_rules where id = v;
  perform t.as_user('0f', t.b());
  assert t.hint_of(format('insert into public.reward_rules (business_id, needed, reward_kind, reward_percent) values (%L, 2, %L, 10)', t.a(), 'percent')) like '42501:%', 'not for another business';
end $$;
rollback;

\echo '== W2 a rule must make sense: the checks'
begin;
do $$
declare cat uuid := t.rcat('service', 'Hair W2'); item uuid := t.ritem(cat, 'service', 'Braids W2');
begin
  perform t.as_service();
  assert t.hint_of(format('select t.rule(null, 0)')) like '23514:%', 'at least one';
  assert t.hint_of(format('select t.rule(null, 1001)')) like '23514:%', 'at most a thousand';
  assert t.hint_of(format('select t.rule(null, 3, %L)', '{"window":"from_first"}')) like '23514:%', 'a window of months needs its months';
  assert t.hint_of(format('select t.rule(null, 3, %L)', '{"window":"from_first","months":0}')) like '23514:%';
  assert t.hint_of(format('select t.rule(null, 3, %L)', '{"window":"from_first","months":37}')) like '23514:%';
  assert t.hint_of(format('select t.rule(null, 3, %L)', '{"window":"calendar"}')) like '23514:%', 'a calendar window needs its period';
  assert t.hint_of(format('select t.rule(null, 3, %L)', '{"window":"calendar","period":"week"}')) like '23514:%';
  assert t.hint_of(format('select t.rule(null, 3, %L)', '{"months":3}')) like '23514:%', 'months without that window';
  assert t.hint_of(format('select t.rule(null, 3, %L)', '{"percent":0}')) like '23514:%', 'a percent is 1 to 100';
  assert t.hint_of(format('select t.rule(null, 3, %L)', '{"percent":101}')) like '23514:%';
  assert t.hint_of(format('select t.rule(null, 3, %L)', '{"reward":"amount"}')) like '23514:%', 'an amount needs its amount';
  assert t.hint_of(format('select t.rule(null, 3, %L)', '{"reward":"free_item"}')) like '23514:%', 'a free item needs its item';
  assert t.hint_of(format('select t.rule(null, 3, %L)', '{"reward":"other","text":"  "}')) like '23514:%', 'something else needs words';
  assert t.hint_of(format('select t.rule(null, 3, %L)', '{"reward":"nothing"}')) like '23514:%';
  assert t.hint_of(format('select t.rule(null, 3, %L)', '{"days":0}')) like '23514:%', 'it must last a day at least';
  assert t.hint_of(format('select t.rule(null, 3, %L)', '{"audience":"everyone"}')) like '23514:%';
  assert t.hint_of(format('select t.rule(null, 3, %L)', '{"kind":"friends"}')) like '23514:%', 'no other kind yet';
  assert t.hint_of(format('insert into public.reward_rules (business_id, needed, reward_kind, reward_percent, target_category_id, target_item_id) values (%L, 2, %L, 10, %L, %L)', t.a(), 'percent', cat, item)) like '23514:%', 'a category or an item, not both';
  assert t.hint_of(format('insert into public.reward_rules (business_id, needed, reward_kind, reward_percent, reward_amount) values (%L, 2, %L, 10, 500)', t.a(), 'percent')) like '23514:%', 'a percent has no amount';
  -- Fine ones.
  perform t.rule(cat, 3, '{"window":"from_first","months":3}');
  perform t.rule(null, 5, '{"window":"calendar","period":"quarter","reward":"amount","amount":5000}');
  perform t.rule(cat, 2, format('{"reward":"free_item","item":"%s"}', item)::jsonb);
  perform t.rule(null, 2, '{"reward":"other","text":"A free coffee"}');
  -- A rule's category or item cannot be deleted from under it.
  assert t.hint_of(format('delete from public.catalog_categories where id = %L', cat)) like '23001:%' or t.hint_of(format('delete from public.catalog_categories where id = %L', cat)) like '23503:%', 'in use';
end $$;
rollback;

\echo '== W3 a rule counts from the day it is switched on, or its conditions last changed; its rewards or its words change nothing'
begin;
do $$
declare v uuid; d date;
begin
  perform t.as_service();
  update public.business_settings set timezone = 'Africa/Douala' where business_id = t.a();
  d := (now() at time zone 'Africa/Douala')::date;
  insert into public.reward_rules (business_id, needed, reward_kind, reward_percent) values (t.a(), 3, 'percent', 10) returning id into v;
  assert (select starts_on is null and not active from public.reward_rules where id = v), 'off: no start yet';
  update public.reward_rules set active = true where id = v;
  assert (select starts_on = d from public.reward_rules where id = v), 'switched on: today, in the business''s time zone';
  update public.reward_rules set starts_on = starts_on where id = v;
  -- Pretend it began a month ago.
  alter table public.reward_rules disable trigger reward_rule_starts;
  update public.reward_rules set starts_on = d - 30 where id = v;
  alter table public.reward_rules enable trigger reward_rule_starts;
  update public.reward_rules set reward_percent = 20, reward_valid_days = 90 where id = v;
  assert (select starts_on = d - 30 from public.reward_rules where id = v), 'a new reward changes nothing about what counted';
  update public.reward_rules set needed = 4 where id = v;
  assert (select starts_on = d from public.reward_rules where id = v), 'but what it counts does: from today';
  alter table public.reward_rules disable trigger reward_rule_starts;
  update public.reward_rules set starts_on = d - 30 where id = v;
  alter table public.reward_rules enable trigger reward_rule_starts;
  update public.reward_rules set active = false where id = v;
  update public.reward_rules set active = true where id = v;
  assert (select starts_on = d from public.reward_rules where id = v), 'off and on again: from today';
  insert into public.reward_rules (business_id, needed, reward_kind, reward_percent, active) values (t.a(), 2, 'percent', 10, true) returning id into v;
  assert (select starts_on = d from public.reward_rules where id = v), 'created on: from today';
end $$;
rollback;

\echo '== W4 visits of a category: counted, then the reward with the terms it was earned with; one at a time; only later visits count'
begin;
do $$
declare
  hair uuid := t.rcat('service', 'Hair W4'); braids uuid; nails uuid := t.rcat('service', 'Nails W4'); gel uuid;
  rule uuid; g public.reward_grants; v3 uuid; p record;
begin
  perform t.as_service();
  braids := t.ritem(hair, 'service', 'Braids W4'); gel := t.ritem(nails, 'service', 'Gel W4');
  alter table public.reward_rules disable trigger reward_rule_starts;
  rule := t.rule(hair, 3, '{"percent":15,"days":30}');
  update public.reward_rules set starts_on = current_date - 60 where id = rule;
  alter table public.reward_rules enable trigger reward_rule_starts;

  -- A visit from before the rule counts for nothing.
  perform t.rvisit(t.ada(), now() - interval '90 days', braids);
  perform t.rvisit(t.ada(), now() - interval '10 days', braids);
  perform t.rvisit(t.ada(), now() - interval '9 days', gel);
  perform private.evaluate_rewards(t.ada());
  select * into p from private.reward_progress(t.ada());
  assert p.state = 'counting' and p.counted = 1 and p.needed = 3, 'one hair visit since the start; the nails visit is another category: ' || p::text;
  assert not exists (select 1 from public.reward_grants);

  perform t.rvisit(t.ada(), now() - interval '5 days', braids);
  assert private.evaluate_rewards(t.ada()) = 0, 'two of three';
  v3 := t.rvisit(t.ada(), now() - interval '1 day', braids);
  assert private.evaluate_rewards(t.ada()) = 1, 'the third earns it';
  select * into g from public.reward_grants;
  assert g.contact_id = t.ada() and g.rule_id = rule and g.status = 'available' and g.reward_kind = 'percent' and g.reward_percent = 15, row_to_json(g)::text;
  assert g.valid_until = (now() at time zone 'UTC')::date + 30 and g.source_count = 3 and g.earned_by_visit = v3 and g.code ~ '^RW[0-9A-F]{6}$', row_to_json(g)::text;
  assert (select count(*) = 3 from public.reward_grant_sources where grant_id = g.id);
  select * into p from private.reward_progress(t.ada());
  assert p.state = 'waiting' and p.grant_id = g.id, 'it waits to be used';

  -- Again does nothing; visits while it waits do not count; the rule changing does not change what was earned.
  assert private.evaluate_rewards(t.ada()) = 0;
  perform t.rvisit(t.ada(), now() - interval '1 hour', braids);
  perform t.rvisit(t.ada(), now() - interval '30 minutes', braids);
  perform t.rvisit(t.ada(), now() - interval '10 minutes', braids);
  assert private.evaluate_rewards(t.ada()) = 0, 'one reward of a rule at a time';
  update public.reward_rules set reward_percent = 50, reward_valid_days = 365 where id = rule;
  assert (select reward_percent = 15 and valid_until = g.valid_until from public.reward_grants where id = g.id), 'terms are kept';
  -- Another customer is not affected.
  assert not exists (select 1 from public.reward_grants where contact_id = t.bo());
end $$;
rollback;

\echo '== W5 after it is used, or has run out, the next card begins (the visit it was used on does not count)'
begin;
do $$
declare
  hair uuid := t.rcat('service', 'Hair W5'); braids uuid; rule uuid; g public.reward_grants; vuse uuid; p record;
begin
  perform t.as_service();
  braids := t.ritem(hair, 'service', 'Braids W5');
  alter table public.reward_rules disable trigger reward_rule_starts;
  rule := t.rule(hair, 2, '{"percent":10}');
  update public.reward_rules set starts_on = current_date - 90 where id = rule;
  alter table public.reward_rules enable trigger reward_rule_starts;

  perform t.rvisit(t.ada(), now() - interval '20 days', braids);
  perform t.rvisit(t.ada(), now() - interval '19 days', braids);
  perform private.evaluate_rewards(t.ada());
  select * into g from public.reward_grants where contact_id = t.ada();
  assert g.status = 'available';

  -- Used on a visit: it counts for nothing toward the next card; two later ones earn the next.
  vuse := t.rvisit(t.ada(), now() - interval '10 days', braids);
  update public.reward_grants set status = 'used', used_at = now() - interval '10 days', used_visit_id = vuse where id = g.id;
  perform private.evaluate_rewards(t.ada());
  select * into p from private.reward_progress(t.ada());
  assert p.state = 'idle' and p.counted = 0, 'the visit it was used on does not count: ' || p::text;
  perform t.rvisit(t.ada(), now() - interval '8 days', braids);
  perform private.evaluate_rewards(t.ada());
  select * into p from private.reward_progress(t.ada());
  assert p.state = 'counting' and p.counted = 1;
  perform t.rvisit(t.ada(), now() - interval '7 days', braids);
  assert private.evaluate_rewards(t.ada()) = 1, 'the next one';
  assert (select count(*) = 2 and count(*) filter (where status = 'available') = 1 from public.reward_grants where contact_id = t.ada());

  -- A reward that was never used runs out at the end of its last day; counting resumes after that.
  update public.reward_grants set valid_until = current_date - 2 where contact_id = t.ada() and status = 'available';
  select * into p from private.reward_progress(t.ada());
  assert p.state = 'idle' and p.counted = 0, 'ran out: a new card begins after it: ' || p::text;
  perform t.rvisit(t.ada(), now() - interval '1 day', braids);
  perform t.rvisit(t.ada(), now() - interval '1 hour', braids);
  assert private.evaluate_rewards(t.ada()) = 1, 'and two visits after it ran out earn the next';
end $$;
rollback;

\echo '== W6 within a time of the first visit: a card that is not finished in time starts again at the next visit'
begin;
do $$
declare
  hair uuid := t.rcat('service', 'Hair W6b'); braids uuid; rule uuid; g public.reward_grants; a uuid; b uuid; c uuid; d uuid; e uuid; p record;
begin
  perform t.as_service();
  braids := t.ritem(hair, 'service', 'Braids W6b');
  alter table public.reward_rules disable trigger reward_rule_starts;
  rule := t.rule(hair, 3, '{"window":"from_first","months":3}');
  update public.reward_rules set starts_on = current_date - 400 where id = rule;
  alter table public.reward_rules enable trigger reward_rule_starts;

  a := t.rvisit(t.ada(), now() - interval '8 months', braids);            -- card 1 begins; ends 5 months ago
  b := t.rvisit(t.ada(), now() - interval '7 months', braids);
  c := t.rvisit(t.ada(), now() - interval '4 months', braids);            -- card 2 begins; ends 1 month ago
  d := t.rvisit(t.ada(), now() - interval '3 months', braids);
  assert private.evaluate_rewards(t.ada()) = 0, 'two of card 2';
  e := t.rvisit(t.ada(), now() - interval '10 days', braids);             -- too late for card 2: card 3 begins
  assert private.evaluate_rewards(t.ada()) = 0, 'a third visit, but not within 3 months of the first of its card';
  select * into p from private.reward_progress(t.ada());
  assert p.state = 'counting' and p.counted = 1, 'card 3 has this one: ' || p::text;
  perform t.rvisit(t.ada(), now() - interval '5 days', braids);
  assert private.evaluate_rewards(t.ada()) = 0;
  perform t.rvisit(t.ada(), now() - interval '1 day', braids);
  assert private.evaluate_rewards(t.ada()) = 1, 'three within 3 months of card 3''s first';
  select * into g from public.reward_grants;
  assert g.source_count = 3 and not exists (select 1 from public.reward_grant_sources where grant_id = g.id and visit_id in (a, b, c, d)), 'earned with the last three only';
  assert exists (select 1 from public.reward_grant_sources where grant_id = g.id and visit_id = e);
end $$;
rollback;

\echo '== W7 within a calendar month, quarter or year (in the business''s time zone)'
begin;
do $$
declare
  hair uuid := t.rcat('service', 'Hair W7'); braids uuid; rule uuid;
begin
  perform t.as_service();
  update public.business_settings set timezone = 'Africa/Douala' where business_id = t.a();
  braids := t.ritem(hair, 'service', 'Braids W7');
  alter table public.reward_rules disable trigger reward_rule_starts;
  rule := t.rule(hair, 2, '{"window":"calendar","period":"month"}');
  update public.reward_rules set starts_on = '2026-01-01' where id = rule;
  alter table public.reward_rules enable trigger reward_rule_starts;

  -- 23:30 UTC on 31 October is 00:30 on 1 November in Douala: the same month as 15 November.
  perform t.rvisit(t.ada(), '2026-10-31 23:30:00+00', braids);
  perform t.rvisit(t.ada(), '2026-11-15 10:00:00+00', braids);
  assert private.evaluate_rewards(t.ada()) = 1, 'two in the same local month';
  -- 10:00 UTC on 31 October is still October: another month than 15 November.
  perform t.rvisit(t.bo(), '2026-10-31 10:00:00+00', braids);
  perform t.rvisit(t.bo(), '2026-11-15 10:00:00+00', braids);
  assert private.evaluate_rewards(t.bo()) = 0, 'two in different months';
  perform t.rvisit(t.bo(), '2026-11-20 10:00:00+00', braids);
  assert private.evaluate_rewards(t.bo()) = 1, 'and a second in November';
end $$;
rollback;

begin;
do $$
declare
  hair uuid := t.rcat('service', 'Hair W7q'); braids uuid; rule uuid;
begin
  perform t.as_service();
  update public.business_settings set timezone = 'Africa/Douala' where business_id = t.a();
  braids := t.ritem(hair, 'service', 'Braids W7q');
  alter table public.reward_rules disable trigger reward_rule_starts;
  rule := t.rule(hair, 2, '{"window":"calendar","period":"quarter"}');
  update public.reward_rules set starts_on = '2026-01-01' where id = rule;
  alter table public.reward_rules enable trigger reward_rule_starts;
  -- 30 September at 10:00 is the third quarter; at 23:30 UTC it is already 1 October in Douala: the fourth.
  perform t.rvisit(t.ada(), '2026-09-30 10:00:00+00', braids);
  perform t.rvisit(t.ada(), '2026-09-30 23:30:00+00', braids);
  assert private.evaluate_rewards(t.ada()) = 0, 'two visits, in two quarters';
  perform t.rvisit(t.ada(), '2026-10-15 10:00:00+00', braids);
  assert private.evaluate_rewards(t.ada()) = 1, 'the second of the fourth quarter';
end $$;
rollback;

begin;
do $$
declare
  hair uuid := t.rcat('service', 'Hair W7y'); braids uuid; rule uuid;
begin
  perform t.as_service();
  update public.business_settings set timezone = 'Africa/Douala' where business_id = t.a();
  braids := t.ritem(hair, 'service', 'Braids W7y');
  alter table public.reward_rules disable trigger reward_rule_starts;
  rule := t.rule(hair, 3, '{"window":"calendar","period":"year"}');
  update public.reward_rules set starts_on = '2025-01-01' where id = rule;
  alter table public.reward_rules enable trigger reward_rule_starts;
  -- Three visits in 2026 (local), one of them at 23:30 UTC on 31 December 2025.
  perform t.rvisit(t.ada(), '2025-12-31 23:30:00+00', braids);
  perform t.rvisit(t.ada(), '2026-06-01 10:00:00+00', braids);
  assert private.evaluate_rewards(t.ada()) = 0;
  perform t.rvisit(t.ada(), '2026-12-15 10:00:00+00', braids);
  assert private.evaluate_rewards(t.ada()) = 1, 'three in the year 2026';
  -- The same with the first at 10:00 UTC on 31 December 2025: that one is 2025.
  perform t.rvisit(t.bo(), '2025-12-31 10:00:00+00', braids);
  perform t.rvisit(t.bo(), '2026-06-01 10:00:00+00', braids);
  perform t.rvisit(t.bo(), '2026-12-15 10:00:00+00', braids);
  assert private.evaluate_rewards(t.bo()) = 0, 'only two of them in one year';
end $$;
rollback;

\echo '== W8 items bought, counted by quantity, of one category; what is over is not carried'
begin;
do $$
declare
  laptops uuid := t.rcat('product', 'Laptops W8'); acc uuid := t.rcat('product', 'Accessories W8'); lap uuid; mouse uuid;
  rule uuid; g public.reward_grants; v1 uuid; v2 uuid; v3 uuid; v4 uuid;
begin
  perform t.as_service();
  lap := t.ritem(laptops, 'product', 'EliteBook W8', 180000); mouse := t.ritem(acc, 'product', 'Mouse W8', 3000);
  alter table public.reward_rules disable trigger reward_rule_starts;
  rule := t.rule(laptops, 5, '{"kind":"items","reward":"other","text":"A free laptop bag"}');
  update public.reward_rules set starts_on = current_date - 60 where id = rule;
  alter table public.reward_rules enable trigger reward_rule_starts;

  v1 := t.rvisit(t.ada(), now() - interval '9 days', lap, 3);
  v2 := t.rvisit(t.ada(), now() - interval '8 days', lap, 1);
  v3 := t.rvisit(t.ada(), now() - interval '7 days', mouse, 20);
  assert private.evaluate_rewards(t.ada()) = 0, '4 laptops of 5; the mice do not count';
  assert (select counted = 4 from private.reward_progress(t.ada()));
  v4 := t.rvisit(t.ada(), now() - interval '6 days', lap, 4);
  assert private.evaluate_rewards(t.ada()) = 1, 'the fifth and more';
  select * into g from public.reward_grants;
  assert g.reward_kind = 'other' and g.reward_text = 'A free laptop bag' and g.source_count = 3, row_to_json(g)::text;
  assert not exists (select 1 from public.reward_grant_sources where grant_id = g.id and visit_id = v3), 'the mice are not a source';

  -- An item of the category, rather than the whole category.
  update public.reward_rules set active = false where id = rule;
  delete from public.reward_grants;
  alter table public.reward_rules disable trigger reward_rule_starts;
  rule := gen_random_uuid();
  insert into public.reward_rules (id, business_id, kind, target_item_id, needed, reward_kind, reward_percent, active, starts_on) values (rule, t.a(), 'items', mouse, 20, 'percent', 5, true, current_date);
  update public.reward_rules set starts_on = current_date - 60 where id = rule;
  alter table public.reward_rules enable trigger reward_rule_starts;
  assert private.evaluate_rewards(t.ada()) = 1, 'twenty mice: counted by item';
end $$;
rollback;

\echo '== W9 resellers have rules of their own; customers'' rules do not apply to them'
begin;
do $$
declare
  laptops uuid := t.rcat('product', 'Laptops W9'); lap uuid; r_cust uuid; r_resell uuid;
begin
  perform t.as_service();
  lap := t.ritem(laptops, 'product', 'EliteBook W9', 180000);
  alter table public.reward_rules disable trigger reward_rule_starts;
  r_cust := t.rule(laptops, 2, '{"kind":"items","audience":"customers","percent":5}');
  r_resell := t.rule(laptops, 4, '{"kind":"items","audience":"resellers","percent":10}');
  update public.reward_rules set starts_on = current_date - 30 where id in (r_cust, r_resell);
  alter table public.reward_rules enable trigger reward_rule_starts;
  update public.contacts set is_reseller = true where id = t.bo();

  perform t.rvisit(t.ada(), now() - interval '5 days', lap, 4);
  perform t.rvisit(t.bo(), now() - interval '5 days', lap, 4);
  assert private.evaluate_rewards(t.ada()) = 1 and private.evaluate_rewards(t.bo()) = 1;
  assert (select rule_id = r_cust from public.reward_grants where contact_id = t.ada()), 'a customer earns the customers'' reward';
  assert (select rule_id = r_resell and reward_percent = 10 from public.reward_grants where contact_id = t.bo()), 'a reseller the resellers''';
  assert (select count(*) = 1 from private.reward_progress(t.bo())), 'and sees only their own rule';
end $$;
rollback;

\echo '== W10 a visit cancelled or removed afterwards withdraws the reward it earned, unless it was used'
begin;
do $$
declare
  hair uuid := t.rcat('service', 'Hair W10'); braids uuid; rule uuid; v1 uuid; v2 uuid; v3 uuid; g uuid;
begin
  perform t.as_service();
  braids := t.ritem(hair, 'service', 'Braids W10');
  alter table public.reward_rules disable trigger reward_rule_starts;
  rule := t.rule(hair, 3, '{"percent":10}');
  update public.reward_rules set starts_on = current_date - 30 where id = rule;
  alter table public.reward_rules enable trigger reward_rule_starts;

  v1 := t.rvisit(t.ada(), now() - interval '5 days', braids);
  v2 := t.rvisit(t.ada(), now() - interval '4 days', braids);
  v3 := t.rvisit(t.ada(), now() - interval '3 days', braids);
  perform private.evaluate_rewards(t.ada());
  select id into g from public.reward_grants;

  update public.visits set status = 'cancelled', cancelled_at = now() where id = v2;
  perform private.evaluate_rewards(t.ada());
  assert (select status = 'withdrawn' and withdrawn_reason like 'A visit%' from public.reward_grants where id = g), 'a cancelled visit takes it back';
  assert (select count(*) = 2 from private.reward_qualifying((select r from public.reward_rules r where id = rule), t.ada(), '-infinity'));
  assert (select counted = 2 and state = 'counting' from private.reward_progress(t.ada())), 'and the others count again';
  perform t.rvisit(t.ada(), now() - interval '1 day', braids);
  assert private.evaluate_rewards(t.ada()) = 1, 'a new one earns it again with the visits that count';
  assert (select count(*) = 2 and count(*) filter (where status = 'withdrawn') = 1 from public.reward_grants);

  -- A used reward stays, whatever happens to its visits.
  update public.reward_grants set status = 'used', used_at = now() where status = 'available';
  update public.visits set status = 'cancelled', cancelled_at = now() where id = v1;
  perform private.evaluate_rewards(t.ada());
  assert (select count(*) = 1 from public.reward_grants where status = 'used');

  -- A visit removed altogether does the same to an unused one.
  delete from public.reward_grants;
  v1 := t.rvisit(t.bo(), now() - interval '5 days', braids);
  v2 := t.rvisit(t.bo(), now() - interval '4 days', braids);
  v3 := t.rvisit(t.bo(), now() - interval '3 days', braids);
  perform private.evaluate_rewards(t.bo());
  assert exists (select 1 from public.reward_grants where contact_id = t.bo() and status = 'available');
  delete from public.visits where id = v1;
  perform private.evaluate_rewards(t.bo());
  assert not exists (select 1 from public.reward_grants where contact_id = t.bo() and status = 'available'), 'a visit that is gone';
end $$;
rollback;

\echo '== W11 it happens by itself at the end of the transaction that saves the visit (and not for a rule that is off, a business that is not active)'
begin;
do $$
declare
  hair uuid := t.rcat('service', 'Hair W11'); braids uuid; rule uuid;
begin
  perform t.as_service();
  braids := t.ritem(hair, 'service', 'Braids W11');
  alter table public.reward_rules disable trigger reward_rule_starts;
  rule := t.rule(hair, 2, '{"percent":10}');
  update public.reward_rules set starts_on = current_date - 30 where id = rule;
  alter table public.reward_rules enable trigger reward_rule_starts;
  perform t.rvisit(t.ada(), now() - interval '2 days', braids);
  perform t.rvisit(t.ada(), now() - interval '1 day', braids);
end $$;
set constraints all immediate;
do $$
begin
  assert (select count(*) = 1 from public.reward_grants where contact_id = t.ada()), 'earned when the visits were saved, without being asked';
end $$;
rollback;

begin;
do $$
declare
  hair uuid := t.rcat('service', 'Hair W11b'); braids uuid; rule uuid;
begin
  perform t.as_service();
  braids := t.ritem(hair, 'service', 'Braids W11b');
  alter table public.reward_rules disable trigger reward_rule_starts;
  rule := t.rule(hair, 1, '{"percent":10}');
  update public.reward_rules set starts_on = current_date - 30, active = false where id = rule;
  alter table public.reward_rules enable trigger reward_rule_starts;
  perform t.rvisit(t.ada(), now() - interval '1 day', braids);
  assert private.evaluate_rewards(t.ada()) = 0, 'a rule that is off earns nothing';
  alter table public.reward_rules disable trigger reward_rule_starts;
  update public.reward_rules set starts_on = current_date - 30, active = true where id = rule;
  alter table public.reward_rules enable trigger reward_rule_starts;
  update public.businesses set status = 'suspended' where id = t.a();
  assert private.evaluate_rewards(t.ada()) = 0, 'a business that is not active gives nothing';
  update public.businesses set status = 'active' where id = t.a();
  assert private.evaluate_rewards(t.ada()) = 1, 'and the same rule gives when it is';
end $$;
rollback;

\echo '== W12 the team sees where customers stand and what was earned; withdraws an unused reward; nobody else''s'
begin;
do $$
declare
  hair uuid := t.rcat('service', 'Hair W12'); braids uuid; rule uuid;
begin
  perform t.as_service();
  braids := t.ritem(hair, 'service', 'Braids W12');
  alter table public.reward_rules disable trigger reward_rule_starts;
  rule := t.rule(hair, 4, '{"percent":10}');
  update public.reward_rules set starts_on = current_date - 30 where id = rule;
  alter table public.reward_rules enable trigger reward_rule_starts;
  perform t.rvisit(t.ada(), now() - interval '3 days', braids);
  perform t.rvisit(t.ada(), now() - interval '2 days', braids);
  perform t.rvisit(t.ada(), now() - interval '1 days', braids);
  perform t.rvisit(t.bo(), now() - interval '2 days', braids);
  perform t.rvisit(t.bo(), now() - interval '1 day', braids);
  perform private.evaluate_rewards(t.ada());
  perform private.evaluate_rewards(t.bo());
  perform t.rvisit(t.ada(), now() - interval '1 hour', braids);
  perform private.evaluate_rewards(t.ada());
end $$;
set local role authenticated;
do $$
declare b jsonb; g uuid;
begin
  perform t.as_user('0b', t.a());
  b := public.reward_board();
  assert jsonb_array_length(b -> 'close') = 1 and b #>> '{close,0,name}' = 'Bo' and b #>> '{close,0,counted}' = '2' and b #>> '{close,0,needed}' = '4', b::text;
  assert jsonb_array_length(b -> 'earned') = 1 and b #>> '{earned,0,name}' = 'Ada Lovelace' and b #>> '{earned,0,status}' = 'available', b::text;
  assert (select state = 'counting' and counted = 2 from public.reward_progress(t.bo()));
  assert (select state = 'waiting' from public.reward_progress(t.ada()));

  g := (b #>> '{earned,0,id}')::uuid;
  perform t.as_user('0f', t.b());
  assert t.hint_of(format('select public.withdraw_reward_grant(%L)', g)) like 'P0002:%', 'not another business''s';
  assert t.hint_of(format('select public.reward_progress(%L)', t.ada())) is not null and (select count(*) = 0 from public.reward_grants), 'and they see none';
  assert t.hint_of(format('select * from public.reward_progress(%L)', t.ada())) like '42501:%';
  perform t.as_user('0b', t.a());
  perform public.withdraw_reward_grant(g, '  Given by mistake  ');
  assert (select status = 'withdrawn' and withdrawn_reason = 'Given by mistake' from public.reward_grants where id = g);
  assert t.hint_of(format('select public.withdraw_reward_grant(%L)', g)) = '23514:not_available', 'only once';
end $$;
rollback;

\echo '== W13 what a customer sees: where they stand and what waits; nothing for another business''s customer'
begin;
do $$
declare
  hair uuid := t.rcat('service', 'Hair W13'); nails uuid; braids uuid; rule uuid; r jsonb;
begin
  perform t.as_service();
  braids := t.ritem(hair, 'service', 'Braids W13'); nails := t.ritem(t.rcat('service', 'Nails W13'), 'service', 'Gel nails W13');
  update public.business_settings set customer_app_enabled = true where business_id = t.a();
  alter table public.reward_rules disable trigger reward_rule_starts;
  rule := t.rule(hair, 3, format('{"window":"from_first","months":3,"reward":"free_item","item":"%s"}', nails)::jsonb);
  update public.reward_rules set starts_on = current_date - 30 where id = rule;
  alter table public.reward_rules enable trigger reward_rule_starts;
  perform t.rvisit(t.ada(), now() - interval '3 days', braids);
  perform t.rvisit(t.ada(), now() - interval '2 days', braids);
  perform private.evaluate_rewards(t.ada());

  r := public.customer_rewards(t.a(), t.ada());
  assert jsonb_array_length(r -> 'cards') = 1 and jsonb_array_length(r -> 'available') = 0, r::text;
  assert r #>> '{cards,0,state}' = 'counting' and r #>> '{cards,0,counted}' = '2' and r #>> '{cards,0,needed}' = '3' and r #>> '{cards,0,target}' = 'Hair W13'
     and r #>> '{cards,0,window_kind}' = 'from_first' and r #>> '{cards,0,window_months}' = '3'
     and r #>> '{cards,0,reward,kind}' = 'free_item' and r #>> '{cards,0,reward,item}' = 'Gel nails W13', r::text;
  perform t.rvisit(t.ada(), now() - interval '1 day', braids);
  perform private.evaluate_rewards(t.ada());
  r := public.customer_rewards(t.a(), t.ada());
  assert r #>> '{cards,0,state}' = 'waiting' and jsonb_array_length(r -> 'available') = 1 and r #>> '{available,0,code}' ~ '^RW' and r #>> '{available,0,reward,item}' = 'Gel nails W13', r::text;
  assert r::text !~* 'price|paid|amount_paid|unit_price', 'no money of theirs';

  -- Terms are the earned ones: the rule changes, the reward waiting does not.
  update public.reward_rules set reward_kind = 'other', reward_item_id = null, reward_text = 'A coffee' where id = rule;
  assert public.customer_rewards(t.a(), t.ada()) #>> '{available,0,reward,item}' = 'Gel nails W13';

  assert public.customer_rewards(t.b(), t.ada()) is null, 'not B''s customer';
  assert public.customer_rewards(t.a(), t.cy()) is null, 'not A''s customer';
  update public.business_settings set customer_app_enabled = false where business_id = t.a();
  assert public.customer_rewards(t.a(), t.ada()) is null, 'sign-in off';
  assert has_function_privilege('service_role', 'public.customer_rewards(uuid, uuid)', 'execute') and not has_function_privilege('authenticated', 'public.customer_rewards(uuid, uuid)', 'execute');
end $$;
rollback;

\echo '== W14 after the review: resellers can be marked; no time limit is no date; taken back stays taken back; a removed visit; an old reward'
begin;
do $$
declare
  hair uuid := t.rcat('service', 'Hair W14a'); braids uuid; rule uuid;
begin
  perform t.as_service();
  braids := t.ritem(hair, 'service', 'Braids W14a');
  alter table public.reward_rules disable trigger reward_rule_starts;
  rule := t.rule(hair, 1, '{"percent":10,"audience":"resellers"}');
  update public.reward_rules set starts_on = current_date - 30 where id = rule;
  alter table public.reward_rules enable trigger reward_rule_starts;
  perform t.rvisit(t.ada(), now() - interval '1 day', braids);
  assert private.evaluate_rewards(t.ada()) = 0, 'a customer is not a reseller';
end $$;
set local role authenticated;
do $$
declare n int;
begin
  perform t.as_user('0f', t.b());
  update public.contacts set is_reseller = true where id = t.ada();
  get diagnostics n = row_count;
  assert n = 0, 'not another business''s customer';
  perform t.as_user('0b', t.a());
  update public.contacts set is_reseller = true where id = t.ada();
  get diagnostics n = row_count;
  assert n = 1, 'the team marks a reseller';
  assert (select count(*) = 1 from public.reward_grants where contact_id = t.ada()), 'and the rules for resellers apply to them at once';
  assert has_column_privilege('authenticated', 'public.contacts', 'is_reseller', 'update') and not has_column_privilege('authenticated', 'public.contacts', 'total_visits_count', 'update');
end $$;
rollback;

begin;
do $$
declare
  hair uuid := t.rcat('service', 'Hair W14b'); braids uuid; r1 uuid; r2 uuid; p jsonb;
begin
  perform t.as_service();
  braids := t.ritem(hair, 'service', 'Braids W14b');
  alter table public.reward_rules disable trigger reward_rule_starts;
  r1 := t.rule(hair, 3, '{"percent":10}');
  r2 := t.rule(hair, 3, '{"percent":10,"window":"calendar","period":"month"}');
  update public.reward_rules set starts_on = current_date - 90 where id in (r1, r2);
  alter table public.reward_rules enable trigger reward_rule_starts;
  perform t.rvisit(t.ada(), now(), braids);
  assert (select window_end is null and state = 'counting' from public.reward_progress(t.ada()) where rule_id = r1), 'no time limit: no date (never "infinity")';
  assert (select window_end = (date_trunc('month', now()) + interval '1 month' - interval '1 day')::date from public.reward_progress(t.ada()) where rule_id = r2), 'a month: its last day, not the first of the next';
  update public.business_settings set customer_app_enabled = true where business_id = t.a();
  p := public.customer_rewards(t.a(), t.ada());
  assert p is not null and p::text !~* 'infinity', p::text;
  assert (select count(*) = 1 from jsonb_array_elements(p -> 'cards') c where c ->> 'window_end' = to_char((date_trunc('month', now()) + interval '1 month' - interval '1 day')::date, 'YYYY-MM-DD')), p::text;
  assert (select count(*) = 1 from jsonb_array_elements(p -> 'cards') c where c -> 'window_end' = 'null'::jsonb), p::text;
end $$;
rollback;

begin;
do $$
declare
  hair uuid := t.rcat('service', 'Hair W14c'); braids uuid; rule uuid; g uuid;
begin
  perform t.as_service();
  braids := t.ritem(hair, 'service', 'Braids W14c');
  alter table public.reward_rules disable trigger reward_rule_starts;
  rule := t.rule(hair, 2, '{"percent":10}');
  update public.reward_rules set starts_on = current_date - 30 where id = rule;
  alter table public.reward_rules enable trigger reward_rule_starts;
  perform t.rvisit(t.ada(), now() - interval '3 days', braids);
  perform t.rvisit(t.ada(), now() - interval '2 days', braids);
  assert private.evaluate_rewards(t.ada()) = 1;
  select id into g from public.reward_grants where contact_id = t.ada();
  perform public.withdraw_reward_grant(g, 'Given by mistake');
  assert (select taken_back from public.reward_grants where id = g);
  assert private.evaluate_rewards(t.ada()) = 0, 'the same visits do not earn it again';
  perform private.evaluate_rewards(t.ada());
  assert (select count(*) = 1 from public.reward_grants where contact_id = t.ada()), 'not even at the next visit event';
  assert (select state = 'idle' from private.reward_progress(t.ada())), 'the card begins again';
  perform t.rvisit(t.ada(), now() + interval '1 minute', braids);
  perform t.rvisit(t.ada(), now() + interval '2 minutes', braids);
  assert private.evaluate_rewards(t.ada()) = 1, 'two new visits earn a new one';
  assert (select count(*) = 2 and count(*) filter (where status = 'available') = 1 from public.reward_grants where contact_id = t.ada());
end $$;
rollback;

begin;
do $$
declare
  hair uuid := t.rcat('service', 'Hair W14d'); braids uuid; rule uuid; v1 uuid;
begin
  perform t.as_service();
  braids := t.ritem(hair, 'service', 'Braids W14d');
  alter table public.reward_rules disable trigger reward_rule_starts;
  rule := t.rule(hair, 2, '{"percent":10}');
  update public.reward_rules set starts_on = current_date - 30 where id = rule;
  alter table public.reward_rules enable trigger reward_rule_starts;
  v1 := t.rvisit(t.ada(), now() - interval '3 days', braids);
  perform t.rvisit(t.ada(), now() - interval '2 days', braids);
  perform set_config('t.v1', v1::text, true);
end $$;
-- (what saving the visits asked for happens now, before the removal)
set constraints all immediate;
set constraints all deferred;
do $$
begin
  assert (select count(*) = 1 and bool_and(status = 'available') from public.reward_grants where contact_id = t.ada()), 'earned';
  delete from public.visits where id = current_setting('t.v1')::uuid;
  assert (select bool_and(status = 'available') from public.reward_grants where contact_id = t.ada()), 'not yet: at the end of the transaction';
end $$;
set constraints all immediate;
do $$
begin
  assert (select count(*) = 1 and bool_and(status = 'withdrawn') from public.reward_grants where contact_id = t.ada()), 'a visit removed takes back its reward, by itself';
end $$;
rollback;

begin;
do $$
declare
  hair uuid := t.rcat('service', 'Hair W14e'); braids uuid; rule uuid; v1 uuid; g uuid;
begin
  perform t.as_service();
  braids := t.ritem(hair, 'service', 'Braids W14e');
  alter table public.reward_rules disable trigger reward_rule_starts;
  rule := t.rule(hair, 2, '{"percent":10}');
  update public.reward_rules set starts_on = current_date - 60 where id = rule;
  alter table public.reward_rules enable trigger reward_rule_starts;
  v1 := t.rvisit(t.ada(), now() - interval '10 days', braids);
  perform t.rvisit(t.ada(), now() - interval '9 days', braids);
  assert private.evaluate_rewards(t.ada()) = 1;
  select id into g from public.reward_grants where contact_id = t.ada();
  -- It ran out unused; two visits happened while it still waited (they do not count).
  update public.reward_grants set valid_until = current_date - 1, earned_at = now() - interval '9 days' where id = g;
  perform t.rvisit(t.ada(), now() - interval '5 days', braids);
  perform t.rvisit(t.ada(), now() - interval '4 days', braids);
  assert private.evaluate_rewards(t.ada()) = 0;
  -- Cleaning up an old visit does not give a new reward.
  update public.visits set status = 'cancelled', cancelled_at = now() where id = v1;
  assert private.evaluate_rewards(t.ada()) = 0, 'no new reward for a tidy-up';
  assert (select count(*) = 1 and bool_and(status = 'available') from public.reward_grants where contact_id = t.ada()), 'the old one is left as it was';
end $$;
rollback;

\echo 'rewards: all passed'
