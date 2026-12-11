\set ON_ERROR_STOP on
-- The WhatsApp assistant (migration 20261210100000). Business A: owner …0c, staff …0b; B: owner …0f; platform admin …0e.
set timezone = 'UTC';
create schema t;
grant usage on schema t to public;
create function t.u(p text) returns uuid language sql immutable as $$ select ('00000000-0000-0000-0000-0000000000' || p)::uuid $$;
create function t.a() returns uuid language sql immutable as $$ select 'a1000000-0000-4000-8000-000000000001'::uuid $$;
create function t.b() returns uuid language sql immutable as $$ select 'b2000000-0000-4000-8000-000000000002'::uuid $$;
create function t.as_user(p_user text, p_business uuid default null) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'sub', t.u(p_user))::text, true),
         set_config('request.headers', case when p_business is null then '' else json_build_object('x-business-id', p_business)::text end, true);
$$;
create function t.as_service(p_business uuid default null) returns void language sql as $$
  select set_config('request.jwt.claims', '{"role":"service_role"}', true),
         set_config('request.headers', case when p_business is null then '' else json_build_object('x-business-id', p_business)::text end, true);
$$;
grant execute on all functions in schema t to public;

insert into auth.users (id, email) values (t.u('0c'), 'owner@test.example'), (t.u('0b'), 'staff@test.example'), (t.u('0e'), 'admin@test.example'), (t.u('0f'), 'owner-b@test.example');
insert into public.businesses (id, name) values (t.a(), 'Salon A'), (t.b(), 'Laptops B');
insert into public.business_members (business_id, user_id, role) values (t.a(), t.u('0c'), 'owner'), (t.a(), t.u('0b'), 'staff'), (t.b(), t.u('0f'), 'owner');
insert into public.platform_admins (user_id) values (t.u('0e'));
update public.business_settings set timezone = 'UTC', booking_enabled = true, booking_auto_confirm = false, booking_lead_minutes = 60, booking_horizon_days = 30;
insert into public.availability_rules (business_id, day_of_week, start_time, end_time, slot_duration_mins)
select t.a(), d, '08:00', '20:00', 60 from generate_series(0, 6) d;
insert into public.contacts (id, business_id, full_name, phone_e164) values
  ('c1000000-0000-4000-8000-000000000001', t.a(), 'Ada', '+237670000001'),
  ('c1000000-0000-4000-8000-000000000002', t.a(), 'Bo', '+237670000002'),
  ('c2000000-0000-4000-8000-000000000001', t.b(), 'Cy', '+237670000003');
insert into public.conversations (id, business_id, contact_id) values
  ('d1000000-0000-4000-8000-000000000001', t.a(), 'c1000000-0000-4000-8000-000000000001'),
  ('d1000000-0000-4000-8000-000000000002', t.a(), 'c1000000-0000-4000-8000-000000000002'),
  ('d2000000-0000-4000-8000-000000000001', t.b(), 'c2000000-0000-4000-8000-000000000001');
insert into public.messages (id, business_id, conversation_id, direction, type, content, status) values
  ('e1000000-0000-4000-8000-000000000001', t.a(), 'd1000000-0000-4000-8000-000000000001', 'inbound', 'text', 'How much are knotless braids?', 'received'),
  ('e1000000-0000-4000-8000-000000000002', t.a(), 'd1000000-0000-4000-8000-000000000001', 'inbound', 'text', 'And tomorrow?', 'received'),
  ('e1000000-0000-4000-8000-000000000003', t.a(), 'd1000000-0000-4000-8000-000000000002', 'inbound', 'text', 'Hi', 'received');

\echo '== A0 privileges'
do $$
declare f text;
begin
  foreach f in array array['get_ai_credentials()', 'queue_assistant_turn(uuid, uuid, uuid, integer)', 'claim_assistant_turn(uuid)', 'claim_due_assistant_turns(integer)',
                           'release_stalled_assistant_turns()', 'finish_assistant_turn(uuid, text, integer, integer, text, integer, integer, integer, integer, numeric, text, integer, text, integer, timestamptz)',
                           'assistant_book_slot(uuid, timestamptz, uuid, text)', 'assistant_move_appointment(uuid, uuid, timestamptz)', 'assistant_cancel_appointment(uuid, uuid)'] loop
    assert has_function_privilege('service_role', 'public.' || f, 'execute'), f;
    assert not has_function_privilege('authenticated', 'public.' || f, 'execute') and not has_function_privilege('anon', 'public.' || f, 'execute'), f;
  end loop;
  foreach f in array array['set_ai_secret(text)', 'ai_usage_by_client(date)'] loop
    assert has_function_privilege('authenticated', 'public.' || f, 'execute') and not has_function_privilege('anon', 'public.' || f, 'execute'), f;
  end loop;
  foreach f in array array['ai_ready()', 'ai_replies_used(uuid, date)', 'assistant_blocked(uuid, uuid, uuid)', 'lock_assistant_chat(uuid)', 'try_lock_assistant_chat(uuid)', 'assistant_hourly_cap()'] loop
    assert not has_function_privilege('authenticated', 'private.' || f, 'execute') and not has_function_privilege('anon', 'private.' || f, 'execute'), f;
  end loop;
  assert not has_table_privilege('authenticated', 'public.assistant_turns', 'insert') and not has_table_privilege('authenticated', 'public.assistant_turns', 'update'), 'turns are server-only';
  assert has_column_privilege('authenticated', 'public.assistant_turns', 'status', 'select') and has_column_privilege('authenticated', 'public.assistant_turns', 'note', 'select');
  assert not has_column_privilege('authenticated', 'public.assistant_turns', 'cost_usd', 'select')
     and not has_column_privilege('authenticated', 'public.assistant_turns', 'input_tokens', 'select')
     and not has_column_privilege('authenticated', 'public.assistant_turns', 'model', 'select'), 'members do not see what an answer cost';
  assert not has_table_privilege('anon', 'public.assistant_turns', 'select');
  assert has_column_privilege('authenticated', 'public.business_settings', 'assistant_instructions', 'update');
  assert has_column_privilege('authenticated', 'public.conversations', 'assistant_paused_until', 'update');
  assert not has_column_privilege('authenticated', 'public.conversations', 'assistant_last_reply_at', 'update'), 'set by the server only';
  assert not has_column_privilege('authenticated', 'public.messages', 'assistant_turn_id', 'update');
  assert not has_column_privilege('authenticated', 'public.messages', 'sent_by', 'update') and not has_column_privilege('authenticated', 'public.messages', 'sent_by', 'insert'), 'set by the server';
  assert has_column_privilege('authenticated', 'public.plans', 'ai_replies', 'update') and has_column_privilege('authenticated', 'public.platform_settings', 'ai_model', 'update');
  assert (select ai_replies from public.plans where code = 'free') = 50 and (select ai_replies from public.plans where code = 'standard') = 500
     and (select ai_replies from public.plans where code = 'pro') = 2000, 'seeded allowances';
  assert (select count(*) from cron.job where jobname in ('hub-assistant-turns', 'hub-assistant-cleanup')) = 2, 'jobs';
end $$;

\echo '== A1 the AI key: platform admin or the server writes it, only the server reads it'
begin;
set local role authenticated;
do $$
begin
  perform t.as_user('0c', t.a());
  begin
    perform public.set_ai_secret('sk-ant-api03-abcdefghijklmnopqrstuvwxyz');
    raise exception 'an owner set the AI key';
  exception when insufficient_privilege then null;
  end;
  perform t.as_user('0e');
  begin
    perform public.set_ai_secret('not a key');
    raise exception 'a bad key was accepted';
  exception when invalid_parameter_value then null;
  end;
  perform public.set_ai_secret('  sk-ant-api03-abcdefghijklmnopqrstuvwxyz  ');
  begin
    perform public.get_ai_credentials();
    raise exception 'an admin read the key';
  exception when insufficient_privilege then null;
  end;
  update public.platform_settings set ai_model = 'claude-haiku-5-5' where id = 1;
  begin
    update public.platform_settings set ai_model = 'gpt-5' where id = 1;
    raise exception 'an unknown model';
  exception when check_violation then null;
  end;
end $$;
reset role;
set local role service_role;
do $$
declare r record;
begin
  perform t.as_service();
  select * into r from public.get_ai_credentials();
  assert r.model = 'claude-haiku-5-5' and r.api_key = 'sk-ant-api03-abcdefghijklmnopqrstuvwxyz', r::text;
end $$;
rollback;

\echo '== A2 settings: the owner changes them, staff cannot'
begin;
set local role authenticated;
do $$
begin
  perform t.as_user('0b', t.a());
  update public.business_settings set assistant_enabled = true;
  assert not (select assistant_enabled from public.business_settings), 'staff cannot turn it on';
  perform t.as_user('0c', t.a());
  update public.business_settings set assistant_enabled = true, assistant_name = 'Ama', assistant_instructions = 'We are at Bonapriso, Douala.', assistant_pause_hours = 6;
  assert (select assistant_enabled and assistant_name = 'Ama' and assistant_pause_hours = 6 from public.business_settings);
  begin
    update public.business_settings set assistant_pause_hours = 0;
    raise exception 'pause of 0 hours';
  exception when check_violation then null;
  end;
  begin
    update public.business_settings set assistant_name = ' Ama';
    raise exception 'untrimmed name';
  exception when check_violation then null;
  end;
end $$;
rollback;

-- From here on: assistant on in A, the key set.
do $$ begin perform t.as_service(); perform public.set_ai_secret('sk-ant-api03-abcdefghijklmnopqrstuvwxyz'); end $$;
update public.business_settings set assistant_enabled = true where business_id = t.a();

\echo '== A3 queue: blocked reasons, one waiting turn per chat, pushed back at most 30 s'
begin;
set local role service_role;
do $$
declare r record; r2 record; v_first timestamptz;
begin
  perform t.as_service();
  select * into r from public.queue_assistant_turn(t.b(), 'd2000000-0000-4000-8000-000000000001', null);
  assert r.turn_id is null and r.blocked = 'The assistant is off.', r::text;
  select * into r from public.queue_assistant_turn(t.a(), 'd1000000-0000-4000-8000-000000000001', 'e1000000-0000-4000-8000-000000000001', 5);
  assert r.turn_id is not null and r.blocked is null and r.due_at between now() + interval '4 seconds' and now() + interval '6 seconds', r::text;
  v_first := r.due_at;
  select * into r2 from public.queue_assistant_turn(t.a(), 'd1000000-0000-4000-8000-000000000001', 'e1000000-0000-4000-8000-000000000002', 30);
  assert r2.turn_id = r.turn_id, 'the same waiting turn';
  assert r2.due_at <= (select created_at from public.assistant_turns where id = r.turn_id) + interval '30 seconds', 'at most 30 s after the first';
  assert (select message_id from public.assistant_turns where id = r.turn_id) = 'e1000000-0000-4000-8000-000000000002', 'the newest message';
  assert (select count(*) from public.assistant_turns) = 1;
  select * into r from public.queue_assistant_turn(t.a(), 'd2000000-0000-4000-8000-000000000001', null);
  assert r.turn_id is null and r.blocked = 'The chat is gone.', 'a chat of another business: ' || r::text;
end $$;
rollback;

begin;
set local role service_role;
do $$
declare r record;
begin
  perform t.as_service();
  update public.businesses set status = 'suspended' where id = t.a();
  select * into r from public.queue_assistant_turn(t.a(), 'd1000000-0000-4000-8000-000000000001', null);
  assert r.blocked = 'The business is not active.', r::text;
end $$;
rollback;

begin;
do $$
declare r record;
begin
  update public.platform_settings set anthropic_api_key_vault_id = null where id = 1;
  perform t.as_service();
  select * into r from public.queue_assistant_turn(t.a(), 'd1000000-0000-4000-8000-000000000001', null);
  assert r.blocked = 'The platform has no AI key.', r::text;
end $$;
rollback;

\echo '== A4 claim, finish: usage, last reply, the next turn waits for the running one'
begin;
set local role service_role;
do $$
declare r record; v_turn uuid; v_next uuid; c record; o jsonb;
begin
  perform t.as_service();
  select turn_id into v_turn from public.queue_assistant_turn(t.a(), 'd1000000-0000-4000-8000-000000000001', 'e1000000-0000-4000-8000-000000000001', 5);
  assert (select count(*) from public.claim_assistant_turn(v_turn)) = 0, 'not due yet';
  update public.assistant_turns set due_at = now() - interval '1 second' where id = v_turn;
  select * into r from public.claim_assistant_turn(v_turn);
  assert r.id = v_turn and r.status = 'running' and r.attempts = 1 and r.locked_until > now() + interval '2 minutes', r::text;
  assert (select count(*) from public.claim_assistant_turn(v_turn)) = 0, 'taken once';

  select turn_id into v_next from public.queue_assistant_turn(t.a(), 'd1000000-0000-4000-8000-000000000001', 'e1000000-0000-4000-8000-000000000002', 0);
  assert v_next is not null and v_next <> v_turn, 'a new message while it runs waits in a new turn';
  assert (select count(*) from public.claim_assistant_turn(v_next)) = 0, 'not while the other runs';

  assert public.finish_assistant_turn(v_turn, 'answered', 1, 2, 'claude-opus-5-5', 5000, 300, 4000, 0, 0.031, 'Answered with a price.') = 'answered';
  select * into r from public.assistant_turns where id = v_turn;
  assert r.status = 'answered' and r.finished_at is not null and r.replies = 1 and r.tool_calls = 2 and r.input_tokens = 5000 and r.cost_usd = 0.031 and r.locked_until is null, r::text;
  assert public.finish_assistant_turn(v_turn, 'answered', 0) = 'superseded', 'finished once';
  select * into c from public.conversations where id = 'd1000000-0000-4000-8000-000000000001';
  assert c.assistant_last_reply_at is not null;
  assert (select (ai_replies, ai_cost_usd) = (1, 0.031::numeric) from public.plan_usage where business_id = t.a()), 'one AI reply and its cost';
  o := public.plan_overview(t.a());
  assert (o -> 'usage' ->> 'ai_replies')::int = 1 and (o ->> 'ai_ready')::boolean and (o ->> 'assistant_enabled')::boolean and (o -> 'plan' ->> 'ai_replies')::int = 50, o::text;

  select * into r from public.claim_assistant_turn(v_next);
  assert r.id = v_next and r.status = 'running', 'then the next one runs';
  -- Anthropic busy: nothing sent, tried again later; the cost still counts, not a reply.
  assert public.finish_assistant_turn(v_next, 'failed', 0, 0, 'claude-opus-5-5', 100, 0, 0, 0, 0.0004, 'Anthropic is busy.', 30) = 'waiting';
  select * into r from public.assistant_turns where id = v_next;
  assert r.status = 'waiting' and r.due_at > now() + interval '25 seconds' and r.finished_at is null and r.attempts = 1 and r.note = 'Anthropic is busy.', r::text;
  assert (select (ai_replies, ai_cost_usd) = (1, 0.0314::numeric) from public.plan_usage where business_id = t.a()), 'cost added, no reply counted';
  update public.assistant_turns set due_at = now() where id = v_next;
  perform public.claim_assistant_turn(v_next);
  update public.assistant_turns set attempts = 3 where id = v_next;
  assert public.finish_assistant_turn(v_next, 'failed', 0, 0, null, 0, 0, 0, 0, 0, 'Still busy.', 30) = 'failed', 'no more attempts after 3';
  begin
    perform public.finish_assistant_turn(v_next, 'running');
    raise exception 'an unknown outcome';
  exception when invalid_parameter_value then null;
  end;
end $$;
rollback;

\echo '== A5 hand-over, pause, allowance, hourly cap'
begin;
set local role service_role;
do $$
declare r record; v_turn uuid;
begin
  perform t.as_service();
  select turn_id into v_turn from public.queue_assistant_turn(t.a(), 'd1000000-0000-4000-8000-000000000001', null, 0);
  perform public.claim_assistant_turn(v_turn);
  assert public.finish_assistant_turn(v_turn, 'handed_over', 1, 1, 'claude-opus-5-5', 10, 10, 0, 0, 0.001, null, null,
                                      'Ada wants a colour correction; she sent a photo. Please call her.') = 'handed_over';
  assert (select assistant_handover_at is not null from public.conversations where id = 'd1000000-0000-4000-8000-000000000001');
  assert (select body from public.conversation_notes where conversation_id = 'd1000000-0000-4000-8000-000000000001' and author_label = 'Assistant')
         = 'Ada wants a colour correction; she sent a photo. Please call her.';
  select * into r from public.queue_assistant_turn(t.a(), 'd1000000-0000-4000-8000-000000000001', null);
  assert r.turn_id is null and r.blocked = 'Handed over to a person.', r::text;
end $$;
reset role;
set local role authenticated;
do $$
begin
  perform t.as_user('0b', t.a());
  update public.conversations set assistant_handover_at = null, assistant_paused_until = now() + interval '2 hours' where id = 'd1000000-0000-4000-8000-000000000001';
  assert (select assistant_paused_until > now() from public.conversations where id = 'd1000000-0000-4000-8000-000000000001'), 'staff give it back, paused';
  perform t.as_user('0f', t.b());
  update public.conversations set assistant_handover_at = now() where id = 'd1000000-0000-4000-8000-000000000002';
  perform t.as_user('0c', t.a());
  assert (select assistant_handover_at is null from public.conversations where id = 'd1000000-0000-4000-8000-000000000002'), 'not by another business';
  assert (select count(*) from public.assistant_turns) = 1, 'members of A read their turns';
  perform t.as_user('0f', t.b());
  assert (select count(*) from public.assistant_turns) = 0, 'others do not';
end $$;
reset role;
set local role service_role;
do $$
declare r record; v_turn uuid;
begin
  perform t.as_service();
  select * into r from public.queue_assistant_turn(t.a(), 'd1000000-0000-4000-8000-000000000001', null);
  assert r.blocked = 'Paused: someone on the team answered.', r::text;

  -- A turn queued before the pause is skipped when its time comes.
  select turn_id into v_turn from public.queue_assistant_turn(t.a(), 'd1000000-0000-4000-8000-000000000002', null, 0);
  update public.conversations set assistant_paused_until = now() + interval '1 hour' where id = 'd1000000-0000-4000-8000-000000000002';
  assert (select count(*) from public.claim_assistant_turn(v_turn)) = 0;
  assert (select (status, note) = ('skipped', 'Paused: someone on the team answered.') from public.assistant_turns where id = v_turn);
  update public.conversations set assistant_paused_until = null where id = 'd1000000-0000-4000-8000-000000000002';

  -- The month's allowance (Free: 50).
  insert into public.plan_usage (business_id, month, ai_replies) values (t.a(), private.business_month(t.a(), now()), 50)
  on conflict (business_id, month) do update set ai_replies = 50;
  select * into r from public.queue_assistant_turn(t.a(), 'd1000000-0000-4000-8000-000000000002', null);
  assert r.blocked = 'This month''s AI replies are used up.', r::text;
  update public.plans set ai_replies = null where code = 'free';
  select * into r from public.queue_assistant_turn(t.a(), 'd1000000-0000-4000-8000-000000000002', null, 0);
  assert r.blocked is null, 'no limit';

  -- 20 answers within the hour: the next one hands the chat over.
  insert into public.assistant_turns (business_id, conversation_id, status, replies, finished_at)
  select t.a(), 'd1000000-0000-4000-8000-000000000002', 'answered', 1, now() - make_interval(mins => i) from generate_series(1, 20) i;
  assert (select count(*) from public.claim_assistant_turn(r.turn_id)) = 0;
  assert (select (status, note) = ('skipped', 'Too many answers in an hour.') from public.assistant_turns where id = r.turn_id);
  assert (select assistant_handover_at is not null from public.conversations where id = 'd1000000-0000-4000-8000-000000000002');
  assert exists (select 1 from public.conversation_notes where conversation_id = 'd1000000-0000-4000-8000-000000000002' and body like 'I stopped answering%');
end $$;
rollback;

\echo '== A6 the minute job: stopped runs released in their own call, then one waiting turn per call'
begin;
set local role service_role;
do $$
declare v1 uuid; v2 uuid; v3 uuid; r record;
begin
  perform t.as_service();
  select turn_id into v1 from public.queue_assistant_turn(t.a(), 'd1000000-0000-4000-8000-000000000001', null, 0);
  perform public.claim_assistant_turn(v1);
  update public.assistant_turns set locked_until = now() - interval '1 second' where id = v1;   -- the function stopped mid-way
  select turn_id into v2 from public.queue_assistant_turn(t.a(), 'd1000000-0000-4000-8000-000000000002', null, 0);
  update public.assistant_turns set due_at = now() - interval '11 seconds' where id = v2;        -- its follow-up never came
  assert public.release_stalled_assistant_turns() = 1;
  assert (select (status, attempts) = ('waiting', 1::smallint) from public.assistant_turns where id = v1), 'another attempt';
  select * into r from public.claim_due_assistant_turns(1);
  assert r.id in (v1, v2) and r.status = 'running', 'one per call: ' || r::text;
  select * into r from public.claim_due_assistant_turns(1);
  assert r.id in (v1, v2) and r.status = 'running', 'and the next';
  assert (select count(*) from public.claim_due_assistant_turns(10)) = 0, 'none left';
  assert (select attempts from public.assistant_turns where id = v1) = 2 and (select attempts from public.assistant_turns where id = v2) = 1;

  -- A third attempt that stops too: failed.
  update public.assistant_turns set locked_until = now() - interval '1 second', attempts = 3 where id = v1;
  assert public.release_stalled_assistant_turns() = 1;
  assert (select (status, note) = ('failed', 'Stopped: it did not finish in time, three times.') from public.assistant_turns where id = v1);

  -- A stopped run whose chat already has a newer waiting turn: failed, the newer one takes its messages.
  select turn_id into v3 from public.queue_assistant_turn(t.a(), 'd1000000-0000-4000-8000-000000000002', null, 0);
  update public.assistant_turns set locked_until = now() - interval '1 second' where id = v2;
  assert public.release_stalled_assistant_turns() = 1;
  assert (select status from public.assistant_turns where id = v2) = 'failed' and (select status from public.assistant_turns where id = v3) = 'waiting';

  -- Several at once, the ones that must be skipped skipped on the way.
  update public.assistant_turns set status = 'answered', finished_at = now(), locked_until = null where status in ('running', 'waiting');
  select turn_id into v1 from public.queue_assistant_turn(t.a(), 'd1000000-0000-4000-8000-000000000001', null, 0);
  select turn_id into v2 from public.queue_assistant_turn(t.a(), 'd1000000-0000-4000-8000-000000000002', null, 0);
  update public.assistant_turns set due_at = now() - interval '1 minute' where id = v1;
  update public.assistant_turns set due_at = now() - interval '30 seconds' where id = v2;
  update public.conversations set assistant_paused_until = now() + interval '1 hour' where id = 'd1000000-0000-4000-8000-000000000001';
  select * into r from public.claim_due_assistant_turns(5);
  assert r.id = v2, 'the paused chat''s turn is skipped, the next one taken: ' || coalesce(r.id::text, 'none');
  assert (select status from public.assistant_turns where id = v1) = 'skipped';
  update public.conversations set assistant_paused_until = null where id = 'd1000000-0000-4000-8000-000000000001';
  update public.assistant_turns set status = 'answered', finished_at = now(), locked_until = null where status in ('running', 'waiting');
  select turn_id into v3 from public.queue_assistant_turn(t.a(), 'd1000000-0000-4000-8000-000000000002', null, 0);
  update public.assistant_turns set due_at = now() - interval '1 minute' where id = v3;

  -- A waiting turn behind a running one is not taken (and does not hide others).
  update public.assistant_turns set due_at = now() - interval '1 minute' where id = v3;
  select turn_id into v1 from public.queue_assistant_turn(t.a(), 'd1000000-0000-4000-8000-000000000001', null, 0);
  perform public.claim_assistant_turn(v1);
  select turn_id into v2 from public.queue_assistant_turn(t.a(), 'd1000000-0000-4000-8000-000000000001', null, 0);
  update public.assistant_turns set due_at = now() - interval '2 minutes' where id = v2;
  select * into r from public.claim_due_assistant_turns(1);
  assert r.id = v3, 'the chat where nothing runs: ' || coalesce(r.id::text, 'none');
end $$;
rollback;

\echo '== A7 moving and cancelling the customer''s own bookings'
begin;
set local role service_role;
do $$
declare v_day date := (now() at time zone 'UTC')::date + 2; r record; v_appt uuid; v_other uuid;
begin
  perform t.as_service(t.a());
  update public.business_settings set assistant_can_book = true where business_id = t.a();
  insert into public.appointments (business_id, contact_id, service_name, start_time, end_time, status)
  values (t.a(), 'c1000000-0000-4000-8000-000000000001', 'Braids', v_day + time '10:00', v_day + time '12:00', 'confirmed')
  returning id into v_appt;
  insert into public.appointments (business_id, contact_id, service_name, start_time, end_time, status)
  values (t.a(), 'c1000000-0000-4000-8000-000000000002', 'Nails', v_day + time '16:00', v_day + time '17:00', 'confirmed')
  returning id into v_other;
  update public.appointments set reminder_sent = true where id = v_appt;

  select * into r from public.assistant_move_appointment('c1000000-0000-4000-8000-000000000001', v_appt, v_day + time '10:00');
  assert r.status = 'confirmed' and r.start_time = v_day + time '10:00' and (select reminder_sent from public.appointments where id = v_appt), 'to its own time: nothing changes';
  select * into r from public.assistant_move_appointment('c1000000-0000-4000-8000-000000000001', v_appt, v_day + time '13:00');
  assert r.appointment_id = v_appt and r.status = 'pending' and r.start_time = v_day + time '13:00' and r.end_time = v_day + time '15:00', r::text;
  assert not (select reminder_sent from public.appointments where id = v_appt), 'reminder again for the new time';
  -- Its own old place does not block a move that overlaps it.
  select * into r from public.assistant_move_appointment('c1000000-0000-4000-8000-000000000001', v_appt, v_day + time '14:00');
  assert r.start_time = v_day + time '14:00', r::text;
  begin
    perform public.assistant_move_appointment('c1000000-0000-4000-8000-000000000001', v_appt, v_day + time '15:30');
    raise exception 'off the slot grid';
  exception when exclusion_violation then null;
  end;
  begin
    perform public.assistant_move_appointment('c1000000-0000-4000-8000-000000000001', v_appt, v_day + time '16:00');
    raise exception 'onto a booked time';
  exception when exclusion_violation then null;
  end;
  begin
    perform public.assistant_move_appointment('c1000000-0000-4000-8000-000000000001', v_other, v_day + time '18:00');
    raise exception 'someone else''s booking';
  exception when no_data_found then null;
  end;
  begin
    perform public.assistant_cancel_appointment('c1000000-0000-4000-8000-000000000001', v_other);
    raise exception 'cancelled someone else''s booking';
  exception when no_data_found then null;
  end;

  update public.business_settings set booking_auto_confirm = true where business_id = t.a();
  update public.appointments set status = 'confirmed' where id = v_appt;
  select * into r from public.assistant_move_appointment('c1000000-0000-4000-8000-000000000001', v_appt, v_day + time '08:00');
  assert r.status = 'confirmed', 'stays confirmed with automatic confirmation';

  select * into r from public.assistant_cancel_appointment('c1000000-0000-4000-8000-000000000001', v_appt);
  assert r.appointment_id = v_appt and r.service_name = 'Braids';
  assert (select status from public.appointments where id = v_appt) = 'cancelled';
  begin
    perform public.assistant_cancel_appointment('c1000000-0000-4000-8000-000000000001', v_appt);
    raise exception 'cancelled twice';
  exception when no_data_found then null;
  end;

  -- More than 8 hours: the team moves it.
  update public.appointments set start_time = v_day + time '08:00', end_time = v_day + time '18:00', status = 'confirmed' where id = v_other;
  begin
    perform public.assistant_move_appointment('c1000000-0000-4000-8000-000000000002', v_other, v_day + time '09:00');
    raise exception 'a 10-hour booking was moved';
  exception when no_data_found then null;
  end;

  -- Booking through the assistant: like the lists, by catalog item (two can share a name), and only when the owner lets it.
  update public.business_settings set booking_auto_confirm = false where business_id = t.a();
  insert into public.catalog_categories (id, business_id, name) values ('f1000000-0000-4000-8000-000000000001', t.a(), 'Braids');
  insert into public.catalog_items (id, business_id, category_id, name, duration_mins, price_amount, price_display, deposit_amount) values
    ('f2000000-0000-4000-8000-000000000001', t.a(), 'f1000000-0000-4000-8000-000000000001', 'Knotless', 120, 15000, 'fixed', 3000),
    ('f2000000-0000-4000-8000-000000000002', t.a(), 'f1000000-0000-4000-8000-000000000001', 'Knotless', 240, 30000, 'fixed', 8000);
  select * into r from public.assistant_book_slot('c1000000-0000-4000-8000-000000000001', (v_day + 1) + time '09:00', 'f2000000-0000-4000-8000-000000000002');
  assert r.status = 'pending' and r.start_time = (v_day + 1) + time '09:00' and r.end_time = (v_day + 1) + time '13:00', 'the long one: ' || r::text;
  assert (select (catalog_item_id, service_name, quoted_price, deposit_amount, source) = ('f2000000-0000-4000-8000-000000000002'::uuid, 'Knotless', 30000, 8000, 'whatsapp'::public.appointment_source)
            from public.appointments where id = r.appointment_id), 'its price and deposit';
  begin
    perform public.assistant_book_slot('c1000000-0000-4000-8000-000000000001', (v_day + 2) + time '09:00', null, 'Braids');
    raise exception 'two upcoming bookings';
  exception when unique_violation then null;
  end;
  begin
    perform public.assistant_book_slot('c1000000-0000-4000-8000-000000000002', (v_day + 2) + time '09:00', 'a1000000-0000-4000-8000-000000000009');
    raise exception 'an item of nowhere';
  exception when no_data_found then null;
  end;

  update public.business_settings set assistant_can_book = false where business_id = t.a();
  begin
    perform public.assistant_cancel_appointment('c1000000-0000-4000-8000-000000000002', v_other);
    raise exception 'the assistant may not book';
  exception when check_violation then null;
  end;
  begin
    perform public.assistant_book_slot('c1000000-0000-4000-8000-000000000002', (v_day + 1) + time '15:00', null, 'Nails');
    raise exception 'the assistant booked while it may not';
  exception when check_violation then null;
  end;
end $$;
rollback;

\echo '== A8 what the assistant cost, per client: platform admin only'
begin;
insert into public.plan_usage (business_id, month, ai_replies, ai_cost_usd) values (t.a(), date_trunc('month', now())::date, 12, 0.42);
set local role authenticated;
do $$
declare r record;
begin
  perform t.as_user('0e');
  select * into r from public.ai_usage_by_client(now()::date);
  assert r.business_name = 'Salon A' and r.ai_replies = 12 and r.ai_cost_usd = 0.42 and r.plan_name = 'Free' and r.ai_replies_limit = 50, r::text;
  perform t.as_user('0c', t.a());
  begin
    perform public.ai_usage_by_client(now()::date);
    raise exception 'an owner saw every client';
  exception when insufficient_privilege then null;
  end;
end $$;
rollback;

\echo '== A9 a deleted chat takes its turns along; a deleted message leaves the turn'
begin;
set local role service_role;
do $$
declare v uuid;
begin
  perform t.as_service(t.a());
  select turn_id into v from public.queue_assistant_turn(t.a(), 'd1000000-0000-4000-8000-000000000001', 'e1000000-0000-4000-8000-000000000001', 0);
  delete from public.messages where id = 'e1000000-0000-4000-8000-000000000001';
  assert (select message_id is null from public.assistant_turns where id = v);
  delete from public.conversations where id = 'd1000000-0000-4000-8000-000000000001';
  assert not exists (select 1 from public.assistant_turns where id = v);
end $$;
rollback;

\echo '== A10 only the current attempt decides; an older one that still finishes only adds what it spent'
begin;
set local role service_role;
do $$
declare v uuid; r record;
begin
  perform t.as_service();
  select turn_id into v from public.queue_assistant_turn(t.a(), 'd1000000-0000-4000-8000-000000000001', 'e1000000-0000-4000-8000-000000000001', 0);
  perform public.claim_assistant_turn(v);                                                       -- attempt 1
  update public.assistant_turns set locked_until = now() - interval '1 second' where id = v;
  perform public.release_stalled_assistant_turns();
  perform public.claim_assistant_turn(v);                                                       -- attempt 2
  assert public.finish_assistant_turn(v, 'answered', 1, 1, 'claude-opus-5-5', 100, 10, 0, 0, 0.01, 'late', null, null, 1, now()) = 'superseded';
  select * into r from public.assistant_turns where id = v;
  assert r.status = 'running' and r.attempts = 2 and r.cost_usd = 0.01 and r.replies = 1 and r.note is null and r.seen_until is null, 'still running: ' || r::text;
  assert public.finish_assistant_turn(v, 'answered', 1, 1, 'claude-opus-5-5', 100, 10, 0, 0, 0.02, 'Answered.', null, null, 2, now() - interval '3 seconds') = 'answered';
  select * into r from public.assistant_turns where id = v;
  assert r.status = 'answered' and r.cost_usd = 0.03 and r.replies = 2 and r.note = 'Answered.' and r.seen_until < now(), r::text;
  assert (select (ai_replies, ai_cost_usd) = (1, 0.03::numeric) from public.plan_usage where business_id = t.a()), 'one AI reply for the turn, both costs';
  assert public.finish_assistant_turn(v, 'failed', 0, 0, null, 0, 0, 0, 0, 0, null, null, null, 2) = 'superseded', 'finished already';
end $$;
rollback;

\echo '== A10b a final failure with a summary hands the chat to the team; a retry does not'
begin;
set local role service_role;
do $$
declare v uuid;
begin
  perform t.as_service();
  select turn_id into v from public.queue_assistant_turn(t.a(), 'd1000000-0000-4000-8000-000000000001', null, 0);
  perform public.claim_assistant_turn(v);
  assert public.finish_assistant_turn(v, 'failed', 0, 0, null, 0, 0, 0, 0, 0, 'Anthropic is busy.', 30, 'I could not answer.', 1) = 'waiting';
  assert (select assistant_handover_at is null from public.conversations where id = 'd1000000-0000-4000-8000-000000000001'), 'not while it is tried again';
  update public.assistant_turns set due_at = now() where id = v;
  perform public.claim_assistant_turn(v);
  update public.assistant_turns set attempts = 3 where id = v;
  assert public.finish_assistant_turn(v, 'failed', 0, 0, null, 0, 0, 0, 0, 0, 'Anthropic is busy.', 30, 'I could not answer.', 3) = 'failed';
  assert (select assistant_handover_at is not null from public.conversations where id = 'd1000000-0000-4000-8000-000000000001');
  assert exists (select 1 from public.conversation_notes where conversation_id = 'd1000000-0000-4000-8000-000000000001' and body = 'I could not answer.');
end $$;
rollback;

\echo '== A11 answers being written count against the month''s allowance'
begin;
set local role service_role;
do $$
declare v uuid; r record;
begin
  perform t.as_service();
  insert into public.plan_usage (business_id, month, ai_replies) values (t.a(), private.business_month(t.a(), now()), 49);
  select turn_id into v from public.queue_assistant_turn(t.a(), 'd1000000-0000-4000-8000-000000000001', null, 0);
  perform public.claim_assistant_turn(v);                                                       -- the 50th is being written
  select * into r from public.queue_assistant_turn(t.a(), 'd1000000-0000-4000-8000-000000000002', null, 0);
  assert r.blocked = 'This month''s AI replies are used up.', r::text;
  perform public.finish_assistant_turn(v, 'skipped', 0, 0, null, 0, 0, 0, 0, 0, 'No answer needed.', null, null, 1);
  select * into r from public.queue_assistant_turn(t.a(), 'd1000000-0000-4000-8000-000000000002', null, 0);
  assert r.blocked is null, 'it sent nothing: the answer is free again';
end $$;
rollback;

\echo '== A12 a new message does not cut short the wait before another attempt'
begin;
set local role service_role;
do $$
declare v uuid; r record;
begin
  perform t.as_service();
  select turn_id into v from public.queue_assistant_turn(t.a(), 'd1000000-0000-4000-8000-000000000001', null, 0);
  perform public.claim_assistant_turn(v);
  update public.assistant_turns set created_at = now() - interval '2 minutes' where id = v;
  assert public.finish_assistant_turn(v, 'failed', 0, 0, null, 0, 0, 0, 0, 0, 'Anthropic is busy.', 30, null, 1) = 'waiting';
  select * into r from public.queue_assistant_turn(t.a(), 'd1000000-0000-4000-8000-000000000001', 'e1000000-0000-4000-8000-000000000002', 5);
  assert r.turn_id = v and r.due_at > now() + interval '25 seconds', r::text;
end $$;
rollback;

\echo 'assistant: all passed'
