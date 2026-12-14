\set ON_ERROR_STOP on
-- Follow-ups and loyalty (migrations 20261210100000/20261210100100). Run after 03_insights.sql (its t.visit, t.contact, t.cid).
set timezone = 'UTC';

\echo '== L0 privileges'
do $$
begin
  assert not has_column_privilege('authenticated', 'public.business_settings', 'loyalty_enabled', 'update')
     and not has_column_privilege('authenticated', 'public.business_settings', 'loyalty_every', 'update')
     and not has_column_privilege('authenticated', 'public.business_settings', 'loyalty_discount_percent', 'update')
     and not has_column_privilege('authenticated', 'public.business_settings', 'loyalty_valid_days', 'update')
     and not has_column_privilege('authenticated', 'public.business_settings', 'loyalty_started_at', 'update'), 'the old card is the database''s now: rewards replaced it (20261214120000)';
  assert has_column_privilege('authenticated', 'public.automation_routines', 'followup_config', 'update');
  assert not has_column_privilege('authenticated', 'public.winback_offers', 'kind', 'insert');
  assert has_function_privilege('authenticated', 'public.contact_loyalty(uuid)', 'execute')
     and not has_function_privilege('anon', 'public.contact_loyalty(uuid)', 'execute')
     and not has_function_privilege('service_role', 'public.contact_loyalty(uuid)', 'execute');
  assert has_function_privilege('service_role', 'private.visit_followup_targets(public.automation_routines, integer)', 'execute')
     and not has_function_privilege('authenticated', 'private.visit_followup_targets(public.automation_routines, integer)', 'execute');
  assert not has_function_privilege('authenticated', 'private.issue_loyalty_reward(uuid)', 'execute');
  assert not has_table_privilege('authenticated', 'public.winback_offers', 'update')
     and not has_column_privilege('authenticated', 'public.winback_offers', 'status', 'update')
     and has_table_privilege('authenticated', 'public.winback_offers', 'select'), 'offers change through checkout only';
end $$;

\echo '== L1 the old loyalty card: off by default, and no one in the team can switch it on (rewards replaced it); its own rules still hold'
begin;
do $$
begin
  assert (select loyalty_enabled from public.business_settings where business_id = t.a()) = false;
  update public.business_settings set loyalty_enabled = true, loyalty_every = 3, loyalty_discount_percent = 25 where business_id = t.a();
  assert (select loyalty_started_at = date_trunc('day', now() at time zone timezone) at time zone timezone
            from public.business_settings where business_id = t.a()), 'from the start of today, local time';
  begin
    update public.business_settings set loyalty_every = 1 where business_id = t.a();
    raise exception 'every visit rewarded';
  exception when check_violation then null;
  end;
  -- Off and on again: the start (and the customers' progress) stays.
  update public.business_settings set loyalty_enabled = false where business_id = t.a();
  update public.business_settings set loyalty_enabled = true where business_id = t.a();
  assert (select loyalty_started_at = date_trunc('day', now() at time zone timezone) at time zone timezone
            from public.business_settings where business_id = t.a());
end $$;
rollback;
begin;
set local role authenticated;
do $$
declare u text;
begin
  foreach u in array array['0b', '0c'] loop
    perform t.as_user(u, t.a());
    begin
      update public.business_settings set loyalty_enabled = true where business_id = t.a();
      raise exception 'the team switched the old card on';
    exception when insufficient_privilege then null;
    end;
  end loop;
end $$;
rollback;

\echo '== L2 a reward after N-1 visits with a service, one at a time, used at checkout, then the count starts again'
begin;
-- The card started 20 days ago: every 3rd visit gets 25% off.
update public.business_settings set loyalty_enabled = true, loyalty_every = 3, loyalty_discount_percent = 25, loyalty_valid_days = 30 where business_id = t.a();
update public.business_settings set loyalty_started_at = now() - interval '20 days' where business_id = t.a();
select t.contact('000801', 'Loyal Lou');
select t.contact('000802', 'Products Pat');
do $$
declare v_care uuid; v_gel uuid; v_visit uuid;
begin
  perform t.visit(t.cid('000801'), 25);          -- before the card: does not count
  perform t.visit(t.cid('000801'), 15);
  insert into public.catalog_categories (business_id, name, kind) values (t.a(), 'Care', 'product') returning id into v_care;
  insert into public.catalog_items (business_id, category_id, item_type, name, price_amount, price_display) values (t.a(), v_care, 'product', 'Gel', 3000, 'fixed') returning id into v_gel;
  perform set_config('t.gel', v_gel::text, true);
  -- Two product-only purchases: they do not count.
  for i in 1..2 loop
    v_visit := t.visit(t.cid('000802'), 10 - i, 3000);
    insert into public.visit_items (business_id, visit_id, catalog_item_id, item_type, item_name, unit_price) values (t.a(), v_visit, v_gel, 'product', 'Gel', 3000);
  end loop;
end $$;
set constraints all immediate;  -- the card is worked out at the end of the transaction
set constraints all deferred;
do $$
declare r record;
begin
  select * into r from public.contact_loyalty(t.cid('000801'));
  assert (r.enabled, r.every, r.visits, r.reward_id) is not distinct from (true, 3, 1, null::uuid), r::text;
  assert not exists (select 1 from public.winback_offers where contact_id = t.cid('000802')), 'product-only visits do not count';
  assert (select visits from public.contact_loyalty(t.cid('000802'))) = 0;
  perform t.visit(t.cid('000801'), 5);
end $$;
set constraints all immediate;
set constraints all deferred;
do $$
declare o public.winback_offers; r record;
begin
  select * into o from public.winback_offers where contact_id = t.cid('000801');
  assert (o.kind, o.status, o.discount_percent, o.valid_until) = ('loyalty', 'issued', 25::smallint, (now()::date + 30)), o::text;
  assert o.code ~ '^FID[0-9A-F]{5}$', o.code;
  select * into r from public.contact_loyalty(t.cid('000801'));
  assert r.visits is null and r.reward_id = o.id and r.reward_code = o.code and r.discount_percent = 25, r::text;
  -- The owner lowers the discount: the reward waiting keeps its 25%.
  update public.business_settings set loyalty_discount_percent = 10 where business_id = t.a();
  assert (select discount_percent from public.contact_loyalty(t.cid('000801'))) = 25;
  update public.business_settings set loyalty_discount_percent = 25 where business_id = t.a();
  -- Another visit without using it: still one reward.
  perform t.visit(t.cid('000801'), 4);
end $$;
set constraints all immediate;
set constraints all deferred;
do $$
begin
  assert (select count(*) from public.winback_offers where contact_id = t.cid('000801')) = 1, 'one at a time';
end $$;
-- Given at an earlier checkout (here all is one transaction: a minute before).
update public.winback_offers set created_at = now() - interval '1 minute' where contact_id = t.cid('000801');
-- Used at checkout by staff: 25% off, and the count starts after that visit.
set local role authenticated;
do $$
declare v_visit uuid; v_offer uuid;
begin
  perform t.as_user('0b', t.a());
  select id into v_offer from public.winback_offers where contact_id = t.cid('000801');
  -- Not on the visit that earned it (nor an older one), nor on another customer's visit.
  begin
    perform public.save_staff_visit((select id from public.visits where contact_id = t.cid('000801') and completed_at = now() - interval '5 days'),
      t.cid('000801'), 'completed', '[]'::jsonb, null, null, v_offer);
    raise exception 'used on the visit that earned it';
  exception when check_violation then null;
  end;
  begin
    perform public.redeem_winback_offer(v_offer, (select id from public.visits where contact_id = t.cid('000802') limit 1));
    raise exception 'used on another customer''s visit';
  exception when check_violation then null;
  end;
  assert (select status from public.winback_offers where id = v_offer) = 'issued';
  v_visit := public.save_staff_visit(null, t.cid('000801'), 'completed',
    '[{"item_name": "Knotless braids", "item_type": "service", "unit_price": 20000}]'::jsonb, null, null, v_offer);
  assert (select (amount_paid, discount_amount) from public.visits where id = v_visit) = (15000, 5000), 'the reward''s 25%';
  assert (select (status, redeemed_visit_id) from public.winback_offers where id = v_offer) = ('redeemed'::public.winback_offer_status, v_visit);
  -- Used stays used: no change by hand.
  begin
    update public.winback_offers set status = 'issued', redeemed_visit_id = null where id = v_offer;
    raise exception 'unused again by hand';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;
set constraints all immediate;
set constraints all deferred;
do $$
declare r record;
begin
  select * into r from public.contact_loyalty(t.cid('000801'));
  assert (r.visits, r.reward_id) is not distinct from (0, null::uuid), 'the visit that used it does not count toward the next: ' || r::text;
  perform t.visit(t.cid('000801'), -0.01);  -- the next two visits, just after
  perform t.visit(t.cid('000801'), -0.02);
end $$;
set constraints all immediate;
set constraints all deferred;
do $$
begin
  assert (select count(*) from public.winback_offers where contact_id = t.cid('000801') and status = 'issued') = 1, 'the next reward';
end $$;
rollback;

\echo '== L3 an unused reward that expired: the count starts from when it was given; the card off gives none'
begin;
update public.business_settings set loyalty_enabled = true, loyalty_every = 2 where business_id = t.a();
update public.business_settings set loyalty_started_at = now() - interval '200 days' where business_id = t.a();
select t.contact('000811', 'Forgetful Fay');
insert into public.winback_offers (business_id, contact_id, kind, code, discount_percent, service_or_category, valid_from, valid_until, created_at)
values (t.a(), t.cid('000811'), 'loyalty', 'FIDOLD01', 20, 'loyalty card', now()::date - 100, now()::date - 10, now() - interval '100 days');
do $$
begin
  perform t.visit(t.cid('000811'), 150);   -- before the old reward: does not count
  assert (select visits from public.contact_loyalty(t.cid('000811'))) = 0, 'counted from the old reward';
  update public.business_settings set loyalty_enabled = false where business_id = t.a();
  perform t.visit(t.cid('000811'), 5);
end $$;
set constraints all immediate;
set constraints all deferred;
do $$
begin
  assert (select count(*) from public.winback_offers where contact_id = t.cid('000811')) = 1, 'the card is off: no reward';
  update public.business_settings set loyalty_enabled = true where business_id = t.a();
  perform t.visit(t.cid('000811'), 1);
end $$;
set constraints all immediate;
do $$
begin
  assert (select count(*) from public.winback_offers where contact_id = t.cid('000811') and status = 'issued' and valid_until >= now()::date) = 1,
    'on again: the next visit earns it';
end $$;
rollback;

\echo '== L4 a reward marked used without a visit: the count starts from then'
begin;
update public.business_settings set loyalty_enabled = true, loyalty_every = 3 where business_id = t.a();
update public.business_settings set loyalty_started_at = now() - interval '200 days' where business_id = t.a();
select t.contact('000821', 'Paper Pam');
insert into public.winback_offers (business_id, contact_id, kind, code, discount_percent, service_or_category, valid_from, valid_until, created_at)
values (t.a(), t.cid('000821'), 'loyalty', 'FIDPAM02', 20, 'loyalty card', now()::date - 10, now()::date + 20, now() - interval '10 days');
select t.visit(t.cid('000821'), 5);   -- after it was given, before it was marked used
set local role authenticated;
do $$
begin
  perform t.as_user('0b', t.a());
  assert public.redeem_winback_offer((select id from public.winback_offers where contact_id = t.cid('000821')));
  assert (select visits from public.contact_loyalty(t.cid('000821'))) = 0, 'the visit before it was used does not count';
end $$;
reset role;
-- The visit that used a reward is deleted: the reward stays used.
do $$
declare v_visit uuid := t.visit(t.cid('000821'), 1);
begin
  update public.winback_offers set redeemed_visit_id = v_visit where contact_id = t.cid('000821');
end $$;
-- (Visits go with their customer, or by the server: members cannot delete them.)
set local role service_role;
do $$
begin
  perform t.as_service();
  delete from public.visits where id = (select redeemed_visit_id from public.winback_offers where contact_id = t.cid('000821'));
  assert found;
  assert (select (status, redeemed_visit_id) from public.winback_offers where contact_id = t.cid('000821'))
     is not distinct from ('redeemed'::public.winback_offer_status, null::uuid);
end $$;
rollback;

\echo '== L5 a full card without its reward (it was off when they came): the reward is given at check-in, for that visit'
begin;
update public.business_settings set loyalty_enabled = true, loyalty_every = 2, loyalty_discount_percent = 30 where business_id = t.a();
update public.business_settings set loyalty_started_at = now() - interval '200 days', loyalty_enabled = false where business_id = t.a();
select t.contact('000831', 'Back Bea');
select t.visit(t.cid('000831'), 20);
set constraints all immediate;
set constraints all deferred;
do $$
begin
  assert not exists (select 1 from public.winback_offers where contact_id = t.cid('000831')), 'the card was off';
  update public.business_settings set loyalty_enabled = true where business_id = t.a();
  assert (select (visits, reward_id) from public.contact_loyalty(t.cid('000831'))) is not distinct from (1, null::uuid), 'full, no reward yet';
end $$;
set local role authenticated;
do $$
begin
  perform t.as_user('0b', t.a());
  perform set_config('t.bea_visit', public.save_staff_visit(null, t.cid('000831'), 'checked_in', '[]'::jsonb)::text, true);
end $$;
reset role;
set constraints all immediate;
set constraints all deferred;
set local role authenticated;
do $$
declare v_offer uuid; v_visit uuid := current_setting('t.bea_visit')::uuid;
begin
  perform t.as_user('0b', t.a());
  select reward_id into v_offer from public.contact_loyalty(t.cid('000831'));
  assert v_offer is not null, 'given at check-in';
  perform public.save_staff_visit(v_visit, t.cid('000831'), 'completed',
    '[{"item_name": "Silk press", "item_type": "service", "unit_price": 10000}]'::jsonb, null, null, v_offer);
  assert (select (amount_paid, discount_amount) from public.visits where id = v_visit) = (7000, 3000), 'used on that visit';
  assert (select redeemed_visit_id from public.winback_offers where id = v_offer) = v_visit;
end $$;
reset role;
rollback;

\echo '== W1 win-back automations count win-back offers only, not loyalty rewards (cooldown, unanswered offers)'
begin;
insert into public.whatsapp_templates (id, business_id, meta_template_id, name, language, category, status) values
  ('7e000000-0000-4000-8000-000000000961', t.a(), 'm-961', 'we_miss_you', 'en', 'marketing', 'approved');
update public.automation_routines
   set is_active = true, template_id = '7e000000-0000-4000-8000-000000000961', send_time = '00:00',
       winback_config = '{"schedule": "rolling_daily", "inactivity_days": 30, "cooldown_days": 60, "max_unanswered": 1, "discount_percent": 15}'
 where business_id = t.a() and type = 'inactivity_winback';
select t.contact('000961', 'Away Ama'), t.contact('000962', 'Away Abe'), t.contact('000963', 'Product Pam');
select t.visit(t.cid('000961'), 40), t.visit(t.cid('000962'), 40), t.visit(t.cid('000963'), 60);
-- Ama's last visit filled her card (a reward then, unused); Pam's reward came after her last service visit (expired since).
insert into public.winback_offers (business_id, contact_id, kind, code, discount_percent, service_or_category, valid_from, valid_until, created_at) values
  (t.a(), t.cid('000961'), 'loyalty', 'FIDAMA01', 20, 'loyalty card', now()::date - 40, now()::date + 50, now() - interval '40 days'),
  (t.a(), t.cid('000963'), 'loyalty', 'FIDPAM01', 20, 'loyalty card', now()::date - 50, now()::date - 36, now() - interval '50 days');
set local role service_role;
do $$
begin
  perform t.as_service();
  assert (select array_agg(ct.full_name order by ct.full_name)
            from public.routine_targets((select id from public.automation_routines where business_id = t.a() and type = 'inactivity_winback'), 1000) x
            join public.contacts ct on ct.id = x.contact_id
           where ct.id in (t.cid('000961'), t.cid('000962'), t.cid('000963'))) = array['Away Abe', 'Away Ama', 'Product Pam'];
end $$;
rollback;

\echo '== F1 the after-a-visit automation: its settings are checked'
begin;
do $$
declare n integer;
begin
  foreach n in array array[1, 2, 3, 4, 5] loop
    begin
      insert into public.automation_routines (business_id, name, type, send_time, followup_config)
      values (t.a(), 'Bad ' || n, 'visit_followup', '10:00', case n
        when 1 then '{}'::jsonb
        when 2 then '{"days": 0}'
        when 3 then '{"days": 400}'
        when 4 then '{"days": 7.0}'
        else '{"days": 7, "colour": "red"}' end);
      raise exception 'settings % were accepted', n;
    exception when check_violation then null;
    end;
  end loop;
  begin
    insert into public.automation_routines (business_id, name, type, send_time, followup_config) values (t.a(), 'Birthday days', 'birthday', '10:00', '{"days": 7}');
    raise exception 'a birthday with follow-up days';
  exception when check_violation then null;
  end;
end $$;
rollback;

\echo '== F2 who it messages: visits N days ago (and 2 days of catch-up), the chosen services, consent by template, not when back, once per visit'
begin;
select t.contact('000901', 'Braids Opted');
select t.contact('000902', 'Braids Not Opted', false);
select t.contact('000903', 'Nails Opted');
select t.contact('000904', 'Came Back');
select t.contact('000905', 'Booked Again');
select t.contact('000906', 'Too Old');
select t.contact('000907', 'Catch-up');
insert into public.whatsapp_templates (id, business_id, meta_template_id, name, language, category, status) values
  ('7e000000-0000-4000-8000-000000000901', t.a(), 'm-901', 'care_tips', 'en', 'utility', 'approved'),
  ('7e000000-0000-4000-8000-000000000902', t.a(), 'm-902', 'book_again', 'en', 'marketing', 'approved');
do $$
declare v_braids uuid; v_nails uuid; v_item uuid; v_visit uuid; v_id text;
begin
  insert into public.catalog_categories (business_id, name, kind) values (t.a(), 'Braids', 'service') returning id into v_braids;
  insert into public.catalog_categories (business_id, name, kind) values (t.a(), 'Nails', 'service') returning id into v_nails;
  insert into public.catalog_items (business_id, category_id, item_type, name, price_amount, price_display, duration_mins, aftercare_notes)
  values (t.a(), v_braids, 'service', 'Knotless', 15000, 'fixed', 120, E'Sleep with a satin scarf.\nOil the scalp twice a week.') returning id into v_item;
  perform set_config('t.braids', v_braids::text, true);
  foreach v_id in array array['000901', '000902', '000904', '000905'] loop
    v_visit := t.visit(t.cid(v_id), 7);
    insert into public.visit_items (business_id, visit_id, catalog_item_id, category_id, item_type, item_name, unit_price)
    values (t.a(), v_visit, v_item, v_braids, 'service', 'Knotless', 15000);
  end loop;
  v_visit := t.visit(t.cid('000907'), 9);
  insert into public.visit_items (business_id, visit_id, catalog_item_id, category_id, item_type, item_name, unit_price) values (t.a(), v_visit, v_item, v_braids, 'service', 'Knotless', 15000);
  v_visit := t.visit(t.cid('000906'), 10);
  insert into public.visit_items (business_id, visit_id, catalog_item_id, category_id, item_type, item_name, unit_price) values (t.a(), v_visit, v_item, v_braids, 'service', 'Knotless', 15000);
  v_visit := t.visit(t.cid('000903'), 7);
  insert into public.visit_items (business_id, visit_id, category_id, item_type, item_name, unit_price) values (t.a(), v_visit, v_nails, 'service', 'Gel manicure', 8000);
  perform t.visit(t.cid('000904'), 2);  -- came back since
  insert into public.appointments (business_id, contact_id, service_name, start_time, end_time, status)
  values (t.a(), t.cid('000905'), 'Braids', date_trunc('hour', now()) + interval '5 days', date_trunc('hour', now()) + interval '5 days 2 hours', 'confirmed');
end $$;
insert into public.automation_routines (id, business_id, name, type, template_id, send_time, followup_config, is_active)
values ('a7000000-0000-4000-8000-000000000901', t.a(), 'Braids care', 'visit_followup', '7e000000-0000-4000-8000-000000000901', '00:00',
        jsonb_build_object('days', 7, 'category_ids', jsonb_build_array(current_setting('t.braids'))), true);
set local role service_role;
do $$
declare v_names text[]; v_ctx jsonb; r constant uuid := 'a7000000-0000-4000-8000-000000000901';
begin
  perform t.as_service();
  select array_agg(ct.full_name order by ct.full_name), (array_agg(t2.context order by ct.full_name))[1] into v_names, v_ctx
    from public.routine_targets(r, 50) t2 join public.contacts ct on ct.id = t2.contact_id;
  assert v_names = array['Braids Not Opted', 'Braids Opted', 'Catch-up'],
    'a utility template: everyone whose braids were 7 (to 9) days ago, not those back or booked, nor nails, nor 10 days ago: ' || v_names::text;
  assert v_ctx ->> 'visit_services' = 'Knotless' and v_ctx ->> 'aftercare_notes' = 'Sleep with a satin scarf. Oil the scalp twice a week.'
     and v_ctx ->> 'visit_date' is not null, v_ctx::text;
  assert exists (select 1 from public.due_routines() where id = r);

  -- A marketing template: consent only.
  update public.automation_routines set template_id = '7e000000-0000-4000-8000-000000000902' where id = r;
  assert (select array_agg(ct.full_name order by ct.full_name) from public.routine_targets(r, 50) t2 join public.contacts ct on ct.id = t2.contact_id)
       = array['Braids Opted', 'Catch-up'];
  -- Also when they came back or booked: a care message.
  update public.automation_routines set followup_config = followup_config || '{"skip_if_back": false}' where id = r;
  assert (select count(*) from public.routine_targets(r, 50)) = 4;
  -- Any service (no category chosen): the nails too.
  update public.automation_routines set followup_config = '{"days": 7, "skip_if_back": false}' where id = r;
  assert (select count(*) from public.routine_targets(r, 50)) = 5;
  -- Once per visit.
  insert into public.conversations (id, business_id, contact_id) values ('d1000000-0000-4000-8000-000000000901', t.a(), t.cid('000901'));
  insert into public.messages (business_id, conversation_id, direction, type, content, status, automation_routine_id, dedupe_key, wamid)
  select t.a(), 'd1000000-0000-4000-8000-000000000901', 'outbound', 'template', 'Care', 'sent', r, t2.dedupe_key, 'wamid.f-1'
    from public.routine_targets(r, 50) t2 where t2.contact_id = t.cid('000901');
  assert (select count(*) from public.routine_targets(r, 50)) = 4;
  -- Not counted in the plan.
  assert private.campaign_messages_used(t.a(), private.business_month(t.a(), now())) = 0;
  -- Done for today.
  assert public.complete_routine_run(r);
  assert not exists (select 1 from public.routine_targets(r, 50)) and not exists (select 1 from public.due_routines() where id = r);
end $$;
rollback;

\echo '== F3 one message per customer in a run, and one per visit day'
begin;
select t.contact('000971', 'Twice Tia'), t.contact('000972', 'Same-day Sam');
insert into public.whatsapp_templates (id, business_id, meta_template_id, name, language, category, status) values
  ('7e000000-0000-4000-8000-000000000971', t.a(), 'm-971', 'care_tips2', 'en', 'utility', 'approved');
select t.visit(t.cid('000971'), 7), t.visit(t.cid('000971'), 8);
-- Sam came twice the same day, 7 days ago (nails in the morning, hair in the afternoon).
insert into public.visits (business_id, contact_id, status, checked_in_at, completed_at)
select t.a(), t.cid('000972'), 'completed', x.d + h, x.d + h
  from (select (date_trunc('day', now() at time zone s.timezone) - interval '7 days') at time zone s.timezone as d
          from public.business_settings s where s.business_id = t.a()) x,
       unnest(array[interval '10 hours', interval '14 hours']) h;
insert into public.automation_routines (id, business_id, name, type, template_id, send_time, followup_config, is_active)
values ('a7000000-0000-4000-8000-000000000971', t.a(), 'Care', 'visit_followup', '7e000000-0000-4000-8000-000000000971', '00:00',
        '{"days": 7, "skip_if_back": false}', true);
set local role service_role;
do $$
declare r constant uuid := 'a7000000-0000-4000-8000-000000000971';
begin
  perform t.as_service();
  assert (select count(*) from public.routine_targets(r, 50) x where x.contact_id = t.cid('000971')) = 1, 'one per customer in a run';
  assert (select count(*) from public.routine_targets(r, 50) x where x.contact_id = t.cid('000972')) = 1;
  insert into public.conversations (id, business_id, contact_id) values
    ('d1000000-0000-4000-8000-000000000971', t.a(), t.cid('000971')),
    ('d1000000-0000-4000-8000-000000000972', t.a(), t.cid('000972'));
  insert into public.messages (business_id, conversation_id, direction, type, content, status, automation_routine_id, dedupe_key, wamid)
  select t.a(), ('d1000000-0000-4000-8000-000000000' || right(x.contact_id::text, 3))::uuid, 'outbound', 'template', 'Care', 'sent', r,
         x.dedupe_key, 'wamid.f3-' || x.contact_id
    from public.routine_targets(r, 50) x
   where x.contact_id in (t.cid('000971'), t.cid('000972'));
  -- Sent: Tia's visit of the other day comes next; Sam's day is done.
  assert (select count(*) from public.routine_targets(r, 50) x where x.contact_id = t.cid('000971')) = 1, 'the other day''s visit';
  assert not exists (select 1 from public.routine_targets(r, 50) x where x.contact_id = t.cid('000972')), 'that day is done';
end $$;
rollback;

\echo '== F4 long aftercare notes are cut at a word'
do $$
declare v text;
begin
  assert private.cut_words('Short notes.', 500) = 'Short notes.' and private.cut_words(null, 500) is null;
  v := private.cut_words(repeat('word ', 200), 500);
  assert char_length(v) <= 500 and v ~ '^(word )*word…$', v;
  assert private.cut_words(repeat('x', 600), 500) = repeat('x', 499) || '…';
  assert private.cut_words('aaa · ' || repeat('b', 600), 500) = 'aaa…';
end $$;

\echo 'followups: all passed'
