\set ON_ERROR_STOP on
-- The post kit (migration 20261216150000). Run after 35_owes.sql (t.ow, t.ow_ask, t.ow_do, t.ow_visit, t.ow_today, t.newcomer, and business O:
-- owner 0c, staff 0b, manager 0a, UTC). Every block runs in a transaction that is rolled back. (now() is the same all through a transaction.)
set timezone = 'UTC';

-- A post of O, made as the server would: a draft with words, planned for p_at (null: no day).
create or replace function t.pk_post(p_caption text, p_at timestamptz default null, p_business uuid default null) returns uuid language plpgsql as $$
declare v uuid := gen_random_uuid();
begin
  insert into public.social_posts (id, business_id, caption, scheduled_for) values (v, coalesce(p_business, t.ow()), p_caption, p_at);
  return v;
end $$;
create or replace function t.pk_mark(p_post uuid, p_link text default null, p_who text default '0b') returns text language sql as $$
  select t.ow_do(p_who, format('select public.mark_post_posted(%L, %L)', p_post, p_link))
$$;
create or replace function t.pk_unmark(p_post uuid, p_who text default '0b') returns text language sql as $$
  select t.ow_do(p_who, format('select public.unmark_post_posted(%L)', p_post))
$$;
create or replace function t.pk_ask(p_post uuid, p_who text default '0b') returns text language sql as $$
  select t.ow_do(p_who, format('select public.ask_post_approval(%L)', p_post))
$$;
create or replace function t.pk_decide(p_post uuid, p_yes boolean, p_who text default '0a', p_note text default null) returns text language sql as $$
  select t.ow_do(p_who, format('select public.decide_post_approval(%L, %L, %L, %L)', p_post, p_yes, (select updated_at from public.social_posts where id = p_post), p_note))
$$;
create or replace function t.pk_switch(p_on boolean, p_who text default '0c') returns text language sql as $$
  select t.ow_do(p_who, format('select public.set_post_approval(%L)', p_on))
$$;
-- What one of the team writes to the table themselves.
create or replace function t.pk_write(p_post uuid, p_set text, p_who text default '0b') returns text language sql as $$
  select t.ow_do(p_who, format('update public.social_posts set %s where id = %L', p_set, p_post))
$$;
create or replace function t.pk_row(p_post uuid) returns public.social_posts language sql as $$
  select p from public.social_posts p where p.id = p_post
$$;
create or replace function t.pk_today(p_who text default '0b') returns jsonb language sql as $$
  select t.ow_ask(p_who, 'select public.post_today()')
$$;
create or replace function t.pk_published() returns integer language sql as $$
  select coalesce((select sum(u.posts_published)::integer from public.plan_usage u where u.business_id = t.ow()), 0)
$$;
grant execute on all functions in schema t to public;

\echo '== P0 privileges: the team calls the functions; what they record is not theirs to write'
do $$
begin
  assert has_function_privilege('authenticated', 'public.mark_post_posted(uuid, text)', 'execute')
     and has_function_privilege('authenticated', 'public.unmark_post_posted(uuid)', 'execute')
     and has_function_privilege('authenticated', 'public.ask_post_approval(uuid)', 'execute')
     and has_function_privilege('authenticated', 'public.decide_post_approval(uuid, boolean, timestamptz, text)', 'execute')
     and has_function_privilege('authenticated', 'public.set_post_approval(boolean)', 'execute')
     and has_function_privilege('authenticated', 'public.post_today()', 'execute');
  assert not has_function_privilege('anon', 'public.mark_post_posted(uuid, text)', 'execute')
     and not has_function_privilege('anon', 'public.unmark_post_posted(uuid)', 'execute')
     and not has_function_privilege('anon', 'public.ask_post_approval(uuid)', 'execute')
     and not has_function_privilege('anon', 'public.decide_post_approval(uuid, boolean, timestamptz, text)', 'execute')
     and not has_function_privilege('anon', 'public.set_post_approval(boolean)', 'execute')
     and not has_function_privilege('anon', 'public.post_today()', 'execute');
  assert not has_column_privilege('authenticated', 'public.social_posts', 'posted_by_hand', 'update')
     and not has_column_privilege('authenticated', 'public.social_posts', 'posted_by_hand', 'insert')
     and not has_column_privilege('authenticated', 'public.social_posts', 'posted_link', 'update')
     and not has_column_privilege('authenticated', 'public.social_posts', 'posted_link', 'insert')
     and not has_column_privilege('authenticated', 'public.social_posts', 'approval', 'update')
     and not has_column_privilege('authenticated', 'public.social_posts', 'approval', 'insert')
     and not has_column_privilege('authenticated', 'public.social_posts', 'approval_note', 'update')
     and not has_column_privilege('authenticated', 'public.social_posts', 'approval_note', 'insert')
     and not has_column_privilege('authenticated', 'public.social_posts', 'plan_counted', 'update')
     and not has_column_privilege('authenticated', 'public.social_posts', 'plan_counted', 'insert')
     and not has_column_privilege('authenticated', 'public.business_settings', 'post_approval', 'update');
end $$;

\echo '== P1 "I posted it": published by hand, with no platform chosen, and none of the plan''s posts used'
begin;
do $$
declare p uuid; r public.social_posts; n integer;
begin
  perform t.as_service();
  n := t.pk_published();
  p := t.pk_post('New braids this week', now());
  assert t.pk_mark(p) = 'no error';
  r := t.pk_row(p);
  assert r.status = 'published' and r.posted_by_hand and r.published_at = now() and r.posted_link is null, r::text;
  assert t.pk_published() = n, 'the app published nothing: the plan counts nothing';
end $$;
rollback;

\echo '== P2 the link: at once or afterwards, only a real one, and '''' takes it away'
begin;
do $$
declare p uuid;
begin
  perform t.as_service();
  p := t.pk_post('New braids', now());
  assert t.pk_mark(p, 'javascript:alert(1)') = '22023:bad_link';
  assert t.pk_mark(p, 'facebook.com/glow') = '22023:bad_link';
  assert t.pk_mark(p, 'https://' || repeat('a', 1000)) = '22023:bad_link';
  assert (t.pk_row(p)).status = 'draft', 'a bad link marks nothing';
  assert t.pk_mark(p, '  https://www.facebook.com/glow/posts/1  ') = 'no error';
  assert (t.pk_row(p)).posted_link = 'https://www.facebook.com/glow/posts/1';
  assert t.pk_mark(p) = 'no error';
  assert (t.pk_row(p)).posted_link = 'https://www.facebook.com/glow/posts/1', 'tapped twice: the link stays';
  assert t.pk_mark(p, 'https://www.tiktok.com/@glow/video/2') = 'no error';
  assert (t.pk_row(p)).posted_link = 'https://www.tiktok.com/@glow/video/2';
  assert t.pk_mark(p, '') = 'no error';
  assert (t.pk_row(p)).posted_link is null and (t.pk_row(p)).status = 'published';
end $$;
rollback;

\echo '== P3 what cannot be marked: a post set to go out, one the app published, an empty one, another business''s'
begin;
do $$
declare p uuid; e uuid; other uuid;
begin
  perform t.as_service();
  p := t.pk_post('Goes out by itself', now() + interval '1 day');
  update public.social_posts set platforms = '{facebook}', status = 'scheduled' where id = p;
  assert t.pk_mark(p) = '23514:post_scheduled';
  update public.social_posts set status = 'publishing' where id = p;
  assert t.pk_mark(p) = '23514:post_scheduled';
  update public.social_posts set status = 'published', published_at = now() where id = p;
  assert t.pk_mark(p) = '23514:already_published';
  assert t.pk_mark(p, 'https://example.com/x') = '23514:already_published';
  assert (t.pk_row(p)).posted_link is null;
  e := t.pk_post(null, now());
  assert t.pk_mark(e) = '23514:empty_post';
  update public.social_posts set media_urls = '{https://files.test/a.jpg}' where id = e;
  assert t.pk_mark(e) = 'no error', 'a photo alone is a post';
  other := t.pk_post('Theirs', now(), t.b());
  assert t.pk_mark(other) = 'P0002:post_gone';
  assert t.pk_unmark(other) = 'P0002:post_gone';
  assert t.pk_ask(other) = 'P0002:post_gone';
  assert (t.pk_row(other)).status = 'draft' and (t.pk_row(other)).approval is null;
end $$;
rollback;

\echo '== P4 a mis-tap is taken back; a post the app published is not'
begin;
do $$
declare p uuid; q uuid; r public.social_posts;
begin
  perform t.as_service();
  p := t.pk_post('Oops', now());
  assert t.pk_unmark(p) = 'no error', 'nothing to take back';
  assert t.pk_mark(p, 'https://example.com/oops') = 'no error';
  assert t.pk_write(p, $q$caption = 'Rewritten'$q$) like '23514:%', 'staff do not edit a published post';
  assert t.pk_write(p, $q$status = 'draft'$q$) like '23514:%', 'nor take it back by writing to the table';
  assert t.pk_unmark(p) = 'no error';
  r := t.pk_row(p);
  assert r.status = 'draft' and not r.posted_by_hand and r.published_at is null and r.posted_link is null and r.caption = 'Oops', r::text;
  q := t.pk_post('By the app', now());
  update public.social_posts set platforms = '{facebook}', status = 'published', published_at = now(), fb_post_id = '1_2' where id = q;
  assert t.pk_unmark(q) = '23514:already_published';
  assert (t.pk_row(q)).status = 'published';
end $$;
rollback;

\echo '== P5 a post the app managed in part: by hand it is finished (and counted), taken back it is failed again'
begin;
do $$
declare p uuid; n integer;
begin
  perform t.as_service();
  n := t.pk_published();
  p := t.pk_post('Half out', now());
  update public.social_posts
     set platforms = '{facebook,instagram}', media_urls = '{https://files.test/a.jpg}', status = 'failed', fb_post_id = '1_2', error_log = 'Instagram: no'
   where id = p;
  assert t.pk_mark(p) = 'no error';
  assert (t.pk_row(p)).status = 'published' and (t.pk_row(p)).posted_by_hand;
  assert t.pk_published() = n + 1, 'the app did publish it to Facebook: it is one of the plan''s posts';
  assert t.pk_unmark(p) = 'no error';
  assert (t.pk_row(p)).status = 'failed' and (t.pk_row(p)).fb_post_id = '1_2';
  -- Tapped again and again, and then finished by the app: it is still one post of the month.
  assert t.pk_mark(p) = 'no error';
  assert t.pk_unmark(p) = 'no error';
  assert t.pk_mark(p) = 'no error';
  assert t.pk_published() = n + 1, 'marked three times';
  assert t.pk_unmark(p) = 'no error';
  perform t.as_service();
  update public.social_posts set status = 'scheduled', error_log = null where id = p;
  update public.social_posts set status = 'publishing' where id = p;
  update public.social_posts set status = 'published', published_at = now(), ig_media_id = '99' where id = p;
  assert t.pk_published() = n + 1, 'and the app finishing it is the same post';
end $$;
rollback;

\echo '== P6 a post the worker publishes still counts, and the lifecycle is as before'
begin;
do $$
declare p uuid; n integer;
begin
  perform t.as_service();
  n := t.pk_published();
  p := t.pk_post('By the worker', now());
  update public.social_posts set platforms = '{facebook}', status = 'scheduled' where id = p;
  set local role service_role;
  update public.social_posts set status = 'publishing' where id = p;
  update public.social_posts set status = 'published', published_at = now(), fb_post_id = '1_3' where id = p;
  begin
    update public.social_posts set status = 'draft' where id = p;
    assert false, 'a post the app published is final, also for the server';
  exception when check_violation then null;
  end;
  reset role;
  assert t.pk_published() = n + 1;
  begin
    insert into public.social_posts (business_id, caption, status, published_at) values (t.ow(), 'No platform', 'published', now());
    assert false, 'a post the app publishes needs a platform';
  exception when check_violation then null;
  end;
  begin
    insert into public.social_posts (business_id, caption, posted_by_hand) values (t.ow(), 'Not out yet', true);
    assert false, 'by hand means published';
  exception when check_violation then null;
  end;
end $$;
rollback;

\echo '== P7 a customer''s photos: not marked as posted once they withdrew their agreement'
begin;
do $$
declare ada uuid; v uuid; p uuid;
begin
  perform t.as_service();
  ada := t.newcomer('Ada Photos', '+237699600001', t.ow());
  v := t.ow_visit(ada, 15000, 15000);
  update public.visits set photos_shareable = true, photos_shareable_at = now() where id = v;
  p := t.pk_post('Look at these', now());
  update public.social_posts set source_visit_id = v where id = p;
  update public.social_posts set photos_withdrawn_at = now() where id = p;
  assert t.pk_mark(p) = '23514:photos_withdrawn';
  assert (t.pk_row(p)).status = 'draft';
end $$;
rollback;

\echo '== P8 who switches approval on: the owner or a manager, for their own business'
begin;
do $$
begin
  perform t.as_service();
  assert not (select post_approval from public.business_settings where business_id = t.ow()), 'off to begin with';
  assert t.pk_switch(true, '0b') = '42501:manager_only';
  assert not (select post_approval from public.business_settings where business_id = t.ow());
  assert t.pk_switch(true, '0a') = 'no error';
  assert (select post_approval from public.business_settings where business_id = t.ow());
  assert not (select post_approval from public.business_settings where business_id = t.b()), 'and nobody else''s';
  assert t.pk_switch(false, '0c') = 'no error';
  assert not (select post_approval from public.business_settings where business_id = t.ow());
end $$;
rollback;

\echo '== P8b switching it on says how many posts are on their way without a yes'
begin;
do $$
declare p uuid; q uuid;
begin
  perform t.as_service();
  assert t.ow_ask('0a', 'select to_jsonb(public.set_post_approval(true))') = '0'::jsonb;
  perform t.as_service();
  update public.business_settings set post_approval = false where business_id = t.ow();
  p := t.pk_post('Tonight, by staff', now() + interval '5 hours');
  q := t.pk_post('Tonight, approved before', now() + interval '6 hours');
  update public.social_posts set platforms = '{facebook}', status = 'scheduled' where id in (p, q);
  update public.social_posts set approval = 'approved' where id = q;
  perform t.pk_post('Only a draft', now());
  perform t.pk_post('Theirs', now(), t.b());
  assert t.ow_ask('0a', 'select to_jsonb(public.set_post_approval(true))') = '1'::jsonb;
  assert t.ow_ask('0a', 'select to_jsonb(public.set_post_approval(false))') = '0'::jsonb, 'off: nothing to say';
end $$;
rollback;

\echo '== P9 with approval off, staff schedule and mark as they always did'
begin;
do $$
declare p uuid; q uuid;
begin
  perform t.as_service();
  p := t.pk_post('Schedule me', now() + interval '1 day');
  assert t.pk_write(p, $q$platforms = '{facebook}', status = 'scheduled'$q$) = 'no error';
  assert (t.pk_row(p)).status = 'scheduled' and (t.pk_row(p)).approval is null;
  assert t.pk_write(p, $q$caption = 'Reworded'$q$) = 'no error';
  assert (t.pk_row(p)).status = 'scheduled', 'an edit leaves it scheduled';
  q := t.pk_post('By hand', now());
  assert t.pk_mark(q) = 'no error';
end $$;
rollback;

\echo '== P10 with approval on, staff cannot schedule or mark a post until a manager said yes'
begin;
do $$
declare p uuid;
begin
  perform t.as_service();
  update public.business_settings set post_approval = true where business_id = t.ow();
  p := t.pk_post('Staff wrote this', now());
  update public.social_posts set platforms = '{facebook}' where id = p;
  assert t.pk_write(p, $q$status = 'scheduled'$q$) = '23514:approval_needed';
  assert t.ow_do('0b', $q$insert into public.social_posts (caption, platforms, status, scheduled_for) values ('Straight out', '{facebook}', 'scheduled', now() + interval '1 hour')$q$) = '23514:approval_needed';
  assert t.pk_mark(p) = '23514:approval_needed';
  assert t.pk_ask(p) = 'no error';
  assert (t.pk_row(p)).approval = 'waiting';
  assert t.pk_write(p, $q$status = 'scheduled'$q$) = '23514:approval_needed', 'asked is not approved';
  assert t.pk_mark(p) = '23514:approval_needed';
  assert t.pk_decide(p, true, '0b') = '42501:manager_only', 'staff do not approve their own';
  assert t.pk_decide(p, true, '0a') = 'no error';
  assert (t.pk_row(p)).approval = 'approved';
  assert t.pk_ask(p) = 'no error';
  assert (t.pk_row(p)).approval = 'approved', 'asking again does not undo a yes';
  assert t.pk_write(p, $q$status = 'scheduled'$q$) = 'no error';
  assert (t.pk_row(p)).status = 'scheduled';
  assert t.pk_write(p, $q$scheduled_for = now() + interval '2 days'$q$) = 'no error', 'moving the time is not a new text';
  assert (t.pk_row(p)).status = 'scheduled' and (t.pk_row(p)).approval = 'approved';
end $$;
rollback;

\echo '== P11 what staff change is no longer what was approved; a scheduled post they change goes back to drafts'
begin;
do $$
declare p uuid; change text;
begin
  perform t.as_service();
  update public.business_settings set post_approval = true where business_id = t.ow();
  p := t.pk_post('Approved words', now());
  update public.social_posts set platforms = '{facebook}', media_urls = '{https://files.test/a.jpg,https://files.test/b.jpg}', approval = 'approved' where id = p;
  foreach change in array array[
    $q$caption = 'Other words'$q$,
    $q$captions = '{"facebook": "Other Facebook words"}'$q$,
    $q$media_urls = '{https://files.test/a.jpg}'$q$,
    $q$platforms = '{facebook,instagram}'$q$,
    $q$blog_title = 'Another title'$q$,
    $q$blog_body = 'Another article'$q$,
    $q$blog_excerpt = 'Another summary'$q$,
    $q$blog_slug = 'another-slug'$q$
  ] loop
    update public.social_posts set approval = 'approved' where id = p;
    assert t.pk_write(p, change) = 'no error', change;
    assert (t.pk_row(p)).approval is null, 'still approved after: ' || change;
  end loop;
  update public.social_posts set approval = 'approved' where id = p;
  assert t.pk_write(p, $q$team_note = 'Post it at noon'$q$) = 'no error';
  assert (t.pk_row(p)).approval = 'approved', 'a note for the team is not the post';

  update public.social_posts set status = 'scheduled', scheduled_for = now() + interval '1 day', media_urls = '{https://files.test/a.jpg,https://files.test/b.jpg}' where id = p;
  assert t.pk_write(p, $q$media_urls = '{https://files.test/b.jpg}'$q$) = 'no error', 'taking a photo out always works';
  assert (t.pk_row(p)).status = 'draft' and (t.pk_row(p)).approval is null and (t.pk_row(p)).media_urls = '{https://files.test/b.jpg}', 'and the post waits to be checked again';
end $$;
rollback;

\echo '== P12 the owner and a manager need nobody''s yes; scheduling a post is their yes'
begin;
do $$
declare p uuid; q uuid; w text;
begin
  perform t.as_service();
  update public.business_settings set post_approval = true where business_id = t.ow();
  foreach w in array array['0a', '0c'] loop
    p := t.pk_post('From the top', now() + interval '1 day');
    assert t.pk_write(p, $q$platforms = '{facebook}', status = 'scheduled'$q$, w) = 'no error', w;
    assert (t.pk_row(p)).approval = 'approved', w;
    assert t.pk_write(p, $q$caption = 'Reworded by them'$q$, w) = 'no error', w;
    assert (t.pk_row(p)).status = 'scheduled' and (t.pk_row(p)).approval = 'approved', w;
    q := t.pk_post('Posted by them', now());
    assert t.pk_mark(q, null, w) = 'no error', w;
  end loop;
end $$;
rollback;

\echo '== P13 deciding: only a waiting post, only as it was read, and a no comes with its words'
begin;
do $$
declare p uuid; seen timestamptz;
begin
  perform t.as_service();
  update public.business_settings set post_approval = true where business_id = t.ow();
  p := t.pk_post('Check me', now());
  assert t.pk_decide(p, true) = '23514:not_waiting';
  assert t.pk_ask(p) = 'no error';
  seen := (t.pk_row(p)).updated_at;
  assert t.ow_do('0a', format('select public.decide_post_approval(%L, true, %L)', p, seen - interval '1 minute')) = '23514:post_changed';
  assert t.ow_do('0a', format('select public.decide_post_approval(%L, true, null)', p)) = '23514:post_changed';
  assert (t.pk_row(p)).approval = 'waiting';
  assert t.pk_decide(p, false, '0a', '  The price is wrong  ') = 'no error';
  assert (t.pk_row(p)).approval = 'changes' and (t.pk_row(p)).approval_note = 'The price is wrong';
  assert t.pk_decide(p, true) = '23514:not_waiting', 'decided once';
  assert t.pk_ask(p) = 'no error';
  assert (t.pk_row(p)).approval = 'waiting' and (t.pk_row(p)).approval_note is null;
  assert t.pk_decide(p, false, '0c', '   ') = 'no error';
  assert (t.pk_row(p)).approval = 'changes' and (t.pk_row(p)).approval_note is null, 'a no without words';
end $$;
rollback;

\echo '== P14 asking: a draft with something in it'
begin;
do $$
declare p uuid; e uuid;
begin
  perform t.as_service();
  e := t.pk_post(null, now());
  assert t.pk_ask(e) = '23514:empty_post';
  p := t.pk_post('Out already', now());
  update public.social_posts set platforms = '{facebook}', status = 'scheduled' where id = p;
  assert t.pk_ask(p) = '23514:not_a_draft';
end $$;
rollback;

\echo '== P14b words written only for one platform are words: it can be sent to a manager, and marked as posted'
begin;
do $$
declare p uuid;
begin
  perform t.as_service();
  p := t.pk_post(null, now());
  update public.social_posts set captions = '{"facebook": "Come in on Saturday"}' where id = p;
  assert t.pk_ask(p) = 'no error';
  assert t.pk_mark(p) = 'no error';
  assert (t.pk_row(p)).status = 'published' and (t.pk_row(p)).posted_by_hand;
  begin
    perform t.as_service();
    insert into public.social_posts (business_id, platforms, status, scheduled_for) values (t.ow(), '{facebook}', 'scheduled', now());
    assert false, 'a post the app publishes still needs its text or a photo';
  exception when check_violation then null;
  end;
end $$;
rollback;

\echo '== P15 Today: what is planned for today, what was planned and missed, and nothing else'
begin;
do $$
declare mid timestamptz; a uuid; b uuid; late1 uuid; late2 uuid; r jsonb; ada uuid; v uuid; photos uuid; cat uuid; item uuid; unit uuid; offer uuid;
begin
  perform t.as_service();
  mid := t.ow_today()::timestamp at time zone 'UTC';
  b := t.pk_post('This evening', mid + interval '19 hours');
  a := t.pk_post('This morning', mid + interval '9 hours');
  update public.social_posts set media_urls = '{https://files.test/a.jpg}', captions = '{"instagram": "Morning, Instagram"}', platforms = '{instagram}' where id = a;
  late1 := t.pk_post('Yesterday, forgotten', mid - interval '5 hours');
  late2 := t.pk_post('Ten days ago, forgotten', mid - interval '10 days');
  perform t.pk_post('A month ago', mid - interval '30 days');
  perform t.pk_post('Tomorrow', mid + interval '1 day 9 hours');
  perform t.pk_post('No day at all');
  perform t.pk_post('Another business', mid + interval '9 hours', t.b());
  -- Goes out by itself; already posted.
  offer := t.pk_post('By itself', mid + interval '10 hours');
  update public.social_posts set platforms = '{facebook}', status = 'scheduled' where id = offer;
  offer := t.pk_post('Already shared', mid + interval '11 hours');
  update public.social_posts set status = 'published', published_at = now(), posted_by_hand = true where id = offer;
  -- A customer who withdrew their photos.
  ada := t.newcomer('Ada Photos', '+237699600002', t.ow());
  v := t.ow_visit(ada, 15000, 15000);
  update public.visits set photos_shareable = true, photos_shareable_at = now() where id = v;
  photos := t.pk_post('Her photos', mid + interval '12 hours');
  update public.social_posts set source_visit_id = v, photos_withdrawn_at = now() where id = photos;
  -- A unit sold since.
  insert into public.catalog_categories (business_id, name) values (t.ow(), 'Laptops PK') returning id into cat;
  insert into public.catalog_items (business_id, category_id, item_type, name, tracked_by_unit) values (t.ow(), cat, 'product', 'ThinkPad PK', true) returning id into item;
  insert into public.product_units (business_id, catalog_item_id, grade) values (t.ow(), item, 'a') returning id into unit;
  offer := t.pk_post('This laptop', mid + interval '13 hours');
  update public.social_posts set source_unit_id = unit where id = offer;
  r := t.pk_today();
  assert (r ->> 'today_total')::int = 3, 'with the laptop still for sale: ' || r::text;
  update public.product_units set sold_at = now() where id = unit;

  r := t.pk_today();
  assert (r ->> 'approval')::boolean is false, r::text;
  assert (select array_agg(x ->> 'caption') from jsonb_array_elements(r -> 'today') x) = array['This morning', 'This evening'], 'today, in the order of the day: ' || r::text;
  assert (r ->> 'today_total')::int = 2, r::text;
  assert (select array_agg(x ->> 'caption') from jsonb_array_elements(r -> 'earlier') x) = array['Yesterday, forgotten', 'Ten days ago, forgotten'], 'missed, the latest first, two weeks back: ' || r::text;
  assert (r ->> 'earlier_total')::int = 2, r::text;
  assert r -> 'waiting' = '[]'::jsonb and (r ->> 'waiting_total')::int = 0, r::text;
  assert r -> 'today' -> 0 = jsonb_build_object(
    'id', a, 'caption', 'This morning', 'captions', '{"instagram": "Morning, Instagram"}'::jsonb, 'blog_title', null,
    'media', '["https://files.test/a.jpg"]'::jsonb, 'platforms', '["instagram"]'::jsonb, 'at', mid + interval '9 hours', 'approval', null, 'approval_note', null), r::text;

  -- Posted: off the list. Taken back: on it again.
  assert t.pk_mark(a) = 'no error';
  assert (t.pk_today() ->> 'today_total')::int = 1;
  assert t.pk_unmark(a) = 'no error';
  assert (t.pk_today() ->> 'today_total')::int = 2;
  -- Staff move one to tomorrow, and take another off the plan.
  assert t.pk_write(late1, format('scheduled_for = %L', mid + interval '1 day 9 hours')) = 'no error';
  assert t.pk_write(late2, 'scheduled_for = null') = 'no error';
  assert (t.pk_today() ->> 'earlier_total')::int = 0;
end $$;
rollback;

\echo '== P16 Today: the day is the business''s own'
begin;
do $$
declare tz text; local_today date; r jsonb;
begin
  perform t.as_service();
  -- Somewhere it is already tomorrow, or still yesterday: ahead by 14 hours or behind by 12, whichever changes the date now.
  tz := case when extract(hour from now() at time zone 'UTC') >= 12 then 'Etc/GMT-14' else 'Etc/GMT+12' end;
  update public.business_settings set timezone = tz where business_id = t.ow();
  local_today := (now() at time zone tz)::date;
  assert local_today <> t.ow_today();
  perform t.pk_post('Their today', (local_today::timestamp + interval '12 hours') at time zone tz);
  r := t.pk_today();
  assert (select array_agg(x ->> 'caption') from jsonb_array_elements(r -> 'today') x) = array['Their today'], r::text;
end $$;
rollback;

\echo '== P17 Today: what waits for a manager, the longest first, only while approval is on'
begin;
do $$
declare p uuid; q uuid; r jsonb;
begin
  perform t.as_service();
  p := t.pk_post('Older');
  q := t.pk_post('Newer', now());
  update public.social_posts set approval = 'waiting' where id in (p, q);
  alter table public.social_posts disable trigger set_updated_at;
  update public.social_posts set updated_at = now() - interval '2 days' where id = p;
  alter table public.social_posts enable trigger set_updated_at;
  r := t.pk_today('0a');
  assert (r ->> 'waiting_total')::int = 0, 'off: nothing waits';
  update public.business_settings set post_approval = true where business_id = t.ow();
  r := t.pk_today('0a');
  assert (r ->> 'approval')::boolean and (select array_agg(x ->> 'caption') from jsonb_array_elements(r -> 'waiting') x) = array['Older', 'Newer'], r::text;
  assert (select array_agg(x ->> 'approval') from jsonb_array_elements(r -> 'today') x) = array['waiting'], 'and one that is for today is in both: ' || r::text;
end $$;
rollback;

\echo '== P18 the morning email: today''s posts, the week''s missed ones, and what waits for the owner'
begin;
do $$
declare mid timestamptz; r jsonb; p uuid;
begin
  perform t.as_service();
  mid := t.ow_today()::timestamp at time zone 'UTC';
  perform t.pk_post('Today one', mid + interval '9 hours');
  perform t.pk_post('Today two', mid + interval '19 hours');
  perform t.pk_post('Missed', mid - interval '2 days');
  perform t.pk_post('Missed long ago', mid - interval '9 days');
  perform t.pk_post('Tomorrow', mid + interval '1 day 9 hours');
  perform t.pk_post('Theirs', mid + interval '9 hours', t.b());
  p := t.pk_post('Waiting');
  update public.social_posts set approval = 'waiting' where id = p;
  r := public.daily_summary(t.ow());
  assert (r ->> 'posts_today') = '2' and (r ->> 'posts_missed') = '1' and (r ->> 'posts_to_approve') = '0', r::text;
  update public.business_settings set post_approval = true where business_id = t.ow();
  r := public.daily_summary(t.ow());
  assert (r ->> 'posts_to_approve') = '1', r::text;
  assert r ? 'owed_paid' and r ? 'failed_posts' and r ? 'whatsapp_problem', 'and what it said before: ' || r::text;
end $$;
rollback;

\echo '== P19 what is said in reply to comments: with approval on, the owner or a manager writes it'
begin;
do $$
declare p uuid; rule text; upd text := 'update public.comment_reply_rules set %s where post_id = %L';
begin
  perform t.as_service();
  p := t.pk_post('Braids this week', now());
  update public.social_posts set platforms = '{facebook}', approval = 'approved' where id = p;
  rule := format($q$insert into public.comment_reply_rules (post_id, keywords, message) values (%L, '{price}', 'It is 10,000')$q$, p);
  update public.business_settings set post_approval = true where business_id = t.ow();
  assert t.ow_do('0b', rule) = '23514:approval_needed';
  assert not exists (select 1 from public.comment_reply_rules where post_id = p);
  assert t.ow_do('0a', rule) = 'no error';
  assert t.ow_do('0b', format(upd, $q$message = 'Write to me instead'$q$, p)) = '23514:approval_needed';
  assert t.ow_do('0b', format(upd, $q$public_reply = 'Come to my own shop'$q$, p)) = '23514:approval_needed';
  assert t.ow_do('0b', format(upd, $q$keywords = '{hello}'$q$, p)) = '23514:approval_needed';
  assert t.ow_do('0b', format(upd, $q$whatsapp_button = false$q$, p)) = '23514:approval_needed';
  assert t.ow_do('0b', format(upd, $q$enabled = true, message = 'It is 10,000'$q$, p)) = 'no error', 'saving the post again with the same replies';
  assert t.ow_do('0b', format(upd, $q$enabled = false, message = 'Off, and something else'$q$, p)) = '23514:approval_needed', 'switching off is not a way to rewrite them';
  assert t.ow_do('0b', format(upd, $q$enabled = false$q$, p)) = 'no error', 'off is always theirs';
  assert t.ow_do('0b', format(upd, $q$enabled = true$q$, p)) = '23514:approval_needed', 'on again is not';
  assert t.ow_do('0c', format(upd, $q$enabled = true$q$, p)) = 'no error';
  assert (select message = 'It is 10,000' and public_reply is null and whatsapp_button and enabled and keywords = '{price}' from public.comment_reply_rules where post_id = p);
  perform t.as_service();
  update public.business_settings set post_approval = false where business_id = t.ow();
  assert t.ow_do('0b', format(upd, $q$message = 'It is 12,000'$q$, p)) = 'no error', 'approval off: as it always was';
end $$;
rollback;

\echo '== P20 the photo of a post that waits or is approved: staff cannot put another file in its place'
begin;
do $$
declare p uuid; path text; free text; w text;
  over text := $q$update storage.objects set metadata = '{"v": %s}' where name = %L$q$;
  put  text := $q$insert into storage.objects (bucket_id, name) values ('social-media', %L)$q$;
begin
  perform t.as_service();
  path := t.ow() || '/social/checked.jpg';
  free := t.ow() || '/social/free.jpg';
  insert into storage.objects (bucket_id, name, metadata) values ('social-media', path, '{"v": 1}'), ('social-media', free, '{"v": 1}');
  p := t.pk_post('Look', now());
  update public.social_posts set media_urls = array['https://files.test/storage/v1/object/public/social-media/' || path] where id = p;

  -- Approval off: as it always was.
  assert t.ow_do('0b', format(over, 2, path)) = 'no error';
  assert (select metadata ->> 'v' from storage.objects where name = path) = '2';
  perform t.as_service();
  update public.business_settings set post_approval = true where business_id = t.ow();

  foreach w in array array['waiting', 'approved'] loop
    perform t.as_service();
    update public.social_posts set approval = w where id = p;
    assert t.ow_do('0b', format(over, 3, path)) = 'no error';
    assert (select metadata ->> 'v' from storage.objects where name = path) = '2', 'written over while ' || w;
    assert t.ow_do('0b', format(put, path)) like '42501:%', 'put in its place while ' || w;
    assert t.ow_do('0b', format('update storage.objects set name = %L where name = %L', path, free)) like '42501:%', 'moved into its place while ' || w;
  end loop;

  assert t.ow_do('0b', format(over, 4, free)) = 'no error';
  assert (select metadata ->> 'v' from storage.objects where name = free) = '4', 'a file of no checked post is theirs';
  assert t.ow_do('0b', format(put, t.ow() || '/social/new.jpg')) = 'no error', 'and so is a new photo';
  assert t.ow_do('0a', format(over, 5, path)) = 'no error';
  assert (select metadata ->> 'v' from storage.objects where name = path) = '5', 'a manager may';

  -- Taking a customer's photo away always works, and nothing comes back in its place.
  assert t.ow_do('0b', format('delete from storage.objects where name = %L', path)) = 'no error';
  assert not exists (select 1 from storage.objects where name = path);
  assert t.ow_do('0b', format(put, path)) like '42501:%';
  -- Taken out of the post, the post is no longer approved and the name is free.
  assert t.pk_write(p, $q$media_urls = '{}'$q$) = 'no error';
  assert t.ow_do('0b', format(put, path)) = 'no error';
end $$;
rollback;

\echo 'post kit: all passed'
