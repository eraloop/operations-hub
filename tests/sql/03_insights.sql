\set ON_ERROR_STOP on
-- Customer intelligence (migrations 20261209220000/20261209220100). Run after 01_assistant.sql and 02_studio.sql
-- (business A in UTC: owner …0c, staff …0b; business B: owner …0f; platform admin …0e).
set timezone = 'UTC';

-- A completed visit for a contact, `days` ago, with what was paid.
create or replace function t.visit(p_contact uuid, p_days numeric, p_paid integer default null) returns uuid language sql as $$
  insert into public.visits (business_id, contact_id, status, checked_in_at, completed_at, amount_paid)
  values ((select business_id from public.contacts where id = p_contact), p_contact, 'completed',
          now() - make_interval(secs => p_days * 86400), now() - make_interval(secs => p_days * 86400), p_paid)
  returning id;
$$;
create or replace function t.contact(p_id text, p_name text, p_opt_in boolean default true, p_business uuid default null) returns uuid language sql as $$
  insert into public.contacts (id, business_id, full_name, phone_e164, marketing_opt_in)
  values (('c1000000-0000-4000-8000-000000' || p_id)::uuid, coalesce(p_business, t.a()), p_name, '+23767' || lpad(p_id, 7, '0'), p_opt_in)
  returning id;
$$;
create or replace function t.cid(p_id text) returns uuid language sql immutable as $$ select ('c1000000-0000-4000-8000-000000' || p_id)::uuid $$;
create or replace function t.insight(p_id text) returns public.customer_insights language sql as $$
  select * from public.customer_insights where contact_id = t.cid(p_id)
$$;
grant execute on all functions in schema t to public;

\echo '== I0 privileges'
do $$
begin
  assert has_table_privilege('authenticated', 'public.customer_insights', 'select');
  assert not has_table_privilege('authenticated', 'public.customer_insights', 'insert')
     and not has_table_privilege('authenticated', 'public.customer_insights', 'update')
     and not has_table_privilege('authenticated', 'public.customer_insights', 'delete'), 'insights are computed, not written';
  assert not has_table_privilege('authenticated', 'private.insight_stats', 'select')
     and not has_table_privilege('service_role', 'private.insight_stats', 'select');
  assert not has_table_privilege('anon', 'public.customer_insights', 'select') and not has_table_privilege('anon', 'public.smart_groups', 'select');
  assert has_column_privilege('authenticated', 'public.smart_groups', 'rules', 'insert')
     and has_column_privilege('authenticated', 'public.smart_groups', 'archived_at', 'update')
     and not has_column_privilege('authenticated', 'public.smart_groups', 'business_id', 'update')
     and not has_table_privilege('authenticated', 'public.smart_groups', 'delete'), 'groups are archived, not deleted';
  assert has_column_privilege('authenticated', 'public.campaigns', 'target_group_id', 'update')
     and has_column_privilege('authenticated', 'public.automation_routines', 'repeat_after_days', 'update');
  assert has_function_privilege('authenticated', 'public.smart_group_contacts(text, uuid)', 'execute')
     and has_function_privilege('authenticated', 'public.smart_group_counts()', 'execute')
     and has_function_privilege('authenticated', 'public.contact_acquisition_sources()', 'execute')
     and has_function_privilege('authenticated', 'public.campaign_audience(text[], text, uuid)', 'execute');
  assert not has_function_privilege('service_role', 'public.smart_group_contacts(text, uuid)', 'execute')
     and not has_function_privilege('service_role', 'public.campaign_audience(text[], text, uuid)', 'execute')
     and not has_function_privilege('anon', 'public.smart_group_counts()', 'execute'), 'Row-Level Security decides: members only';
  assert has_function_privilege('service_role', 'public.routine_targets(uuid, integer)', 'execute')
     and not has_function_privilege('authenticated', 'public.routine_targets(uuid, integer)', 'execute');
  assert has_function_privilege('service_role', 'private.routine_targets_before_groups(uuid, integer)', 'execute')
     and not has_function_privilege('authenticated', 'private.routine_targets_before_groups(uuid, integer)', 'execute')
     and not has_function_privilege('authenticated', 'private.smart_group_targets(public.automation_routines, integer)', 'execute');
  assert not has_function_privilege('authenticated', 'private.refresh_business_insights(uuid)', 'execute')
     and not has_function_privilege('authenticated', 'private.refresh_contact_insight(uuid)', 'execute')
     and not has_function_privilege('service_role', 'private.refresh_due_insights(interval)', 'execute');
  assert exists (select 1 from cron.job where jobname = 'hub-customer-insights' and schedule = '*/5 * * * *'), 'the refresh job';
end $$;

\echo '== I1 the rhythm from the customer''s own visits; due back, about to leave, lost; refreshed on each change'
begin;
do $$
declare r public.customer_insights;
begin
  perform t.contact('000201', 'On Track');
  perform t.contact('000202', 'Due Dee');
  perform t.contact('000203', 'At Risk');
  perform t.contact('000204', 'Long Gone');
  perform t.visit(t.cid('000201'), 100); perform t.visit(t.cid('000201'), 70); perform t.visit(t.cid('000201'), 40); perform t.visit(t.cid('000201'), 10);
  perform t.visit(t.cid('000202'), 130); perform t.visit(t.cid('000202'), 100); perform t.visit(t.cid('000202'), 70); perform t.visit(t.cid('000202'), 40);
  perform t.visit(t.cid('000203'), 160); perform t.visit(t.cid('000203'), 130); perform t.visit(t.cid('000203'), 100); perform t.visit(t.cid('000203'), 50);
  perform t.visit(t.cid('000204'), 220); perform t.visit(t.cid('000204'), 190); perform t.visit(t.cid('000204'), 160); perform t.visit(t.cid('000204'), 100);

  r := t.insight('000201');
  assert (r.usual_gap_days, r.gap_basis, r.gaps_seen, r.visits_12m, r.risk_level, r.risk_score) = (30, 'personal', 3, 4, 'on_track', 0::smallint), r::text;
  assert abs(extract(epoch from r.expected_back_at - (now() + interval '20 days'))) < 5, 'expected back 30 days after the last visit';
  assert r.value_tier is null and r.value_score is null, 'no spending recorded: no value';
  r := t.insight('000202');
  assert (r.usual_gap_days, r.risk_level, r.risk_score) = (30, 'due', 33::smallint), r::text;
  r := t.insight('000203');
  assert (r.usual_gap_days, r.risk_level, r.risk_score) = (30, 'at_risk', 47::smallint), 'the middle gap, not the long one: ' || r::text;
  r := t.insight('000204');
  assert (r.risk_level, r.risk_score) = ('lost', 100::smallint), r::text;

  -- A booking: on its way back (and back to "due" when it is cancelled).
  insert into public.appointments (business_id, contact_id, service_name, start_time, end_time, status)
  values (t.a(), t.cid('000202'), 'Braids', date_trunc('hour', now()) + interval '3 days', date_trunc('hour', now()) + interval '3 days 2 hours', 'confirmed');
  r := t.insight('000202');
  assert (r.risk_level, r.risk_score) = ('booked', 0::smallint) and r.next_booking_at = r.expected_back_at, r::text;
  update public.appointments set status = 'cancelled' where contact_id = t.cid('000202');
  assert (t.insight('000202')).risk_level = 'due';

  -- Checked in now: here; a check-in left open for days does not count.
  insert into public.visits (business_id, contact_id, status, checked_in_at) values (t.a(), t.cid('000203'), 'checked_in', now() - interval '2 hours');
  assert (t.insight('000203')).risk_level = 'booked';
  update public.visits set checked_in_at = now() - interval '3 days' where contact_id = t.cid('000203') and status = 'checked_in';
  assert (t.insight('000203')).risk_level = 'at_risk', 'an abandoned check-in';

  -- Here today: the lost customer is on track at once.
  perform t.visit(t.cid('000204'), 0);
  r := t.insight('000204');
  assert r.risk_level = 'on_track' and r.visits_12m = 5, r::text;

  -- A visit cancelled after all: as if it never happened.
  update public.visits set status = 'cancelled' where contact_id = t.cid('000204') and completed_at > now() - interval '1 hour';
  assert (t.insight('000204')).risk_level = 'lost';
  delete from public.visits where contact_id = t.cid('000204');
  assert t.insight('000204') is null, 'no honored visit: no insight';
end $$;
rollback;

\echo '== I1b a suspended business, or one being deleted, is left alone'
begin;
do $$
begin
  perform t.contact('000251', 'Paused');
  update public.businesses set status = 'suspended' where id = t.a();
  perform t.visit(t.cid('000251'), 10);
  assert t.insight('000251') is null, 'nothing worked out while suspended';
  update public.businesses set status = 'active' where id = t.a();
  perform t.visit(t.cid('000251'), 5);
  assert (t.insight('000251')).visits_12m = 2;
end $$;
rollback;

\echo '== I2 without enough visits: the catalog''s advice, the category''s cycle, the business''s rhythm, a default'
begin;
do $$
declare r public.customer_insights; v_cat uuid; v_care uuid; v_item uuid; v_visit uuid; v_product uuid;
begin
  insert into public.catalog_categories (business_id, name, kind, inactivity_days) values (t.a(), 'Braids', 'service', 56) returning id into v_cat;
  insert into public.catalog_categories (business_id, name, kind) values (t.a(), 'Care', 'product') returning id into v_care;
  insert into public.catalog_items (business_id, category_id, item_type, name, price_amount, price_display, duration_mins, rebook_days)
  values (t.a(), v_cat, 'service', 'Knotless', 15000, 'fixed', 120, 21) returning id into v_item;
  insert into public.catalog_items (business_id, category_id, item_type, name, price_amount, price_display)
  values (t.a(), v_care, 'product', 'Gel', 3000, 'fixed') returning id into v_product;

  perform t.contact('000211', 'Once Catalog');
  v_visit := t.visit(t.cid('000211'), 10);
  insert into public.visit_items (business_id, visit_id, catalog_item_id, category_id, item_type, item_name, unit_price) values (t.a(), v_visit, v_item, v_cat, 'service', 'Knotless', 15000);
  r := t.insight('000211');
  assert (r.usual_gap_days, r.gap_basis, r.spend_12m) = (21, 'catalog', 15000::bigint), 'the item''s rebooking days; the items'' price when nothing was recorded as paid: ' || r::text;

  update public.catalog_items set rebook_days = null where id = v_item;
  perform private.refresh_contact_insight(t.cid('000211'));
  assert ((t.insight('000211')).usual_gap_days, (t.insight('000211')).gap_basis) = (56, 'category');

  perform t.contact('000212', 'Once Plain');
  perform t.visit(t.cid('000212'), 10);
  r := t.insight('000212');
  assert (r.usual_gap_days, r.gap_basis) = (42, 'default'), 'six weeks for services: ' || r::text;

  perform t.contact('000213', 'Products Only');
  v_visit := t.visit(t.cid('000213'), 10, 3000);
  insert into public.visit_items (business_id, visit_id, catalog_item_id, category_id, item_type, item_name, unit_price) values (t.a(), v_visit, v_product, v_care, 'product', 'Gel', 3000);
  assert ((t.insight('000213')).usual_gap_days, (t.insight('000213')).gap_basis) = (90, 'default'), 'three months for products';

  -- A product bought between two services does not count in the rhythm.
  perform t.contact('000214', 'Mixed');
  perform t.visit(t.cid('000214'), 60); perform t.visit(t.cid('000214'), 30); perform t.visit(t.cid('000214'), 0);
  v_visit := t.visit(t.cid('000214'), 45, 3000);
  insert into public.visit_items (business_id, visit_id, catalog_item_id, item_type, item_name, unit_price) values (t.a(), v_visit, v_product, 'product', 'Gel', 3000);
  r := t.insight('000214');
  assert (r.usual_gap_days, r.gaps_seen) = (30, 2), r::text;

  -- Five customers with their own rhythm (40 days): the business's rhythm for a newcomer, from the full refresh.
  for i in 1..5 loop
    perform t.contact('00022' || i, 'Rhythm ' || i);
    perform t.visit(t.cid('00022' || i), 85); perform t.visit(t.cid('00022' || i), 45); perform t.visit(t.cid('00022' || i), 5);
  end loop;
  perform private.refresh_business_insights(t.a());
  r := t.insight('000212');
  assert (r.usual_gap_days, r.gap_basis) = (40, 'business'), r::text;
  -- Same day twice is one visit; a change later in the day uses the business's rhythm as last worked out.
  perform t.visit(t.cid('000212'), 9.9);
  assert ((t.insight('000212')).gaps_seen, (t.insight('000212')).gap_basis, (t.insight('000212')).usual_gap_days) = (0, 'business', 40);
end $$;
rollback;

\echo '== I3 value by spending: VIP is the top 10% and above the middle; ties and no spending do not make VIPs'
begin;
do $$
declare r public.customer_insights;
begin
  for i in 1..10 loop
    perform t.contact(lpad((300 + i)::text, 6, '0'), 'Spender ' || i);
    perform t.visit(t.cid(lpad((300 + i)::text, 6, '0')), 20, i * 10000);
  end loop;
  perform private.refresh_business_insights(t.a());
  assert ((t.insight('000310')).value_score, (t.insight('000310')).value_tier) = (100::smallint, 'vip');
  assert ((t.insight('000309')).value_score, (t.insight('000309')).value_tier) = (90::smallint, 'high');
  assert ((t.insight('000308')).value_tier, (t.insight('000307')).value_tier) = ('high', 'medium');
  assert ((t.insight('000304')).value_tier, (t.insight('000303')).value_tier) = ('medium', 'low');
  assert (select count(*) from public.customer_insights where business_id = t.a() and value_tier = 'vip') = 1;

  -- A new big spender: placed among the others at once, by the business's tiers as last worked out.
  perform t.contact('000320', 'Big');
  perform t.visit(t.cid('000320'), 1, 500000);
  r := t.insight('000320');
  assert (r.value_score, r.value_tier, r.spend_12m) = (100::smallint, 'vip', 500000::bigint), r::text;

  -- Spending of more than a year ago: no value.
  perform t.contact('000321', 'Old Spender');
  perform t.visit(t.cid('000321'), 400, 900000);
  r := t.insight('000321');
  assert r.value_score is null and r.value_tier is null and r.visits_12m = 0 and r.risk_level = 'lost', r::text;
end $$;
rollback;

begin;
do $$
begin
  -- Eight small spenders, one middle, one big: the big one only is VIP, the small ones are not "high".
  for i in 1..8 loop
    perform t.contact(lpad((340 + i)::text, 6, '0'), 'Small ' || i);
    perform t.visit(t.cid(lpad((340 + i)::text, 6, '0')), 20, 5000);
  end loop;
  perform t.contact('000351', 'Middle'); perform t.visit(t.cid('000351'), 20, 10000);
  perform t.contact('000352', 'Big'); perform t.visit(t.cid('000352'), 20, 50000);
  perform private.refresh_business_insights(t.a());
  assert (select array_agg(distinct value_tier) from public.customer_insights where contact_id between t.cid('000341') and t.cid('000348')) = array['medium'];
  assert ((t.insight('000351')).value_tier, (t.insight('000352')).value_tier) = ('high', 'vip');
end $$;
rollback;

begin;
do $$
begin
  -- All spent the same: nobody stands out. Nobody recorded a price: no value at all (visits do not make VIPs).
  for i in 1..6 loop
    perform t.contact(lpad((330 + i)::text, 6, '0'), 'Same ' || i);
    perform t.visit(t.cid(lpad((330 + i)::text, 6, '0')), 20, 10000);
  end loop;
  for i in 1..4 loop
    perform t.contact(lpad((360 + i)::text, 6, '0'), 'Unpriced ' || i);
    for j in 1..i loop perform t.visit(t.cid(lpad((360 + i)::text, 6, '0')), 10 * j); end loop;
  end loop;
  perform private.refresh_business_insights(t.a());
  assert not exists (select 1 from public.customer_insights where business_id = t.a() and value_tier in ('vip', 'high')), 'all the same: no VIP';
  assert not exists (select 1 from public.customer_insights where contact_id between t.cid('000361') and t.cid('000364') and value_tier is not null);
end $$;
rollback;

\echo '== I4 smart groups: rules checked; spending rules are the owner''s; members; the current business only; tags renamed follow'
begin;
-- A shared history for this block.
select t.contact('000401', 'Vip Vera');
select t.contact('000402', 'Due Dan', false);
select t.contact('000403', 'Never Nia');
select t.contact('000404', 'Braids Bea');
select t.contact('000405', 'New Ned');
do $$
declare v_cat uuid; v_visit uuid;
begin
  insert into public.catalog_categories (business_id, name, kind) values (t.a(), 'Laptops', 'product') returning id into v_cat;
  perform set_config('t.cat', v_cat::text, true);
  for i in 1..9 loop
    perform t.contact(lpad((410 + i)::text, 6, '0'), 'Filler ' || i);
    perform t.visit(t.cid(lpad((410 + i)::text, 6, '0')), 5, 1000);
  end loop;
  perform t.visit(t.cid('000401'), 70, 100000); perform t.visit(t.cid('000401'), 40, 100000); perform t.visit(t.cid('000401'), 10, 100000);
  perform t.visit(t.cid('000402'), 130); perform t.visit(t.cid('000402'), 100); perform t.visit(t.cid('000402'), 70); perform t.visit(t.cid('000402'), 40);
  v_visit := t.visit(t.cid('000404'), 340, 500);
  insert into public.visit_items (business_id, visit_id, category_id, item_type, item_name, unit_price) values (t.a(), v_visit, v_cat, 'product', 'EliteBook', 500);
  perform t.visit(t.cid('000405'), 3, 1000);
  update public.contacts set tags = array['Walk-In'], acquisition_source = 'walk_in' where id = t.cid('000405');
  perform private.refresh_business_insights(t.a());
end $$;

set local role authenticated;
do $$
declare v_group uuid; v_other uuid; n integer;
begin
  perform t.as_user('0b', t.a());
  -- Rules are checked.
  foreach n in array array[1, 2, 3, 4, 5, 6, 7, 8, 9] loop
    begin
      insert into public.smart_groups (name, rules) values ('Bad ' || n, case n
        when 1 then '{}'::jsonb
        when 2 then '{"color": "red"}'
        when 3 then '{"bought_category_ids": ["not-a-uuid"]}'
        when 4 then '{"visited_min_days": 40, "visited_max_days": 10}'
        when 5 then '{"bought_min_days": 300}'
        when 6 then '{"risk_levels": ["at_risk", "at_risk"]}'
        when 7 then '{"min_visits": 2.5}'
        when 8 then '{"visited_min_days": 10.0}'
        else '{"value_tiers": ["gold"]}' end);
      raise exception 'rules % were accepted', n;
    exception when check_violation then null;
    end;
  end loop;

  insert into public.smart_groups (name, rules)
  values ('Laptop, 11 months ago', jsonb_build_object('bought_category_ids', jsonb_build_array(current_setting('t.cat')), 'bought_min_days', 330, 'bought_max_days', 365))
  returning id into v_group;
  begin
    insert into public.smart_groups (name, rules) values (' laptop, 11 MONTHS ago ', '{"min_visits": 2}');
    raise exception 'two groups with one name';
  exception when unique_violation then null;
  end;

  assert (select array_agg(full_name order by full_name) from public.smart_group_contacts(null, v_group)) = array['Braids Bea'], 'bought a laptop 340 days ago';
  assert (select array_agg(full_name order by full_name) from public.smart_group_contacts('vip')) = array['Vip Vera'];
  assert (select array_agg(full_name order by full_name) from public.smart_group_contacts('due')) = array['Due Dan'];
  assert (select array_agg(full_name order by full_name) from public.smart_group_contacts('new')) @> array['New Ned'];
  assert not exists (select 1 from public.smart_group_contacts('new') where full_name in ('Vip Vera', 'Due Dan'));
  assert (select array_agg(full_name order by full_name) from public.smart_group_contacts('never')) @> array['Never Nia']
     and not exists (select 1 from public.smart_group_contacts('never') where business_id <> t.a()), 'never visited, this business only';
  assert exists (select 1 from public.smart_group_contacts('regular') where full_name = 'Vip Vera');
  assert (select array_agg(source) from public.contact_acquisition_sources()) = array['walk_in'];

  -- A spending rule is the owner's: staff cannot add one, the owner can.
  begin
    insert into public.smart_groups (name, rules) values ('Walk-ins who spent', '{"tags": ["Walk-In"], "min_spend_12m": 1000}');
    raise exception 'staff grouped customers by spending';
  exception when insufficient_privilege then null;
  end;
  perform t.as_user('0c', t.a());
  insert into public.smart_groups (name, rules) values ('Walk-ins who spent', '{"tags": ["Walk-In"], "min_spend_12m": 1000}') returning id into v_other;
  assert (select array_agg(full_name) from public.smart_group_contacts(null, v_other)) = array['New Ned'];
  perform t.as_user('0b', t.a());
  update public.smart_groups set name = 'Walk-in spenders' where id = v_other;
  assert found, 'staff may rename it';
  begin
    update public.smart_groups set rules = '{"tags": ["Walk-In"], "min_spend_12m": 10000}' where id = v_other;
    raise exception 'staff changed the spending rule';
  exception when insufficient_privilege then null;
  end;

  -- A tag renamed: the groups that pick it follow.
  perform public.rename_contact_tag('Walk-In', 'Walk-in');
  assert (select rules -> 'tags' from public.smart_groups where id = v_other) = '["Walk-in"]'::jsonb;
  assert (select array_agg(full_name) from public.smart_group_contacts(null, v_other)) = array['New Ned'];

  -- Counts, and who can get marketing messages.
  assert (select (contacts, reachable) from public.smart_group_counts() where group_key = 'due') = (1::bigint, 0::bigint), 'Due Dan has no consent';
  assert (select contacts from public.smart_group_counts() where group_id = v_group) = 1;
  assert (select contacts from public.smart_group_counts() where group_key = 'vip') = 1;
  assert (select array_agg(group_key order by group_key) from public.contact_smart_groups(t.cid('000404')) where group_id is null) = array['lost'];
  assert exists (select 1 from public.contact_smart_groups(t.cid('000404')) where group_id = v_group);
  update public.smart_groups set archived_at = now() where id = v_other;
  assert not exists (select 1 from public.smart_group_counts() where group_id = v_other), 'archived groups are not counted';

  -- Another business's group and contacts stay out of sight.
  perform t.as_user('0f', t.b());
  assert not exists (select 1 from public.smart_group_contacts(null, v_group)), 'B cannot use A''s group';
  assert not exists (select 1 from public.smart_group_contacts('never') where business_id = t.a());
  assert not exists (select 1 from public.customer_insights where business_id = t.a());
  assert not exists (select 1 from public.contact_smart_groups(t.cid('000404')));
  update public.smart_groups set name = 'Mine now' where id = v_group;
  assert not found, 'B changed A''s group';
end $$;
rollback;

\echo '== I5 campaigns to a smart group: the builder''s count, the start, the audience fixed once sending'
begin;
select t.contact('000501', 'Due Opted');
select t.contact('000502', 'Due Not Opted', false);
select t.contact('000503', 'On Track');
insert into public.whatsapp_templates (id, business_id, meta_template_id, name, language, category, status)
values ('7e000000-0000-4000-8000-000000000001', t.a(), 'm-1', 'we_miss_you', 'en', 'marketing', 'approved'),
       ('7e000000-0000-4000-8000-000000000003', t.b(), 'm-3', 'theirs', 'en', 'marketing', 'approved');
do $$
declare v_cat uuid; v_visit uuid;
begin
  insert into public.catalog_categories (business_id, name, kind) values (t.a(), 'Braids', 'service') returning id into v_cat;
  perform set_config('t.cat', v_cat::text, true);
  perform t.visit(t.cid('000501'), 130); perform t.visit(t.cid('000501'), 100); perform t.visit(t.cid('000501'), 70);
  v_visit := t.visit(t.cid('000501'), 40);
  insert into public.visit_items (business_id, visit_id, category_id, item_type, item_name) values (t.a(), v_visit, v_cat, 'service', 'Knotless');
  perform t.visit(t.cid('000502'), 130); perform t.visit(t.cid('000502'), 100); perform t.visit(t.cid('000502'), 70); perform t.visit(t.cid('000502'), 40);
  perform t.visit(t.cid('000503'), 5);
end $$;
set local role authenticated;
do $$
declare v_campaign uuid; v_group uuid; v_bought uuid;
begin
  perform t.as_user('0b', t.a());
  assert (select (recipients, excluded) from public.campaign_audience('{}', 'due', null)) = (1::bigint, 1::bigint);
  insert into public.smart_groups (name, rules) values ('Due or at risk', '{"risk_levels": ["due", "at_risk"]}') returning id into v_group;
  assert (select (recipients, excluded) from public.campaign_audience('{}', null, v_group)) = (1::bigint, 1::bigint);
  insert into public.smart_groups (name, rules) values ('Had braids', jsonb_build_object('bought_category_ids', jsonb_build_array(current_setting('t.cat')))) returning id into v_bought;
  assert (select (recipients, excluded) from public.campaign_audience('{}', null, v_bought)) = (1::bigint, 0::bigint), 'a purchase rule';
  assert (select recipients from public.campaign_audience(array['Nobody'], 'due', null)) = 0, 'and the tags';
  begin
    insert into public.campaigns (name, template_id, target_group, target_group_id) values ('Both', '7e000000-0000-4000-8000-000000000001', 'due', v_group);
    raise exception 'two groups';
  exception when check_violation then null;
  end;
  begin
    insert into public.campaigns (name, template_id, target_group) values ('Odd', '7e000000-0000-4000-8000-000000000001', 'gold');
    raise exception 'unknown group';
  exception when check_violation then null;
  end;
  insert into public.campaigns (name, template_id, target_group_id, status, scheduled_for)
  values ('We miss you', '7e000000-0000-4000-8000-000000000001', v_group, 'scheduled', now() - interval '1 minute')
  returning id into v_campaign;
  perform set_config('t.campaign', v_campaign::text, true);
  perform set_config('t.group', v_group::text, true);
  perform set_config('t.bought', v_bought::text, true);
  -- Deleting the group from the app archives it: the scheduled campaign keeps its audience.
  update public.smart_groups set archived_at = now() where id = v_group;
end $$;
reset role;
set local role service_role;
do $$
declare r record;
begin
  perform t.as_service();
  select * into r from public.start_campaign(current_setting('t.campaign')::uuid);
  assert r.started and r.recipients = 1, r::text;
  assert (select array_agg(contact_id) from public.campaign_recipients where campaign_id = current_setting('t.campaign')::uuid) = array[t.cid('000501')];
end $$;
reset role;
set local role authenticated;
do $$
begin
  perform t.as_user('0b', t.a());
  begin
    update public.campaigns set target_group = 'vip', target_group_id = null where id = current_setting('t.campaign')::uuid;
    raise exception 'the audience changed while sending';
  exception when check_violation then null;
  end;
  -- B cannot aim a campaign at A's group.
  perform t.as_user('0f', t.b());
  begin
    insert into public.campaigns (name, template_id, target_group_id) values ('Theirs', '7e000000-0000-4000-8000-000000000003', current_setting('t.group')::uuid);
    raise exception 'B used A''s group';
  exception when foreign_key_violation then null;
  end;
end $$;
reset role;
-- A purchase rule at the start, too.
do $$
declare v_campaign uuid; r record;
begin
  perform t.as_service();
  insert into public.campaigns (business_id, name, template_id, target_group_id, status, scheduled_for)
  values (t.a(), 'Braids again', '7e000000-0000-4000-8000-000000000001', current_setting('t.bought')::uuid, 'scheduled', now() - interval '1 minute')
  returning id into v_campaign;
  select * into r from public.start_campaign(v_campaign);
  assert r.started and r.recipients = 1, r::text;
end $$;
rollback;

\echo '== I6 the smart-group automation: daily, consent, once (or again after N local days), sent means sent, the plan''s messages'
begin;
select t.contact('000601', 'Due One');
select t.contact('000602', 'Due Two');
select t.contact('000603', 'Due No Consent', false);
select t.contact('000604', 'Due Stopped');
-- A stop inside WhatsApp turns the consent off (contacts_normalize keeps the two together).
update public.contacts set marketing_opt_in = false, marketing_stopped_at = now() where id = t.cid('000604');
insert into public.whatsapp_templates (id, business_id, meta_template_id, name, language, category, status)
values ('7e000000-0000-4000-8000-000000000002', t.a(), 'm-2', 'come_back', 'fr', 'marketing', 'approved');
do $$
declare v_id text;
begin
  foreach v_id in array array['000601', '000602', '000603', '000604'] loop
    perform t.visit(t.cid(v_id), 130); perform t.visit(t.cid(v_id), 100); perform t.visit(t.cid(v_id), 70); perform t.visit(t.cid(v_id), 40);
  end loop;
end $$;
-- Constraints of the new type.
do $$
begin
  begin
    insert into public.automation_routines (business_id, name, type, send_time) values (t.a(), 'No group', 'smart_group', '00:00');
    raise exception 'a smart-group automation without a group';
  exception when check_violation then null;
  end;
  begin
    insert into public.automation_routines (business_id, name, type, send_time, target_group) values (t.a(), 'Birthday group', 'birthday', '00:00', 'vip');
    raise exception 'a birthday with a group';
  exception when check_violation then null;
  end;
  begin
    insert into public.automation_routines (business_id, name, type, send_time, target_group, repeat_after_days) values (t.a(), 'Too often', 'smart_group', '00:00', 'due', 3);
    raise exception 'every 3 days';
  exception when check_violation then null;
  end;
end $$;
insert into public.automation_routines (id, business_id, name, type, template_id, send_time, target_group, is_active)
values ('a7000000-0000-4000-8000-000000000001', t.a(), 'Due back', 'smart_group', '7e000000-0000-4000-8000-000000000002', '00:00', 'due', true);
insert into public.conversations (id, business_id, contact_id) values
  ('d1000000-0000-4000-8000-000000000601', t.a(), t.cid('000601')),
  ('d1000000-0000-4000-8000-000000000602', t.a(), t.cid('000602'));
set local role service_role;
do $$
declare v_keys text[]; v_ctx jsonb; v_msg uuid; v_used integer;
  r constant uuid := 'a7000000-0000-4000-8000-000000000001';
begin
  perform t.as_service();
  select array_agg(dedupe_key order by contact_id), (array_agg(context order by contact_id))[1] into v_keys, v_ctx
    from public.routine_targets(r, 50);
  assert cardinality(v_keys) = 2, 'consent, and not stopped: ' || coalesce(v_keys::text, 'none');
  assert v_keys[1] = format('group:%s:%s:%s', r, t.cid('000601'), to_char(now(), 'YYYYMMDD')), v_keys[1];
  assert v_ctx ->> 'first_name' = 'Due' and (v_ctx ->> 'weeks_since_last_visit')::int = 5 and v_ctx ->> 'last_visit_date' is not null, v_ctx::text;
  assert exists (select 1 from public.due_routines() where id = r), 'due';

  -- Sent to Due One 40 days ago: once only, never again.
  insert into public.messages (business_id, conversation_id, direction, type, content, status, automation_routine_id, dedupe_key, wamid, created_at)
  values (t.a(), 'd1000000-0000-4000-8000-000000000601', 'outbound', 'template', 'Revenez', 'sent', r, 'group:x:1', 'wamid.old-1', now() - interval '40 days')
  returning id into v_msg;
  assert (select count(*) from public.routine_targets(r, 50)) = 1;
  -- Meta took it, then reported it failed (e.g. not delivered): still sent, not sent and paid for again.
  update public.messages set status = 'failed' where id = v_msg;
  assert (select count(*) from public.routine_targets(r, 50)) = 1, 'a message Meta took counts as sent';
  -- Or again after 40 days (local days: the 40th day is enough), not after 41.
  update public.automation_routines set repeat_after_days = 40 where id = r;
  assert (select count(*) from public.routine_targets(r, 50)) = 2, 'again on the 40th day';
  update public.automation_routines set repeat_after_days = 41 where id = r;
  assert (select count(*) from public.routine_targets(r, 50)) = 1;
  update public.automation_routines set repeat_after_days = null where id = r;

  -- A send that failed before Meta took it is tried again; a reservation in its lease is not; one left past its lease is.
  delete from public.messages where id = v_msg;
  insert into public.messages (business_id, conversation_id, direction, type, content, status, automation_routine_id, dedupe_key)
  values (t.a(), 'd1000000-0000-4000-8000-000000000601', 'outbound', 'template', 'Revenez', 'failed', r, 'group:x:2')
  returning id into v_msg;
  assert (select count(*) from public.routine_targets(r, 50)) = 2, 'failed before Meta: tried again';
  delete from public.messages where id = v_msg;
  insert into public.messages (business_id, conversation_id, direction, type, content, status, automation_routine_id, dedupe_key)
  values (t.a(), 'd1000000-0000-4000-8000-000000000601', 'outbound', 'template', 'Revenez', 'pending', r, 'group:x:3')
  returning id into v_msg;
  assert (select count(*) from public.routine_targets(r, 50)) = 1, 'being sent now';
  -- (an update stamps updated_at with now(): a reservation left 10 minutes ago is written as such)
  delete from public.messages where id = v_msg;
  insert into public.messages (business_id, conversation_id, direction, type, content, status, automation_routine_id, dedupe_key, updated_at)
  values (t.a(), 'd1000000-0000-4000-8000-000000000601', 'outbound', 'template', 'Revenez', 'pending', r, 'group:x:3', now() - interval '10 minutes')
  returning id into v_msg;
  assert (select count(*) from public.routine_targets(r, 50)) = 2, 'a reservation past its lease: tried again';

  -- Meta accepted it: a campaign message of the month.
  v_used := private.campaign_messages_used(t.a(), private.business_month(t.a(), now()));
  update public.messages set status = 'sent', wamid = 'wamid.group-1' where id = v_msg;
  assert private.campaign_messages_used(t.a(), private.business_month(t.a(), now())) = v_used + 1, 'counted';
  update public.messages set status = 'delivered' where id = v_msg;
  assert private.campaign_messages_used(t.a(), private.business_month(t.a(), now())) = v_used + 1, 'once';

  -- The month's messages used up and no extra ones: nobody.
  insert into public.plan_usage (business_id, month, campaign_messages) values (t.a(), private.business_month(t.a(), now()), 300)
  on conflict (business_id, month) do update set campaign_messages = 300;
  assert not exists (select 1 from public.routine_targets(r, 50)), 'within the plan';
  update public.business_plans set extra_messages = 1 where business_id = t.a();
  assert (select count(*) from public.routine_targets(r, 50)) = 1, 'the extra one';
  insert into public.messages (business_id, conversation_id, direction, type, content, status, automation_routine_id, dedupe_key)
  values (t.a(), 'd1000000-0000-4000-8000-000000000602', 'outbound', 'template', 'Revenez', 'pending', r, 'group:x:4')
  returning id into v_msg;
  update public.messages set status = 'sent', wamid = 'wamid.group-2' where id = v_msg;
  assert (select extra_messages from public.business_plans where business_id = t.a()) = 0, 'an extra message used';

  -- Done for today.
  perform public.complete_routine_run(r);
  assert not exists (select 1 from public.routine_targets(r, 50)), 'once a day';
  assert not exists (select 1 from public.due_routines() where id = r), 'not due again today';
end $$;
reset role;
-- A day with nobody to message is closed at its time too (not reopened when someone joins the group later).
do $$
declare r constant uuid := 'a7000000-0000-4000-8000-000000000003';
begin
  insert into public.automation_routines (id, business_id, name, type, template_id, send_time, target_group, is_active)
  values (r, t.a(), 'VIP thanks', 'smart_group', '7e000000-0000-4000-8000-000000000002', '00:00', 'vip', true);
  assert exists (select 1 from public.due_routines() where id = r), 'due at its time, even with nobody';
  assert not exists (select 1 from public.routine_targets(r, 50));
  assert public.complete_routine_run(r), 'the day is closed';
  assert not exists (select 1 from public.due_routines() where id = r);
  -- Before its time: not due, and a run does not close the day.
  update public.automation_routines set send_time = '23:59', last_run_at = null where id = r;
  if (now() at time zone 'UTC')::time < '23:59' then
    assert not exists (select 1 from public.due_routines() where id = r);
    perform public.complete_routine_run(r);
    assert (select last_run_at from public.automation_routines where id = r) is null, 'not closed before its time';
  end if;
end $$;
-- A deleted custom group sends nothing.
do $$
declare v_group uuid; r constant uuid := 'a7000000-0000-4000-8000-000000000004';
begin
  insert into public.smart_groups (business_id, name, rules) values (t.a(), 'Due', '{"risk_levels": ["due"]}') returning id into v_group;
  insert into public.automation_routines (id, business_id, name, type, template_id, send_time, target_group_id, is_active)
  values (r, t.a(), 'Custom', 'smart_group', '7e000000-0000-4000-8000-000000000002', '00:00', v_group, true);
  update public.plan_usage set campaign_messages = 0 where business_id = t.a();
  assert (select count(*) from public.routine_targets(r, 50)) = 2;
  update public.smart_groups set archived_at = now() where id = v_group;
  assert not exists (select 1 from public.routine_targets(r, 50)), 'archived: nothing';
end $$;
-- The other automations go on as before (a birthday today).
do $$
begin
  -- (Born today, in a leap year: also right on 29 February.)
  update public.contacts set birth_date = make_date(1996, extract(month from now())::int, extract(day from now())::int) where id = t.cid('000602');
  insert into public.automation_routines (id, business_id, name, type, template_id, send_time, is_active)
  values ('a7000000-0000-4000-8000-000000000002', t.a(), 'Birthday', 'birthday', '7e000000-0000-4000-8000-000000000002', '00:00', true);
  assert (select array_agg(contact_id) from public.routine_targets('a7000000-0000-4000-8000-000000000002', 50)) = array[t.cid('000602')];
end $$;
rollback;

\echo '== I7 the nightly refresh: each business after its local midnight, once; a suspended one left alone'
begin;
do $$
begin
  perform t.contact('000701', 'In B', true, t.b());
  perform t.visit(t.cid('000701'), 10);
  update public.customer_insights set refreshed_at = now() - interval '2 days' where contact_id = t.cid('000701');
  insert into private.insight_stats (business_id, refreshed_at) values (t.b(), now() - interval '2 days')
  on conflict (business_id) do update set refreshed_at = excluded.refreshed_at;
  update public.businesses set status = 'suspended' where id = t.b();
  perform private.refresh_due_insights(interval '1 minute');
  assert (t.insight('000701')).refreshed_at < now() - interval '1 day', 'suspended: left alone';
  update public.businesses set status = 'active' where id = t.b();
  perform private.refresh_due_insights(interval '1 minute');
  assert (t.insight('000701')).refreshed_at = now() and (select refreshed_at from private.insight_stats where business_id = t.b()) = now();
  assert private.refresh_due_insights(interval '1 minute') = 0, 'once a night';
  -- A business whose midnight has not come since its last refresh waits: here a day ahead of UTC.
  update public.business_settings set timezone = 'Pacific/Kiritimati' where business_id = t.b();
  update private.insight_stats set refreshed_at = (date_trunc('day', now() at time zone 'Pacific/Kiritimati') at time zone 'Pacific/Kiritimati') + interval '1 minute'
   where business_id = t.b();
  assert private.refresh_due_insights(interval '1 minute') = 0;
end $$;
rollback;

\echo 'insights: all passed'
