\set ON_ERROR_STOP on
-- Client passport and photos (migration 20261210110000). Run after 03_insights.sql (t.visit, t.contact, t.cid).
set timezone = 'UTC';

\echo '== P0 privileges'
do $$
begin
  assert has_column_privilege('authenticated', 'public.contacts', 'care_notes', 'update')
     and has_column_privilege('authenticated', 'public.contacts', 'preferred_member_id', 'insert');
  assert has_column_privilege('authenticated', 'public.visits', 'photos_shareable', 'update');
  assert has_table_privilege('authenticated', 'public.visit_photos', 'select')
     and has_column_privilege('authenticated', 'public.visit_photos', 'path', 'insert')
     and has_table_privilege('authenticated', 'public.visit_photos', 'delete')
     and not has_table_privilege('authenticated', 'public.visit_photos', 'update')
     and not has_column_privilege('authenticated', 'public.visit_photos', 'contact_id', 'insert'), 'the customer comes from the visit';
  assert not has_table_privilege('anon', 'public.visit_photos', 'select');
  assert not has_table_privilege('authenticated', 'public.visits', 'delete'), 'a visit goes with its customer';
  assert has_column_privilege('authenticated', 'public.social_posts', 'source_visit_id', 'insert')
     and not has_column_privilege('authenticated', 'public.social_posts', 'source_visit_id', 'update')
     and not has_column_privilege('authenticated', 'public.social_posts', 'photos_withdrawn_at', 'update')
     and not has_column_privilege('authenticated', 'public.visits', 'photos_shareable_at', 'update')
     and not has_column_privilege('authenticated', 'public.visits', 'photos_shareable_by', 'update');
  assert has_function_privilege('authenticated', 'public.client_last_visits(uuid[])', 'execute')
     and not has_function_privilege('anon', 'public.client_last_visits(uuid[])', 'execute')
     and not has_function_privilege('authenticated', 'private.withdraw_visit_photos(uuid, uuid)', 'execute');
end $$;

\echo '== P1 the passport: care notes and the preferred team member (of this business only)'
begin;
select t.contact('001001', 'Passport Pia');
set local role authenticated;
do $$
begin
  perform t.as_user('0b', t.a());
  update public.contacts set care_notes = 'Allergic to PPD hair dye. Sensitive scalp.', preferred_member_id = t.u('0c') where id = t.cid('001001');
  assert found;
  begin
    update public.contacts set preferred_member_id = t.u('0f') where id = t.cid('001001');
    raise exception 'a member of another business';
  exception when foreign_key_violation then null;
  end;
  begin
    update public.contacts set care_notes = repeat('x', 1001) where id = t.cid('001001');
    raise exception 'long notes';
  exception when check_violation then null;
  end;
  begin
    update public.contacts set care_notes = '   ' where id = t.cid('001001');
    raise exception 'blank notes';
  exception when check_violation then null;
  end;
  perform t.as_user('0f', t.b());
  assert not exists (select 1 from public.contacts where id = t.cid('001001') and care_notes is not null), 'another business sees nothing';
end $$;
reset role;
do $$
begin
  -- The member leaves: the preference goes, the notes stay.
  delete from public.business_members where business_id = t.a() and user_id = t.u('0c');
  assert (select (preferred_member_id, care_notes) from public.contacts where id = t.cid('001001'))
       = (null::uuid, 'Allergic to PPD hair dye. Sensitive scalp.'::text);
end $$;
rollback;

\echo '== P2 photos: in the customer''s folder, of a visit of the business, 12 at most, consent to share'
begin;
select t.contact('001002', 'Photo Phil');
select t.contact('001003', 'Other Olu');
select t.visit(t.cid('001002'), 0);
select t.contact('001004', 'In B', true, t.b());
select t.visit(t.cid('001004'), 0);
select set_config('t.b_visit', (select id::text from public.visits where contact_id = t.cid('001004')), true);
set local role authenticated;
do $$
declare v_visit uuid; v_other uuid; v_photo uuid;
begin
  perform t.as_user('0b', t.a());
  select id into v_visit from public.visits where contact_id = t.cid('001002');
  insert into public.visit_photos (visit_id, kind, path)
  values (v_visit, 'before', format('%s/clients/%s/%s.jpg', t.a(), t.cid('001002'), gen_random_uuid()))
  returning id into v_photo;
  assert (select (contact_id, business_id, created_by) from public.visit_photos where id = v_photo) = (t.cid('001002'), t.a(), t.u('0b'));
  -- Another customer's folder, another business's folder, not a jpg: refused.
  begin
    insert into public.visit_photos (visit_id, kind, path) values (v_visit, 'after', format('%s/clients/%s/%s.jpg', t.a(), t.cid('001003'), gen_random_uuid()));
    raise exception 'another customer''s folder';
  exception when check_violation then null;
  end;
  begin
    insert into public.visit_photos (visit_id, kind, path) values (v_visit, 'after', format('%s/clients/%s/%s.jpg', t.b(), t.cid('001002'), gen_random_uuid()));
    raise exception 'another business''s folder';
  exception when check_violation then null;
  end;
  begin
    insert into public.visit_photos (visit_id, kind, path) values (v_visit, 'during', format('%s/clients/%s/%s.jpg', t.a(), t.cid('001002'), gen_random_uuid()));
    raise exception 'a kind';
  exception when check_violation then null;
  end;
  -- Another business's visit: not found.
  begin
    insert into public.visit_photos (visit_id, kind, path) values (current_setting('t.b_visit')::uuid, 'after', format('%s/clients/%s/%s.jpg', t.a(), t.cid('001004'), gen_random_uuid()));
    raise exception 'another business''s visit';
  exception when foreign_key_violation then null;
  end;
  -- 12 at most.
  for i in 1..11 loop
    insert into public.visit_photos (visit_id, kind, path) values (v_visit, 'after', format('%s/clients/%s/%s.jpg', t.a(), t.cid('001002'), gen_random_uuid()));
  end loop;
  begin
    insert into public.visit_photos (visit_id, kind, path) values (v_visit, 'after', format('%s/clients/%s/%s.jpg', t.a(), t.cid('001002'), gen_random_uuid()));
    raise exception 'a 13th photo';
  exception when check_violation then null;
  end;
  begin
    update public.visit_photos set kind = 'after' where id = v_photo;
    raise exception 'photos are not changed';
  exception when insufficient_privilege then null;
  end;
  update public.visits set photos_shareable = true where id = v_visit;
  assert found;
  delete from public.visit_photos where id = v_photo;
  assert found;
  begin
    delete from public.visits where id = v_visit;
    raise exception 'a visit deleted by hand';
  exception when insufficient_privilege then null;
  end;

  perform t.as_user('0f', t.b());
  assert not exists (select 1 from public.visit_photos where visit_id = v_visit), 'B sees none of A''s photos';
end $$;
rollback;

\echo '== P3 a deleted customer''s photos are queued for removal (not while the business itself goes)'
begin;
select t.contact('001005', 'Gone Gus');
do $$
begin
  delete from public.contacts where id = t.cid('001005');
  assert exists (select 1 from public.file_removals where prefix = format('%s/clients/%s', t.a(), t.cid('001005')));
end $$;
rollback;
begin;
select t.contact('001006', 'Gone With It');
do $$
begin
  update public.businesses set status = 'deleting' where id = t.a();
  delete from public.contacts where id = t.cid('001006');
  assert not exists (select 1 from public.file_removals where prefix like '%' || t.cid('001006')::text);
end $$;
rollback;

\echo '== P4 the agreement: noted with who and when; posts only with it; withdrawn: posts not out deleted, the rest flagged, the copies queued'
begin;
select t.contact('001010', 'Shared Sade');
select t.visit(t.cid('001010'), 0);
select set_config('t.v', (select id::text from public.visits where contact_id = t.cid('001010')), false);
set local role authenticated;
do $$
declare v_visit uuid := current_setting('t.v')::uuid; v_draft uuid; v_sched uuid;
begin
  perform t.as_user('0b', t.a());
  begin
    insert into public.social_posts (status, platforms, media_urls, source_visit_id) values ('draft', '{}', '{}', v_visit);
    raise exception 'a post without the agreement';
  exception when check_violation then null;
  end;
  update public.visits set photos_shareable = true where id = v_visit;
  assert (select (photos_shareable_at, photos_shareable_by) from public.visits where id = v_visit) = (now(), t.u('0b'));
  insert into public.social_posts (status, platforms, media_urls, source_visit_id) values ('draft', '{}', '{}', v_visit) returning id into v_draft;
  insert into public.social_posts (status, platforms, caption, media_urls, scheduled_for, source_visit_id)
  values ('scheduled', '{facebook}', 'Fresh braids', '{}', now() + interval '1 day', v_visit) returning id into v_sched;
  perform set_config('t.draft', v_draft::text, true);
  perform set_config('t.sched', v_sched::text, true);
end $$;
reset role;
-- Agreed again later (to newer photos): the time moves.
update public.visits set photos_shareable_at = now() - interval '1 hour' where id = current_setting('t.v')::uuid;
-- Already out: published by the worker, and one that failed half-way (out on Facebook).
insert into public.social_posts (business_id, status, platforms, caption, media_urls, source_visit_id, fb_post_id, published_at)
values (t.a(), 'published', '{facebook}', 'Out', '{}', current_setting('t.v')::uuid, '1_2', now());
insert into public.social_posts (business_id, status, platforms, caption, media_urls, source_visit_id, fb_post_id)
values (t.a(), 'failed', '{facebook,linkedin}', 'Half', '{}', current_setting('t.v')::uuid, '1_3');
set local role authenticated;
do $$
declare v_visit uuid := current_setting('t.v')::uuid;
begin
  perform t.as_user('0b', t.a());
  update public.visits set photos_shareable = true where id = v_visit;
  assert (select photos_shareable_at from public.visits where id = v_visit) = now(), 'agreed again: now';
  update public.visits set photos_shareable = false where id = v_visit;
  assert (select (photos_shareable_at, photos_shareable_by) from public.visits where id = v_visit) is not distinct from (null::timestamptz, null::uuid);
  assert not exists (select 1 from public.social_posts where id in (current_setting('t.draft')::uuid, current_setting('t.sched')::uuid)),
    'the draft and the scheduled post are deleted';
  assert (select array_agg(fb_post_id order by fb_post_id) from public.social_posts where source_visit_id = v_visit and photos_withdrawn_at = now())
       = array['1_2', '1_3'], 'the posts already out are flagged';
  begin
    update public.social_posts set status = 'scheduled', scheduled_for = now() + interval '1 day' where fb_post_id = '1_3';
    raise exception 'a flagged post scheduled again';
  exception when check_violation then null;
  end;
end $$;
reset role;
do $$
begin
  assert exists (select 1 from public.file_removals where prefix = format('%s/social/visits/%s', t.a(), current_setting('t.v'))), 'the copies are queued';
end $$;
rollback;

\echo '== P5 a customer deleted: their visits'' posts not out go, the others are flagged; the copies queued (not while the business goes)'
begin;
select t.contact('001011', 'Gone Gina');
select t.visit(t.cid('001011'), 0);
update public.visits set photos_shareable = true where contact_id = t.cid('001011');
insert into public.social_posts (business_id, status, platforms, media_urls, source_visit_id, team_note)
select t.a(), 'draft', '{}', '{}', id, 'gina draft' from public.visits where contact_id = t.cid('001011');
insert into public.social_posts (business_id, status, platforms, caption, media_urls, source_visit_id, fb_post_id, published_at)
select t.a(), 'published', '{facebook}', 'Out', '{}', id, '1_4', now() from public.visits where contact_id = t.cid('001011');
select set_config('t.gv', (select id::text from public.visits where contact_id = t.cid('001011')), false);
do $$
begin
  delete from public.contacts where id = t.cid('001011');
  assert not exists (select 1 from public.social_posts where team_note = 'gina draft');
  assert (select (source_visit_id, photos_withdrawn_at is not null) from public.social_posts where fb_post_id = '1_4') = (null::uuid, true);
  assert exists (select 1 from public.file_removals where prefix = format('%s/social/visits/%s', t.a(), current_setting('t.gv')));
end $$;
rollback;
begin;
select t.contact('001012', 'Gone With It Too');
select t.visit(t.cid('001012'), 0);
update public.visits set photos_shareable = true where contact_id = t.cid('001012');
do $$
begin
  update public.businesses set status = 'deleting' where id = t.a();
  delete from public.contacts where id = t.cid('001012');
  assert not exists (select 1 from public.file_removals where prefix like '%/social/visits/%');
end $$;
rollback;

\echo '== P6 the last visit and latest after photo of each customer being served (members of the business only)'
begin;
select t.contact('001020', 'Regular Rita');
select t.contact('001021', 'Rare Nadia');
do $$
declare v uuid;
begin
  for i in 1..30 loop perform t.visit(t.cid('001020'), i * 7); end loop;
  v := t.visit(t.cid('001021'), 330);
  insert into public.visit_items (business_id, visit_id, item_type, item_name, unit_price) values (t.a(), v, 'service', 'Silk press', 10000);
  insert into public.visit_photos (business_id, visit_id, kind, path) values (t.a(), v, 'after', format('%s/clients/%s/%s.jpg', t.a(), t.cid('001021'), gen_random_uuid()));
end $$;
set local role authenticated;
do $$
declare r record;
begin
  perform t.as_user('0b', t.a());
  select * into r from public.client_last_visits(array[t.cid('001020'), t.cid('001021')]) x where x.contact_id = t.cid('001021');
  assert r.completed_at = now() - interval '330 days' and r.services = 'Silk press' and r.photo_path like '%/clients/%', r::text;
  assert (select completed_at from public.client_last_visits(array[t.cid('001020')])) = now() - interval '7 days';
  perform t.as_user('0f', t.b());
  assert not exists (select 1 from public.client_last_visits(array[t.cid('001020'), t.cid('001021')])), 'another business sees nothing';
end $$;
rollback;

\echo 'passport: all passed'
