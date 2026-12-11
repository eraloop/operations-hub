\set ON_ERROR_STOP on
-- The WhatsApp community, its members (migration 20261211100000). Run after 11_units_online.sql (business L:
-- t.ll(), owner 0c, staff 0b; Kofi 01, Lina 02, Ama 03, none with marketing consent; business A: t.a()).
set timezone = 'UTC';

-- Their tap on a button under a message of L ("join:y:en" by default); returns its id.
create or replace function t.tap(p_contact uuid, p_id text default 'join:y:en', p_title text default 'Yes, join', p_at timestamptz default now())
returns uuid language plpgsql as $$
declare v_conv uuid; v_id uuid;
begin
  insert into public.conversations (business_id, contact_id) values (t.ll(), p_contact) on conflict do nothing;
  select id into v_conv from public.conversations where contact_id = p_contact;
  insert into public.messages (business_id, conversation_id, direction, type, content, payload, status, wamid, message_at)
  values (t.ll(), v_conv, 'inbound', 'interactive', p_title,
          jsonb_build_object('type', 'interactive', 'interactive', jsonb_build_object('type', 'button_reply', 'button_reply', jsonb_build_object('id', p_id, 'title', p_title))),
          'received', 'wamid.t-' || gen_random_uuid(), p_at)
  returning id into v_id;
  return v_id;
end $$;

-- An inbound message from a customer of L; returns its id.
create or replace function t.inbound(p_contact uuid, p_text text) returns uuid language plpgsql as $$
declare v_conv uuid; v_id uuid;
begin
  insert into public.conversations (business_id, contact_id) values (t.ll(), p_contact) on conflict do nothing;
  select id into v_conv from public.conversations where contact_id = p_contact;
  insert into public.messages (business_id, conversation_id, direction, type, content, status, wamid)
  values (t.ll(), v_conv, 'inbound', 'text', p_text, 'received', 'wamid.c-' || gen_random_uuid())
  returning id into v_id;
  return v_id;
end $$;

\echo '== C0 privileges: members join (as the team) and remove; nobody writes the table directly'
do $$
begin
  assert has_function_privilege('authenticated', 'public.join_community(uuid, uuid)', 'execute')
     and has_function_privilege('authenticated', 'public.leave_community(uuid)', 'execute')
     and not has_function_privilege('anon', 'public.join_community(uuid, uuid)', 'execute');
  assert has_table_privilege('authenticated', 'public.community_members', 'select')
     and not has_table_privilege('authenticated', 'public.community_members', 'insert')
     and not has_table_privilege('authenticated', 'public.community_members', 'update')
     and not has_table_privilege('authenticated', 'public.community_members', 'delete');
  assert has_column_privilege('authenticated', 'public.business_settings', 'community_enabled', 'update')
     and has_column_privilege('authenticated', 'public.business_settings', 'community_welcome', 'update');
end $$;

\echo '== C2 off until the owner turns it on; only the owner does; name and welcome checked'
begin;
do $$
declare m uuid := t.tap(t.l('01'));
begin
  perform t.as_service();
  assert t.hint_of(format('select public.join_community(%L, %L)', t.l('01'), m)) = '23514:community_off';
end $$;
set local role authenticated;
do $$
begin
  perform t.as_user('0b', t.ll());
  update public.business_settings set community_enabled = true where business_id = t.ll();
  assert not found, 'staff cannot';
  perform t.as_user('0c', t.ll());
  update public.business_settings set community_enabled = true, community_name = 'Laptop Club', community_welcome = 'New stock every Friday.'
   where business_id = t.ll();
  assert found;
  assert t.hint_of('update public.business_settings set community_name = '' Padded '' where business_id = t.ll()') like '23514:%';
  assert t.hint_of(format('update public.business_settings set community_welcome = %L where business_id = t.ll()', repeat('x', 501))) like '23514:%';
end $$;
rollback;

\echo '== C3 joining on WhatsApp: their own "Yes, join" tap (kept as proof), their consent on; again: already a member'
begin;
update public.business_settings set community_enabled = true where business_id = t.ll();
do $$
declare
  m uuid := t.tap(t.l('01'), 'join:y:fr', 'Oui, rejoindre');
  word uuid := t.inbound(t.l('03'), 'JOIN');
  no uuid := t.tap(t.l('03'), 'join:n:en', 'No, thanks');
  linas uuid := t.tap(t.l('02'));
  r public.community_members;
begin
  perform t.as_service();
  assert public.join_community(t.l('01'), m), 'joined';
  select * into r from public.community_members where contact_id = t.l('01');
  assert r.status = 'member' and r.joined_via = 'whatsapp' and r.join_message_id = m and r.joined_by is null and r.business_id = t.ll()
     and r.join_wamid like 'wamid.t-%' and r.join_text = 'Oui, rejoindre' and r.join_confirmed_at is not null, r::text;
  assert (select marketing_opt_in and marketing_opt_in_changed_at is not null from public.contacts where id = t.l('01')), 'their agreement';
  assert not public.join_community(t.l('01'), m), 'already a member';
  -- The join word alone, "No, thanks", another customer's tap: no agreement.
  assert t.hint_of(format('select public.join_community(%L, %L)', t.l('03'), word)) = '23514:not_a_join';
  assert t.hint_of(format('select public.join_community(%L, %L)', t.l('03'), no)) = '23514:not_a_join';
  assert t.hint_of(format('select public.join_community(%L, %L)', t.l('03'), linas)) = '23514:not_a_join';
  -- A tap deleted for everyone: no proof.
  update public.messages set deleted_at = now(), content = null where id = linas;
  assert t.hint_of(format('select public.join_community(%L, %L)', t.l('02'), linas)) = '23514:not_a_join';
end $$;
-- Members never join someone by message.
set local role authenticated;
do $$
begin
  perform t.as_user('0b', t.ll());
  assert t.hint_of(format('select public.join_community(%L, %L)', t.l('02'), (select id from public.messages where content = 'JOIN' limit 1))) like '42501:%';
end $$;
rollback;

\echo '== C4 the team adds a customer who agreed to marketing messages; never another business''s'
begin;
update public.business_settings set community_enabled = true where business_id = t.ll();
set local role authenticated;
do $$
declare r public.community_members;
begin
  perform t.as_user('0b', t.ll());
  assert t.hint_of(format('select public.join_community(%L)', t.l('02'))) = '23514:no_consent';
end $$;
set local role postgres;
update public.contacts set marketing_opt_in = true where id = t.l('02');
set local role authenticated;
do $$
declare r public.community_members;
begin
  perform t.as_user('0b', t.ll());
  assert public.join_community(t.l('02'));
  select * into r from public.community_members where contact_id = t.l('02');
  assert r.joined_via = 'staff' and r.joined_by = t.u('0b') and r.join_message_id is null, r::text;
  assert (select count(*) from public.community_members) = 1, 'they see their members';
  -- The owner of L working as business A: nothing of L.
  perform t.as_user('0c', t.a());
  assert t.hint_of(format('select public.join_community(%L)', t.l('03'))) like 'P0002:%';
  assert t.hint_of(format('select public.leave_community(%L)', t.l('02'))) like 'P0002:%';
  assert (select count(*) from public.community_members) = 0, 'and see none of them';
  perform t.as_user('0b', t.ll());
  assert t.hint_of(format('insert into public.community_members (business_id, contact_id, joined_via) values (%L, %L, %L)', t.ll(), t.l('03'), 'staff')) like '42501:%';
  assert t.hint_of(format('update public.community_members set status = %L', 'left')) like '42501:%';
end $$;
rollback;

\echo '== C5 leaving: STOP, a stop in WhatsApp, consent off; the team removes one (consent kept); JOIN again comes back'
begin;
update public.business_settings set community_enabled = true where business_id = t.ll();
update public.contacts set marketing_opt_in = true where id in (t.l('02'), t.l('03'));
do $$
declare r public.community_members;
begin
  perform t.as_service();
  assert public.join_community(t.l('01'), t.tap(t.l('01'), 'join:y:en', 'Yes, join', now() - interval '1 minute'));
  assert public.join_community(t.l('02')) and public.join_community(t.l('03'));
  -- Kofi says STOP: his consent goes off, he leaves.
  perform t.inbound(t.l('01'), 'Stop');
  select * into r from public.community_members where contact_id = t.l('01');
  assert r.status = 'left' and r.left_via = 'stop' and r.left_at is not null, r::text;
  -- He joins again (a new tap, after the STOP): back, consent on again.
  assert public.join_community(t.l('01'), t.tap(t.l('01'), 'join:y:fr', 'Oui, rejoindre', now() + interval '1 second'));
  select * into r from public.community_members where contact_id = t.l('01');
  assert r.status = 'member' and r.left_at is null and r.left_via is null;
  assert (select marketing_opt_in from public.contacts where id = t.l('01'));
  -- Lina stops marketing messages in WhatsApp.
  perform private.stop_marketing(t.l('02'), now());
  assert (select status = 'left' and left_via = 'stop' from public.community_members where contact_id = t.l('02'));
  -- The team removes Ama: her consent stays.
  assert public.leave_community(t.l('03'));
  assert not public.leave_community(t.l('03')), 'not a member any more';
  assert (select status = 'left' and left_via = 'staff' from public.community_members where contact_id = t.l('03'));
  assert (select marketing_opt_in from public.contacts where id = t.l('03'));
  -- The team turns Kofi's consent off: he leaves.
  update public.contacts set marketing_opt_in = false where id = t.l('01');
  assert (select status from public.community_members where contact_id = t.l('01')) = 'left';
end $$;
rollback;

\echo '== C6 a deleted customer goes with their membership; a deleted message leaves the membership'
begin;
update public.business_settings set community_enabled = true where business_id = t.ll();
do $$
declare m uuid := t.tap(t.l('03'));
begin
  perform t.as_service();
  assert public.join_community(t.l('03'), m);
  delete from public.messages where id = m;
  assert (select status = 'member' and join_message_id is null and join_wamid is not null and join_confirmed_at is not null
            from public.community_members where contact_id = t.l('03')), 'the proof stays';
  delete from public.contacts where id = t.l('03');
  assert not exists (select 1 from public.community_members where contact_id = t.l('03'));
end $$;
rollback;

\echo '== C7 a tap handled late never overrides a later STOP, a stop in WhatsApp or leaving; one before them does'
begin;
update public.business_settings set community_enabled = true where business_id = t.ll();
do $$
declare tap1 uuid; tap2 uuid; tap3 uuid;
begin
  perform t.as_service();
  -- Kofi (no consent) taps "Yes, join", then says STOP; the tap is handled after the STOP.
  tap1 := t.tap(t.l('01'), 'join:y:en', 'Yes, join', now() - interval '10 seconds');
  perform t.inbound(t.l('01'), 'STOP');
  assert t.hint_of(format('select public.join_community(%L, %L)', t.l('01'), tap1)) = '23514:stopped_since';
  assert (select not marketing_opt_in from public.contacts where id = t.l('01'));
  assert not exists (select 1 from public.community_members where contact_id = t.l('01'));
  -- Lina taps, then stops offers inside WhatsApp; handled late: refused.
  tap2 := t.tap(t.l('02'), 'join:y:en', 'Yes, join', now() - interval '10 seconds');
  perform public.apply_whatsapp_marketing_preference(t.ll(), 'stop', now() - interval '5 seconds', null, '237670000102');
  assert t.hint_of(format('select public.join_community(%L, %L)', t.l('02'), tap2)) = '23514:stopped_since';
  -- Ama joins, the team removes her; her old tap never brings her back.
  tap3 := t.tap(t.l('03'), 'join:y:en', 'Yes, join', now() - interval '10 seconds');
  assert public.join_community(t.l('03'), tap3);
  perform public.leave_community(t.l('03'));
  assert t.hint_of(format('select public.join_community(%L, %L)', t.l('03'), tap3)) = '23514:stopped_since';
  -- A STOP before the tap: the tap counts.
  assert public.join_community(t.l('01'), t.tap(t.l('01'), 'join:y:en', 'Yes, join', now() + interval '1 second'));
end $$;
rollback;

\echo '== C8 members are the built-in group "community" (campaigns, automations, counts); those who left are not'
begin;
update public.business_settings set community_enabled = true where business_id = t.ll();
update public.contacts set marketing_opt_in = true where id = t.l('02');
do $$
begin
  perform t.as_service();
  assert private.is_group_key('community');
  assert public.join_community(t.l('01'), t.tap(t.l('01')));
  assert public.join_community(t.l('02'));
  assert public.join_community(t.l('03'), t.tap(t.l('03'))) and public.leave_community(t.l('03'));
end $$;
set local role authenticated;
do $$
declare a record;
begin
  perform t.as_user('0b', t.ll());
  assert (select array_agg(id order by id) from public.smart_group_contacts('community')) = array[t.l('01'), t.l('02')];
  assert (select contacts = 2 and reachable = 2 from public.smart_group_counts() where group_key = 'community');
  assert exists (select 1 from public.contact_smart_groups(t.l('01')) where group_key = 'community');
  assert not exists (select 1 from public.contact_smart_groups(t.l('03')) where group_key = 'community'), 'left: not in it';
  select * into a from public.campaign_audience('{}', 'community', null);
  assert a.recipients = 2, a::text;
end $$;
rollback;

\echo '== C9 updates: written by members of the business, seen by them only; checked; what carried them may go'
begin;
set local role postgres;
insert into public.social_posts (id, business_id, caption, platforms, status)
values ('c7e00000-0000-4000-8000-0000000000c9', t.ll(), 'New arrivals', '{facebook}', 'draft');
set local role authenticated;
do $$
declare u public.community_updates;
begin
  perform t.as_user('0b', t.ll());
  insert into public.community_updates (body, photo_url, social_post_id)
  values ('New arrivals this Friday.', 'https://proj.supabase.co/storage/v1/object/public/social-media/x.jpg', 'c7e00000-0000-4000-8000-0000000000c9')
  returning * into u;
  assert u.business_id = t.ll() and u.created_by = t.u('0b') and u.campaign_id is null, u::text;
  assert t.hint_of('insert into public.community_updates (body) values ('' padded '')') like '23514:%';
  assert t.hint_of(format('insert into public.community_updates (body) values (%L)', repeat('x', 701))) like '23514:%';
  assert t.hint_of('insert into public.community_updates (body, photo_url) values (''x'', ''http://plain.example/x.jpg'')') like '23514:%';
  assert t.hint_of(format('update public.community_updates set body = %L', 'changed')) like '42501:%', 'kept as written';
  perform t.as_user('0c', t.a());
  assert not exists (select 1 from public.community_updates), 'another business sees none';
  assert t.hint_of(format('insert into public.community_updates (body, social_post_id) values (%L, %L)', 'x', 'c7e00000-0000-4000-8000-0000000000c9')) like '23503:%',
    'nor attaches another business''s post';
end $$;
set local role postgres;
delete from public.social_posts where id = 'c7e00000-0000-4000-8000-0000000000c9';
do $$
begin
  assert (select social_post_id is null from public.community_updates where body = 'New arrivals this Friday.');
end $$;
rollback;

\echo '== C10 STOP always stops (the community''s messages say so), whatever opt-out words the owner keeps'
begin;
update public.business_settings set community_enabled = true, opt_out_keywords = array['UNSUBSCRIBE'] where business_id = t.ll();
do $$
declare w public.wanted_requests;
begin
  perform t.as_service();
  assert public.join_community(t.l('01'), t.tap(t.l('01')));
  perform t.inbound(t.l('01'), 'Stop!');
  assert (select status = 'left' and left_via = 'stop' from public.community_members where contact_id = t.l('01'));
  assert (select not marketing_opt_in from public.contacts where id = t.l('01'));
  -- The wanted list too, for a customer without consent.
  update public.business_settings set wanted_enabled = true where business_id = t.ll();
  w := public.add_wanted(t.l('02'), t.l('a1'), '{}', null, null, 'assistant');
  perform t.inbound(t.l('02'), 'STOP');
  assert (select status from public.wanted_requests where id = w.id) = 'stopped';
  -- Their own words still work; other words do nothing.
  assert public.join_community(t.l('03'), t.tap(t.l('03')));
  perform t.inbound(t.l('03'), 'hello');
  assert (select status from public.community_members where contact_id = t.l('03')) = 'member';
  perform t.inbound(t.l('03'), 'unsubscribe');
  assert (select status from public.community_members where contact_id = t.l('03')) = 'left';
end $$;
rollback;

\echo '== C11 the update template goes to community members only (a campaign to the group alone; never an automation)'
begin;
insert into public.whatsapp_templates (id, business_id, meta_template_id, name, language, category, status)
values ('c7e00000-0000-4000-8000-0000000000d1', t.ll(), 'meta-c1', 'hub_community_update', 'en', 'marketing', 'approved'),
       ('c7e00000-0000-4000-8000-0000000000d2', t.ll(), 'meta-c2', 'hub_birthday_greeting', 'en', 'marketing', 'approved');
do $$
declare c uuid;
begin
  insert into public.campaigns (business_id, name, template_id, target_group) values (t.ll(), 'Update', 'c7e00000-0000-4000-8000-0000000000d1', 'community')
  returning id into c;
  assert t.hint_of(format('update public.campaigns set target_group = %L where id = %L', 'vip', c)) = '23514:community_template', 'another group';
  assert t.hint_of(format('update public.campaigns set target_tags = %L where id = %L', '{VIP}', c)) = '23514:community_template', 'with tags';
  assert t.hint_of(format('insert into public.campaigns (business_id, name, template_id) values (%L, %L, %L)', t.ll(), 'Copy', 'c7e00000-0000-4000-8000-0000000000d1')) = '23514:community_template',
    'a copy to everyone';
  -- Another template to another group: as before.
  insert into public.campaigns (business_id, name, template_id, target_group) values (t.ll(), 'Birthday', 'c7e00000-0000-4000-8000-0000000000d2', 'vip');
  assert t.hint_of(format('insert into public.automation_routines (business_id, name, type, template_id) values (%L, %L, %L, %L)', t.ll(), 'x', 'birthday', 'c7e00000-0000-4000-8000-0000000000d1')) = '23514:community_template';
end $$;
rollback;

\echo 'community: all passed'
