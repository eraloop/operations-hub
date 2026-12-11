\set ON_ERROR_STOP on
-- Selling units online (migration 20261210170000). Run after 10_units.sql (business L: t.ll(), t.l(), t.uline(), t.stock(),
-- t.lday(); ThinkPad t.l('a2') with units d4 and d5 for sale; EliteBook a1: d1, d2 for sale, d3 kept back; Kofi 01, Lina 02).
set timezone = 'UTC';

insert into public.contacts (id, business_id, full_name, phone_e164) values (t.l('03'), t.ll(), 'Ama', '+237670000103');

\echo '== W0 privileges'
do $$
begin
  assert has_function_privilege('authenticated', 'public.reserve_unit(uuid, uuid, text)', 'execute')
     and has_function_privilege('service_role', 'public.reserve_unit(uuid, uuid, text)', 'execute')
     and not has_function_privilege('anon', 'public.reserve_unit(uuid, uuid, text)', 'execute')
     and not has_function_privilege('authenticated', 'private.unit_sold_elsewhere()', 'execute');
  assert has_column_privilege('authenticated', 'public.social_posts', 'source_unit_id', 'insert')
     and not has_column_privilege('authenticated', 'public.social_posts', 'source_unit_id', 'update');
end $$;

\echo '== W1 a unit held for a customer: that one, 3 days; for one customer at a time; never one sold or kept back'
begin;
set local role authenticated;
do $$
declare r public.product_reservations; r2 public.product_reservations;
begin
  perform t.as_user('0b', t.ll());
  r := public.reserve_unit(t.l('01'), t.l('d4'));
  assert r.product_unit_id = t.l('d4') and r.catalog_item_id = t.l('a2') and r.quantity = 1 and r.source = 'staff'
     and r.reserved_until = t.lday() + 3 and r.product_name = 'Lenovo ThinkPad T480' and r.created_by = t.u('0b'), r::text;
  -- Held again by Kofi: the same hold, 3 days from now.
  r2 := public.reserve_unit(t.l('01'), t.l('d4'));
  assert r2.id = r.id;
  assert t.hint_of(format('select public.reserve_unit(%L, %L)', t.l('02'), t.l('d4'))) = '23514:unit_held', 'held for Kofi';
  assert t.hint_of(format('select public.reserve_unit(%L, %L)', t.l('02'), t.l('d3'))) = '23514:unit_withdrawn';
  assert t.hint_of(format('select public.reserve_unit(%L, %L, %L)', t.l('02'), t.l('d5'), 'assistant')) like '42501:%', 'members hold as the team';
  -- Kofi's hold past its last day: it ends, and Lina gets it.
  set local role postgres;
  update public.product_reservations set reserved_until = t.lday() - 1 where id = r.id;
  set local role authenticated;
  r2 := public.reserve_unit(t.l('02'), t.l('d4'));
  assert r2.contact_id = t.l('02') and (select status from public.product_reservations where id = r.id) = 'cancelled';
  -- Another business: nothing.
  perform t.as_user('0f', t.b());
  assert t.hint_of(format('select public.reserve_unit(%L, %L)', t.l('01'), t.l('d5'))) like 'P0002:%';
end $$;
set local role service_role;
do $$ begin
  perform t.as_service();
  assert (public.reserve_unit(t.l('03'), t.l('d5'), 'assistant')).source = 'assistant';
  assert t.hint_of(format('select public.reserve_unit(%L, %L, %L)', t.l('01'), t.l('d1'), 'web')) like '22023:%';
end $$;
rollback;

\echo '== W2 holds count against the units for sale: whole-product holds and unit holds together'
begin;
set local role service_role;
do $$
begin
  perform t.as_service();
  -- Two ThinkPads for sale: Kofi holds d4, Ama holds "one of the model".
  perform public.reserve_unit(t.l('01'), t.l('d4'), 'assistant');
  perform public.reserve_product(t.l('03'), t.l('a2'), 1, 'whatsapp');
  assert t.hint_of(format('select public.reserve_unit(%L, %L, %L)', t.l('02'), t.l('d5'), 'assistant')) = '23514:out_of_stock', 'all held for others';
  assert t.hint_of(format('select public.reserve_product(%L, %L, 1, %L)', t.l('02'), t.l('a2'), 'whatsapp')) = '23514:out_of_stock';
  -- His own unit holds count too: none left for one of the model, and what is left is his (said so).
  assert t.hint_of(format('select public.reserve_product(%L, %L, 1, %L)', t.l('01'), t.l('a2'), 'whatsapp')) = '23514:held_for_you';
  -- Ama lets hers go: Kofi may hold a unit and the model too, and a hold of the model never merges into his unit hold.
  perform public.close_product_reservation((select id from public.product_reservations where contact_id = t.l('03') and status = 'reserved'), false);
  perform public.reserve_product(t.l('01'), t.l('a2'), 1, 'whatsapp');
  assert (select count(*) from public.product_reservations where contact_id = t.l('01') and status = 'reserved') = 2;
  assert (select quantity from public.product_reservations where contact_id = t.l('01') and product_unit_id = t.l('d4')) = 1;
end $$;
rollback;

\echo '== W3 sold: to the one it was held for, the hold is picked up; to someone else, the hold ends'
begin;
set local role service_role;
do $$ begin
  perform t.as_service();
  perform set_config('t.h1', (public.reserve_unit(t.l('01'), t.l('d4'), 'assistant')).id::text, true);
  perform set_config('t.h2', (public.reserve_unit(t.l('02'), t.l('d5'), 'assistant')).id::text, true);
end $$;
set local role authenticated;
do $$
begin
  perform t.as_user('0b', t.ll());
  -- Kofi buys his; Ama buys the one held for Lina.
  perform t.visit(t.l('01'), 'completed', jsonb_build_array(t.uline(t.l('a2'), t.l('d4'))));
  perform t.visit(t.l('03'), 'completed', jsonb_build_array(t.uline(t.l('a2'), t.l('d5'))));
  set constraints all immediate;
  assert (select status from public.product_reservations where id = current_setting('t.h1')::uuid) = 'collected';
  assert (select status = 'cancelled' and cancelled_at is not null from public.product_reservations where id = current_setting('t.h2')::uuid);
end $$;
rollback;

\echo '== W4 a post made from a unit: its scheduled posts go back to drafts once it is sold; a post already out stays'
begin;
insert into public.social_posts (id, business_id, status, platforms, caption, scheduled_for, source_unit_id, team_note) values
  ('5e000000-0000-4000-8000-000000000001', t.ll(), 'scheduled', array['facebook'], 'ThinkPad T480, grade A', now() + interval '2 days', t.l('d4'), 'From a unit'),
  ('5e000000-0000-4000-8000-000000000002', t.ll(), 'scheduled', array['facebook'], 'ThinkPad T480, grade A', now() + interval '3 days', t.l('d5'), null);
insert into public.social_posts (id, business_id, status, platforms, caption, published_at, source_unit_id) values
  ('5e000000-0000-4000-8000-000000000003', t.ll(), 'published', array['facebook'], 'ThinkPad T480', now() - interval '1 day', t.l('d4'));
set local role authenticated;
do $$
begin
  perform t.as_user('0b', t.ll());
  perform t.visit(t.l('01'), 'completed', jsonb_build_array(t.uline(t.l('a2'), t.l('d4'))));
  assert (select status = 'draft' and team_note = 'Not published: this unit was sold. From a unit'
            from public.social_posts where id = '5e000000-0000-4000-8000-000000000001');
  assert (select status from public.social_posts where id = '5e000000-0000-4000-8000-000000000002') = 'scheduled', 'another unit''s';
  assert (select status from public.social_posts where id = '5e000000-0000-4000-8000-000000000003') = 'published';
end $$;
rollback;

\echo '== W5 a unit deleted: its holds go with it; a post keeps going without it'
begin;
set local role service_role;
do $$ begin
  perform t.as_service();
  perform public.reserve_unit(t.l('01'), t.l('d5'), 'assistant');
end $$;
insert into public.social_posts (id, business_id, status, platforms, caption, source_unit_id) values
  ('5e000000-0000-4000-8000-000000000004', t.ll(), 'draft', '{}', 'ThinkPad', t.l('d5'));
set local role authenticated;
do $$
begin
  perform t.as_user('0c', t.ll());
  delete from public.product_units where id = t.l('d5');
  assert found;
  assert not exists (select 1 from public.product_reservations where product_unit_id = t.l('d5'));
  assert (select source_unit_id is null from public.social_posts where id = '5e000000-0000-4000-8000-000000000004');
end $$;
rollback;

\echo '== W6 a sale collects the hold of the unit sold only; an undo gives each back; a unit hold counts while the unit is for sale'
begin;
insert into public.product_units (id, business_id, catalog_item_id, serial, grade, price_amount) values
  (t.l('d6'), t.ll(), t.l('a2'), 'TP-003', 'b', 120000);
set local role service_role;
do $$ begin
  perform t.as_service();
  perform set_config('t.h4', (public.reserve_unit(t.l('01'), t.l('d4'), 'assistant')).id::text, true);
  perform set_config('t.h5', (public.reserve_unit(t.l('01'), t.l('d5'), 'assistant')).id::text, true);
  -- A third on WhatsApp: 2 at most.
  assert t.hint_of(format('select public.reserve_unit(%L, %L, %L)', t.l('01'), t.l('d6'), 'assistant')) = '23514:too_many_holds';
end $$;
set local role authenticated;
do $$
declare v uuid;
begin
  perform t.as_user('0b', t.ll());
  -- The team is not limited.
  perform public.reserve_unit(t.l('01'), t.l('d6'));
  perform public.close_product_reservation((select id from public.product_reservations where product_unit_id = t.l('d6') and status = 'reserved'), false);
  -- Kofi buys d4: only the hold of d4 is picked up.
  v := t.visit(t.l('01'), 'completed', jsonb_build_array(t.uline(t.l('a2'), t.l('d4'))));
  set constraints all immediate;
  assert (select status from public.product_reservations where id = current_setting('t.h4')::uuid) = 'collected';
  assert (select status from public.product_reservations where id = current_setting('t.h5')::uuid) = 'reserved', 'his other hold stays';
  set constraints all deferred;
  -- He buys d5 too at that visit, then it is undone: both holds come back.
  perform t.visit(t.l('01'), 'completed', jsonb_build_array(t.uline(t.l('a2'), t.l('d4')), t.uline(t.l('a2'), t.l('d5'))), v);
  set constraints all immediate;
  assert (select count(*) from public.product_reservations where id in (current_setting('t.h4')::uuid, current_setting('t.h5')::uuid) and status = 'collected') = 2;
  set constraints all deferred;
  perform t.visit(t.l('01'), 'in_progress', jsonb_build_array(t.uline(t.l('a2'), t.l('d4')), t.uline(t.l('a2'), t.l('d5'))), v);
  set constraints all immediate;
  assert (select count(*) from public.product_reservations where id in (current_setting('t.h4')::uuid, current_setting('t.h5')::uuid) and status = 'reserved') = 2, 'both given back';
  set constraints all deferred;
  -- d4 kept back (repair): its hold no longer takes one of those for sale.
  update public.product_units set withdrawn = true where id = t.l('d4');
  set local role postgres;
  assert private.product_held(t.l('a2'), null) = 1;
  set local role authenticated;
  -- d5 moved to the EliteBook: its hold follows.
  update public.product_units set catalog_item_id = t.l('a1') where id = t.l('d5');
  assert (select catalog_item_id = t.l('a1') and product_name = 'HP EliteBook 840 G5' from public.product_reservations where id = current_setting('t.h5')::uuid);
  -- A unit hold is never closed as picked up by hand.
  assert t.hint_of(format('select public.close_product_reservation(%L, true)', current_setting('t.h5'))) = '23514:unit_hold';
end $$;
rollback;

\echo '== W7 a post of a unit sold: the team cannot schedule it; the worker''s retry makes it a draft (the note once); never from a visit and a unit'
begin;
insert into public.social_posts (id, business_id, status, platforms, caption, scheduled_for, source_unit_id, team_note) values
  ('5e000000-0000-4000-8000-000000000011', t.ll(), 'draft', array['facebook'], 'ThinkPad', now() + interval '1 day', t.l('d4'), null),
  ('5e000000-0000-4000-8000-000000000012', t.ll(), 'publishing', array['facebook'], 'ThinkPad', now() - interval '1 minute', t.l('d4'), 'Not published: this unit was sold. Old');
set local role authenticated;
do $$
begin
  perform t.as_user('0b', t.ll());
  perform t.visit(t.l('01'), 'completed', jsonb_build_array(t.uline(t.l('a2'), t.l('d4'))));
  assert t.hint_of(format('update public.social_posts set status = %L where id = %L', 'scheduled', '5e000000-0000-4000-8000-000000000011')) = '23514:unit_sold';
end $$;
set local role service_role;
do $$
begin
  perform t.as_service();
  -- The worker gives a failed attempt back to "scheduled": a draft, the note not repeated.
  update public.social_posts set status = 'scheduled' where id = '5e000000-0000-4000-8000-000000000012';
  assert (select status = 'draft' and team_note = 'Not published: this unit was sold. Old' from public.social_posts where id = '5e000000-0000-4000-8000-000000000012');
end $$;
set local role postgres;
do $$
begin
  assert t.hint_of(format('insert into public.social_posts (business_id, status, platforms, source_unit_id, source_visit_id) values (%L, %L, %L, %L, %L)',
    t.ll(), 'draft', '{}', t.l('d5'), (select id from public.visits where business_id = t.ll() limit 1))) like '23514:%';
end $$;
rollback;

\echo '== W8 the posts worker: a post whose customer withdrew their agreement fails, the others are claimed'
begin;
insert into public.social_posts (id, business_id, status, platforms, caption, scheduled_for) values
  ('5e000000-0000-4000-8000-000000000021', t.ll(), 'scheduled', array['facebook'], 'Fine', now() - interval '1 minute');
insert into public.social_posts (id, business_id, status, platforms, caption, scheduled_for) values
  ('5e000000-0000-4000-8000-000000000022', t.ll(), 'scheduled', array['facebook'], 'Withdrawn', now() - interval '1 minute');
set local session_replication_role = replica;
update public.social_posts set photos_withdrawn_at = now() where id = '5e000000-0000-4000-8000-000000000022';
set local session_replication_role = origin;
set local role service_role;
do $$
declare v_ids uuid[];
begin
  perform t.as_service();
  select array_agg(id) into v_ids from public.claim_social_posts(50);
  assert '5e000000-0000-4000-8000-000000000021'::uuid = any (v_ids), 'claimed';
  assert not ('5e000000-0000-4000-8000-000000000022'::uuid = any (coalesce(v_ids, '{}'))), 'not claimed';
  assert (select status from public.social_posts where id = '5e000000-0000-4000-8000-000000000022') = 'failed';
end $$;
rollback;

\echo '== W9 the posts worker: a post halfway out of a unit sold finishes; one scheduled is drafted; photos withdrawn fail it even halfway'
begin;
insert into public.social_posts (id, business_id, status, platforms, caption, media_urls, scheduled_for, source_unit_id, ig_container_id, last_attempt_at, attempts) values
  ('5e000000-0000-4000-8000-000000000031', t.ll(), 'publishing', array['instagram'], 'ThinkPad', array['https://cdn.example/31.jpg'], now() - interval '5 minutes', t.l('d4'), 'c-31', now() - interval '1 minute', 1);
insert into public.social_posts (id, business_id, status, platforms, caption, media_urls, scheduled_for, ig_container_id, last_attempt_at, attempts) values
  ('5e000000-0000-4000-8000-000000000033', t.ll(), 'publishing', array['instagram'], 'Withdrawn', array['https://cdn.example/33.jpg'], now() - interval '5 minutes', 'c-33', now() - interval '1 minute', 1);
update public.social_posts set photos_withdrawn_at = now() where id = '5e000000-0000-4000-8000-000000000033';
set local role authenticated;
do $$
begin
  perform t.as_user('0b', t.ll());
  perform t.visit(t.l('01'), 'completed', jsonb_build_array(t.uline(t.l('a2'), t.l('d4'))));
end $$;
-- Scheduled as it sold (the window the trigger leaves): written past the triggers.
set local role postgres;
set local session_replication_role = replica;
insert into public.social_posts (id, business_id, status, platforms, caption, scheduled_for, source_unit_id, team_note) values
  ('5e000000-0000-4000-8000-000000000032', t.ll(), 'scheduled', array['facebook'], 'ThinkPad', now() - interval '1 minute', t.l('d4'), 'Mine');
set local session_replication_role = origin;
set local role service_role;
do $$
declare v_ids uuid[];
begin
  perform t.as_service();
  select array_agg(id) into v_ids from public.claim_social_posts(50);
  assert '5e000000-0000-4000-8000-000000000031'::uuid = any (coalesce(v_ids, '{}')), 'halfway out: polled to the end';
  assert (select status from public.social_posts where id = '5e000000-0000-4000-8000-000000000031') = 'publishing';
  assert not ('5e000000-0000-4000-8000-000000000032'::uuid = any (coalesce(v_ids, '{}')));
  assert (select status = 'draft' and team_note = 'Not published: this unit was sold. Mine' from public.social_posts where id = '5e000000-0000-4000-8000-000000000032'), 'scheduled: back to draft, with the note';
  assert not ('5e000000-0000-4000-8000-000000000033'::uuid = any (coalesce(v_ids, '{}')));
  assert (select status = 'failed' and error_log like '%withdrew their agreement%' from public.social_posts where id = '5e000000-0000-4000-8000-000000000033'), 'withdrawn halfway: failed';
  -- The next run: the same, nothing stuck.
  select array_agg(id) into v_ids from public.claim_social_posts(50);
  assert (select status from public.social_posts where id = '5e000000-0000-4000-8000-000000000032') = 'draft';
end $$;
rollback;

\echo '== W10 what is left held for the customer who asks: said so (held_for_you), not "set aside for others"'
begin;
set local role postgres;
update public.product_units set withdrawn = true where id = t.l('d4');
set local role service_role;
do $$
declare r public.product_reservations;
begin
  perform t.as_service();
  -- One ThinkPad for sale (d5). Kofi has "one of the model" set aside: d5 is his already.
  r := public.reserve_product(t.l('01'), t.l('a2'), 1, 'staff');
  assert t.hint_of(format('select public.reserve_unit(%L, %L, %L)', t.l('01'), t.l('d5'), 'assistant')) = '23514:held_for_you';
  assert t.hint_of(format('select public.reserve_unit(%L, %L, %L)', t.l('02'), t.l('d5'), 'assistant')) = '23514:out_of_stock', 'for Lina: held for another';
  perform public.close_product_reservation(r.id, false);
  -- Kofi holds d5 itself: one of the model for him is his already; for Lina it is out of stock.
  perform public.reserve_unit(t.l('01'), t.l('d5'), 'assistant');
  assert t.hint_of(format('select public.reserve_product(%L, %L, 1, %L)', t.l('01'), t.l('a2'), 'whatsapp')) = '23514:held_for_you';
  assert t.hint_of(format('select public.reserve_product(%L, %L, 1, %L)', t.l('02'), t.l('a2'), 'whatsapp')) = '23514:out_of_stock';
end $$;
rollback;

\echo 'units online: all passed'
