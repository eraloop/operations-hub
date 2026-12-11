-- =============================================================================
-- Step 8: the WhatsApp assistant (AI, Claude API).
--   1. Platform: the Anthropic API key (Vault) and the model the platform admin chooses.
--   2. Plans: AI replies a month; what each business used, and what it cost.
--   3. Businesses: the assistant's settings (the owner's).
--   4. Conversations: paused when a person answered, handed over to a person.
--   5. Turns: each time the assistant answers a customer (queue, claim, finish).
--   6. Appointments the assistant books, moves or cancels for the customer who writes.
--   7. Background jobs, row level security, privileges.
-- The app calls Anthropic with the service role's data only: nothing here is
-- readable from a browser except settings, usage counts and the inbox markers.
-- =============================================================================


-- =============================================================================
-- 1. Platform: the API key and the model
-- =============================================================================

alter table public.platform_settings
  add column anthropic_api_key_vault_id uuid,
  add column ai_model text not null default 'claude-opus-5-5',
  add constraint platform_settings_ai_model_valid check (ai_model in ('claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5'));

comment on column public.platform_settings.ai_model is
  'The Claude model the WhatsApp assistant uses, for every client. Chosen by the platform admin.';

grant update (ai_model) on table public.platform_settings to authenticated;

create or replace function public.set_ai_secret(p_value text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_value     constant text := btrim(coalesce(p_value, ''));
  v_secret_id uuid;
begin
  if not (private.is_platform_admin() or private.is_service_role()) then
    raise exception 'only a platform admin can change the AI key' using errcode = 'insufficient_privilege';
  end if;
  if v_value !~ '^[A-Za-z0-9_-]+$' or char_length(v_value) not between 20 and 300 then
    raise exception 'That does not look like an Anthropic API key' using errcode = 'invalid_parameter_value';
  end if;

  v_secret_id := private.put_secret('platform:anthropic_api_key', v_value, 'Anthropic API key managed by public.set_ai_secret()');
  update public.platform_settings p set anthropic_api_key_vault_id = v_secret_id where p.id = 1;
end;
$$;

comment on function public.set_ai_secret(text) is
  'Stores the Anthropic API key in Supabase Vault (create or rotate). Platform admin or service role.';

create or replace function public.get_ai_credentials()
returns table (model text, api_key text)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not private.is_service_role() then
    raise exception 'The AI key can only be read with the service role' using errcode = 'insufficient_privilege';
  end if;
  return query
    select p.ai_model,
           (select d.decrypted_secret from vault.decrypted_secrets d where d.id = p.anthropic_api_key_vault_id)
      from public.platform_settings p
     where p.id = 1;
end;
$$;

comment on function public.get_ai_credentials() is
  'The model and the decrypted Anthropic API key. Service role only - never call from browser code.';

create or replace function private.ai_ready()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select p.anthropic_api_key_vault_id is not null from public.platform_settings p where p.id = 1), false);
$$;


-- =============================================================================
-- 2. Plans: AI replies a month, and what was used
-- =============================================================================

alter table public.plans
  add column ai_replies integer,
  add constraint plans_ai_replies_valid check (coalesce(ai_replies, 0) between 0 and 10000000);

comment on column public.plans.ai_replies is
  'Answers the WhatsApp assistant may send a month (business time zone); null = no limit. An answer counts once, however many messages the customer wrote before it.';

update public.plans set ai_replies = case code when 'free' then 50 when 'standard' then 500 else 2000 end;

grant update (ai_replies) on table public.plans to authenticated;

alter table public.plan_usage
  add column ai_replies integer not null default 0,
  add column ai_cost_usd numeric(12, 6) not null default 0,
  add constraint plan_usage_ai_valid check (ai_replies >= 0 and ai_cost_usd >= 0);

comment on column public.plan_usage.ai_cost_usd is
  'What the assistant''s calls to Anthropic cost that month, in US dollars, as the app computed it from the tokens Anthropic reported.';

create or replace function private.ai_replies_used(p_business_id uuid, p_month date)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select u.ai_replies from public.plan_usage u where u.business_id = p_business_id and u.month = p_month), 0);
$$;

-- As in 20261204230000_plans_and_payments.sql, plus the AI replies used and whether the assistant can run.
create or replace function public.plan_overview(p_business_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_plan    public.plans;
  v_bp      public.business_plans;
  v_month   date;
begin
  if not (p_business_id = any (private.business_ids()) or private.is_platform_admin() or private.is_service_role()) then
    raise exception 'Only members of the business can see its plan' using errcode = 'insufficient_privilege';
  end if;
  select * into v_bp from public.business_plans bp where bp.business_id = p_business_id;
  if not found then
    raise exception 'business % does not exist', p_business_id using errcode = 'no_data_found';
  end if;
  v_plan := private.plan_in_effect(p_business_id);
  v_month := private.business_month(p_business_id, now());

  return jsonb_build_object(
    'plan', to_jsonb(v_plan),
    'paid_plan_code', v_bp.plan_code,
    'paid_until', v_bp.paid_until,
    'extra_messages', v_bp.extra_messages,
    'month', v_month,
    'payments_ready', private.payments_ready(),
    'ai_ready', private.ai_ready(),
    'assistant_enabled', coalesce((select s.assistant_enabled from public.business_settings s where s.business_id = p_business_id), false),
    'usage', jsonb_build_object(
      'customers', (select count(*) from public.contacts c where c.business_id = p_business_id),
      'campaign_messages', private.campaign_messages_used(p_business_id, v_month),
      'team_members', (select count(*) from public.business_members m
                        where m.business_id = p_business_id
                          and not exists (select 1 from public.platform_admins a where a.user_id = m.user_id)),
      'posts', private.posts_in_month(p_business_id, v_month),
      'ai_replies', private.ai_replies_used(p_business_id, v_month)
    )
  );
end;
$$;

-- What the assistant cost per client in a month: for the platform admin.
create or replace function public.ai_usage_by_client(p_month date)
returns table (business_id uuid, business_name text, plan_name text, ai_replies integer, ai_replies_limit integer, ai_cost_usd numeric)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not (private.is_platform_admin() or private.is_service_role()) then
    raise exception 'Only a platform admin can see what the assistant costs' using errcode = 'insufficient_privilege';
  end if;
  return query
    select b.id, b.name, p.name, u.ai_replies, p.ai_replies, u.ai_cost_usd
      from public.plan_usage u
      join public.businesses b on b.id = u.business_id
     cross join lateral private.plan_in_effect(b.id) p
     where u.month = date_trunc('month', p_month)::date
       and (u.ai_replies > 0 or u.ai_cost_usd > 0)
     order by u.ai_cost_usd desc, b.name;
end;
$$;


-- =============================================================================
-- 3. The assistant's settings, per business (the owner's, like the others)
-- =============================================================================

alter table public.business_settings
  add column assistant_enabled       boolean not null default false,
  add column assistant_name          text,
  add column assistant_instructions  text,
  add column assistant_pause_hours   integer not null default 12,
  add column assistant_can_book      boolean not null default true,
  add constraint business_settings_assistant_name_valid check (
    assistant_name is null or (assistant_name = btrim(assistant_name) and char_length(assistant_name) between 1 and 40 and assistant_name !~ '[[:cntrl:]]')
  ),
  add constraint business_settings_assistant_instructions_valid check (assistant_instructions is null or char_length(assistant_instructions) <= 6000),
  add constraint business_settings_assistant_pause_range check (assistant_pause_hours between 1 and 72);

comment on column public.business_settings.assistant_enabled is
  'The WhatsApp assistant answers customers (AI). Off by default.';
comment on column public.business_settings.assistant_instructions is
  'What the owner tells the assistant: address, opening details, policies, answers to common questions, tone.';
comment on column public.business_settings.assistant_pause_hours is
  'After someone on the team writes in a chat (inbox or phone), the assistant stays quiet in it for this many hours.';
comment on column public.business_settings.assistant_can_book is
  'The assistant may book, move and cancel the appointments of the customer who writes (when WhatsApp booking is on).';

grant update (assistant_enabled, assistant_name, assistant_instructions, assistant_pause_hours, assistant_can_book)
  on table public.business_settings to authenticated;

alter table public.business_settings alter column assistant_instructions set statistics 0;


-- =============================================================================
-- 4. Conversations: paused, handed over
-- =============================================================================

alter table public.conversations
  add column assistant_paused_until  timestamptz,
  add column assistant_handover_at   timestamptz,
  add column assistant_last_reply_at timestamptz;

comment on column public.conversations.assistant_paused_until is
  'The assistant does not answer in this chat before then: someone on the team wrote in it, or paused it.';
comment on column public.conversations.assistant_handover_at is
  'The assistant handed the chat over to a person: it stays quiet until someone on the team gives it back (null).';

grant update (assistant_paused_until, assistant_handover_at) on table public.conversations to authenticated;

create index conversations_handover_idx on public.conversations (business_id, assistant_handover_at desc)
  where assistant_handover_at is not null;

-- Messages the assistant wrote: the inbox shows them as such. A reference only
-- (no foreign key): the turns are deleted after 90 days, the mark stays.
alter table public.messages add column assistant_turn_id uuid;

comment on column public.messages.assistant_turn_id is
  'Set on messages the WhatsApp assistant sent: the turn that wrote it (turns are kept 90 days).';

-- Who on the team sent a message from the inbox: a person answered (automatic
-- messages, the assistant's and those from the phone have none).
alter table public.messages add column sent_by uuid references auth.users (id) on delete set null;

comment on column public.messages.sent_by is
  'The team member who sent it from the inbox. A person''s answer: the assistant counts the customer''s earlier messages as answered.';

create index messages_sent_by_idx on public.messages (sent_by) where sent_by is not null;


-- =============================================================================
-- 5. Turns: one per answer
-- =============================================================================

create table public.assistant_turns (
  id                  uuid primary key default gen_random_uuid(),
  business_id         uuid not null references public.businesses (id) on delete cascade,
  conversation_id     uuid not null,
  -- waiting (to answer at due_at) → running → answered | handed_over | skipped | failed
  status              text not null default 'waiting',
  -- The newest customer message that asked for it.
  message_id          uuid,
  due_at              timestamptz not null default now(),
  locked_until        timestamptz,
  -- Each claim is an attempt; only the current attempt decides how the turn ends.
  attempts            smallint not null default 0,
  started_at          timestamptz,
  finished_at         timestamptz,
  -- When it read the chat: the customer's messages stored by then were seen (answered,
  -- or left alone on purpose); the ones stored later are for the next turn.
  seen_until          timestamptz,
  model               text,
  replies             smallint not null default 0,
  tool_calls          smallint not null default 0,
  input_tokens        integer not null default 0,
  output_tokens       integer not null default 0,
  cache_write_tokens  integer not null default 0,
  cache_read_tokens   integer not null default 0,
  cost_usd            numeric(12, 6) not null default 0,
  -- Why it was skipped or failed, what it did (no customer text).
  note                text,
  created_at          timestamptz not null default now(),

  constraint assistant_turns_business_id_id_key unique (business_id, id),
  constraint assistant_turns_conversation_fkey foreign key (business_id, conversation_id)
    references public.conversations (business_id, id) on delete cascade,
  constraint assistant_turns_message_fkey foreign key (business_id, message_id)
    references public.messages (business_id, id) on delete set null (message_id),
  constraint assistant_turns_status_valid check (status in ('waiting', 'running', 'answered', 'handed_over', 'skipped', 'failed')),
  constraint assistant_turns_counts_valid check (
    attempts >= 0 and replies >= 0 and tool_calls >= 0 and input_tokens >= 0 and output_tokens >= 0
    and cache_write_tokens >= 0 and cache_read_tokens >= 0 and cost_usd >= 0
  ),
  constraint assistant_turns_note_valid check (note is null or char_length(note) <= 1000)
);

comment on table public.assistant_turns is
  'Each time the WhatsApp assistant answers a customer: when, with which model, tokens and cost, and the outcome. Kept 90 days. Written by the server only; members read the outcome, not the cost.';

-- One waiting and one running turn per chat at most.
create unique index assistant_turns_one_waiting_idx on public.assistant_turns (conversation_id) where status = 'waiting';
create unique index assistant_turns_one_running_idx on public.assistant_turns (conversation_id) where status = 'running';
create index assistant_turns_pending_idx on public.assistant_turns (due_at) where status in ('waiting', 'running');
create index assistant_turns_running_idx on public.assistant_turns (business_id) where status = 'running';
-- A chat's turns: the hourly cap, what was seen, and deleting a chat.
create index assistant_turns_conversation_idx on public.assistant_turns (conversation_id, finished_at);
create index assistant_turns_business_created_idx on public.assistant_turns (business_id, created_at desc);
create index assistant_turns_message_id_idx on public.assistant_turns (message_id) where message_id is not null;

create trigger keep_business before update of business_id on public.assistant_turns
  for each row when (new.business_id is distinct from old.business_id) execute function private.keep_business();

-- How many answers a chat may get in an hour before the assistant hands it over
-- (two automatic systems answering each other, or someone testing it).
create or replace function private.assistant_hourly_cap()
returns integer
language sql
immutable
set search_path = ''
as $$ select 20 $$;

-- A chat's turns change one at a time: queueing, claiming, finishing and
-- releasing a stopped run take this lock (until the end of the transaction), and
-- none of them takes another advisory lock after it.
create or replace function private.lock_assistant_chat(p_conversation_id uuid)
returns void
language sql
set search_path = ''
as $$
  select pg_advisory_xact_lock(hashtextextended('assistant-chat:' || p_conversation_id::text, 0));
$$;

-- The same lock, only if it is free now (the minute job skips a chat someone works on).
create or replace function private.try_lock_assistant_chat(p_conversation_id uuid)
returns boolean
language sql
set search_path = ''
as $$
  select pg_try_advisory_xact_lock(hashtextextended('assistant-chat:' || p_conversation_id::text, 0));
$$;

-- Why the assistant must not answer in a chat now (null: it may). The month's
-- answers count those being written (other running turns) as used.
create or replace function private.assistant_blocked(p_business_id uuid, p_conversation_id uuid, p_turn_id uuid default null)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_active    boolean;
  v_enabled   boolean;
  v_conv      public.conversations;
  v_limit     integer;
  v_used      integer;
begin
  select b.status = 'active' into v_active from public.businesses b where b.id = p_business_id;
  if not coalesce(v_active, false) then
    return 'The business is not active.';
  end if;
  select s.assistant_enabled into v_enabled from public.business_settings s where s.business_id = p_business_id;
  if not coalesce(v_enabled, false) then
    return 'The assistant is off.';
  end if;
  if not private.ai_ready() then
    return 'The platform has no AI key.';
  end if;
  select * into v_conv from public.conversations c where c.business_id = p_business_id and c.id = p_conversation_id;
  if not found then
    return 'The chat is gone.';
  end if;
  if v_conv.assistant_handover_at is not null then
    return 'Handed over to a person.';
  end if;
  if v_conv.assistant_paused_until > now() then
    return 'Paused: someone on the team answered.';
  end if;
  select p.ai_replies into v_limit from private.plan_in_effect(p_business_id) p;
  if v_limit is not null then
    v_used := private.ai_replies_used(p_business_id, private.business_month(p_business_id, now()))
            + (select count(*)::integer from public.assistant_turns r
                where r.business_id = p_business_id and r.status = 'running' and r.id is distinct from p_turn_id);
    if v_used >= v_limit then
      return 'This month''s AI replies are used up.';
    end if;
  end if;
  return null;
end;
$$;

-- A customer wrote: the assistant answers in p_delay_seconds (later messages
-- push it back, at most 30 seconds after the first one, never earlier than a
-- retry was set for), unless it must not.
create or replace function public.queue_assistant_turn(
  p_business_id      uuid,
  p_conversation_id  uuid,
  p_message_id       uuid,
  p_delay_seconds    integer default 5
)
returns table (turn_id uuid, due_at timestamptz, blocked text)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_blocked text;
  v_delay   interval := make_interval(secs => least(greatest(coalesce(p_delay_seconds, 5), 0), 30));
  v_row     public.assistant_turns;
begin
  if not private.is_service_role() then
    raise exception 'Only the server queues the assistant' using errcode = 'insufficient_privilege';
  end if;
  perform private.lock_assistant_chat(p_conversation_id);
  v_blocked := private.assistant_blocked(p_business_id, p_conversation_id);
  if v_blocked is not null then
    return query select null::uuid, null::timestamptz, v_blocked;
    return;
  end if;

  insert into public.assistant_turns as t (business_id, conversation_id, message_id, due_at)
  values (p_business_id, p_conversation_id, p_message_id, now() + v_delay)
  on conflict (conversation_id) where status = 'waiting'
  do update set message_id = coalesce(excluded.message_id, t.message_id),
                due_at     = greatest(t.due_at, least(now() + v_delay, t.created_at + interval '30 seconds'))
  returning * into v_row;

  return query select v_row.id, v_row.due_at, null::text;
end;
$$;

comment on function public.queue_assistant_turn(uuid, uuid, uuid, integer) is
  'A customer wrote in a chat: the assistant is to answer at due_at (blocked says why it must not). Service role.';

-- Takes a due turn to answer: running for at most 3 minutes, as a new attempt.
-- Returns nothing when it is not due, already taken, waits for the chat's running
-- turn, or must not run any more (then skipped).
create or replace function public.claim_assistant_turn(p_turn_id uuid)
returns setof public.assistant_turns
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_conversation uuid;
  v_turn         public.assistant_turns;
  v_blocked      text;
begin
  if not private.is_service_role() then
    raise exception 'Only the server runs the assistant' using errcode = 'insufficient_privilege';
  end if;
  select t.conversation_id into v_conversation from public.assistant_turns t where t.id = p_turn_id;
  if not found then
    return;
  end if;
  perform private.lock_assistant_chat(v_conversation);

  select * into v_turn from public.assistant_turns t
   where t.id = p_turn_id and t.status = 'waiting' and t.due_at <= now() + interval '1 second'
     for update;
  if not found then
    return;
  end if;
  if exists (select 1 from public.assistant_turns r where r.conversation_id = v_turn.conversation_id and r.status = 'running') then
    return; -- it runs once the answer being written is done (that answer saw only the messages before it)
  end if;

  v_blocked := private.assistant_blocked(v_turn.business_id, v_turn.conversation_id, v_turn.id);
  if v_blocked is null
     and (select count(*) from public.assistant_turns h
           where h.conversation_id = v_turn.conversation_id and h.replies > 0 and h.finished_at > now() - interval '1 hour')
         >= private.assistant_hourly_cap() then
    v_blocked := 'Too many answers in an hour.';
  end if;
  if v_blocked is not null then
    update public.assistant_turns t set status = 'skipped', finished_at = now(), note = v_blocked where t.id = v_turn.id;
    if v_blocked = 'Too many answers in an hour.' then
      update public.conversations c set assistant_handover_at = now() where c.id = v_turn.conversation_id and c.assistant_handover_at is null;
      insert into public.conversation_notes (business_id, conversation_id, author_label, body)
      values (v_turn.business_id, v_turn.conversation_id, 'Assistant',
              'I stopped answering in this chat: it got more than ' || private.assistant_hourly_cap() || ' answers in an hour. Please take over.');
    end if;
    return;
  end if;

  return query
    update public.assistant_turns t
       set status = 'running', locked_until = now() + interval '3 minutes', attempts = t.attempts + 1, started_at = coalesce(t.started_at, now())
     where t.id = v_turn.id
    returning t.*;
end;
$$;

comment on function public.claim_assistant_turn(uuid) is
  'Takes a due waiting turn as a new attempt (running for at most 3 minutes), or skips it when the assistant must not answer any more. Service role.';

-- Runs that stopped (their lock ran out): tried again, at most 3 attempts, unless
-- a newer turn of the chat waits already (it answers those messages too).
create or replace function public.release_stalled_assistant_turns()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_stalled  record;
  v_waiting  boolean;
  v_released integer := 0;
begin
  if not private.is_service_role() then
    raise exception 'Only the server runs the assistant' using errcode = 'insufficient_privilege';
  end if;
  -- Chat by chat, in a fixed order.
  for v_stalled in
    select t.id, t.conversation_id from public.assistant_turns t
     where t.status = 'running' and t.locked_until < now()
     order by t.conversation_id
  loop
    perform private.lock_assistant_chat(v_stalled.conversation_id);
    select exists (select 1 from public.assistant_turns w where w.conversation_id = v_stalled.conversation_id and w.status = 'waiting')
      into v_waiting;
    update public.assistant_turns t
       set status       = case when t.attempts >= 3 or v_waiting then 'failed' else 'waiting' end,
           finished_at  = case when t.attempts >= 3 or v_waiting then now() end,
           note         = case when t.attempts >= 3 then 'Stopped: it did not finish in time, three times.'
                               when v_waiting then 'Stopped: it did not finish in time; the next answer takes its messages.'
                               else t.note end,
           due_at       = now() - interval '10 seconds',
           locked_until = null
     where t.id = v_stalled.id and t.status = 'running' and t.locked_until < now();
    if found then
      v_released := v_released + 1;
    end if;
  end loop;
  return v_released;
end;
$$;

comment on function public.release_stalled_assistant_turns() is
  'For the minute job, in its own call: frees runs whose lock ran out (another attempt, or failed after 3). Service role.';

-- For the minute job: takes up to p_limit waiting turns the webhook did not (due
-- for 10 seconds, in chats where nothing runs), oldest first; ones that must be
-- skipped are skipped on the way. A chat whose lock is taken is left for later:
-- this call never waits on a lock, so it cannot deadlock with the others.
create or replace function public.claim_due_assistant_turns(p_limit integer default 1)
returns setof public.assistant_turns
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_candidate record;
  v_row       public.assistant_turns;
  v_claimed   integer := 0;
  v_max       constant integer := least(greatest(coalesce(p_limit, 1), 1), 10);
begin
  if not private.is_service_role() then
    raise exception 'Only the server runs the assistant' using errcode = 'insufficient_privilege';
  end if;
  for v_candidate in
    select t.id, t.conversation_id
      from public.assistant_turns t
     where t.status = 'waiting' and t.due_at <= now() - interval '10 seconds'
       and not exists (select 1 from public.assistant_turns r where r.conversation_id = t.conversation_id and r.status = 'running')
     order by t.due_at
     limit 50
  loop
    continue when not private.try_lock_assistant_chat(v_candidate.conversation_id);
    for v_row in select * from public.claim_assistant_turn(v_candidate.id) loop
      v_claimed := v_claimed + 1;
      return next v_row;
    end loop;
    exit when v_claimed >= v_max;
  end loop;
end;
$$;

comment on function public.claim_due_assistant_turns(integer) is
  'For the minute job: takes up to p_limit (1 to 10) waiting turns the webhook left, skipping the ones that must not run. Service role.';

-- What happened. Only the current attempt (p_attempt) decides how the turn ends;
-- an older attempt that still finishes (its lock ran out while it worked) only
-- adds what it spent and sent. p_retry_in_seconds: nothing was sent and it is
-- worth trying again (Anthropic busy); after 3 attempts it fails. One AI reply is
-- counted when it sent something.
create or replace function public.finish_assistant_turn(
  p_turn_id             uuid,
  p_status              text,
  p_replies             integer default 0,
  p_tool_calls          integer default 0,
  p_model               text default null,
  p_input_tokens        integer default 0,
  p_output_tokens       integer default 0,
  p_cache_write_tokens  integer default 0,
  p_cache_read_tokens   integer default 0,
  p_cost_usd            numeric default 0,
  p_note                text default null,
  p_retry_in_seconds    integer default null,
  p_handover_summary    text default null,
  p_attempt             integer default null,
  p_seen_until          timestamptz default null
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_conversation uuid;
  v_turn         public.assistant_turns;
  v_status       text := p_status;
  v_current      boolean;
  v_replies      integer := greatest(coalesce(p_replies, 0), 0);
  v_cost         numeric := greatest(coalesce(p_cost_usd, 0), 0);
begin
  if not private.is_service_role() then
    raise exception 'Only the server runs the assistant' using errcode = 'insufficient_privilege';
  end if;
  if p_status not in ('answered', 'handed_over', 'skipped', 'failed') then
    raise exception 'unknown outcome: %', p_status using errcode = 'invalid_parameter_value';
  end if;

  select t.conversation_id into v_conversation from public.assistant_turns t where t.id = p_turn_id;
  if not found then
    return null;
  end if;
  perform private.lock_assistant_chat(v_conversation);
  select * into v_turn from public.assistant_turns t where t.id = p_turn_id for update;
  v_current := v_turn.status = 'running' and (p_attempt is null or v_turn.attempts = p_attempt);

  if not v_current then
    v_status := 'superseded';
  elsif p_retry_in_seconds is not null and v_replies = 0 and v_turn.attempts < 3
        and not exists (select 1 from public.assistant_turns w where w.conversation_id = v_turn.conversation_id and w.status = 'waiting') then
    v_status := 'waiting';
  end if;

  update public.assistant_turns t
     set status             = case when v_current then v_status else t.status end,
         due_at             = case when v_status = 'waiting' then now() + make_interval(secs => least(greatest(p_retry_in_seconds, 5), 600)) else t.due_at end,
         locked_until       = case when v_current then null else t.locked_until end,
         finished_at        = case when not v_current then t.finished_at when v_status = 'waiting' then null else now() end,
         seen_until         = case when v_current and v_status in ('answered', 'handed_over', 'skipped') then coalesce(p_seen_until, t.seen_until) else t.seen_until end,
         model              = coalesce(p_model, t.model),
         replies            = t.replies + v_replies,
         tool_calls         = t.tool_calls + greatest(coalesce(p_tool_calls, 0), 0),
         input_tokens       = t.input_tokens + greatest(coalesce(p_input_tokens, 0), 0),
         output_tokens      = t.output_tokens + greatest(coalesce(p_output_tokens, 0), 0),
         cache_write_tokens = t.cache_write_tokens + greatest(coalesce(p_cache_write_tokens, 0), 0),
         cache_read_tokens  = t.cache_read_tokens + greatest(coalesce(p_cache_read_tokens, 0), 0),
         cost_usd           = t.cost_usd + v_cost,
         note               = case when v_current then left(coalesce(nullif(btrim(p_note), ''), t.note), 1000) else t.note end
   where t.id = v_turn.id;

  -- One AI reply per turn, however many attempts and messages it took.
  if v_replies > 0 or v_cost > 0 then
    insert into public.plan_usage as u (business_id, month, ai_replies, ai_cost_usd)
    values (v_turn.business_id, private.business_month(v_turn.business_id, now()), case when v_replies > 0 and v_turn.replies = 0 then 1 else 0 end, v_cost)
    on conflict (business_id, month)
    do update set ai_replies  = u.ai_replies + excluded.ai_replies,
                  ai_cost_usd = u.ai_cost_usd + excluded.ai_cost_usd;
  end if;

  if v_replies > 0 then
    update public.conversations c set assistant_last_reply_at = now() where c.id = v_turn.conversation_id;
  end if;

  -- Handed over, or failed for good with a summary for the team: a person takes over.
  if v_current and (v_status = 'handed_over' or (v_status = 'failed' and nullif(btrim(p_handover_summary), '') is not null)) then
    update public.conversations c set assistant_handover_at = now() where c.id = v_turn.conversation_id and c.assistant_handover_at is null;
    insert into public.conversation_notes (business_id, conversation_id, author_label, body)
    values (v_turn.business_id, v_turn.conversation_id, 'Assistant',
            left(coalesce(nullif(btrim(p_handover_summary), ''), 'I handed this chat over to you.'), 2000));
  end if;

  return v_status;
end;
$$;

comment on function public.finish_assistant_turn(uuid, text, integer, integer, text, integer, integer, integer, integer, numeric, text, integer, text, integer, timestamptz) is
  'Records how a turn ended (or that it waits for another attempt; "superseded" for an older attempt), its tokens and cost, the AI reply used, what it saw, and a hand-over. Service role.';


-- =============================================================================
-- 6. Appointments of the customer who writes
-- =============================================================================

-- Books one service for the customer who writes, by its catalog item (two items
-- may share a name), with the rules of the WhatsApp booking lists
-- (book_whatsapp_slot): booking on, the assistant allowed to book, one upcoming
-- booking per customer, the horizon, a free time for the item's length. A
-- service known only by name (business_settings.service_names) has no item.
create or replace function public.assistant_book_slot(
  p_contact_id       uuid,
  p_slot_start       timestamptz,
  p_catalog_item_id  uuid default null,
  p_service_name     text default null
)
returns table (appointment_id uuid, status public.appointment_status, start_time timestamptz, end_time timestamptz)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_settings  public.business_settings;
  v_item      public.catalog_items;
  v_name      text := nullif(btrim(p_service_name), '');
  v_day       date;
  v_slot      record;
  v_row       public.appointments;
begin
  if not private.is_service_role() then
    raise exception 'Only the server runs the assistant' using errcode = 'insufficient_privilege';
  end if;
  select s.* into v_settings
    from public.contacts ct
    join public.business_settings s on s.business_id = ct.business_id
   where ct.id = p_contact_id;
  if not found then
    raise exception 'contact % does not exist', p_contact_id using errcode = 'foreign_key_violation';
  end if;
  if not (v_settings.booking_enabled and v_settings.assistant_can_book) then
    raise exception 'Booking on WhatsApp is turned off' using errcode = 'check_violation';
  end if;

  if p_catalog_item_id is not null then
    select ci.* into v_item
      from public.catalog_items ci
     where ci.id = p_catalog_item_id and ci.business_id = v_settings.business_id
       and ci.item_type = 'service' and ci.is_active and ci.archived_at is null and ci.bookable_on_whatsapp;
    if not found then
      raise exception 'That service cannot be booked on WhatsApp' using errcode = 'no_data_found';
    end if;
    v_name := v_item.name;
  end if;

  if exists (
    select 1 from public.appointments a
     where a.contact_id = p_contact_id
       and a.status in ('pending', 'confirmed', 'checked_in', 'in_progress')
       and (a.status in ('checked_in', 'in_progress') or a.start_time > now())
  ) then
    raise exception 'The customer already has an upcoming appointment' using errcode = 'unique_violation';
  end if;

  v_day := (p_slot_start at time zone v_settings.timezone)::date;
  if v_day > (now() at time zone v_settings.timezone)::date + v_settings.booking_horizon_days then
    raise exception 'That day is too far ahead' using errcode = 'exclusion_violation';
  end if;
  select * into v_slot
    from public.available_slots(v_day, 1, null, v_settings.business_id, v_item.duration_mins) s
   where s.slot_start = p_slot_start;
  if not found then
    raise exception 'That time is no longer available' using errcode = 'exclusion_violation';
  end if;

  insert into public.appointments (
    business_id, contact_id, catalog_item_id, service_name, quoted_price, deposit_amount,
    start_time, end_time, status, source, acquisition_source
  )
  values (
    v_settings.business_id, p_contact_id, v_item.id, v_name, v_item.price_amount, v_item.deposit_amount,
    v_slot.slot_start, v_slot.slot_end,
    case when v_settings.booking_auto_confirm then 'confirmed'::public.appointment_status else 'pending' end,
    'whatsapp', 'whatsapp'
  )
  returning * into v_row;

  return query select v_row.id, v_row.status, v_row.start_time, v_row.end_time;
end;
$$;

comment on function public.assistant_book_slot(uuid, timestamptz, uuid, text) is
  'The assistant books a service (by catalog item, or by name for one outside the catalog) for the customer who writes. Service role.';

-- Moves one of the customer's own upcoming bookings to a free time (the same
-- length). Without automatic confirmation it becomes a request again.
create or replace function public.assistant_move_appointment(p_contact_id uuid, p_appointment_id uuid, p_slot_start timestamptz)
returns table (appointment_id uuid, status public.appointment_status, start_time timestamptz, end_time timestamptz)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_settings  public.business_settings;
  v_appt      public.appointments;
  v_minutes   integer;
  v_day       date;
begin
  if not private.is_service_role() then
    raise exception 'Only the server runs the assistant' using errcode = 'insufficient_privilege';
  end if;
  select s.* into v_settings
    from public.contacts ct
    join public.business_settings s on s.business_id = ct.business_id
   where ct.id = p_contact_id;
  if not found then
    raise exception 'contact % does not exist', p_contact_id using errcode = 'foreign_key_violation';
  end if;
  if not (v_settings.booking_enabled and v_settings.assistant_can_book) then
    raise exception 'Booking on WhatsApp is turned off' using errcode = 'check_violation';
  end if;

  select * into v_appt from public.appointments a
   where a.id = p_appointment_id and a.contact_id = p_contact_id
     for update;
  if not found or v_appt.status not in ('pending', 'confirmed') or v_appt.start_time <= now() then
    raise exception 'That booking cannot be moved here' using errcode = 'no_data_found';
  end if;
  if p_slot_start = v_appt.start_time then
    return query select v_appt.id, v_appt.status, v_appt.start_time, v_appt.end_time; -- already there
    return;
  end if;

  v_minutes := greatest(round(extract(epoch from (v_appt.end_time - v_appt.start_time)) / 60)::integer, 5);
  if v_minutes > 480 then
    raise exception 'A booking longer than 8 hours is moved by the team' using errcode = 'no_data_found';
  end if;
  v_day := (p_slot_start at time zone v_settings.timezone)::date;
  if v_day > (now() at time zone v_settings.timezone)::date + v_settings.booking_horizon_days then
    raise exception 'That day is too far ahead' using errcode = 'exclusion_violation';
  end if;
  if not exists (
    select 1 from public.available_slots(v_day, 1, v_appt.id, v_appt.business_id, v_minutes) s
     where s.slot_start = p_slot_start
  ) then
    raise exception 'That time is no longer available' using errcode = 'exclusion_violation';
  end if;

  -- The lifecycle trigger sends the reminder again for the new time.
  update public.appointments a
     set start_time = p_slot_start,
         end_time   = p_slot_start + make_interval(mins => v_minutes),
         status     = case when v_settings.booking_auto_confirm then a.status else 'pending'::public.appointment_status end
   where a.id = v_appt.id
  returning * into v_appt;

  return query select v_appt.id, v_appt.status, v_appt.start_time, v_appt.end_time;
end;
$$;

comment on function public.assistant_move_appointment(uuid, uuid, timestamptz) is
  'The assistant moves an upcoming booking of the customer who writes to a free time. Service role.';

create or replace function public.assistant_cancel_appointment(p_contact_id uuid, p_appointment_id uuid)
returns table (appointment_id uuid, start_time timestamptz, service_name text)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_appt public.appointments;
begin
  if not private.is_service_role() then
    raise exception 'Only the server runs the assistant' using errcode = 'insufficient_privilege';
  end if;
  if not exists (
    select 1 from public.contacts ct join public.business_settings s on s.business_id = ct.business_id
     where ct.id = p_contact_id and s.booking_enabled and s.assistant_can_book
  ) then
    raise exception 'Booking on WhatsApp is turned off' using errcode = 'check_violation';
  end if;

  update public.appointments a
     set status = 'cancelled'
   where a.id = p_appointment_id and a.contact_id = p_contact_id
     and a.status in ('pending', 'confirmed') and a.start_time > now()
  returning * into v_appt;
  if not found then
    raise exception 'That booking cannot be cancelled here' using errcode = 'no_data_found';
  end if;

  return query select v_appt.id, v_appt.start_time, v_appt.service_name;
end;
$$;

comment on function public.assistant_cancel_appointment(uuid, uuid) is
  'The assistant cancels an upcoming booking of the customer who writes. Service role.';


-- =============================================================================
-- 7. Jobs, row level security, privileges
-- =============================================================================

-- Every minute, only when a turn was left behind (the webhook's follow-up usually answers within seconds).
select cron.schedule('hub-assistant-turns', '* * * * *', $job$
  select private.invoke_app('/api/jobs/assistant')
   where exists (select 1 from public.assistant_turns t
                  where (t.status = 'waiting' and t.due_at <= now() - interval '10 seconds'
                         and not exists (select 1 from public.assistant_turns r where r.conversation_id = t.conversation_id and r.status = 'running'))
                     or (t.status = 'running' and t.locked_until < now()))
$job$);
-- Turns are kept 90 days (the month's totals stay in plan_usage).
select cron.schedule('hub-assistant-cleanup', '23 3 * * *', $job$
  delete from public.assistant_turns where created_at < now() - interval '90 days' and status not in ('waiting', 'running')
$job$);

alter table public.assistant_turns enable row level security;
create policy "Members read the assistant's turns"
  on public.assistant_turns for select to authenticated
  using (business_id = any ((select private.business_ids())::uuid[]));
revoke all on table public.assistant_turns from public, anon, authenticated;
-- The outcome, not the model, tokens or cost (the platform's business).
grant select (id, business_id, conversation_id, status, note, replies, due_at, created_at, finished_at) on table public.assistant_turns to authenticated;
grant all on table public.assistant_turns to service_role;

revoke all on function
  private.ai_ready(), private.ai_replies_used(uuid, date), private.assistant_hourly_cap(),
  private.lock_assistant_chat(uuid), private.try_lock_assistant_chat(uuid), private.assistant_blocked(uuid, uuid, uuid)
from public;

revoke all on function
  public.set_ai_secret(text), public.get_ai_credentials(), public.ai_usage_by_client(date),
  public.queue_assistant_turn(uuid, uuid, uuid, integer), public.claim_assistant_turn(uuid),
  public.release_stalled_assistant_turns(), public.claim_due_assistant_turns(integer),
  public.finish_assistant_turn(uuid, text, integer, integer, text, integer, integer, integer, integer, numeric, text, integer, text, integer, timestamptz),
  public.assistant_book_slot(uuid, timestamptz, uuid, text),
  public.assistant_move_appointment(uuid, uuid, timestamptz), public.assistant_cancel_appointment(uuid, uuid)
from public, anon, authenticated, service_role;

grant execute on function public.set_ai_secret(text), public.ai_usage_by_client(date) to authenticated, service_role;
grant execute on function
  public.get_ai_credentials(),
  public.queue_assistant_turn(uuid, uuid, uuid, integer), public.claim_assistant_turn(uuid),
  public.release_stalled_assistant_turns(), public.claim_due_assistant_turns(integer),
  public.finish_assistant_turn(uuid, text, integer, integer, text, integer, integer, integer, integer, numeric, text, integer, text, integer, timestamptz),
  public.assistant_book_slot(uuid, timestamptz, uuid, text),
  public.assistant_move_appointment(uuid, uuid, timestamptz), public.assistant_cancel_appointment(uuid, uuid)
to service_role;
