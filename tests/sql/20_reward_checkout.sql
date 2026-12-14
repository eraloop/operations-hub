\set ON_ERROR_STOP on
-- Rewards at checkout and the old loyalty card moved (migration 20261214120000). Run after 19_rewards.sql (t.rcat, t.ritem,
-- t.rvisit, t.rule, t.ada, t.bo, t.as_user, t.as_service, t.hint_of). Every block runs in a transaction that is rolled back.
set timezone = 'UTC';

-- A visit saved as the team does it with a reward: lines {catalog_item_id, quantity, unit_price}.
create or replace function t.line(p_item uuid, p_price integer, p_qty integer default 1) returns jsonb language sql immutable as $$
  select jsonb_build_object('catalog_item_id', p_item, 'quantity', p_qty, 'unit_price', p_price)
$$;
create or replace function t.rwv(p_grant uuid, p_contact uuid, p_status public.visit_status, p_items jsonb, p_visit uuid default null, p_discount integer default null)
returns uuid language sql as $$
  select public.save_visit_with_reward(p_grant, p_visit, p_contact, p_status, p_items, null, null, null, 'cash', null, p_discount, null)
$$;
-- A reward given directly, with its own terms.
create or replace function t.grant_of(p_contact uuid, p_kind text, p_percent integer default null, p_amount integer default null, p_item uuid default null, p_text text default null, p_days integer default 30)
returns uuid language plpgsql as $$
declare v uuid := gen_random_uuid();
begin
  insert into public.reward_grants (id, business_id, contact_id, code, reward_kind, reward_percent, reward_amount, reward_item_id, reward_text, valid_until, source_count, imported)
  values (v, t.a(), p_contact, 'RW' || upper(substr(md5(v::text), 1, 6)), p_kind, p_percent, p_amount, p_item, p_text,
          (now() at time zone 'UTC')::date + p_days, 1, true);
  return v;
end $$;
grant execute on all functions in schema t to public;

\echo '== X0 privileges'
do $$
begin
  assert has_function_privilege('authenticated', 'public.save_visit_with_reward(uuid, uuid, uuid, public.visit_status, jsonb, text, text, uuid, public.visit_payment_method, integer, integer, text)', 'execute')
     and has_function_privilege('service_role', 'public.save_visit_with_reward(uuid, uuid, uuid, public.visit_status, jsonb, text, text, uuid, public.visit_payment_method, integer, integer, text)', 'execute')
     and not has_function_privilege('anon', 'public.save_visit_with_reward(uuid, uuid, uuid, public.visit_status, jsonb, text, text, uuid, public.visit_payment_method, integer, integer, text)', 'execute');
  assert not has_function_privilege('authenticated', 'private.migrate_legacy_loyalty(uuid)', 'execute')
     and not has_function_privilege('service_role', 'private.migrate_legacy_loyalty(uuid)', 'execute')
     and not has_function_privilege('authenticated', 'private.reward_value(public.reward_grants, uuid)', 'execute');
end $$;

\echo '== X1 a reward is used by completing a visit with it, once; the next card begins after that visit'
begin;
do $$
declare
  hair uuid := t.rcat('service', 'Hair X1'); braids uuid; rule uuid; g uuid; v uuid; n int;
begin
  perform t.as_service();
  braids := t.ritem(hair, 'service', 'Braids X1');
  alter table public.reward_rules disable trigger reward_rule_starts;
  rule := t.rule(hair, 2, '{"percent":20}');
  update public.reward_rules set starts_on = current_date - 30 where id = rule;
  alter table public.reward_rules enable trigger reward_rule_starts;
  perform t.rvisit(t.ada(), now() - interval '3 days', braids);
  perform t.rvisit(t.ada(), now() - interval '2 days', braids);
  assert private.evaluate_rewards(t.ada()) = 1;
  select id into g from public.reward_grants where contact_id = t.ada();
  perform set_config('t.grant', g::text, true);
  perform set_config('t.braids', braids::text, true);
  perform set_config('t.rule', rule::text, true);
end $$;
set local role authenticated;
do $$
declare
  g uuid := current_setting('t.grant')::uuid; braids uuid := current_setting('t.braids')::uuid; v uuid; v2 uuid; before_n int; n int;
begin
  perform t.as_user('0c', t.a());
  v := t.rwv(g, t.ada(), 'completed', jsonb_build_array(t.line(braids, 10000)), null, 2000);
  assert (select status = 'completed' and subtotal_amount = 10000 and discount_amount = 2000 and amount_paid = 8000 from public.visits where id = v), 'the visit has its discount';
  assert (select status = 'used' and used_visit_id = v and used_at is not null from public.reward_grants where id = g), 'the reward is used';
  -- Saved again (an edit of the same visit): still its reward.
  assert t.rwv(g, t.ada(), 'completed', jsonb_build_array(t.line(braids, 10000)), v, 2000) = v;
  assert (select status = 'used' and used_visit_id = v from public.reward_grants where id = g);
  -- Not on another visit.
  select count(*) into before_n from public.visits where contact_id = t.ada();
  assert t.hint_of(format('select t.rwv(%L, %L, ''completed'', %L::jsonb, null, 2000)', g, t.ada(), jsonb_build_array(t.line(braids, 10000)))) = '23514:reward_unavailable', 'once';
  select count(*) into n from public.visits where contact_id = t.ada();
  assert n = before_n, 'and nothing saved';
  -- The visit that used it does not count toward the next card.
  reset role;
  assert (select counted = 0 and state = 'idle' from private.reward_progress(t.ada())), (select state || counted from private.reward_progress(t.ada()));
end $$;
rollback;

\echo '== X2 never more off than the reward gives; the saving is all or nothing'
begin;
do $$
declare hair uuid := t.rcat('service', 'Hair X2'); braids uuid;
begin
  perform t.as_service();
  braids := t.ritem(hair, 'service', 'Braids X2');
  perform set_config('t.braids', braids::text, true);
  perform set_config('t.g_pct', t.grant_of(t.ada(), 'percent', 20)::text, true);
  perform set_config('t.g_amt', t.grant_of(t.ada(), 'amount', null, 3000)::text, true);
  perform set_config('t.g_big', t.grant_of(t.ada(), 'amount', null, 15000)::text, true);
  perform set_config('t.g_free', t.grant_of(t.ada(), 'free_item', null, null, braids)::text, true);
  perform set_config('t.g_other', t.grant_of(t.ada(), 'other', null, null, null, 'A free coffee')::text, true);
end $$;
set local role authenticated;
do $$
declare
  braids uuid := current_setting('t.braids')::uuid; items jsonb; n0 int; v uuid;
begin
  perform t.as_user('0c', t.a());
  items := jsonb_build_array(t.line(braids, 10000));
  select count(*) into n0 from public.visits;
  -- percent: 20% of 10,000
  assert t.hint_of(format('select t.rwv(%L, %L, ''completed'', %L::jsonb, null, 2001)', current_setting('t.g_pct'), t.ada(), items)) = '23514:reward_discount_too_high';
  assert (select count(*) = n0 from public.visits), 'nothing saved';
  assert (select status = 'available' from public.reward_grants where id = current_setting('t.g_pct')::uuid), 'still waiting';
  v := t.rwv(current_setting('t.g_pct')::uuid, t.ada(), 'completed', items, null, 1500);
  assert (select discount_amount = 1500 and amount_paid = 8500 from public.visits where id = v), 'less is allowed';
  -- an amount off
  assert t.hint_of(format('select t.rwv(%L, %L, ''completed'', %L::jsonb, null, 3001)', current_setting('t.g_amt'), t.ada(), items)) = '23514:reward_discount_too_high';
  v := t.rwv(current_setting('t.g_amt')::uuid, t.ada(), 'completed', items, null, 3000);
  assert (select discount_amount = 3000 and amount_paid = 7000 from public.visits where id = v);
  -- an amount bigger than the bill is worth the bill
  assert t.hint_of(format('select t.rwv(%L, %L, ''completed'', %L::jsonb, null, 10001)', current_setting('t.g_big'), t.ada(), items)) = '23514:reward_discount_too_high';
  v := t.rwv(current_setting('t.g_big')::uuid, t.ada(), 'completed', items, null, 10000);
  assert (select discount_amount = 10000 and amount_paid = 0 from public.visits where id = v);
  -- a free item: the price of it on the visit
  assert t.hint_of(format('select t.rwv(%L, %L, ''completed'', %L::jsonb, null, 10001)', current_setting('t.g_free'), t.ada(), jsonb_build_array(t.line(braids, 10000, 2)))) = '23514:reward_discount_too_high';
  v := t.rwv(current_setting('t.g_free')::uuid, t.ada(), 'completed', jsonb_build_array(t.line(braids, 10000, 2)), null, 10000);
  assert (select discount_amount = 10000 and subtotal_amount = 20000 and amount_paid = 10000 from public.visits where id = v), 'one of two is free';
  -- something else is handed over: nothing comes off the bill
  assert t.hint_of(format('select t.rwv(%L, %L, ''completed'', %L::jsonb, null, 1)', current_setting('t.g_other'), t.ada(), items)) = '23514:reward_discount_too_high';
  v := t.rwv(current_setting('t.g_other')::uuid, t.ada(), 'completed', items, null, 0);
  assert (select discount_amount = 0 from public.visits where id = v);
  assert (select status = 'used' from public.reward_grants where id = current_setting('t.g_other')::uuid);
end $$;
rollback;

\echo '== X3 who can use which: the team, of its own business, for the customer it belongs to, while it waits'
begin;
do $$
declare hair uuid := t.rcat('service', 'Hair X3'); braids uuid;
begin
  perform t.as_service();
  braids := t.ritem(hair, 'service', 'Braids X3');
  perform set_config('t.braids', braids::text, true);
  perform set_config('t.g', t.grant_of(t.ada(), 'percent', 20)::text, true);
  perform set_config('t.g_old', t.grant_of(t.ada(), 'percent', 20, null, null, null, -1)::text, true);
  perform set_config('t.g_gone', t.grant_of(t.ada(), 'percent', 20)::text, true);
  update public.reward_grants set status = 'withdrawn', withdrawn_at = now() where id = current_setting('t.g_gone')::uuid;
  perform set_config('t.bo_visit', t.rvisit(t.bo(), now() - interval '1 day', braids)::text, true);
end $$;
set local role authenticated;
do $$
declare
  braids uuid := current_setting('t.braids')::uuid; items jsonb; g uuid := current_setting('t.g')::uuid; v uuid;
begin
  items := jsonb_build_array(t.line(braids, 10000));
  perform t.as_user('0f', t.b());
  assert t.hint_of(format('select t.rwv(%L, %L, ''completed'', %L::jsonb, null, 100)', g, t.ada(), items)) = 'P0002:reward_gone', 'another business''s team sees nothing';
  perform t.as_user('0c', t.a());
  assert t.hint_of(format('select t.rwv(%L, %L, ''completed'', %L::jsonb, null, 100)', gen_random_uuid(), t.ada(), items)) = 'P0002:reward_gone', 'no such reward';
  assert t.hint_of(format('select t.rwv(%L, %L, ''completed'', %L::jsonb, null, 100)', g, t.bo(), items)) = '23514:reward_not_theirs', 'not Bo''s';
  assert t.hint_of(format('select t.rwv(%L, null, ''completed'', %L::jsonb, %L, 100)', g, items, current_setting('t.bo_visit'))) = '23514:reward_not_theirs', 'nor on a visit of Bo''s with no customer named';
  assert t.hint_of(format('select t.rwv(%L, %L, ''completed'', %L::jsonb, null, 100)', current_setting('t.g_old'), t.ada(), items)) = '23514:reward_unavailable', 'run out';
  assert t.hint_of(format('select t.rwv(%L, %L, ''completed'', %L::jsonb, null, 100)', current_setting('t.g_gone'), t.ada(), items)) = '23514:reward_unavailable', 'withdrawn';
  assert (select status = 'available' from public.reward_grants where id = g), 'still waiting after all that';
  perform t.as_user('0b', t.a());
  v := t.rwv(g, t.ada(), 'completed', items, null, 100);
  assert (select status = 'used' from public.reward_grants where id = g), 'the staff can';
  set local role anon;
  assert t.hint_of(format('select public.save_visit_with_reward(%L, null, %L, ''completed'', %L::jsonb)', gen_random_uuid(), t.ada(), items)) like '42501:%', 'nobody signed in';
end $$;
rollback;

\echo '== X4 a reward or an offer on a visit, not both, whichever comes first'
begin;
do $$
declare hair uuid := t.rcat('service', 'Hair X4'); braids uuid; o1 uuid := gen_random_uuid(); o2 uuid := gen_random_uuid();
begin
  perform t.as_service();
  braids := t.ritem(hair, 'service', 'Braids X4');
  perform set_config('t.braids', braids::text, true);
  perform set_config('t.g1', t.grant_of(t.ada(), 'percent', 20)::text, true);
  perform set_config('t.g2', t.grant_of(t.ada(), 'percent', 20)::text, true);
  insert into public.winback_offers (id, business_id, contact_id, kind, code, discount_percent, service_or_category, valid_from, valid_until, created_at)
  values (o1, t.a(), t.ada(), 'winback', 'WB' || substr(o1::text, 1, 6), 10, 'Hair', current_date - 1, current_date + 30, now() - interval '1 day'),
         (o2, t.a(), t.ada(), 'winback', 'WB' || substr(o2::text, 1, 6), 10, 'Hair', current_date - 1, current_date + 30, now() - interval '1 day');
  perform set_config('t.o1', o1::text, true);
  perform set_config('t.o2', o2::text, true);
end $$;
set local role authenticated;
do $$
declare
  braids uuid := current_setting('t.braids')::uuid; items jsonb := jsonb_build_array(t.line(braids, 10000)); v uuid; w uuid;
begin
  perform t.as_user('0c', t.a());
  -- An offer first: the reward cannot join it.
  v := public.save_staff_visit(null, t.ada(), 'completed', items, null, null, current_setting('t.o1')::uuid, null, 'cash', null, null, null);
  assert (select status = 'redeemed' from public.winback_offers where id = current_setting('t.o1')::uuid);
  assert t.hint_of(format('select t.rwv(%L, %L, ''completed'', %L::jsonb, %L, 1000)', current_setting('t.g1'), t.ada(), items, v)) = '23514:one_benefit';
  assert (select status = 'available' from public.reward_grants where id = current_setting('t.g1')::uuid), 'the reward is kept';
  -- A reward first: the offer cannot join it.
  w := t.rwv(current_setting('t.g2')::uuid, t.ada(), 'completed', items, null, 2000);
  assert t.hint_of(format('select public.save_staff_visit(%L, %L, ''completed'', %L::jsonb, null, null, %L, null, ''cash'', null, null, null)', w, t.ada(), items, current_setting('t.o2'))) = '23514:one_benefit';
  assert (select status = 'issued' and redeemed_visit_id is null from public.winback_offers where id = current_setting('t.o2')::uuid), 'the offer is kept';
  assert (select discount_amount = 2000 from public.visits where id = w), 'and the visit is as it was';
end $$;
rollback;

\echo '== X5 a visit cancelled or reopened gives its reward back; a draft does not use it'
begin;
do $$
declare hair uuid := t.rcat('service', 'Hair X5'); braids uuid;
begin
  perform t.as_service();
  braids := t.ritem(hair, 'service', 'Braids X5');
  perform set_config('t.braids', braids::text, true);
  perform set_config('t.g', t.grant_of(t.ada(), 'percent', 20)::text, true);
  perform set_config('t.h', t.grant_of(t.ada(), 'percent', 20)::text, true);
end $$;
set local role authenticated;
do $$
declare
  braids uuid := current_setting('t.braids')::uuid; items jsonb := jsonb_build_array(t.line(braids, 10000));
  g uuid := current_setting('t.g')::uuid; h uuid := current_setting('t.h')::uuid; d uuid; v uuid; w uuid;
begin
  perform t.as_user('0c', t.a());
  -- A visit still open does not use it.
  d := t.rwv(g, t.ada(), 'in_progress', items, null, 2000);
  assert (select status = 'available' and used_visit_id is null from public.reward_grants where id = g), 'a draft';
  v := t.rwv(g, t.ada(), 'completed', items, d, 2000);
  assert v = d and (select status = 'used' and used_visit_id = v from public.reward_grants where id = g), 'completed: used';
  -- Another visit's cancelling leaves it alone.
  w := t.rwv(h, t.ada(), 'completed', items, null, 2000);
  reset role;
  update public.visits set status = 'cancelled', cancelled_at = now() where id = w;
  assert (select status = 'available' and used_at is null and used_visit_id is null from public.reward_grants where id = h), 'cancelled: back';
  assert (select status = 'used' and used_visit_id = v from public.reward_grants where id = g), 'the other one stays used';
  -- Reopened (completed back to in progress) also.
  update public.visits set status = 'in_progress', completed_at = null where id = v;
  assert (select status = 'available' and used_visit_id is null from public.reward_grants where id = g), 'reopened: back';
  -- And it can be used again.
  set local role authenticated;
  perform t.as_user('0c', t.a());
  w := t.rwv(g, t.ada(), 'completed', items, null, 2000);
  assert (select status = 'used' and used_visit_id = w from public.reward_grants where id = g);
end $$;
rollback;

\echo '== X6 the old loyalty card becomes a rule with the same progress; what was earned moves over'
begin;
do $$
declare
  hair uuid := t.rcat('service', 'Hair X6'); braids uuid; rule uuid; o_ada text; o_bo uuid; v uuid; offer record;
begin
  perform t.as_service();
  braids := t.ritem(hair, 'service', 'Braids X6');
  update public.business_settings set timezone = 'UTC', loyalty_enabled = true, loyalty_every = 3, loyalty_discount_percent = 25, loyalty_valid_days = 60 where business_id = t.a();
  update public.business_settings set loyalty_started_at = (current_date - 30)::timestamptz where business_id = t.a();
  -- Ada: two visits earned the reward, not used yet. Bo: earned one, used it, one visit since.
  perform t.rvisit(t.ada(), now() - interval '5 days', braids);
  perform t.rvisit(t.ada(), now() - interval '4 days', braids);
  assert private.issue_loyalty_reward(t.ada()) is not null;
  perform t.rvisit(t.bo(), now() - interval '20 days', braids);
  perform t.rvisit(t.bo(), now() - interval '19 days', braids);
  o_bo := private.issue_loyalty_reward(t.bo());
  assert o_bo is not null;
  v := t.rvisit(t.bo(), now() - interval '10 days', braids);
  update public.winback_offers set created_at = now() - interval '18 days', valid_from = current_date - 18 where id = o_bo;
  update public.winback_offers set status = 'redeemed', redeemed_visit_id = v, redeemed_at = now() - interval '10 days' where id = o_bo;
  perform t.rvisit(t.bo(), now() - interval '5 days', braids);
  assert (select visits = 1 from private.loyalty_state(t.bo(), (select loyalty_started_at from public.business_settings where business_id = t.a()), current_date)), 'the old card says 1 of 2';

  rule := private.migrate_legacy_loyalty(t.a());
  assert rule is not null;
  assert (select audience = 'customers' and kind = 'visits' and needed = 2 and window_kind = 'none' and reward_kind = 'percent' and reward_percent = 25
                 and reward_valid_days = 60 and active and starts_on = current_date - 30 and target_category_id is null and target_item_id is null
            from public.reward_rules where id = rule), 'the rule';
  assert not (select loyalty_enabled from public.business_settings where business_id = t.a()), 'the old card is off';
  select * into offer from public.winback_offers where contact_id = t.ada() and kind = 'loyalty';
  assert offer.status = 'cancelled', 'the old offer cannot be used twice';
  assert (select count(*) = 1 and bool_and(imported and status = 'available' and code = offer.code and reward_percent = 25 and valid_until = offer.valid_until and rule_id = rule)
            from public.reward_grants where contact_id = t.ada()), 'Ada has her reward waiting, with the same code';
  assert (select count(*) = 1 and bool_and(imported and status = 'used' and used_visit_id is null and used_at = (select completed_at from public.visits where id = v)) from public.reward_grants where contact_id = t.bo()),
         'Bo''s used one is kept, from the day of the visit it was used on (and not tied to that visit, which keeps its old offer)';
  assert (select counted = 1 and needed = 2 and state = 'counting' from private.reward_progress(t.bo()) where rule_id = rule), 'Bo is 1 of 2 as before';
  assert (select state = 'waiting' from private.reward_progress(t.ada()) where rule_id = rule);
  -- Evaluating changes nothing for them, and takes nothing back.
  assert private.evaluate_rewards(t.ada()) = 0 and private.evaluate_rewards(t.bo()) = 0;
  assert (select status = 'available' from public.reward_grants where contact_id = t.ada()), 'not withdrawn: it has no visits of its own to lose';
  -- Bo's next visit earns the next reward, as the old card would have.
  perform t.rvisit(t.bo(), now() - interval '1 day', braids);
  assert private.evaluate_rewards(t.bo()) = 1;
  assert (select count(*) = 2 and count(*) filter (where status = 'available' and not imported) = 1 from public.reward_grants where contact_id = t.bo());
  -- Once only.
  assert private.migrate_legacy_loyalty(t.a()) is null and (select count(*) = 1 from public.reward_rules where business_id = t.a() and starts_on = current_date - 30);
  assert private.migrate_legacy_loyalty(t.b()) is null, 'a business with no card';
  perform set_config('t.ada_grant', (select id::text from public.reward_grants where contact_id = t.ada()), true);
  perform set_config('t.braids', braids::text, true);
end $$;
set local role authenticated;
do $$
declare braids uuid := current_setting('t.braids')::uuid; g uuid := current_setting('t.ada_grant')::uuid; v uuid;
begin
  perform t.as_user('0c', t.a());
  -- The moved reward is used at checkout like any other, and returns like any other.
  v := t.rwv(g, t.ada(), 'completed', jsonb_build_array(t.line(braids, 10000)), null, 2500);
  assert (select status = 'used' and used_visit_id = v from public.reward_grants where id = g);
  reset role;
  update public.visits set status = 'cancelled', cancelled_at = now() where id = v;
  assert (select status = 'available' from public.reward_grants where id = g);
  assert private.evaluate_rewards(t.ada()) = 0 and (select status = 'available' from public.reward_grants where id = g), 'and still not withdrawn';
end $$;
rollback;

\echo '== X7 a card that went unused: the next count begins after it ran out, as for any reward'
begin;
do $$
declare
  hair uuid := t.rcat('service', 'Hair X7'); braids uuid; rule uuid; o uuid;
begin
  perform t.as_service();
  braids := t.ritem(hair, 'service', 'Braids X7');
  update public.business_settings set timezone = 'UTC', loyalty_enabled = true, loyalty_every = 2, loyalty_discount_percent = 10, loyalty_valid_days = 30 where business_id = t.a();
  update public.business_settings set loyalty_started_at = (current_date - 90)::timestamptz where business_id = t.a();
  perform t.rvisit(t.ada(), now() - interval '80 days', braids);
  o := private.issue_loyalty_reward(t.ada());
  -- It was issued 80 days ago and ran out 50 days ago.
  update public.winback_offers set created_at = now() - interval '80 days', valid_from = current_date - 80, valid_until = current_date - 50 where id = o;
  perform t.rvisit(t.ada(), now() - interval '60 days', braids);
  rule := private.migrate_legacy_loyalty(t.a());
  assert (select count(*) = 1 and bool_and(status = 'available' and valid_until = current_date - 50) from public.reward_grants where contact_id = t.ada()), 'kept so the count begins after it';
  assert (select counted = 0 from private.reward_progress(t.ada()) where rule_id = rule), 'the visit during its life does not count again';
  perform t.rvisit(t.ada(), now() - interval '2 days', braids);
  assert private.evaluate_rewards(t.ada()) = 1, 'a visit since: earned, as the rule says (one visit counted)';
  assert (select count(*) filter (where status = 'available' and valid_until >= current_date) = 1 from public.reward_grants where contact_id = t.ada());
end $$;
rollback;

\echo '== X8 after the review: one reward on a visit; one that takes nothing off is not used up; the money; the move keeps old visits editable'
begin;
do $$
declare hair uuid := t.rcat('service', 'Hair X8a'); braids uuid;
begin
  perform t.as_service();
  braids := t.ritem(hair, 'service', 'Braids X8a');
  perform set_config('t.braids', braids::text, true);
  perform set_config('t.ga', t.grant_of(t.ada(), 'percent', 20)::text, true);
  perform set_config('t.gb', t.grant_of(t.ada(), 'percent', 20)::text, true);
end $$;
set local role authenticated;
do $$
declare braids uuid := current_setting('t.braids')::uuid; items jsonb; v uuid;
begin
  perform t.as_user('0c', t.a());
  items := jsonb_build_array(t.line(braids, 10000));
  v := t.rwv(current_setting('t.ga')::uuid, t.ada(), 'completed', items, null, 2000);
  assert t.hint_of(format('select t.rwv(%L, %L, ''completed'', %L::jsonb, %L, 2000)', current_setting('t.gb'), t.ada(), items, v)) = '23514:one_benefit', 'a second reward on the same visit';
  assert (select status = 'available' from public.reward_grants where id = current_setting('t.gb')::uuid), 'the second is kept';
  assert (select count(*) = 1 from public.reward_grants where used_visit_id = v), 'one reward on the visit';
end $$;
rollback;

begin;
do $$
declare hair uuid := t.rcat('service', 'Hair X8b'); braids uuid; nails uuid;
begin
  perform t.as_service();
  braids := t.ritem(hair, 'service', 'Braids X8b');
  nails := t.ritem(hair, 'service', 'Nails X8b', 5000);
  perform set_config('t.braids', braids::text, true);
  perform set_config('t.free_nails', t.grant_of(t.ada(), 'free_item', null, null, nails)::text, true);
  perform set_config('t.pct', t.grant_of(t.ada(), 'percent', 20)::text, true);
  perform set_config('t.today', t.grant_of(t.ada(), 'percent', 20, null, null, null, 0)::text, true);
  perform set_config('t.r15', t.grant_of(t.ada(), 'percent', 15)::text, true);
  perform set_config('t.r100', t.grant_of(t.ada(), 'percent', 100)::text, true);
  perform set_config('t.later', t.grant_of(t.ada(), 'percent', 20)::text, true);
  update public.reward_grants set earned_at = now() + interval '1 day' where id = current_setting('t.later')::uuid;
end $$;
set local role authenticated;
do $$
declare braids uuid := current_setting('t.braids')::uuid; items jsonb; v uuid; unpriced jsonb := '[{"item_name": "A chat", "item_type": "service", "quantity": 1}]'::jsonb;
begin
  perform t.as_user('0c', t.a());
  items := jsonb_build_array(t.line(braids, 10000));
  -- Nothing to take off: not used up.
  assert t.hint_of(format('select t.rwv(%L, %L, ''completed'', %L::jsonb, null, 0)', current_setting('t.free_nails'), t.ada(), items)) = '23514:reward_worth_nothing', 'the free item is not on the visit';
  assert t.hint_of(format('select t.rwv(%L, %L, ''completed'', %L::jsonb, null, 0)', current_setting('t.pct'), t.ada(), unpriced)) = '23514:reward_worth_nothing', 'nothing is priced';
  assert (select count(*) = 2 and bool_and(status = 'available') from public.reward_grants where id in (current_setting('t.free_nails')::uuid, current_setting('t.pct')::uuid)), 'both are kept';
  -- Its last day still counts.
  v := t.rwv(current_setting('t.today')::uuid, t.ada(), 'completed', items, null, 2000);
  assert (select status = 'used' from public.reward_grants where id = current_setting('t.today')::uuid), 'valid until today: usable today';
  -- Rounded to the franc, as the checkout rounds: 15% of 1,005 is 150.75.
  assert t.hint_of(format('select t.rwv(%L, %L, ''completed'', %L::jsonb, null, 152)', current_setting('t.r15'), t.ada(), jsonb_build_array(t.line(braids, 1005)))) = '23514:reward_discount_too_high';
  v := t.rwv(current_setting('t.r15')::uuid, t.ada(), 'completed', jsonb_build_array(t.line(braids, 1005)), null, 151);
  assert (select discount_amount = 151 from public.visits where id = v);
  -- A big bill does not overflow.
  v := t.rwv(current_setting('t.r100')::uuid, t.ada(), 'completed', jsonb_build_array(t.line(braids, 30000000)), null, 30000000);
  assert (select discount_amount = 30000000 and amount_paid = 0 from public.visits where id = v), 'a bill of thirty million';
  -- Earned after the visit: not for it.
  assert t.hint_of(format('select t.rwv(%L, %L, ''completed'', %L::jsonb, null, 2000)', current_setting('t.later'), t.ada(), items)) = '23514:reward_later';
end $$;
rollback;

begin;
do $$
declare hair uuid := t.rcat('service', 'Hair X8c'); braids uuid; twists uuid;
begin
  perform t.as_service();
  braids := t.ritem(hair, 'service', 'Braids X8c');
  twists := t.ritem(hair, 'service', 'Twists X8c', 5000);
  insert into public.customer_packages (id, business_id, contact_id, name, catalog_item_id, uses_total, price_paid, payment_method, expires_on)
  values ('d0000000-0000-4000-8000-0000000000c1', t.a(), t.ada(), '3 braids', braids, 3, 30000, 'cash', current_date + 30);
  perform set_config('t.braids', braids::text, true);
  perform set_config('t.twists', twists::text, true);
  perform set_config('t.free_braids', t.grant_of(t.ada(), 'free_item', null, null, braids)::text, true);
  perform set_config('t.free_twists', t.grant_of(t.ada(), 'free_item', null, null, twists)::text, true);
end $$;
set local role authenticated;
do $$
declare
  braids uuid := current_setting('t.braids')::uuid; twists uuid := current_setting('t.twists')::uuid; v uuid; items jsonb;
begin
  perform t.as_user('0c', t.a());
  -- Braids paid by the package, and twists to pay: a free braids does not take the twists off (the package already gave the braids).
  items := jsonb_build_array(jsonb_build_object('catalog_item_id', braids, 'quantity', 1, 'unit_price', 10000, 'customer_package_id', 'd0000000-0000-4000-8000-0000000000c1'), t.line(twists, 5000));
  assert t.hint_of(format('select t.rwv(%L, %L, ''completed'', %L::jsonb, null, 5000)', current_setting('t.free_braids'), t.ada(), items)) in ('23514:reward_worth_nothing', '23514:reward_discount_too_high'), 'no double benefit';
  v := t.rwv(current_setting('t.free_twists')::uuid, t.ada(), 'completed', items, null, 5000);
  assert (select subtotal_amount = 15000 and package_amount = 10000 and discount_amount = 5000 and amount_paid = 0 from public.visits where id = v), 'the free twists is the twists';
end $$;
rollback;

begin;
do $$
declare hair uuid := t.rcat('service', 'Hair X8d'); braids uuid;
begin
  perform t.as_service();
  braids := t.ritem(hair, 'service', 'Braids X8d');
  perform set_config('t.braids', braids::text, true);
  perform set_config('t.g', t.grant_of(t.ada(), 'percent', 20)::text, true);
  perform set_config('t.g2', t.grant_of(t.ada(), 'percent', 20)::text, true);
end $$;
set local role authenticated;
do $$
declare braids uuid := current_setting('t.braids')::uuid; items jsonb := jsonb_build_array(t.line(current_setting('t.braids')::uuid, 10000)); v uuid;
begin
  perform t.as_user('0c', t.a());
  v := t.rwv(current_setting('t.g')::uuid, t.ada(), 'completed', items, null, 2000);
  perform set_config('t.v', v::text, true);
end $$;
reset role;
-- It ran out while the visit stood; another one was earned meanwhile; then the visit is cancelled.
update public.reward_grants set valid_until = current_date - 3 where id = current_setting('t.g')::uuid;
update public.visits set status = 'cancelled', cancelled_at = now() where id = current_setting('t.v')::uuid;
do $$
begin
  assert (select status = 'available' and used_visit_id is null and valid_until = current_date + 7 from public.reward_grants where id = current_setting('t.g')::uuid),
    'given back, with a week more when it had run out meanwhile (never shown as waiting on a day gone)';
  assert (select count(*) = 2 and bool_and(status = 'available') from public.reward_grants where contact_id = t.ada()), 'with the one earned since: both are theirs';
end $$;
rollback;

begin;
-- The old card's visit: a used loyalty offer, then the move; its visit is edited as any visit (no second benefit is invented).
do $$
declare
  hair uuid := t.rcat('service', 'Hair X8e'); braids uuid; o uuid; v uuid;
begin
  perform t.as_service();
  braids := t.ritem(hair, 'service', 'Braids X8e');
  update public.business_settings set timezone = 'UTC', loyalty_enabled = true, loyalty_every = 2, loyalty_discount_percent = 20, loyalty_valid_days = 60 where business_id = t.a();
  update public.business_settings set loyalty_started_at = (current_date - 30)::timestamptz where business_id = t.a();
  perform t.rvisit(t.ada(), now() - interval '10 days', braids);
  o := private.issue_loyalty_reward(t.ada());
  update public.winback_offers set created_at = now() - interval '9 days', valid_from = current_date - 9 where id = o;
  v := t.rvisit(t.ada(), now() - interval '2 days', braids);
  update public.winback_offers set status = 'redeemed', redeemed_visit_id = v, redeemed_at = now() - interval '2 days' where id = o;
  perform private.migrate_legacy_loyalty(t.a());
  perform set_config('t.v', v::text, true);
  perform set_config('t.braids', braids::text, true);
  assert (select count(*) = 1 and bool_and(status = 'used' and used_visit_id is null) from public.reward_grants where contact_id = t.ada());
end $$;
set local role authenticated;
do $$
declare braids uuid := current_setting('t.braids')::uuid; v uuid := current_setting('t.v')::uuid;
begin
  perform t.as_user('0c', t.a());
  perform public.save_staff_visit(v, t.ada(), 'completed', jsonb_build_array(t.line(braids, 10000)), null, null, null, null, 'cash', null, 2000, null);
  assert (select discount_amount = 2000 from public.visits where id = v), 'edited, as any visit';
end $$;
rollback;

begin;
-- Visits with nothing recorded on them counted on the old card; they count on the rule that took its place.
do $$
declare hair uuid := t.rcat('service', 'Hair X8f'); braids uuid; rule uuid;
begin
  perform t.as_service();
  braids := t.ritem(hair, 'service', 'Braids X8f');
  update public.business_settings set timezone = 'UTC', loyalty_enabled = true, loyalty_every = 4, loyalty_discount_percent = 20, loyalty_valid_days = 60 where business_id = t.a();
  update public.business_settings set loyalty_started_at = (current_date - 30)::timestamptz where business_id = t.a();
  perform t.rvisit(t.ada(), now() - interval '5 days', braids);
  insert into public.visits (business_id, contact_id, status, completed_at) values (t.a(), t.ada(), 'completed', now() - interval '4 days'), (t.a(), t.ada(), 'completed', now() - interval '3 days');
  assert (select visits = 3 from private.loyalty_state(t.ada(), (select loyalty_started_at from public.business_settings where business_id = t.a()), current_date)), 'the old card: 3 of 3';
  rule := private.migrate_legacy_loyalty(t.a());
  assert (select counted = 3 and needed = 3 from private.reward_progress(t.ada()) where rule_id = rule), 'the rule: the same 3 of 3';
  assert private.evaluate_rewards(t.ada()) = 1, 'the reward the old card owed is given';
end $$;
rollback;

\echo 'reward checkout: all passed'
