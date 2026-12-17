\set ON_ERROR_STOP on
-- Rewards for bringing friends (migration 20261214170000). Run after 24_invite_links.sql (t.as_user, t.as_service, t.hint_of, t.ada/t.bo,
-- t.sale, t.rcat/t.ritem/t.rule, t.newcomer, t.psess/t.psub; business A: owner 0c, staff 0b; B: owner 0f).
-- Every block runs in a transaction that is rolled back.
set timezone = 'UTC';

-- A friend of a customer: a new contact, recorded as brought by them a week ago (so that their visits come after it).
create or replace function t.friend(p_name text, p_phone text, p_referrer uuid, p_ago interval default interval '7 days') returns uuid language plpgsql as $$
declare v uuid := t.newcomer(p_name, p_phone); r jsonb;
begin
  r := public.record_invite(t.a(), public.referrer_code(t.a(), p_referrer), v, 'booking');
  assert (r ->> 'ok') = 'true', 'the friend was not recorded: ' || r::text;
  update public.attributions set created_at = now() - p_ago where invitee_id = v;
  return v;
end $$;
-- What is waiting to be checked is checked now, and visits saved after this are checked at the end again (SET CONSTRAINTS ALL IMMEDIATE would
-- otherwise make every later visit be checked the moment it is inserted, before its lines are).
create or replace function t.settle() returns void language plpgsql as $$
begin
  set constraints all immediate;
  set constraints all deferred;
end $$;
-- The owner (0c) or staff (0b) decides.
create or replace function t.decide(p_grant uuid, p_approve boolean, p_who text default '0c', p_reason text default null) returns boolean language plpgsql as $$
declare r boolean;
begin
  set local role authenticated;
  perform t.as_user(p_who, t.a());
  r := public.decide_pending_reward(p_grant, p_approve, p_reason);
  reset role;
  return r;
end $$;
grant execute on all functions in schema t to public;

\echo '== F0 privileges: the owner decides and reads; the server''s helpers are not for anyone'
do $$
begin
  assert has_function_privilege('authenticated', 'public.decide_pending_reward(uuid, boolean, text)', 'execute')
     and has_function_privilege('authenticated', 'public.pending_rewards()', 'execute')
     and not has_function_privilege('anon', 'public.decide_pending_reward(uuid, boolean, text)', 'execute')
     and not has_function_privilege('anon', 'public.pending_rewards()', 'execute')
     and not has_function_privilege('authenticated', 'private.visit_paid(uuid)', 'execute');
end $$;

\echo '== F1 a rule of friends: no category or item, a minimum spend only for friends'
begin;
do $$
declare cat uuid := t.rcat('product', 'Things F1');
begin
  perform t.as_service();
  assert t.hint_of(format('select t.rule(%L, 3, %L)', cat, '{"kind":"friends","audience":"customers"}')) like '23514:%', 'friends are not of a category';
  perform t.rule(null, 3, '{"kind":"friends","audience":"customers"}');
  perform t.rule(null, 3, '{"kind":"friends","audience":"resellers"}');
  assert t.hint_of(format('insert into public.reward_rules (business_id, kind, needed, reward_kind, reward_percent, min_spend) values (%L, %L, 2, %L, 10, 5000)', t.a(), 'visits', 'percent')) like '23514:%', 'a minimum spend is for friends';
  assert t.hint_of(format('insert into public.reward_rules (business_id, kind, needed, reward_kind, reward_percent, min_spend) values (%L, %L, 2, %L, 10, 0)', t.a(), 'friends', 'percent')) like '23514:%', 'more than nothing';
  insert into public.reward_rules (business_id, kind, needed, reward_kind, reward_percent, min_spend) values (t.a(), 'friends', 2, 'percent', 10, 5000);
end $$;
rollback;

\echo '== F2 friends earn a reward that waits: nobody can use it, the customer is not told it is theirs, and only one at a time'
begin;
do $$
declare cat uuid; item uuid; rule uuid; f1 uuid; f2 uuid; f3 uuid; f4 uuid; g public.reward_grants; r jsonb; v3 uuid;
begin
  perform t.as_service();
  cat := t.rcat('service', 'Hair F2');
  item := t.ritem(cat, 'service', 'Braids F2');
  rule := t.rule(null, 3, '{"kind":"friends","audience":"customers","percent":10,"days":30}');
  perform t.psess(t.a(), t.ada(), 'ada1');
  perform t.psub(t.a(), 'ada1', 1);
  f1 := t.friend('Friend One', '+237692000001', t.ada());
  f2 := t.friend('Friend Two', '+237692000002', t.ada());
  f3 := t.friend('Friend Three', '+237692000003', t.ada());
  perform t.sale(f1, now() - interval '50 minutes', item, 20000);
  perform t.sale(f2, now() - interval '40 minutes', item, 20000);
  perform t.settle();
  assert (select counted = 2 and needed = 3 and state = 'counting' from private.reward_progress(t.ada()) where rule_id = rule), 'two of three';
  assert not exists (select 1 from public.reward_grants), 'not yet';
  v3 := t.sale(f3, now() - interval '30 minutes', item, 20000);
  perform t.settle();
  select * into g from public.reward_grants where contact_id = t.ada() and rule_id = rule;
  assert g.status = 'pending' and g.source_count = 3 and g.earned_by_visit = v3 and g.reward_percent = 10, 'earned, and waiting: ' || coalesce(g.status, 'nothing');
  assert (select count(*) from public.reward_grant_sources where grant_id = g.id) = 3, 'the three friends'' visits';
  assert (select state = 'pending' and counted = 3 from private.reward_progress(t.ada()) where rule_id = rule), 'the customer''s card says it is being looked at';
  assert (select count(*) from public.push_outbox where kind = 'reward') = 0, 'the customer is not told they have a reward yet';
  r := public.customer_rewards(t.a(), t.ada());
  assert r -> 'available' = '[]'::jsonb and r #>> '{cards,0,state}' = 'pending', 'not a reward to show a code for: ' || r::text;
  -- Not usable at a checkout, not a reward "waiting" for the team's lists either.
  assert not exists (select 1 from public.reward_grants where contact_id = t.ada() and status = 'available');
  -- More friends: no second reward while one waits.
  f4 := t.friend('Friend Four', '+237692000004', t.ada());
  perform t.sale(f4, now() - interval '20 minutes', item, 20000);
  perform t.settle();
  assert (select count(*) from public.reward_grants where contact_id = t.ada()) = 1, 'one at a time';
end $$;
rollback;

\echo '== F3 who counts as a friend: priced, after they were recorded, within sixty days, brought by this customer'
begin;
do $$
declare cat uuid; item uuid; rule uuid; free uuid; later uuid; old uuid; other uuid; staffed uuid; v uuid;
begin
  perform t.as_service();
  update public.contacts set is_reseller = true where id = t.bo();
  cat := t.rcat('service', 'Hair F3');
  item := t.ritem(cat, 'service', 'Braids F3');
  rule := t.rule(null, 5, '{"kind":"friends","audience":"customers"}');
  -- A friend whose first visit is free; one visit twice; one whose visit is from before they were recorded; one too late; one brought by someone else; one by the team.
  free := t.friend('Free Visit', '+237692100001', t.ada());
  perform t.sale(free, now() - interval '50 minutes', item, 0);
  later := t.friend('Two Visits', '+237692100002', t.ada());
  perform t.sale(later, now() - interval '45 minutes', item, 10000);
  perform t.sale(later, now() - interval '44 minutes', item, 10000);
  old := t.friend('Before', '+237692100003', t.ada(), interval '1 minute');
  perform t.sale(old, now() - interval '3 hours', item, 10000);
  other := t.friend('Someone Else''s', '+237692100004', t.bo());
  perform t.sale(other, now() - interval '30 minutes', item, 10000);
  staffed := t.newcomer('By The Team', '+237692100005');
  assert t.broughtby(staffed, t.ada());
  update public.attributions set created_at = now() - interval '2 hours' where invitee_id = staffed;
  perform t.sale(staffed, now() - interval '20 minutes', item, 10000);
  perform t.settle();
  assert (select counted from private.reward_progress(t.ada()) where rule_id = rule) = 2, 'Two Visits (once) and By The Team: ' || (select counted from private.reward_progress(t.ada()) where rule_id = rule);
  -- Too late: recorded 70 days ago, the visit is now.
  v := t.friend('Too Late', '+237692100006', t.ada(), interval '70 days');
  perform t.sale(v, now() - interval '10 minutes', item, 10000);
  perform t.settle();
  assert (select counted from private.reward_progress(t.ada()) where rule_id = rule) = 2, 'a friend who came after sixty days does not count';
  -- And a friend counts for the one who brought them, not for a customer's rule if they are a reseller.
  assert not exists (select 1 from private.reward_progress(t.bo()) where rule_id = rule), 'a reseller is not a customer';
end $$;
rollback;

\echo '== F4 a friend''s visit cancelled: the reward waiting for approval goes away by itself; another visit takes its place'
begin;
do $$
declare cat uuid; item uuid; rule uuid; f1 uuid; f2 uuid; v1 uuid; v1b uuid; v2 uuid;
begin
  perform t.as_service();
  cat := t.rcat('service', 'Hair F4');
  item := t.ritem(cat, 'service', 'Braids F4');
  rule := t.rule(null, 2, '{"kind":"friends","audience":"customers"}');
  f1 := t.friend('Friend A', '+237692200001', t.ada());
  f2 := t.friend('Friend B', '+237692200002', t.ada());
  v1 := t.sale(f1, now() - interval '50 minutes', item, 10000);
  v2 := t.sale(f2, now() - interval '40 minutes', item, 10000);
  perform t.settle();
  assert (select count(*) from public.reward_grants where contact_id = t.ada() and status = 'pending') = 1, 'pending';
  -- Friend A had another visit: it takes the place of the first one.
  v1b := t.sale(f1, now() - interval '30 minutes', item, 12000);
  update public.visits set status = 'cancelled', cancelled_at = now() where id = v1;
  perform t.settle();
  assert (select count(*) from public.reward_grants where contact_id = t.ada() and status = 'pending') = 1, 'pending again, with the other visit';
  assert exists (select 1 from public.reward_grant_sources s join public.reward_grants g on g.id = s.grant_id where g.status = 'pending' and s.visit_id = v1b), 'earned with the visit that counts now';
  assert not exists (select 1 from public.reward_grant_sources s join public.reward_grants g on g.id = s.grant_id where g.status = 'pending' and s.visit_id = v1);
  -- A friend with no other visit: the reward goes.
  update public.visits set status = 'cancelled', cancelled_at = now() where id = v2;
  perform t.settle();
  assert (select count(*) from public.reward_grants where contact_id = t.ada() and status = 'pending') = 0, 'a friend who has no visit any more';
  assert (select counted = 1 from private.reward_progress(t.ada()) where rule_id = rule), 'one of two again';
  -- A friend removed altogether (their visits and the record go with them): the same.
  perform t.sale(f2, now() - interval '5 minutes', item, 10000);
  perform t.settle();
  assert (select count(*) from public.reward_grants where contact_id = t.ada() and status = 'pending') = 1;
  delete from public.contacts where id = f2;
  perform t.settle();
  assert (select count(*) from public.reward_grants where contact_id = t.ada() and status = 'pending') = 0, 'a friend removed';
end $$;
rollback;

\echo '== F5 the owner approves: it becomes a reward, good for its days from that day, and the customer is told; staff cannot; once only'
begin;
do $$
declare cat uuid; item uuid; rule uuid; f1 uuid; f2 uuid; g uuid; r jsonb;
begin
  perform t.as_service();
  cat := t.rcat('service', 'Hair F5');
  item := t.ritem(cat, 'service', 'Braids F5');
  rule := t.rule(null, 2, '{"kind":"friends","audience":"customers","percent":15,"days":30}');
  perform t.psess(t.a(), t.ada(), 'ada1');
  perform t.psub(t.a(), 'ada1', 1);
  f1 := t.friend('Friend A', '+237692300001', t.ada());
  f2 := t.friend('Friend B', '+237692300002', t.ada());
  perform t.sale(f1, now() - interval '50 minutes', item, 10000);
  perform t.sale(f2, now() - interval '40 minutes', item, 10000);
  perform t.settle();
  select id into g from public.reward_grants where contact_id = t.ada();
  -- Days pass while it waits: they start counting at the approval.
  update public.reward_grants set earned_at = now() - interval '10 days', valid_until = current_date - 10 + 30 where id = g;
  assert t.hint_of(format('select t.decide(%L, true, %L)', g, '0b')) = 'P0002:', 'staff cannot decide';
  assert t.hint_of(format('select t.decide(%L, true, %L)', g, '0f')) = 'P0002:', 'another business''s owner';
  assert (select status from public.reward_grants where id = g) = 'pending';
  assert t.decide(g, true), 'the owner approves';
  assert (select status = 'available' and valid_until = current_date + 30 and withdrawn_at is null from public.reward_grants where id = g), 'good for its thirty days from today';
  assert (select count(*) from public.push_outbox where kind = 'reward' and payload ->> 'grant_id' = g::text) = 1, 'the customer is told it is theirs';
  assert t.hint_of(format('select t.decide(%L, true)', g)) = '23514:not_pending', 'once';
  assert t.hint_of(format('select t.decide(%L, false)', g)) = '23514:not_pending';
  assert t.hint_of(format('select t.decide(%L, true)', gen_random_uuid())) = 'P0002:';
  assert (select state = 'waiting' from private.reward_progress(t.ada()) where rule_id = rule), 'now a reward waiting';
  r := public.customer_rewards(t.a(), t.ada());
  assert jsonb_array_length(r -> 'available') = 1 and r #>> '{available,0,reward,percent}' = '15', r::text;
end $$;
rollback;

\echo '== F6 the owner declines: it is taken back, with the owner''s words; the friends it was earned with are not counted again'
begin;
do $$
declare cat uuid; item uuid; rule uuid; f1 uuid; f2 uuid; f3 uuid; g uuid;
begin
  perform t.as_service();
  cat := t.rcat('service', 'Hair F6');
  item := t.ritem(cat, 'service', 'Braids F6');
  rule := t.rule(null, 2, '{"kind":"friends","audience":"customers"}');
  f1 := t.friend('Friend A', '+237692400001', t.ada());
  f2 := t.friend('Friend B', '+237692400002', t.ada());
  perform t.sale(f1, now() - interval '50 minutes', item, 10000);
  perform t.sale(f2, now() - interval '40 minutes', item, 10000);
  perform t.settle();
  select id into g from public.reward_grants where contact_id = t.ada();
  assert t.decide(g, false, '0c', '  They are the same person  ');
  assert (select status = 'withdrawn' and taken_back and withdrawn_reason = 'They are the same person' from public.reward_grants where id = g), 'taken back, with the reason';
  assert (select counted = 0 and state = 'idle' from private.reward_progress(t.ada()) where rule_id = rule), 'those friends do not count again';
  f3 := t.friend('Friend C', '+237692400003', t.ada());
  -- (after the decision: a transaction has one 'now', so the visit is a little later than it)
  perform t.sale(f3, now() + interval '5 minutes', item, 10000);
  perform t.settle();
  assert (select counted = 1 from private.reward_progress(t.ada()) where rule_id = rule), 'a new friend starts the next card';
  assert (select count(*) from public.reward_grants where contact_id = t.ada() and status = 'pending') = 0;
  -- Nothing is said to the customer about a reward that was not approved.
  assert (select count(*) from public.push_outbox where kind = 'reward') = 0;
  -- The default words.
  perform t.sale(t.friend('Friend D', '+237692400004', t.ada()), now() + interval '6 minutes', item, 10000);
  perform t.settle();
  select id into g from public.reward_grants where contact_id = t.ada() and status = 'pending';
  perform t.decide(g, false);
  assert (select withdrawn_reason = 'Not approved' from public.reward_grants where id = g);
end $$;
rollback;

\echo '== F7 the owner''s list: who earned it, with which friends, how they came and what they paid; staff and others see none'
begin;
do $$
declare cat uuid; item uuid; f1 uuid; f2 uuid; l jsonb;
begin
  perform t.as_service();
  cat := t.rcat('service', 'Hair F7');
  item := t.ritem(cat, 'service', 'Braids F7');
  perform t.rule(null, 2, '{"kind":"friends","audience":"customers","percent":10}');
  f1 := t.friend('Friend A', '+237692500001', t.ada());
  f2 := t.newcomer('Friend B', '+237692500002');
  perform t.broughtby(f2, t.ada());
  update public.attributions set created_at = now() - interval '3 days' where invitee_id = f2;
  perform t.sale(f1, now() - interval '50 minutes', item, 10000);
  perform t.sale(f2, now() - interval '40 minutes', item, 15000);
  perform t.settle();
  set local role authenticated;
  perform t.as_user('0c', t.a());
  l := public.pending_rewards();
  reset role;
  assert jsonb_array_length(l) = 1 and l #>> '{0,name}' = 'Ada Lovelace' and l #>> '{0,reward,kind}' = 'percent' and l #>> '{0,source_count}' = '2', l::text;
  assert jsonb_array_length(l #> '{0,friends}') = 2 and l #>> '{0,friends,0,name}' = 'Friend A' and l #>> '{0,friends,0,via}' = 'booking' and l #>> '{0,friends,1,via}' = 'staff' and l #>> '{0,friends,1,paid}' = '15000', l::text;
  set local role authenticated;
  perform t.as_user('0b', t.a());
  assert t.hint_of('select public.pending_rewards()') = '42501:', 'staff';
  perform t.as_user('0f', t.b());
  assert public.pending_rewards() = '[]'::jsonb, 'another business owner: none of ours';
  reset role;
  set local role anon;
  assert t.hint_of('select public.pending_rewards()') like '42501:%';
  reset role;
end $$;
rollback;

\echo '== F8 a friend''s first visit must be worth what the rule asks (the amount paid), not only a price'
begin;
do $$
declare cat uuid; item uuid; rule uuid; f1 uuid; f2 uuid; v uuid;
begin
  perform t.as_service();
  cat := t.rcat('service', 'Hair F8');
  item := t.ritem(cat, 'service', 'Braids F8');
  insert into public.reward_rules (business_id, kind, needed, reward_kind, reward_percent, min_spend, active) values (t.a(), 'friends', 2, 'percent', 10, 20000, true) returning id into rule;
  f1 := t.friend('Friend A', '+237692600001', t.ada());
  f2 := t.friend('Friend B', '+237692600002', t.ada());
  v := t.sale(f1, now() - interval '50 minutes', item, 10000);
  perform t.sale(f2, now() - interval '40 minutes', item, 30000);
  perform t.settle();
  assert (select counted = 1 from private.reward_progress(t.ada()) where rule_id = rule), 'a friend who paid 10,000 of the 20,000 asked does not count yet';
  v := t.sale(f1, now() - interval '30 minutes', item, 25000);
  update public.visits set subtotal_amount = 25000, discount_amount = 5000, amount_paid = 20000 where id = v;
  perform t.settle();
  assert (select count(*) from public.reward_grants where contact_id = t.ada() and status = 'pending') = 1, 'their next visit, paid 20,000, does';
  -- What was paid, not what was priced: a discount that brings it under does not count.
  update public.visits set amount_paid = 19999, discount_amount = 5001 where id = v;
  perform t.settle();
  perform private.evaluate_rewards(t.ada());
  assert (select count(*) from public.reward_grants where contact_id = t.ada() and status = 'pending') = 0, 'a reward that waits goes away when the amount paid falls under what the rule asks';
  update public.visits set amount_paid = 20000, discount_amount = 5000 where id = v;
  perform t.settle();
  perform private.evaluate_rewards(t.ada());
  assert (select count(*) from public.reward_grants where contact_id = t.ada() and status = 'pending') = 1, 'and comes back when it is right again';
  -- A rule changed to ask for more counts from the day it was changed.
  update public.reward_rules set min_spend = 50000 where id = rule;
  assert (select starts_on = current_date from public.reward_rules where id = rule), 'a changed rule counts from today';
end $$;
rollback;

\echo '== F9 resellers bring friends too, under rules of their own'
begin;
do $$
declare cat uuid; item uuid; for_customers uuid; for_resellers uuid; f1 uuid;
begin
  perform t.as_service();
  update public.contacts set is_reseller = true where id = t.bo();
  cat := t.rcat('service', 'Hair F9');
  item := t.ritem(cat, 'service', 'Braids F9');
  for_customers := t.rule(null, 1, '{"kind":"friends","audience":"customers"}');
  for_resellers := t.rule(null, 1, '{"kind":"friends","audience":"resellers","percent":20}');
  f1 := t.friend('Friend Of Bo', '+237692700001', t.bo());
  perform t.sale(f1, now() - interval '30 minutes', item, 10000);
  perform t.settle();
  assert (select count(*) from public.reward_grants where contact_id = t.bo() and rule_id = for_resellers and status = 'pending') = 1, 'the reseller''s rule';
  assert (select count(*) from public.reward_grants where contact_id = t.bo() and rule_id = for_customers) = 0, 'not the customers''';
end $$;
rollback;

\echo '== F10 the rules of visits, items and sales are untouched by the new state'
begin;
do $$
declare cat uuid; item uuid; rule uuid;
begin
  perform t.as_service();
  cat := t.rcat('service', 'Hair F10');
  item := t.ritem(cat, 'service', 'Braids F10');
  rule := t.rule(cat, 2, '{"percent":10}');
  perform t.rvisit(t.ada(), now() - interval '2 hours', item);
  perform t.rvisit(t.ada(), now() - interval '1 hour', item);
  perform t.settle();
  assert (select count(*) from public.reward_grants where contact_id = t.ada() and rule_id = rule and status = 'available') = 1, 'a reward of visits is a reward at once';
  assert not exists (select 1 from public.reward_grants where status = 'pending');
end $$;
rollback;

\echo '== F10 a reward that waits is looked at again: with every rule off, and when the owner decides after the amount paid was edited'
begin;
do $$
declare cat uuid; item uuid; rule uuid; f1 uuid; f2 uuid; v1 uuid; v2 uuid;
begin
  perform t.as_service();
  cat := t.rcat('service', 'Hair F10');
  item := t.ritem(cat, 'service', 'Braids F10');
  rule := t.rule(null, 2, '{"kind":"friends","audience":"customers"}');
  f1 := t.friend('Friend A', '+237692800001', t.ada());
  f2 := t.friend('Friend B', '+237692800002', t.ada());
  v1 := t.sale(f1, now() - interval '50 minutes', item, 10000);
  v2 := t.sale(f2, now() - interval '40 minutes', item, 10000);
  perform t.settle();
  assert (select count(*) from public.reward_grants where contact_id = t.ada() and status = 'pending') = 1;
  -- Every rule off, and a friend's visit cancelled: it goes away all the same.
  update public.reward_rules set active = false where id = rule;
  update public.visits set status = 'cancelled', cancelled_at = now() where id = v2;
  perform t.settle();
  assert (select count(*) from public.reward_grants where contact_id = t.ada() and status = 'pending') = 0, 'no rule is on, and still it goes away';
  update public.visits set status = 'completed', cancelled_at = null where id = v2;
  update public.reward_rules set active = true where id = rule;
  perform t.settle();
  assert (select count(*) from public.reward_grants where contact_id = t.ada() and status = 'pending') = 1, 'and it comes back with the rule on again and the visit back';
end $$;
rollback;

begin;
do $$
declare cat uuid; item uuid; rule uuid; f1 uuid; f2 uuid; v1 uuid; g uuid;
begin
  perform t.as_service();
  cat := t.rcat('service', 'Hair F10b');
  item := t.ritem(cat, 'service', 'Braids F10b');
  insert into public.reward_rules (business_id, kind, needed, reward_kind, reward_percent, min_spend, active) values (t.a(), 'friends', 2, 'percent', 10, 5000, true) returning id into rule;
  f1 := t.friend('Friend A', '+237692810001', t.ada());
  f2 := t.friend('Friend B', '+237692810002', t.ada());
  v1 := t.sale(f1, now() - interval '50 minutes', item, 10000);
  perform t.sale(f2, now() - interval '40 minutes', item, 10000);
  perform t.settle();
  select id into g from public.reward_grants where contact_id = t.ada() and status = 'pending';
  assert g is not null, 'waiting';
  -- A friend's amount paid is edited down (no visit is saved, so nothing looks again): the owner's approval looks again and refuses.
  update public.visits set amount_paid = 100 where id = v1;
  assert not t.decide(g, true), 'the friends do not all count any more: nothing is approved';
  assert (select status from public.reward_grants where id = g) = 'withdrawn', 'it went away';
  assert (select count(*) from public.push_outbox where kind = 'reward') = 0, 'nobody was told';
  -- (Neither approve nor decline is no decision.)
  assert t.hint_of(format('select public.decide_pending_reward(%L, null)', gen_random_uuid())) = '22023:', 'approve or decline';
end $$;
rollback;

\echo '== F11 an approved reward is the customer''s; a declined one counts the friends who came while it waited for the next card'
begin;
do $$
declare cat uuid; item uuid; rule uuid; f1 uuid; f2 uuid; f3 uuid; f4 uuid; f5 uuid; v1 uuid; g uuid; g2 uuid; r jsonb;
begin
  perform t.as_service();
  cat := t.rcat('service', 'Hair F11');
  item := t.ritem(cat, 'service', 'Braids F11');
  rule := t.rule(null, 2, '{"kind":"friends","audience":"customers","percent":10,"days":30}');
  f1 := t.friend('Friend A', '+237692820001', t.ada());
  f2 := t.friend('Friend B', '+237692820002', t.ada());
  v1 := t.sale(f1, now() - interval '50 minutes', item, 10000);
  perform t.sale(f2, now() - interval '40 minutes', item, 10000);
  perform t.settle();
  select id into g from public.reward_grants where contact_id = t.ada() and status = 'pending';
  -- Approved: from then it is theirs. A friend's visit cancelled afterwards does not take it back.
  update public.reward_grants set earned_at = now() - interval '5 days' where id = g;
  assert t.decide(g, true);
  assert (select approved_at is not null and earned_at > now() - interval '1 minute' from public.reward_grants where id = g), 'earned now, as far as the customer is concerned';
  update public.visits set status = 'cancelled', cancelled_at = now() where id = v1;
  perform t.settle();
  assert (select status from public.reward_grants where id = g) = 'available', 'an approved reward stays';
  -- A second card with new friends (a friend counts once, by their first visit): the owner declines while a third came meanwhile.
  update public.reward_grants set status = 'used', used_at = now() where id = g;
  f3 := t.friend('Friend C', '+237692820003', t.ada());
  f4 := t.friend('Friend D', '+237692820004', t.ada());
  f5 := t.friend('Friend E', '+237692820005', t.ada());
  perform t.sale(f3, now() + interval '1 minute', item, 10000);
  perform t.sale(f4, now() + interval '2 minutes', item, 10000);
  perform t.settle();
  select id into g2 from public.reward_grants where contact_id = t.ada() and status = 'pending';
  assert g2 is not null, 'a second one waits';
  perform t.sale(f5, now() + interval '3 minutes', item, 10000);
  perform t.settle();
  assert t.decide(g2, false, '0c', 'not enough');
  assert (select counted = 1 from private.reward_progress(t.ada()) where rule_id = rule), 'the friend who came while it waited counts for the next card';
end $$;
rollback;

\echo '== F12 the board and the lists: those who brought friends are on it, a waiting reward shows no code, the owner sees numbers and business days, the customer is told the minimum'
begin;
do $$
declare cat uuid; item uuid; rule uuid; f1 uuid; f2 uuid; f3 uuid; r jsonb; c jsonb;
begin
  perform t.as_service();
  cat := t.rcat('service', 'Hair F12');
  item := t.ritem(cat, 'service', 'Braids F12');
  update public.business_settings set timezone = 'Africa/Douala', customer_app_enabled = true where business_id = t.a();
  insert into public.reward_rules (business_id, kind, needed, reward_kind, reward_percent, min_spend, active) values (t.a(), 'friends', 3, 'percent', 10, 5000, true) returning id into rule;
  f1 := t.friend('Friend A', '+237692830001', t.ada());
  f2 := t.friend('Friend B', '+237692830002', t.ada());
  f3 := t.friend('Friend C', '+237692830003', t.ada());
  perform t.sale(f1, now() - interval '50 minutes', item, 10000);
  perform t.sale(f2, now() - interval '40 minutes', item, 10000);
  perform t.settle();
  set local role authenticated; perform t.as_user('0b', t.a());
  r := public.reward_board();
  reset role;
  assert exists (select 1 from jsonb_array_elements(r -> 'close') e where e ->> 'contact_id' = t.ada()::text and (e ->> 'counted') = '2'), 'on the board with two of three friends: ' || r::text;
  perform t.sale(f3, now() - interval '30 minutes', item, 10000);
  perform t.settle();
  set local role authenticated; perform t.as_user('0b', t.a());
  r := public.reward_board();
  reset role;
  assert r #>> '{earned,0,status}' = 'pending' and r #>> '{earned,0,code}' is null, 'the team does not see a code for what waits: ' || r::text;
  set local role authenticated; perform t.as_user('0c', t.a());
  c := public.pending_rewards();
  reset role;
  assert c #>> '{0,phone}' is not null and c #>> '{0,friends,0,phone}' is not null and (c #>> '{0,friends,0,on}') ~ '^\d{4}-\d{2}-\d{2}$' and (c #>> '{0,earned_on}') ~ '^\d{4}-\d{2}-\d{2}$', 'numbers, and days of the business: ' || c::text;
  assert jsonb_array_length(c -> 0 -> 'friends') = 3;
  -- A friend whose visit is cancelled is no longer listed, even before the reward is looked at again.
  update public.visits set status = 'cancelled', cancelled_at = now() where contact_id = f3;
  set local role authenticated; perform t.as_user('0c', t.a());
  c := public.pending_rewards();
  reset role;
  assert jsonb_array_length(c -> 0 -> 'friends') = 2, 'a cancelled visit is not a friend to approve: ' || c::text;
  update public.visits set status = 'completed', cancelled_at = null where contact_id = f3;
  -- The customer's card says what is asked to be paid.
  c := public.customer_rewards(t.a(), t.ada());
  assert (c #>> '{cards,0,min_spend}') = '5000', 'the customer is told: ' || c::text;
end $$;
rollback;

\echo '== F13 a reseller who also brought the buyer: moving the sale away still takes the sales reward back'
begin;
do $$
declare cat uuid; item uuid; rule uuid; buyer uuid; v uuid;
begin
  perform t.as_service();
  perform t.resellers();
  cat := t.rcat('product', 'Laptops F13');
  item := t.ritem(cat, 'product', 'ThinkPad F13');
  rule := t.rule(cat, 1, '{"kind":"sales","audience":"resellers","percent":5}');
  buyer := t.newcomer('Buyer F13', '+237692840001');
  assert t.broughtby(buyer, t.bo(), '0b'), 'Bo brought the buyer';
  v := t.sale(buyer, now() - interval '10 minutes', item, 50000);
  assert t.soldby(v, t.bo());
  perform t.settle();
  assert (select count(*) from public.reward_grants where contact_id = t.bo() and status = 'available') = 1, 'Bo earned it with the sale';
  assert t.soldby(v, 'c1000000-0000-4000-8000-0000000000d2'::uuid);
  perform t.settle();
  assert (select count(*) from public.reward_grants where contact_id = t.bo() and status = 'available') = 0, 'the sale is Di''s now: Bo''s reward goes, whoever brought the buyer';
end $$;
rollback;

\echo 'referral rewards: all passed'
