\set ON_ERROR_STOP on
-- The wanted list (migration 20261210180000). Run after 10_units.sql and 11_units_online.sql (business L:
-- t.ll(), t.l(); category Laptops c1; EliteBook a1 180,000 fixed: d1 a i7 16 GB 185,000, d2 b i5 8 GB (product
-- price), d3 kept back; ThinkPad a2 150,000 "from": d4 a i5 16 GB 160,000, d5 new i7 32 GB 1 TB 240,000;
-- Laptop bag a3 not by unit; Kofi 01, Lina 02, Ama 03).
set timezone = 'UTC';

-- The units that fit one search, cheapest first (null: none).
create or replace function t.fits(p_wanted uuid) returns uuid[] language sql stable as $$
  select array_agg(f.unit_id order by f.price nulls last, f.received_on, f.unit_id) from private.wanted_fits(array[p_wanted]) f
$$;

-- Business L's WhatsApp is connected (the job tries nothing for a business without it).
update public.business_settings set whatsapp_phone_number_id = 'wanted-test-phone-l', whatsapp_token_vault_id = gen_random_uuid()
 where business_id = t.ll() and whatsapp_phone_number_id is null;

\echo '== V0 privileges: members add, end and count; the job''s functions are the server''s'
do $$
begin
  assert has_function_privilege('authenticated', 'public.add_wanted(uuid, uuid, text[], integer, text, text, text)', 'execute')
     and has_function_privilege('authenticated', 'public.end_wanted(uuid, text)', 'execute')
     and has_function_privilege('authenticated', 'public.wanted_match_counts(uuid[])', 'execute')
     and has_function_privilege('authenticated', 'public.wanted_latest_alerts(uuid[])', 'execute')
     and not has_function_privilege('anon', 'public.add_wanted(uuid, uuid, text[], integer, text, text, text)', 'execute');
  assert not has_function_privilege('authenticated', 'public.claim_wanted_alerts(integer)', 'execute')
     and not has_function_privilege('authenticated', 'public.wanted_alert_outcome(uuid, text, text, text, integer)', 'execute')
     and not has_function_privilege('authenticated', 'public.answer_wanted_alert(uuid, uuid, text)', 'execute')
     and not has_function_privilege('authenticated', 'public.wanted_alert_ready(uuid)', 'execute')
     and has_function_privilege('service_role', 'public.wanted_alert_ready(uuid)', 'execute')
     and has_function_privilege('service_role', 'public.claim_wanted_alerts(integer)', 'execute')
     and not has_function_privilege('authenticated', 'private.wanted_fits(uuid[])', 'execute');
  assert has_table_privilege('authenticated', 'public.wanted_requests', 'select')
     and not has_table_privilege('authenticated', 'public.wanted_requests', 'insert')
     and not has_table_privilege('authenticated', 'public.wanted_requests', 'update')
     and not has_table_privilege('authenticated', 'public.wanted_alerts', 'insert');
  assert has_column_privilege('authenticated', 'public.business_settings', 'wanted_enabled', 'update');
end $$;

\echo '== V1 words as they are matched: a number and its unit as one word, no accents or punctuation'
do $$
begin
  assert private.wanted_fold('16 GB') = '16gb' and private.wanted_fold('16GB') = '16gb' and private.wanted_fold('16 Go') = '16gb';
  assert private.wanted_fold('1 To') = '1tb' and private.wanted_fold('2.5 GHz') = '2 5ghz';
  assert private.wanted_fold('Core i7-8650U') = 'core i7 8650u' and private.wanted_fold(' Écran 14" ') = 'ecran 14';
  assert private.wanted_fold(private.wanted_fold('16 Go')) = '16gb', 'folded once is folded';
  -- "i5 gen" stays two words (only sizes and speeds join their number).
  assert private.wanted_fold('i5 gen') = 'i5 gen';
  -- Hertz and watts join too; the English "8 to 16 GB" is not terabytes, the French "1 To" and "1to" are.
  assert private.wanted_fold('144 Hz') = '144hz' and private.wanted_fold('144Hz') = '144hz'
     and private.wanted_fold('65 W') = '65w' and private.wanted_fold('56 Wh') = '56wh';
  assert private.wanted_fold('upgradable 8 to 16 GB') = 'upgradable 8 to 16gb', private.wanted_fold('upgradable 8 to 16 GB');
  assert private.wanted_fold('1To') = '1tb' and private.wanted_fold('2 TO') = '2tb' and private.wanted_fold('1 to') = '1 to';
  assert (select bool_and(private.wanted_fold(private.wanted_fold(x)) = private.wanted_fold(x))
            from unnest(array['16 G', '1 tower', '16 gbps', 'Core™ i7', '15,6 pouces', '8 to 16 GB', '1 To SSD', 'ⅰ7', '2 go go', '1 1 gb']) x),
         'folding a folded text changes nothing';
end $$;

\echo '== V2 adding a search: off until the owner turns it on; the team, the assistant (3 at most); the same search goes on'
begin;
set local role authenticated;
do $$
begin
  perform t.as_user('0b', t.ll());
  assert t.hint_of(format('select public.add_wanted(%L, null, %L)', t.l('01'), array['16 GB'])) = '23514:wanted_off';
end $$;
set local role postgres;
update public.business_settings set wanted_enabled = true where business_id = t.ll();
insert into public.businesses (id, name) values ('c7000000-0000-4000-8000-0000000000f9', 'Other shop');
insert into public.contacts (id, business_id, full_name, phone_e164) values ('c7c00000-0000-4000-8000-0000000009f9', 'c7000000-0000-4000-8000-0000000000f9', 'Stranger', '+237670000999');
set local role authenticated;
do $$
declare w public.wanted_requests; w2 public.wanted_requests;
begin
  perform t.as_user('0b', t.ll());
  w := public.add_wanted(t.l('01'), null, array['16 GB', ' i7 ', 'i7', ''], 200000, 'a', 'staff', ' Wants it for school ');
  assert w.terms = array['16gb', 'i7'] and w.max_price = 200000 and w.min_grade = 'a' and w.source = 'staff' and w.status = 'open'
     and w.note = 'Wants it for school' and w.expires_on = t.lday() + 60 and w.created_by = t.u('0b') and w.business_id = t.ll(), w::text;
  -- The same words again (another order, written otherwise): the same search, its price and grade as now said.
  w2 := public.add_wanted(t.l('01'), null, array['i7', '16Go'], 250000, null, 'staff', null);
  assert w2.id = w.id and w2.max_price = 250000 and w2.min_grade is null and w2.note = 'Wants it for school';
  assert t.hint_of(format('select public.add_wanted(%L, null, %L, null, null, %L)', t.l('01'), array['x'], 'assistant')) like '42501:%', 'members add as the team';
  assert t.hint_of(format('select public.add_wanted(%L, null, %L)', t.l('01'), array['  ', ''])) = '23514:nothing_wanted';
  assert t.hint_of(format('select public.add_wanted(%L, null, %L)', t.l('01'), array['a', 'b', 'c', 'd', 'e'])) = '23514:too_many_terms';
  assert t.hint_of(format('select public.add_wanted(%L, %L)', t.l('01'), t.l('a3'))) like 'P0002:%', 'not a product sold by unit';
  assert t.hint_of(format('select public.add_wanted(%L, null, %L, null, %L)', t.l('01'), array['x'], 'z')) like '22023:%';
  assert t.hint_of(format('select public.add_wanted(%L, null, %L, %s)', t.l('01'), array['x'], 0)) like '22023:%';
  assert t.hint_of(format('select public.add_wanted(%L, null, %L)', 'c7c00000-0000-4000-8000-0000000009f9', array['x'])) like 'P0002:%', 'another business''s customer';
  -- A model alone.
  w := public.add_wanted(t.l('02'), t.l('a2'));
  assert w.catalog_item_id = t.l('a2') and w.terms = '{}';
end $$;
set local role service_role;
do $$
begin
  perform t.as_service();
  -- On WhatsApp, 3 open searches at most (Kofi has one).
  perform public.add_wanted(t.l('01'), t.l('a1'), '{}', null, null, 'assistant');
  perform public.add_wanted(t.l('01'), t.l('a2'), '{}', null, null, 'assistant');
  assert t.hint_of(format('select public.add_wanted(%L, null, %L, null, null, %L)', t.l('01'), array['dell'], 'assistant')) = '23514:too_many_wanted';
  -- The same search again is not a new one; the team is not limited.
  perform public.add_wanted(t.l('01'), t.l('a2'), '{}', 180000, null, 'assistant');
  perform public.add_wanted(t.l('01'), null, array['dell'], null, null, 'staff');
  assert (select count(*) from public.wanted_requests where contact_id = t.l('01') and status = 'open') = 4;
  assert t.hint_of(format('select public.add_wanted(%L, null, %L, null, null, %L)', t.l('01'), array['x'], 'whatsapp')) like '22023:%';
end $$;
-- Lina stopped marketing messages (or said STOP after consenting): the team cannot add a search for her; when
-- she asks the assistant herself, she can.
set local role postgres;
update public.contacts set marketing_opt_in = true where id = t.l('02');
update public.contacts set marketing_opt_in = false where id = t.l('02');
set local role service_role;
do $$
begin
  perform t.as_service();
  assert t.hint_of(format('select public.add_wanted(%L, null, %L, null, null, %L)', t.l('02'), array['dell'], 'staff')) = '23514:opted_out';
  perform public.add_wanted(t.l('02'), null, array['dell'], null, null, 'assistant');
  -- Never consented (Ama): the team may add one she asked for.
  perform public.add_wanted(t.l('03'), null, array['dell'], null, null, 'staff');
end $$;
-- A word cut at 40 characters is folded again ("… 16 gbps" cut to "… 16 gb" is "… 16gb").
set local role service_role;
do $$
declare w public.wanted_requests;
begin
  perform t.as_service();
  w := public.add_wanted(t.l('03'), null, array[repeat('a', 34) || ' 16 gbps'], null, null, 'assistant');
  assert w.terms = array[repeat('a', 34) || ' 16gb'], w.terms::text;
end $$;
-- Words written under an older fold (not folded as now) never block later changes of their row; words
-- written now must be folded.
set local role postgres;
alter table public.wanted_requests disable trigger wanted_requests_terms_folded;
insert into public.wanted_requests (id, business_id, contact_id, terms, source, expires_on)
values ('c7e00000-0000-4000-8000-0000000000b1', t.ll(), t.l('03'), array['144 hz'], 'staff', current_date + 60);
alter table public.wanted_requests enable trigger wanted_requests_terms_folded;
do $$
begin
  update public.wanted_requests set note = 'Still wants it' where id = 'c7e00000-0000-4000-8000-0000000000b1';
  perform t.as_service();
  perform public.end_wanted('c7e00000-0000-4000-8000-0000000000b1', 'stopped');
  assert (select status from public.wanted_requests where id = 'c7e00000-0000-4000-8000-0000000000b1') = 'stopped';
  assert t.hint_of(format('update public.wanted_requests set terms = %L where id = %L', array['65 w'], 'c7e00000-0000-4000-8000-0000000000b1')) = '23514:terms_not_folded';
end $$;
rollback;

\echo '== V3 what fits: words at a word''s start, model, grade, top price; never held, on an open bill, hidden or archived'
begin;
set local role postgres;
update public.business_settings set wanted_enabled = true where business_id = t.ll();
set local role postgres;
do $$
declare
  w public.wanted_requests;
  ids uuid[];
begin
  perform t.as_service();
  w := public.add_wanted(t.l('01'), null, array['16 GB']);
  ids := t.fits(w.id);
  assert ids = array[t.l('d4'), t.l('d1')], '16 GB, cheapest first: ' || ids::text;
  w := public.add_wanted(t.l('01'), null, array['8 GB']);
  ids := t.fits(w.id);
  assert ids = array[t.l('d2')], '8 GB is not 128/512 GB: ' || ids::text;
  w := public.add_wanted(t.l('02'), t.l('a2'), '{}', 200000);
  ids := t.fits(w.id);
  assert ids = array[t.l('d4')], 'the model at that price or less';
  w := public.add_wanted(t.l('02'), t.l('a1'), '{}', null, 'a');
  ids := t.fits(w.id);
  assert ids = array[t.l('d1')], 'grade A or better, never one kept back';
  -- The category's name counts, at a word's start ("laptop" in "Laptops"); a unit without its own price at the product's.
  w := public.add_wanted(t.l('03'), null, array['laptop']);
  ids := t.fits(w.id);
  assert ids = array[t.l('d4'), t.l('d2'), t.l('d1'), t.l('d5')], ids::text;
  w := public.add_wanted(t.l('03'), null, array['thinkpad', 'i7']);
  ids := t.fits(w.id);
  assert ids = array[t.l('d5')];
  w := public.add_wanted(t.l('03'), null, array['hinkpad']);
  assert t.fits(w.id) is null, 'at a word''s start only';
end $$;
-- A price the team quotes fits no top price; with none, it comes last.
set local role postgres;
update public.catalog_items set price_display = 'hidden' where id = t.l('a1');
set local role postgres;
do $$
declare ids uuid[]; w public.wanted_requests;
begin
  perform t.as_service();
  w := public.add_wanted(t.l('02'), null, array['elitebook'], 500000);
  ids := t.fits(w.id);
  assert ids = array[t.l('d1')], 'd2 has no price shown: ' || ids::text;
  w := public.add_wanted(t.l('02'), null, array['elitebook']);
  ids := t.fits(w.id);
  assert ids = array[t.l('d1'), t.l('d2')];
  -- Held for someone, or on the bill of a visit open now: not announced.
  perform public.reserve_unit(t.l('03'), t.l('d1'), 'staff');
  w := public.add_wanted(t.l('02'), null, array['elitebook']);
  ids := t.fits(w.id);
  assert ids = array[t.l('d2')], ids::text;
end $$;
set local role authenticated;
do $$
begin
  perform t.as_user('0b', t.ll());
  perform t.visit(t.l('03'), 'checked_in', jsonb_build_array(t.uline(t.l('a1'), t.l('d2'))));
end $$;
set local role postgres;
do $$
declare w public.wanted_requests;
begin
  perform t.as_service();
  w := public.add_wanted(t.l('02'), null, array['elitebook']);
  assert t.fits(w.id) is null;
end $$;
-- The team sees how many fit each open search (its business only).
set local role authenticated;
do $$
begin
  perform t.as_user('0b', t.ll());
  assert (select matches from public.wanted_match_counts() m join public.wanted_requests w on w.id = m.wanted_id
           where w.contact_id = t.l('01') and w.terms = array['16gb']) = 1, 'd4 only now (d1 held)';
  -- Searches nothing fits are left out; only those asked for, when asked.
  assert (select count(*) from public.wanted_match_counts()) <= (select count(*) from public.wanted_requests where status = 'open');
  assert (select count(*) from public.wanted_match_counts((select array_agg(id) from public.wanted_requests where contact_id = t.l('01')))) = 1;
end $$;
-- A hidden category, an archived product: nothing.
set local role postgres;
update public.catalog_categories set is_active = false where id = t.l('c1');
set local role postgres;
do $$
declare w public.wanted_requests;
begin
  perform t.as_service();
  w := public.add_wanted(t.l('03'), null, array['laptop']);
  assert t.fits(w.id) is null;
end $$;
rollback;

\echo '== V4 the job: one message per customer at a time, never the same unit twice to them, one a day unless answered'
begin;
set local role postgres;
update public.business_settings set wanted_enabled = true where business_id = t.ll();
set local role service_role;
do $$
declare
  w public.wanted_requests;
  a record;
begin
  perform t.as_service();
  w := public.add_wanted(t.l('01'), null, array['16 GB'], null, null, 'assistant');
  select * into a from public.claim_wanted_alerts(10) c where c.wanted_id = w.id;
  assert a.unit_id = t.l('d4') and a.contact_id = t.l('01') and a.business_id = t.ll(), a::text;
  assert (select status = 'sending' and lease_until > now() from public.wanted_alerts where id = a.alert_id);
  -- On its way: nothing more for Kofi.
  assert not exists (select 1 from public.claim_wanted_alerts(10) c where c.contact_id = t.l('01'));
  perform public.wanted_alert_outcome(a.alert_id, 'sent', 'buttons');
  assert (select status = 'sent' and via = 'buttons' and sent_at is not null and lease_until is null from public.wanted_alerts where id = a.alert_id);
  assert (select alerts = 1 and last_alert_at is not null from public.wanted_requests where id = w.id);
  -- Sent and not answered: nothing more today.
  assert not exists (select 1 from public.claim_wanted_alerts(10) c where c.contact_id = t.l('01'));
  -- "Not this one": the next unit at once, never d4 again.
  perform public.answer_wanted_alert(a.alert_id, t.l('01'), 'passed');
  select * into a from public.claim_wanted_alerts(10) c where c.wanted_id = w.id;
  assert a.unit_id = t.l('d1'), a::text;
  -- Failed for good (gone): noted, not counted; never announced to them again.
  perform public.wanted_alert_outcome(a.alert_id, 'failed', null, 'the unit is not for sale any more');
  assert (select status = 'failed' and error = 'the unit is not for sale any more' from public.wanted_alerts where id = a.alert_id);
  assert (select alerts from public.wanted_requests where id = w.id) = 1;
  assert not exists (select 1 from public.claim_wanted_alerts(10) c where c.wanted_id = w.id), 'nothing else fits';
  -- An outcome once done: the first counts. Unknown ones refused.
  perform public.wanted_alert_outcome(a.alert_id, 'sent', 'template');
  assert (select status from public.wanted_alerts where id = a.alert_id) = 'failed';
  assert t.hint_of(format('select public.wanted_alert_outcome(%L, %L, %L)', a.alert_id, 'sent', 'carrier pigeon')) like '22023:%';
  assert t.hint_of(format('select public.wanted_alert_outcome(%L, %L)', a.alert_id, 'lost')) like '22023:%';
end $$;
-- Not yet (the template waits for Meta): forgotten, the search waits, then the same unit comes again.
set local role service_role;
do $$
declare
  w public.wanted_requests;
  a record;
  b record;
begin
  perform t.as_service();
  w := public.add_wanted(t.l('02'), t.l('a2'));
  select * into a from public.claim_wanted_alerts(10) c where c.wanted_id = w.id;
  assert a.unit_id = t.l('d4');
  perform public.wanted_alert_outcome(a.alert_id, 'retry', null, 'the template is waiting for Meta’s approval', 60);
  assert not exists (select 1 from public.wanted_alerts where id = a.alert_id);
  assert (select next_try_at between now() + interval '59 minutes' and now() + interval '61 minutes'
                 and waiting = 'the template is waiting for Meta’s approval' from public.wanted_requests where id = w.id);
  assert not exists (select 1 from public.claim_wanted_alerts(10) c where c.wanted_id = w.id), 'not before then';
  update public.wanted_requests set next_try_at = now() - interval '1 second' where id = w.id;
  select * into b from public.claim_wanted_alerts(10) c where c.wanted_id = w.id;
  assert b.unit_id = t.l('d4') and b.alert_id <> a.alert_id;
  perform public.wanted_alert_outcome(b.alert_id, 'sent', 'template');
  assert (select next_try_at is null and waiting is null from public.wanted_requests where id = w.id), 'cleared once sent';
end $$;
-- A run that stopped (its lease over): a message that never went out is forgotten and made again if still
-- right; one that went out (the outbox has it, pending even) is noted sent under its own alert, also when its
-- search ended meanwhile: the customer's buttons stay valid.
set local role postgres;
insert into public.conversations (business_id, contact_id) values (t.ll(), t.l('03')) on conflict do nothing;
set local role service_role;
do $$
declare
  w public.wanted_requests;
  a record;
  b record;
begin
  perform t.as_service();
  w := public.add_wanted(t.l('03'), null, array['laptop']);
  select * into a from public.claim_wanted_alerts(10) c where c.wanted_id = w.id;
  assert public.wanted_alert_ready(a.alert_id), 'claimed: to be sent';
  update public.wanted_alerts set lease_until = now() - interval '1 second' where id = a.alert_id;
  assert not public.wanted_alert_ready(a.alert_id), 'its lease over: not by this run';
  select * into b from public.claim_wanted_alerts(10) c where c.wanted_id = w.id;
  assert b.alert_id <> a.alert_id and b.unit_id = a.unit_id, b::text;
  assert not exists (select 1 from public.wanted_alerts where id = a.alert_id);
  insert into public.messages (business_id, conversation_id, direction, type, content, status, dedupe_key)
  select t.ll(), c.id, 'outbound', 'interactive', 'We found one', 'pending', 'wanted:alert:' || b.alert_id
    from public.conversations c where c.contact_id = t.l('03');
  update public.wanted_alerts set lease_until = now() - interval '1 second' where id = b.alert_id;
  perform public.end_wanted(w.id, 'stopped');
  perform public.claim_wanted_alerts(10);
  assert (select status = 'sent' and via = 'buttons' and sent_at is not null and lease_until is null from public.wanted_alerts where id = b.alert_id);
  assert (select alerts = 1 and last_alert_at is not null and status = 'stopped' from public.wanted_requests where id = w.id);
  perform public.answer_wanted_alert(b.alert_id, t.l('03'), 'passed');
end $$;
rollback;

\echo '== V4b one customer, two searches the same unit fits: one message per run, never that unit twice'
begin;
set local role postgres;
update public.business_settings set wanted_enabled = true where business_id = t.ll();
set local role service_role;
do $$
declare
  w1 public.wanted_requests;
  w2 public.wanted_requests;
  a record;
  units uuid[] := '{}';
  i integer;
begin
  perform t.as_service();
  w1 := public.add_wanted(t.l('01'), null, array['16 GB']);
  w2 := public.add_wanted(t.l('01'), null, array['thinkpad']);
  for i in 1..4 loop
    assert (select count(*) from public.claim_wanted_alerts(10) c where c.contact_id = t.l('01')) <= 1, 'one per run';
    for a in select * from public.wanted_alerts where contact_id = t.l('01') and status = 'sending' loop
      units := units || a.unit_id;
      perform public.wanted_alert_outcome(a.id, 'sent', 'template');
      perform public.answer_wanted_alert(a.id, t.l('01'), 'passed');
    end loop;
  end loop;
  assert cardinality(units) = (select count(distinct u) from unnest(units) u), 'never the same unit twice: ' || units::text;
  assert t.l('d4') = any (units) and t.l('d1') = any (units) and t.l('d5') = any (units), units::text;
end $$;
rollback;

\echo '== V4c a unit they wanted while it was gone or held may come again once it is free'
begin;
set local role postgres;
update public.business_settings set wanted_enabled = true where business_id = t.ll();
set local role service_role;
do $$
declare
  w public.wanted_requests;
  a record;
  b record;
begin
  perform t.as_service();
  w := public.add_wanted(t.l('02'), t.l('a2'), '{}', 200000);
  select * into a from public.claim_wanted_alerts(10) c where c.wanted_id = w.id;
  assert a.unit_id = t.l('d4');
  perform public.wanted_alert_outcome(a.alert_id, 'sent', 'template');
  -- Held by Ama meanwhile: Lina's "Hold it" missed it.
  perform public.reserve_unit(t.l('03'), t.l('d4'), 'staff');
  perform public.answer_wanted_alert(a.alert_id, t.l('02'), 'missed');
  assert not exists (select 1 from public.claim_wanted_alerts(10) c where c.wanted_id = w.id), 'held: not offered';
  -- Ama lets it go: Lina hears about it again, not within the hour of finding it gone.
  perform public.close_product_reservation((select id from public.product_reservations where contact_id = t.l('03') and status = 'reserved'), false);
  assert not exists (select 1 from public.claim_wanted_alerts(10) c where c.wanted_id = w.id), 'not within the hour';
  update public.wanted_alerts set missed_at = now() - interval '61 minutes' where id = a.alert_id;
  select * into b from public.claim_wanted_alerts(10) c where c.wanted_id = w.id;
  assert b.unit_id = t.l('d4') and b.alert_id <> a.alert_id, b::text;
end $$;
rollback;

\echo '== V5 searches end: past their day; three messages in a row unanswered (the last 3 days ago)'
begin;
set local role postgres;
update public.business_settings set wanted_enabled = true where business_id = t.ll();
set local role service_role;
do $$
declare
  w1 public.wanted_requests;
  w2 public.wanted_requests;
  w3 public.wanted_requests;
begin
  perform t.as_service();
  w1 := public.add_wanted(t.l('01'), t.l('a1'));
  w2 := public.add_wanted(t.l('02'), t.l('a1'));
  w3 := public.add_wanted(t.l('03'), t.l('a1'));
  update public.wanted_requests set asked_at = now() - interval '10 days' where id in (w2.id, w3.id);
  update public.wanted_requests set expires_on = t.lday() - 1 where id = w1.id;
  -- Three unanswered: d1, d2 and (once back on sale) d3 for Lina and Ama, the last 4 days ago for Lina, 1 day ago for Ama.
  update public.product_units set withdrawn = false where id = t.l('d3');
  insert into public.wanted_alerts (business_id, wanted_id, contact_id, unit_id, status, via, sent_at)
  select t.ll(), w.id, w.contact_id, u.id, 'sent', 'template', now() - make_interval(days => d.days + k)
    from (values (w2.id, 4), (w3.id, 1)) d (wanted, days)
    join public.wanted_requests w on w.id = d.wanted
   cross join lateral (values (t.l('d1'), 0), (t.l('d2'), 1), (t.l('d3'), 2)) u (id, k);
  update public.wanted_requests set last_alert_at = now() - interval '4 days' where id = w2.id;
  update public.wanted_requests set last_alert_at = now() - interval '1 day' where id = w3.id;
  perform public.claim_wanted_alerts(10);
  assert (select status = 'expired' and ended_at is not null from public.wanted_requests where id = w1.id);
  assert (select status from public.wanted_requests where id = w2.id) = 'expired';
  assert (select status from public.wanted_requests where id = w3.id) = 'open', 'not yet';
  assert not exists (select 1 from public.wanted_alerts where wanted_id = w3.id and status = 'sending'), 'but nothing more is sent';
  -- An answer to an old one counts: Ama taps "Hold it" on the message about d1.
  perform public.answer_wanted_alert((select id from public.wanted_alerts where wanted_id = w3.id and unit_id = t.l('d1')), t.l('03'), 'held');
  assert (select status from public.wanted_requests where id = w3.id) = 'found';
  -- An answer on a search already expired: held is still found.
  perform public.answer_wanted_alert((select id from public.wanted_alerts where wanted_id = w2.id and unit_id = t.l('d2')), t.l('02'), 'held');
  assert (select status from public.wanted_requests where id = w2.id) = 'found';
end $$;
rollback;

\echo '== V6 answers: held (found), stopped, missed; only the customer it was sent to'
begin;
set local role postgres;
update public.business_settings set wanted_enabled = true where business_id = t.ll();
set local role service_role;
do $$
declare
  w public.wanted_requests;
  a record;
  r public.wanted_alerts;
begin
  perform t.as_service();
  w := public.add_wanted(t.l('01'), t.l('a2'));
  select * into a from public.claim_wanted_alerts(10) c where c.wanted_id = w.id;
  perform public.wanted_alert_outcome(a.alert_id, 'sent', 'template');
  assert t.hint_of(format('select public.answer_wanted_alert(%L, %L, %L)', a.alert_id, t.l('02'), 'held')) like 'P0002:%', 'not Lina''s';
  assert t.hint_of(format('select public.answer_wanted_alert(%L, %L, %L)', a.alert_id, t.l('01'), 'maybe')) like '22023:%';
  r := public.answer_wanted_alert(a.alert_id, t.l('01'), 'missed');
  assert r.answer = 'missed' and (select status from public.wanted_requests where id = w.id) = 'open';
  r := public.answer_wanted_alert(a.alert_id, t.l('01'), 'stopped');
  assert (select status = 'stopped' and ended_at is not null from public.wanted_requests where id = w.id);
  -- A later "Hold it" on a stopped search: the search stays stopped.
  perform public.answer_wanted_alert(a.alert_id, t.l('01'), 'held');
  assert (select status from public.wanted_requests where id = w.id) = 'stopped';
end $$;
rollback;

\echo '== V7 they stop: an opt-out keyword (with or without consent), consent off, a stop in WhatsApp; the team ends one'
begin;
set local role postgres;
update public.business_settings set wanted_enabled = true where business_id = t.ll();
insert into public.conversations (business_id, contact_id) values (t.ll(), t.l('01')) on conflict do nothing;
set local role service_role;
do $$
declare w1 public.wanted_requests; w2 public.wanted_requests; w3 public.wanted_requests; w4 public.wanted_requests;
begin
  perform t.as_service();
  w1 := public.add_wanted(t.l('01'), t.l('a1'));
  -- Another message: nothing changes. "Stop!" (Kofi never had marketing consent): his searches end.
  insert into public.messages (business_id, conversation_id, direction, type, content, status, wamid)
  values (t.ll(), (select id from public.conversations where contact_id = t.l('01')), 'inbound', 'text', 'Do you have a Dell?', 'received', 'wamid.v7-1');
  assert (select status from public.wanted_requests where id = w1.id) = 'open';
  insert into public.messages (business_id, conversation_id, direction, type, content, status, wamid)
  values (t.ll(), (select id from public.conversations where contact_id = t.l('01')), 'inbound', 'text', ' Stop! ', 'received', 'wamid.v7-2');
  assert (select status = 'stopped' and ended_at is not null from public.wanted_requests where id = w1.id);
  -- His refusal is noted (consent off, changed now): the team cannot add a search for him.
  assert (select not marketing_opt_in and marketing_opt_in_changed_at is not null from public.contacts where id = t.l('01'));
  assert t.hint_of(format('select public.add_wanted(%L, null, %L, null, null, %L)', t.l('01'), array['dell'], 'staff')) = '23514:opted_out';
  -- Lina's consent goes off; Ama stops marketing messages in WhatsApp.
  w2 := public.add_wanted(t.l('02'), t.l('a1'));
  w3 := public.add_wanted(t.l('03'), t.l('a1'));
end $$;
set local role postgres;
update public.contacts set marketing_opt_in = true where id in (t.l('02'), t.l('03'));
set local role service_role;
do $$
begin
  perform t.as_service();
  assert (select count(*) from public.wanted_requests where contact_id in (t.l('02'), t.l('03')) and status = 'open') = 2, 'consent given: they go on';
end $$;
set local role postgres;
update public.contacts set marketing_opt_in = false where id = t.l('02');
-- As a stop inside WhatsApp records it (consent off, the stop's time).
select private.stop_marketing(t.l('03'), now());
set local role service_role;
do $$
declare w public.wanted_requests;
begin
  perform t.as_service();
  assert not exists (select 1 from public.wanted_requests where contact_id in (t.l('02'), t.l('03')) and status = 'open');
  -- She asks again herself (the team could not add it for her now). The team ends a search; again: as it is.
  -- Only the server says the customer stopped.
  w := public.add_wanted(t.l('02'), t.l('a2'), '{}', null, null, 'assistant');
  -- Kofi (no consent) asks again; Meta then refuses a message: he stopped marketing messages in WhatsApp (131050).
  w := public.add_wanted(t.l('01'), t.l('a2'), '{}', null, null, 'assistant');
  insert into public.messages (business_id, conversation_id, direction, type, content, status, wamid)
  values (t.ll(), (select id from public.conversations where contact_id = t.l('01')), 'outbound', 'template', 'Good news', 'sent', 'wamid.v7-3');
  assert (select status from public.wanted_requests where id = w.id) = 'open';
  update public.messages set status = 'failed', error_code = 131050 where wamid = 'wamid.v7-3';
  assert (select status from public.wanted_requests where id = w.id) = 'stopped', 'refused by Meta: stopped';
end $$;
set local role authenticated;
do $$
declare w public.wanted_requests;
begin
  perform t.as_user('0b', t.ll());
  select * into w from public.wanted_requests where contact_id = t.l('02') and status = 'open';
  assert t.hint_of(format('select public.end_wanted(%L, %L)', w.id, 'stopped')) like '22023:%';
  w := public.end_wanted(w.id);
  assert w.status = 'ended' and w.ended_at is not null;
  assert (public.end_wanted(w.id)).status = 'ended';
  perform t.as_user('0f', 'c7000000-0000-4000-8000-0000000000f9');
  assert t.hint_of(format('select public.end_wanted(%L)', w.id)) like 'P0002:%', 'not theirs';
end $$;
-- The customer deleted: their searches and messages go with them.
set local role postgres;
do $$
begin
  delete from public.contacts where id = t.l('02');
  assert not exists (select 1 from public.wanted_requests where contact_id = t.l('02'));
end $$;
rollback;

\echo '== V7b a stop in WhatsApp without consent: their searches asked before it end, the team cannot add one, a resume gives no consent'
begin;
set local role postgres;
update public.business_settings set wanted_enabled = true where business_id = t.ll();
insert into public.contacts (id, business_id, full_name, phone_e164) values ('c7c00000-0000-4000-8000-000000000004', t.ll(), 'Zoe', '+237670000104');
do $$
declare w public.wanted_requests; w2 public.wanted_requests;
begin
  perform t.as_service();
  w := public.add_wanted(t.l('04'), t.l('a1'), '{}', null, null, 'assistant');
  update public.wanted_requests set asked_at = now() - interval '2 hours' where id = w.id;
  -- A late event: the stop an hour ago ends what she asked for before, not a search asked since.
  w2 := public.add_wanted(t.l('04'), t.l('a2'), '{}', null, null, 'assistant');
  assert public.apply_whatsapp_marketing_preference(t.ll(), 'stop', now() - interval '1 hour', null, '237670000104') = t.l('04');
  assert (select status from public.wanted_requests where id = w.id) = 'stopped';
  assert (select status from public.wanted_requests where id = w2.id) = 'open';
  assert (select not marketing_opt_in and marketing_opt_in_changed_at is not null and marketing_stopped_at is null from public.contacts where id = t.l('04'));
  assert t.hint_of(format('select public.add_wanted(%L, null, %L, null, null, %L)', t.l('04'), array['dell'], 'staff')) = '23514:opted_out';
  perform public.apply_whatsapp_marketing_preference(t.ll(), 'resume', now(), null, '237670000104');
  assert (select not marketing_opt_in from public.contacts where id = t.l('04')), 'a resume gives no consent she never gave';
end $$;
rollback;

\echo '== V8 a message failed twice, dropped; whole-model holds; "from" prices; held or bought some other way; a late tap; a deleted unit'
begin;
set local role postgres;
update public.business_settings set wanted_enabled = true where business_id = t.ll();
insert into public.conversations (business_id, contact_id) values (t.ll(), t.l('02')) on conflict do nothing;
insert into public.product_units (id, business_id, catalog_item_id, grade, specs)
values ('c7c00000-0000-4000-8000-0000000000d9', t.ll(), t.l('a2'), 'a', 'i7 · 32 GB · 1 TB');
do $$
declare w public.wanted_requests; a record; b record;
begin
  perform t.as_service();
  -- Failed at the outbox, its second try too: forgotten, made again; dropped by the job: forgotten.
  w := public.add_wanted(t.l('02'), t.l('a1'));
  select * into a from public.claim_wanted_alerts(10) c where c.wanted_id = w.id;
  insert into public.messages (business_id, conversation_id, direction, type, content, status, dedupe_key)
  select t.ll(), c.id, 'outbound', 'interactive', 'We found one', 'failed', k
    from public.conversations c, unnest(array['wanted:alert:' || a.alert_id, 'wanted:alert:' || a.alert_id || ':again']) k
   where c.contact_id = t.l('02');
  update public.wanted_alerts set lease_until = now() - interval '1 second' where id = a.alert_id;
  select * into b from public.claim_wanted_alerts(10) c where c.wanted_id = w.id;
  assert b.alert_id is not null and b.alert_id <> a.alert_id and not exists (select 1 from public.wanted_alerts where id = a.alert_id), b::text;
  perform public.wanted_alert_outcome(b.alert_id, 'dropped');
  assert not exists (select 1 from public.wanted_alerts where id = b.alert_id);
  assert (select next_try_at is null and waiting is null from public.wanted_requests where id = w.id);
  perform public.end_wanted(w.id);
  -- The ThinkPad is "from 150,000": d9 (no price of its own) fits no top price; without one, it does.
  w := public.add_wanted(t.l('02'), t.l('a2'), '{}', 155000);
  assert t.fits(w.id) is null, 'from 150,000 is no price under 155,000';
  w := public.add_wanted(t.l('02'), t.l('a2'));
  assert t.l('d9') = any (t.fits(w.id));
  -- Every ThinkPad for sale (d4, d5, d9) spoken for by holds of the model for Ama: none fits.
  perform public.reserve_product(t.l('03'), t.l('a2'), 3, 'staff');
  assert t.fits(w.id) is null, 'all held: ' || coalesce(t.fits(w.id)::text, '');
  update public.product_reservations set quantity = 2 where contact_id = t.l('03') and status = 'reserved';
  assert cardinality(t.fits(w.id)) = 3, 'one left: any of them';
  perform public.close_product_reservation((select id from public.product_reservations where contact_id = t.l('03') and status = 'reserved'), false);
  perform public.end_wanted(w.id);
end $$;
-- Held some other way: Kofi is told about a ThinkPad, answers by text and the assistant holds it: found.
do $$
declare w public.wanted_requests; a record;
begin
  perform t.as_service();
  w := public.add_wanted(t.l('01'), t.l('a2'), '{}', null, null, 'assistant');
  select * into a from public.claim_wanted_alerts(10) c where c.wanted_id = w.id;
  perform public.wanted_alert_outcome(a.alert_id, 'sent', 'template');
  perform public.reserve_unit(t.l('01'), a.unit_id, 'assistant');
  assert (select status = 'found' and ended_at is not null from public.wanted_requests where id = w.id);
  assert (select answer from public.wanted_alerts where id = a.alert_id) = 'held';
  -- Lina, told about d5, buys it at the counter (below).
  w := public.add_wanted(t.l('02'), t.l('a2'), array['i7'], 250000);
  select * into a from public.claim_wanted_alerts(10) c where c.wanted_id = w.id;
  assert a.unit_id = t.l('d5'), a::text;
  perform public.wanted_alert_outcome(a.alert_id, 'sent', 'buttons');
  perform set_config('t.wanted', w.id::text, true);
end $$;
set local role authenticated;
do $$
begin
  perform t.as_user('0b', t.ll());
  perform t.visit(t.l('02'), 'completed', jsonb_build_array(t.uline(t.l('a2'), t.l('d5'))));
end $$;
set local role postgres;
do $$
declare w public.wanted_requests; a1 record; a2 record;
begin
  assert (select status from public.wanted_requests where id = current_setting('t.wanted')::uuid) = 'found', 'bought: found';
  perform t.as_service();
  -- Lina's "Hold it" on d4 missed it (held by Ama); Ama lets it go: not again within the hour, then again;
  -- a late tap on the OLD message is answered (no clash with the new one).
  w := public.add_wanted(t.l('02'), t.l('a2'), '{}', 200000);
  select * into a1 from public.claim_wanted_alerts(10) c where c.wanted_id = w.id;
  assert a1.unit_id = t.l('d4'), a1::text;
  perform public.wanted_alert_outcome(a1.alert_id, 'sent', 'template');
  perform public.reserve_unit(t.l('03'), t.l('d4'), 'staff');
  perform public.answer_wanted_alert(a1.alert_id, t.l('02'), 'missed');
  perform public.close_product_reservation((select id from public.product_reservations where contact_id = t.l('03') and status = 'reserved'), false);
  assert not exists (select 1 from public.claim_wanted_alerts(10) c where c.wanted_id = w.id), 'not within the hour';
  update public.wanted_alerts set missed_at = now() - interval '2 hours' where id = a1.alert_id;
  select * into a2 from public.claim_wanted_alerts(10) c where c.wanted_id = w.id;
  assert a2.unit_id = t.l('d4') and a2.alert_id <> a1.alert_id, a2::text;
  perform public.wanted_alert_outcome(a2.alert_id, 'sent', 'template');
  perform public.answer_wanted_alert(a1.alert_id, t.l('02'), 'passed');
  perform public.answer_wanted_alert(a1.alert_id, t.l('02'), 'stopped');
  assert (select status from public.wanted_requests where id = w.id) = 'stopped';
  assert (select missed_at is not null from public.wanted_alerts where id = a1.alert_id), 'missed once: kept';
  -- The team deletes a unit Kofi was told about: the message stays in his history.
  insert into public.product_units (id, business_id, catalog_item_id, grade, specs, price_amount)
  values ('c7c00000-0000-4000-8000-0000000000da', t.ll(), t.l('a1'), 'b', 'i3 · 4 GB', 90000);
  w := public.add_wanted(t.l('01'), null, array['i3'], null, null, 'assistant');
  select * into a1 from public.claim_wanted_alerts(10) c where c.wanted_id = w.id;
  assert a1.unit_id = 'c7c00000-0000-4000-8000-0000000000da', a1::text;
  perform public.wanted_alert_outcome(a1.alert_id, 'sent', 'template');
  delete from public.product_units where id = 'c7c00000-0000-4000-8000-0000000000da';
  assert (select unit_id is null and status = 'sent' from public.wanted_alerts where id = a1.alert_id);
end $$;
rollback;

\echo '== V9 three unanswered in a row are counted per customer; writing or asking again starts over'
begin;
set local role postgres;
update public.business_settings set wanted_enabled = true where business_id = t.ll();
insert into public.product_units (business_id, catalog_item_id, grade, specs, price_amount)
select t.ll(), case when i % 2 = 0 then t.l('a1') else t.l('a2') end, 'a', 'i5 · 8 GB · 256 GB', 170000 + i from generate_series(1, 12) i;
do $$
declare a record; day integer; sent integer := 0; c uuid;
begin
  perform t.as_service();
  -- Kofi, three searches, answers nothing: three messages in all, then his searches end 3 days after the last.
  perform public.add_wanted(t.l('01'), null, array['laptop'], null, null, 'assistant');
  perform public.add_wanted(t.l('01'), t.l('a1'), '{}', null, null, 'assistant');
  perform public.add_wanted(t.l('01'), t.l('a2'), '{}', null, null, 'assistant');
  update public.wanted_requests set asked_at = now() - interval '30 days' where contact_id = t.l('01');
  for day in 1..8 loop
    for a in select * from public.claim_wanted_alerts(20) x where x.contact_id = t.l('01') loop
      perform public.wanted_alert_outcome(a.alert_id, 'sent', 'template');
      sent := sent + 1;
    end loop;
    update public.wanted_alerts set sent_at = sent_at - interval '1 day' where contact_id = t.l('01');
  end loop;
  assert sent = 3, 'messages Kofi got: ' || sent;
  assert not exists (select 1 from public.wanted_requests where contact_id = t.l('01') and status = 'open'), 'all ended';
  assert (select count(*) from public.wanted_requests where contact_id = t.l('01') and status = 'expired') = 3;
  -- Lina and Ama: three unanswered each; Lina then writes, Ama asks for her search again: one more each.
  foreach c in array array[t.l('02'), t.l('03')] loop
    perform public.add_wanted(c, null, array['laptop'], null, null, 'assistant');
  end loop;
  update public.wanted_requests set asked_at = now() - interval '30 days' where contact_id in (t.l('02'), t.l('03'));
  for day in 1..4 loop
    for a in select * from public.claim_wanted_alerts(20) x where x.contact_id in (t.l('02'), t.l('03')) loop
      perform public.wanted_alert_outcome(a.alert_id, 'sent', 'template');
    end loop;
    update public.wanted_alerts set sent_at = sent_at - interval '1 day' where contact_id in (t.l('02'), t.l('03'));
  end loop;
  assert private.wanted_streak(t.l('02')) = 3 and private.wanted_streak(t.l('03')) = 3;
  assert not exists (select 1 from public.claim_wanted_alerts(20) x where x.contact_id in (t.l('02'), t.l('03')));
  update public.contacts set last_customer_message_at = now() - interval '1 hour' where id = t.l('02');
  perform public.add_wanted(t.l('03'), null, array['Laptop'], null, null, 'assistant');
  assert private.wanted_streak(t.l('02')) = 0 and private.wanted_streak(t.l('03')) = 0;
  assert (select count(*) from public.claim_wanted_alerts(20) x where x.contact_id in (t.l('02'), t.l('03'))) = 2;
end $$;
rollback;

\echo '== V10 searches take turns business by business; nothing is tried without WhatsApp; a refusal waits; a message not delivered'
begin;
set local role postgres;
update public.business_settings set wanted_enabled = true where business_id = t.ll();
insert into public.businesses (id, name) values ('c7000000-0000-4000-8000-0000000000f8', 'Busy shop');
update public.businesses set status = 'active' where id = 'c7000000-0000-4000-8000-0000000000f8';
update public.business_settings set wanted_enabled = true, timezone = 'Africa/Douala',
       whatsapp_phone_number_id = 'wanted-test-phone-x', whatsapp_token_vault_id = gen_random_uuid()
 where business_id = 'c7000000-0000-4000-8000-0000000000f8';
insert into public.catalog_categories (id, business_id, name, kind)
values ('c7f00000-0000-4000-8000-0000000000c1', 'c7000000-0000-4000-8000-0000000000f8', 'Laptops', 'product');
insert into public.catalog_items (id, business_id, category_id, item_type, name, price_amount, price_display, tracked_by_unit)
values ('c7f00000-0000-4000-8000-0000000000a1', 'c7000000-0000-4000-8000-0000000000f8', 'c7f00000-0000-4000-8000-0000000000c1', 'product', 'Dell Latitude', 100000, 'fixed', true);
insert into public.product_units (business_id, catalog_item_id, grade, specs)
select 'c7000000-0000-4000-8000-0000000000f8', 'c7f00000-0000-4000-8000-0000000000a1', 'b', 'i5 · 8 GB' from generate_series(1, 6);
insert into public.contacts (id, business_id, full_name, phone_e164)
select ('c7f00000-0000-4000-8000-00000000000' || i)::uuid, 'c7000000-0000-4000-8000-0000000000f8', 'Customer ' || i, '+23767000020' || i
  from generate_series(1, 3) i;
insert into public.conversations (business_id, contact_id) values (t.ll(), t.l('01')) on conflict do nothing;
do $$
declare a record; ids uuid[]; i integer;
begin
  perform t.as_service();
  for i in 1..3 loop
    perform public.add_wanted(('c7f00000-0000-4000-8000-00000000000' || i)::uuid, null, array['dell'], null, null, 'assistant');
  end loop;
  update public.wanted_requests set id = ('00000000-0000-4000-8000-00000000000' || right(contact_id::text, 1))::uuid
   where business_id = 'c7000000-0000-4000-8000-0000000000f8';
  perform public.add_wanted(t.l('01'), null, array['laptop'], null, null, 'assistant');
  -- Two to send: one of each business, though the busy shop's searches come first by id.
  select array_agg(distinct x.business_id) into ids from public.claim_wanted_alerts(2) x;
  assert cardinality(ids) = 2, ids::text;
  delete from public.wanted_alerts;
  -- Its WhatsApp disconnected: nothing is tried for the busy shop.
  update public.business_settings set whatsapp_phone_number_id = null where business_id = 'c7000000-0000-4000-8000-0000000000f8';
  assert not exists (select 1 from public.claim_wanted_alerts(20) x where x.business_id = 'c7000000-0000-4000-8000-0000000000f8');
  -- WhatsApp refused the message for this customer: the search waits, with why.
  select * into a from public.wanted_alerts where contact_id = t.l('01') and status = 'sending';
  perform public.wanted_alert_outcome(a.id, 'retry', null, 'WhatsApp did not accept it', 1440);
  assert (select next_try_at > now() + interval '23 hours' and waiting = 'WhatsApp did not accept it' from public.wanted_requests where contact_id = t.l('01') and status = 'open');
  -- Sent, then not delivered (Meta's limit of marketing messages to one person): failed, the search waits a day.
  update public.wanted_requests set next_try_at = null, waiting = null where contact_id = t.l('01');
  select * into a from public.claim_wanted_alerts(20) x where x.contact_id = t.l('01');
  perform public.wanted_alert_outcome(a.alert_id, 'sent', 'template');
  insert into public.messages (business_id, conversation_id, direction, type, content, status, dedupe_key)
  select t.ll(), c.id, 'outbound', 'template', 'We found one', 'sent', 'wanted:alert:' || a.alert_id
    from public.conversations c where c.contact_id = t.l('01');
  update public.messages set status = 'failed', error_code = 131049, error_message = 'Not delivered to maintain a healthy ecosystem'
   where dedupe_key = 'wanted:alert:' || a.alert_id;
  assert (select status = 'failed' and error like 'Not delivered%' from public.wanted_alerts where id = a.alert_id);
  assert (select next_try_at > now() + interval '23 hours' and waiting like 'WhatsApp did not deliver%' from public.wanted_requests where id = a.wanted_id);
  assert private.wanted_streak(t.l('01')) = 0, 'not delivered: not unanswered';
end $$;
-- Waits are about the customer: their other open searches wait too (never shorter than they already do);
-- a message that may have reached them: failed, and nothing more for them for a day.
do $$
declare w1 public.wanted_requests; w2 public.wanted_requests; a record;
begin
  perform t.as_service();
  update public.wanted_requests set status = 'ended', ended_at = now() where contact_id = t.l('01') and status = 'open';
  w1 := public.add_wanted(t.l('01'), null, array['laptop'], null, null, 'assistant');
  w2 := public.add_wanted(t.l('01'), t.l('a1'), '{}', null, null, 'assistant');
  update public.wanted_requests set next_try_at = now() + interval '3 days', waiting = 'longer' where id = w2.id;
  select * into a from public.claim_wanted_alerts(20) x where x.contact_id = t.l('01');
  assert a.wanted_id = w1.id, a::text;
  perform public.wanted_alert_outcome(a.alert_id, 'retry', null, 'the template is waiting for Meta’s approval', 60);
  assert (select next_try_at < now() + interval '2 hours' from public.wanted_requests where id = w1.id);
  assert (select next_try_at > now() + interval '2 days' and waiting = 'longer' from public.wanted_requests where id = w2.id), 'never shorter';
  update public.wanted_requests set next_try_at = null, waiting = null where contact_id = t.l('01');
  select * into a from public.claim_wanted_alerts(20) x where x.contact_id = t.l('01');
  perform public.wanted_alert_outcome(a.alert_id, 'failed', null, 'WhatsApp did not answer in time: it may have gone out', 1440);
  assert (select status from public.wanted_alerts where id = a.alert_id) = 'failed';
  assert (select bool_and(next_try_at > now() + interval '23 hours') from public.wanted_requests where id in (w1.id, w2.id)), 'both wait a day';
  assert not exists (select 1 from public.claim_wanted_alerts(20) x where x.contact_id = t.l('01'));
end $$;
-- WhatsApp has trouble for the whole business: all its open searches wait (the server only).
set local role service_role;
do $$
begin
  perform t.as_service();
  update public.wanted_requests set next_try_at = null, waiting = null where business_id = t.ll() and status = 'open';
  perform public.wanted_business_wait(t.ll(), 15, 'Meta rejected the access token');
  assert not exists (select 1 from public.wanted_requests where business_id = t.ll() and status = 'open'
                       and (next_try_at is null or next_try_at < now() + interval '14 minutes' or waiting <> 'Meta rejected the access token'));
  assert not exists (select 1 from public.claim_wanted_alerts(20) x where x.business_id = t.ll());
  assert not has_function_privilege('authenticated', 'public.wanted_business_wait(uuid, integer, text)', 'execute');
end $$;
-- Error 131050 for a customer who never gave consent: their searches end, and it is noted as their refusal.
set local role postgres;
insert into public.conversations (business_id, contact_id) values (t.ll(), t.l('02')) on conflict do nothing;
do $$
declare w public.wanted_requests;
begin
  perform t.as_service();
  w := public.add_wanted(t.l('02'), t.l('a1'), '{}', null, null, 'assistant');
  insert into public.messages (business_id, conversation_id, direction, type, content, status, error_code, failed_at)
  select t.ll(), c.id, 'outbound', 'template', 'Good news', 'failed', 131050, now() from public.conversations c where c.contact_id = t.l('02');
  assert (select status from public.wanted_requests where id = w.id) = 'stopped';
  assert t.hint_of(format('select public.add_wanted(%L, null, %L, null, null, %L)', t.l('02'), array['dell'], 'staff')) = '23514:opted_out';
end $$;
rollback;

\echo 'wanted list: all passed'
