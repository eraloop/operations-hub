\set ON_ERROR_STOP on
-- The content studio (migration 20261209210000). Run after 01_assistant.sql (its fixture: business A, owner …0c, staff …0b, admin …0e).
\echo '== S0 privileges and seeds'
do $$
begin
  assert has_function_privilege('service_role', 'public.take_ai_writes(uuid, integer)', 'execute')
     and not has_function_privilege('authenticated', 'public.take_ai_writes(uuid, integer)', 'execute')
     and not has_function_privilege('anon', 'public.take_ai_writes(uuid, integer)', 'execute');
  assert has_function_privilege('service_role', 'public.settle_ai_writes(uuid, date, integer, integer, numeric)', 'execute')
     and not has_function_privilege('authenticated', 'public.settle_ai_writes(uuid, date, integer, integer, numeric)', 'execute')
     and not has_function_privilege('anon', 'public.settle_ai_writes(uuid, date, integer, integer, numeric)', 'execute');
  assert has_function_privilege('authenticated', 'public.ai_usage_by_client(date)', 'execute') and not has_function_privilege('anon', 'public.ai_usage_by_client(date)', 'execute');
  assert not has_function_privilege('anon', 'private.ai_writes_used(uuid, date)', 'execute') and not has_function_privilege('authenticated', 'private.ai_writes_used(uuid, date)', 'execute');
  assert has_column_privilege('authenticated', 'public.social_posts', 'captions', 'update') and has_column_privilege('authenticated', 'public.social_posts', 'team_note', 'insert');
  assert has_column_privilege('authenticated', 'public.plans', 'ai_writes', 'update');
  assert (select array_agg(ai_writes order by sort_order) from public.plans) = array[20, 150, 600], 'seeded';
end $$;

\echo '== S1 captions per platform, checked; Instagram''s limit on Instagram''s text'
begin;
set local role authenticated;
do $$
declare v uuid;
begin
  perform t.as_user('0b', t.a());
  insert into public.social_posts (platforms, caption, captions, team_note, status)
  values (array['facebook', 'instagram'], 'Main text', '{"instagram": "Insta text #braids", "tiktok": "TikTok text"}', 'Take a close-up of the braids, by the window.', 'draft')
  returning id into v;
  foreach v in array array[null::uuid] loop end loop;
  begin
    insert into public.social_posts (platforms, caption, captions) values (array['facebook'], 'x', '{"website": "no"}');
    raise exception 'a website caption';
  exception when check_violation then null;
  end;
  begin
    insert into public.social_posts (platforms, caption, captions) values (array['facebook'], 'x', '{"instagram": "  "}');
    raise exception 'an empty caption';
  exception when check_violation then null;
  end;
  begin
    insert into public.social_posts (platforms, caption, captions) values (array['facebook'], 'x', '{"instagram": 3}');
    raise exception 'not text';
  exception when check_violation then null;
  end;
  begin
    insert into public.social_posts (platforms, caption, captions) values (array['facebook'], 'x', '["instagram"]');
    raise exception 'not an object';
  exception when check_violation then null;
  end;
  -- A long main caption is fine for Instagram when Instagram has its own, short one; and the other way round it is not.
  insert into public.social_posts (platforms, caption, captions, media_urls, status, scheduled_for)
  values (array['facebook', 'instagram'], repeat('a', 3000), '{"instagram": "short"}', array['https://x.supabase.co/a.jpg'], 'scheduled', now() + interval '1 day');
  begin
    insert into public.social_posts (platforms, caption, captions, media_urls, status, scheduled_for)
    values (array['instagram'], 'short', jsonb_build_object('instagram', repeat('a', 2300)), array['https://x.supabase.co/a.jpg'], 'scheduled', now() + interval '1 day');
    raise exception 'an Instagram text over 2,200';
  exception when check_violation then null;
  end;
  begin
    insert into public.social_posts (platforms, caption, team_note) values (array['facebook'], 'x', repeat('n', 1001));
    raise exception 'a long note';
  exception when check_violation then null;
  end;
end $$;
rollback;

\echo '== S2 the allowance: taken before writing, given back when it fails, refused when used up'
begin;
set local role service_role;
do $$
declare v_left integer; v_month date; o jsonb;
begin
  perform t.as_service();
  select left_count, month into v_left, v_month from public.take_ai_writes(t.a(), 1);
  assert v_left = 19, 'Free: 20 a month';
  assert v_month = date_trunc('month', now())::date, 'the business''s month (UTC here)';
  assert (select left_count from public.take_ai_writes(t.a(), 5)) = 14;
  perform public.settle_ai_writes(t.a(), v_month, 5, 3, 0.12);       -- a week plan wrote 3 of 5
  assert (select (ai_writes, ai_cost_usd) = (4, 0.12::numeric) from public.plan_usage where business_id = t.a()), 'two given back, the cost added';
  perform public.settle_ai_writes(t.a(), v_month, 1, 0, 0.01);       -- a failure: all given back, its cost kept
  assert (select (ai_writes, ai_cost_usd) = (3, 0.13::numeric) from public.plan_usage where business_id = t.a());
  perform public.settle_ai_writes(t.a(), v_month, 1, 5, -1);         -- nonsense: nothing given back, no negative cost
  assert (select (ai_writes, ai_cost_usd) = (3, 0.13::numeric) from public.plan_usage where business_id = t.a());
  begin
    perform public.take_ai_writes(t.a(), 18);
    raise exception 'took more than left';
  exception when sqlstate 'HB402' then
    assert sqlerrm = 'Your Free plan includes 20 AI-written posts a month and 17 are left. Choose a bigger plan in Plan & billing for more.', sqlerrm;
  end;
  assert (select left_count from public.take_ai_writes(t.a(), 17)) = 0;
  begin
    perform public.take_ai_writes(t.a(), 1);
    raise exception 'none left';
  exception when sqlstate 'HB402' then
    assert sqlerrm like '%and they are used up.%', sqlerrm;
  end;
  begin
    perform public.take_ai_writes(t.a(), 0);
    raise exception 'zero';
  exception when invalid_parameter_value then null;
  end;
  begin
    perform public.settle_ai_writes(t.a(), (v_month + 4), 1, 0, 0);
    raise exception 'not the first of a month';
  exception when invalid_parameter_value then null;
  end;
  begin
    perform public.settle_ai_writes(t.a(), null, 1, 0, 0);
    raise exception 'no month';
  exception when invalid_parameter_value then null;
  end;
  update public.plans set ai_writes = null where code = 'free';
  assert (select left_count from public.take_ai_writes(t.a(), 20)) is null, 'no limit';
  o := public.plan_overview(t.a());
  assert (o -> 'usage' ->> 'ai_writes')::int = 40, o::text;
  update public.businesses set status = 'suspended' where id = t.a();
  begin
    perform public.take_ai_writes(t.a(), 1);
    raise exception 'a suspended business';
  exception when insufficient_privilege then null;
  end;
end $$;
rollback;

\echo '== S2b members cannot take or settle'
begin;
set local role authenticated;
do $$
begin
  perform t.as_user('0c', t.a());
  begin
    perform public.take_ai_writes(t.a(), 1);
    raise exception 'an owner took from the allowance directly';
  exception when insufficient_privilege then null;
  end;
end $$;
rollback;

\echo '== S2c taken just before a month ends, settled after it: given back to the month it was taken from'
begin;
set local role service_role;
do $$
declare
  v_this date := date_trunc('month', now())::date;
  v_last date := (date_trunc('month', now()) - interval '1 month')::date;
begin
  perform t.as_service();
  insert into public.plan_usage (business_id, month, ai_writes) values (t.a(), v_last, 7);
  insert into public.plan_usage (business_id, month, ai_writes) values (t.a(), v_this, 3);
  perform public.settle_ai_writes(t.a(), v_last, 7, 0, 0.40);
  assert (select (ai_writes, ai_cost_usd) from public.plan_usage where business_id = t.a() and month = v_last) = (0, 0.40::numeric), 'last month: given back, with the cost';
  assert (select (ai_writes, ai_cost_usd) from public.plan_usage where business_id = t.a() and month = v_this) = (3, 0::numeric), 'this month untouched';
end $$;
rollback;

\echo '== S3 what the AI cost, per client, with the written posts'
begin;
insert into public.plan_usage (business_id, month, ai_replies, ai_writes, ai_cost_usd) values (t.a(), date_trunc('month', now())::date, 3, 7, 0.5);
set local role authenticated;
do $$
declare r record;
begin
  perform t.as_user('0e');
  select * into r from public.ai_usage_by_client(now()::date);
  assert (r.ai_replies, r.ai_replies_limit, r.ai_writes, r.ai_writes_limit, r.ai_cost_usd) = (3, 50, 7, 20, 0.5::numeric), r::text;
  perform t.as_user('0b', t.a());
  begin
    perform public.ai_usage_by_client(now()::date);
    raise exception 'staff saw every client';
  exception when insufficient_privilege then null;
  end;
end $$;
rollback;

\echo '== S4 replies to comments start from the platform''s own text'
begin;
insert into public.social_posts (id, business_id, platforms, caption, captions, status)
values ('5e000000-0000-4000-8000-000000000001', t.a(), array['facebook', 'instagram'], 'Main caption', '{"instagram": "  Instagram text #tresses  "}', 'draft');
insert into public.comment_reply_rules (post_id, business_id, keywords, message) values ('5e000000-0000-4000-8000-000000000001', t.a(), array['prix'], 'Merci ! Voici nos prix.');
insert into public.comment_replies (business_id, post_id, platform, comment_id, commenter_id, keyword, commented_at) values
  (t.a(), '5e000000-0000-4000-8000-000000000001', 'instagram', 'c-ig-1', 'u-ig', 'prix', now()),
  (t.a(), '5e000000-0000-4000-8000-000000000001', 'facebook', 'c-fb-1', 'u-fb', 'prix', now());
set local role service_role;
do $$
declare r record; n integer := 0;
begin
  perform t.as_service();
  for r in select * from public.claim_comment_replies(20, null) where post_id = '5e000000-0000-4000-8000-000000000001' loop
    n := n + 1;
    if r.platform = 'instagram' then
      assert r.caption = 'Instagram text #tresses', r.caption;
    else
      assert r.caption = 'Main caption', r.caption;
    end if;
  end loop;
  assert n = 2, n::text;
end $$;
rollback;

\echo 'studio: all passed'
