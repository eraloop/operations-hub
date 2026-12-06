-- =============================================================================
-- Scheduled-jobs worker (PROJECT_SPEC.md, Step 3)
-- =============================================================================
-- Database side of the process-scheduled-jobs Edge Function, which pg_cron
-- calls every minute (see the first migration):
--
--   * Claims use FOR UPDATE SKIP LOCKED, so overlapping runs never take the
--     same campaign, recipient or social post.
--   * Every automated WhatsApp message is reserved in public.messages (status
--     pending, unique dedupe_key) before it is sent to Meta: a contact gets at
--     most one greeting per year, one reminder per appointment time and one
--     review request per appointment, however often the worker runs.
--   * Work abandoned by a crashed run is picked up again after a lease
--     (10 minutes for campaign recipients and social posts, 5 minutes for
--     message reservations).
--
-- One worker serves every business: they take turns, and trouble with one's data
-- stays its own. Suspended businesses send nothing; what they had planned waits
-- until they are active again.
--
-- Every function is for the service role only.
-- =============================================================================


-- =============================================================================
-- 1. Campaigns
-- =============================================================================

-- Due campaigns, each business's first before anyone's second.
create or replace function public.due_campaigns(p_limit integer default 50)
returns setof uuid
language sql
stable
set search_path = ''
as $$
  select d.id
    from (
      select c.id, c.scheduled_for, row_number() over (partition by c.business_id order by c.scheduled_for, c.id) as turn
        from public.campaigns c
        join public.businesses b on b.id = c.business_id
       where c.status = 'scheduled'
         and c.scheduled_for <= now()
         and b.status = 'active'
    ) d
   order by d.turn, d.scheduled_for, d.id
   limit p_limit;
$$;

comment on function public.due_campaigns(integer) is
  'Worker: scheduled campaigns whose time has come. Service role only.';

-- Moves a due campaign from 'scheduled' to 'sending' and snapshots its audience
-- into campaign_recipients: contacts with marketing_opt_in that carry at least
-- one target tag (no target tags = every opted-in contact). One whose template
-- cannot be used is marked 'failed' instead. One campaign per call, so that
-- trouble with one business's does not stop the others. No row when it is not
-- due any more, or another run has it.
create or replace function public.start_campaign(p_campaign_id uuid)
returns table (started boolean, recipients integer, error text)
language plpgsql
set search_path = ''
set statement_timeout = '25s' -- PostgREST applies it to the call
as $$
#variable_conflict use_column
declare
  v_campaign  record;
  v_template  record;
  v_count     integer;
  v_error     text;
begin
  select c.id, c.business_id, c.template_id, c.target_tags into v_campaign
    from public.campaigns c
    join public.businesses b on b.id = c.business_id
   where c.id = p_campaign_id
     and c.status = 'scheduled'
     and c.scheduled_for <= now()
     and b.status = 'active'
     for update of c skip locked;
  if not found then
    return;
  end if;

  select t.name, t.status, t.category into v_template
    from public.whatsapp_templates t
   where t.id = v_campaign.template_id;

  v_error := case
    when v_template.status <> 'approved' then
      format('Template "%s" is not approved (status: %s)', v_template.name, v_template.status)
    when v_template.category = 'authentication' then
      format('Template "%s" is an authentication template; campaigns need a marketing or utility template', v_template.name)
  end;

  if v_error is not null then
    update public.campaigns c set status = 'failed', last_error = v_error where c.id = v_campaign.id;
    return query select false, 0, v_error;
    return;
  end if;

  insert into public.campaign_recipients (campaign_id, contact_id)
  select v_campaign.id, ct.id
    from public.contacts ct
   where ct.business_id = v_campaign.business_id
     and ct.marketing_opt_in
     and (cardinality(v_campaign.target_tags) = 0 or ct.tags && v_campaign.target_tags)
  on conflict on constraint campaign_recipients_campaign_contact_key do nothing;
  get diagnostics v_count = row_count;

  update public.campaigns c
     set status = 'sending', started_at = now(), last_error = null
   where c.id = v_campaign.id;

  return query select true, v_count, null::text;
end;
$$;

comment on function public.start_campaign(uuid) is
  'Worker: start a due campaign (status sending) and snapshot its opted-in audience. Service role only.';

-- Campaigns to send to, each business's first before anyone's second.
create or replace function public.sending_campaigns(p_limit integer default 500)
returns setof public.campaigns
language sql
stable
set search_path = ''
as $$
  select c.*
    from (
      select k.id, row_number() over (partition by k.business_id order by k.started_at, k.id) as turn
        from public.campaigns k
        join public.businesses b on b.id = k.business_id
       where k.status = 'sending'
         and b.status = 'active'
    ) d
    join public.campaigns c on c.id = d.id
   order by d.turn, c.started_at, c.id
   limit p_limit;
$$;

comment on function public.sending_campaigns(integer) is
  'Worker: campaigns that are sending. Service role only.';

-- Hands out the next batch of recipients of a sending campaign. Consent is
-- re-checked here, at send time: contacts who opted out (or were deleted)
-- since scheduling are skipped. message_id is set when an earlier attempt
-- already reserved a message that never reached Meta; the worker reuses it.
create or replace function public.claim_campaign_recipients(p_campaign_id uuid, p_limit integer default 25)
returns table (recipient_id uuid, contact_id uuid, message_id uuid, attempts integer, contact jsonb)
language plpgsql
set search_path = ''
as $$
#variable_conflict use_column
begin
  -- Cancelled or suspended since the run listed it: nothing more goes out.
  if not exists (
    select 1
      from public.campaigns c
      join public.businesses b on b.id = c.business_id
     where c.id = p_campaign_id
       and c.status = 'sending'
       and b.status = 'active'
  ) then
    return;
  end if;

  -- A run that crashed mid-batch leaves rows in 'sending': back to the queue after 10 minutes.
  update public.campaign_recipients r
     set status = 'pending'
   where r.campaign_id = p_campaign_id
     and r.status = 'sending'
     and r.updated_at < now() - interval '10 minutes';

  update public.campaign_recipients r
     set status = 'skipped', error_message = 'Contact was deleted before sending'
   where r.campaign_id = p_campaign_id
     and r.status = 'pending'
     and r.contact_id is null;

  return query
  with picked as (
    select r.id
      from public.campaign_recipients r
     where r.campaign_id = p_campaign_id
       and r.status = 'pending'
     order by r.created_at, r.id
     limit p_limit
     for update skip locked
  ),
  claimed as (
    update public.campaign_recipients r
       set status        = case when ct.marketing_opt_in then 'sending'::public.recipient_status else 'skipped' end,
           attempts      = r.attempts + case when ct.marketing_opt_in then 1 else 0 end,
           error_message = case when ct.marketing_opt_in then r.error_message else 'Contact opted out before sending' end
      from picked p, public.contacts ct
     where r.id = p.id
       and ct.id = r.contact_id
    returning r.id, r.contact_id, r.message_id, r.attempts, r.status
  )
  select c.id, c.contact_id, c.message_id, c.attempts::integer, to_jsonb(ct)
    from claimed c
    join public.contacts ct on ct.id = c.contact_id
   where c.status = 'sending';
end;
$$;

comment on function public.claim_campaign_recipients(uuid, integer) is
  'Worker: claim the next recipients of a sending campaign (SKIP LOCKED), skipping opted-out or deleted contacts. Service role only.';

-- Returns recipients to the queue after a retryable failure or an unfinished
-- batch. Recipients that were claimed but never attempted get the attempt back.
create or replace function public.release_campaign_recipients(p_recipient_ids uuid[], p_attempted boolean default true)
returns void
language sql
set search_path = ''
as $$
  update public.campaign_recipients r
     set status   = 'pending',
         attempts = case when p_attempted then r.attempts else greatest(r.attempts - 1, 0) end
   where r.id = any (p_recipient_ids)
     and r.status = 'sending';
$$;

comment on function public.release_campaign_recipients(uuid[], boolean) is
  'Worker: put claimed campaign recipients back in the queue. Service role only.';

-- Completes sending campaigns that have nothing left to send.
create or replace function public.finish_campaigns()
returns setof uuid
language sql
set search_path = ''
as $$
  update public.campaigns c
     set status = 'completed', completed_at = now()
   where c.status = 'sending'
     and not exists (
       select 1 from public.campaign_recipients r
        where r.campaign_id = c.id and r.status in ('pending', 'sending')
     )
  returning c.id;
$$;

comment on function public.finish_campaigns() is
  'Worker: mark sending campaigns with no pending recipients as completed. Service role only.';


-- =============================================================================
-- 2. Message reservations
-- =============================================================================

-- Reserves an automated outbound message (status pending) in the contact's
-- conversation before it is sent. Returns the message id, or null when the
-- dedupe key is already taken by a message that was sent, failed, or is being
-- sent by another run, or when the contact or its business is gone (deleted,
-- suspended). A reservation that never reached Meta and has been idle for 5
-- minutes (its run crashed or hit a retryable error) is handed out again.
create or replace function public.queue_whatsapp_message(
  p_contact_id             uuid,
  p_content                text,
  p_payload                jsonb,
  p_dedupe_key             text,
  p_type                   public.message_type default 'template',
  p_template_id            uuid default null,
  p_campaign_id            uuid default null,
  p_campaign_recipient_id  uuid default null,
  p_automation_routine_id  uuid default null,
  p_appointment_id         uuid default null
)
returns uuid
language plpgsql
set search_path = ''
as $$
declare
  v_business_id      uuid;
  v_conversation_id  uuid;
  v_message_id       uuid;
begin
  select ct.business_id into v_business_id
    from public.contacts ct
    join public.businesses b on b.id = ct.business_id
   where ct.id = p_contact_id
     and b.status = 'active';
  if not found then
    return null;
  end if;

  insert into public.conversations (business_id, contact_id) values (v_business_id, p_contact_id)
  on conflict on constraint conversations_contact_id_key do nothing
  returning id into v_conversation_id;
  if v_conversation_id is null then
    select c.id into v_conversation_id from public.conversations c where c.contact_id = p_contact_id;
  end if;

  insert into public.messages (
    business_id, conversation_id, direction, type, content, payload, status, dedupe_key,
    template_id, campaign_id, automation_routine_id, appointment_id
  )
  values (
    v_business_id, v_conversation_id, 'outbound', p_type, p_content, coalesce(p_payload, '{}'::jsonb), 'pending', p_dedupe_key,
    p_template_id, p_campaign_id, p_automation_routine_id, p_appointment_id
  )
  on conflict on constraint messages_dedupe_key_key do nothing
  returning id into v_message_id;

  if v_message_id is null then
    update public.messages m
       set content = p_content,
           payload = coalesce(p_payload, '{}'::jsonb)
     where m.business_id = v_business_id
       and m.dedupe_key = p_dedupe_key
       and m.status = 'pending'
       and m.wamid is null
       and m.updated_at < now() - interval '5 minutes'
    returning m.id into v_message_id;
  end if;

  if v_message_id is not null and p_campaign_recipient_id is not null then
    update public.campaign_recipients r set message_id = v_message_id where r.id = p_campaign_recipient_id;
  end if;

  return v_message_id;
end;
$$;

comment on function public.queue_whatsapp_message(uuid, text, jsonb, text, public.message_type, uuid, uuid, uuid, uuid, uuid) is
  'Worker: reserve an automated outbound message under a dedupe key before sending it. Service role only.';

-- True while a dedupe key blocks a new send: anything except a reservation
-- abandoned for 5 minutes.
create or replace function private.dedupe_key_taken(p_business_id uuid, p_dedupe_key text)
returns boolean
language sql
stable
set search_path = ''
as $$
  select exists (
    select 1 from public.messages m
     where m.business_id = p_business_id
       and m.dedupe_key = p_dedupe_key
       and not (m.status = 'pending' and m.wamid is null and m.updated_at < now() - interval '5 minutes')
  );
$$;


-- =============================================================================
-- 3. Automation routines
-- =============================================================================

-- Same month and day; 29 February is celebrated on 28 February in non-leap years.
create or replace function private.is_anniversary(p_date date, p_today date)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select (extract(month from p_date) = extract(month from p_today)
          and extract(day from p_date) = extract(day from p_today))
      or (extract(month from p_date) = 2 and extract(day from p_date) = 29
          and extract(month from p_today) = 2 and extract(day from p_today) = 28
          and extract(day from make_date(extract(year from p_today)::integer, 3, 1) - 1) = 28);
$$;

-- "Friday 4 December", or "vendredi 4 décembre" for a business that writes to
-- its customers in French (the same as longDay in lib/appointments/calendar.ts).
-- Month and day names come from arrays: lc_time differs between databases.
create or replace function private.customer_day(p_local timestamp, p_language text)
returns text
language sql
stable
set search_path = ''
as $$
  select case p_language
    when 'fr' then
      (array['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'])[extract(dow from p_local)::integer + 1]
      || ' ' || case when extract(day from p_local) = 1 then '1er' else extract(day from p_local)::integer::text end
      || ' ' || (array['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre',
                       'novembre', 'décembre'])[extract(month from p_local)::integer]
    else to_char(p_local, 'FMDay FMDD FMMonth')
  end;
$$;

-- Values a routine template can map: every contacts column, plus business and
-- appointment fields (dates in the business time zone, and in the language of
-- the template they go into, else the business's).
create or replace function private.routine_context(
  p_contact      public.contacts,
  p_appointment  public.appointments,
  p_settings     public.business_settings,
  p_language     text default null
)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select to_jsonb(p_contact) || jsonb_build_object(
    'business_name',     p_settings.business_name,
    'service_name',      p_appointment.service_name,
    'appointment_start', p_appointment.start_time,
    'appointment_date',  private.customer_day(p_appointment.start_time at time zone p_settings.timezone,
                                              coalesce(p_language, p_settings.customer_language)),
    'appointment_time',  to_char(p_appointment.start_time at time zone p_settings.timezone, 'HH24:MI')
  );
$$;

-- True from a daily routine's send_time (business time zone) until it has run that day.
create or replace function private.daily_routine_is_due(p_routine public.automation_routines, p_timezone text)
returns boolean
language sql
stable
set search_path = ''
as $$
  select (now() at time zone p_timezone)::time >= p_routine.send_time
     and (p_routine.last_run_at is null
          or (p_routine.last_run_at at time zone p_timezone)::date < (now() at time zone p_timezone)::date);
$$;

-- Who a routine should message right now, with the dedupe key that makes the
-- send idempotent and the values its template can use:
--   birthday / special_date  once a day from send_time (business time zone),
--                            opted-in contacts whose date is today
--   appointment_reminder     pending/confirmed appointments starting within
--                            offset_hours that were booked before the reminder
--                            was due (the key includes the start time, so a
--                            rescheduled appointment is reminded again)
--   review_request           appointments completed offset_hours ago, at most
--                            2 days late (so enabling the routine does not
--                            message every past customer), with no review yet
--                            and not already asked about by hand (a message
--                            with dedupe key review:manual:… that did not fail)
-- Marketing templates always require marketing_opt_in.
create or replace function public.routine_targets(p_routine_id uuid, p_limit integer default 50)
returns table (contact_id uuid, appointment_id uuid, dedupe_key text, context jsonb)
language plpgsql
stable
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_routine    public.automation_routines;
  v_settings   public.business_settings;
  v_marketing  boolean;
  v_local_now  timestamp;
  v_today      date;
  v_offset     interval;
  v_language   text;
begin
  select r.* into v_routine
    from public.automation_routines r
    join public.businesses b on b.id = r.business_id
   where r.id = p_routine_id
     and r.is_active
     and b.status = 'active';
  if not found then
    return;
  end if;
  select * into v_settings from public.business_settings s where s.business_id = v_routine.business_id;
  select t.category = 'marketing', left(t.language, 2) into v_marketing, v_language
    from public.whatsapp_templates t where t.id = v_routine.template_id;
  v_marketing := coalesce(v_marketing, true);
  v_local_now := now() at time zone v_settings.timezone;
  v_today := v_local_now::date;
  v_offset := make_interval(hours => coalesce(v_routine.offset_hours, 0));

  if v_routine.type in ('birthday', 'special_date') then
    if not private.daily_routine_is_due(v_routine, v_settings.timezone) then
      return;
    end if;

    return query
    select ct.id, null::uuid, k.key, private.routine_context(ct, null, v_settings, v_language)
      from public.contacts ct
     cross join lateral (
       select case when v_routine.type = 'birthday' then ct.birth_date else ct.special_date end as day
     ) d
     cross join lateral (
       select format('%s:%s:%s:%s', v_routine.type, v_routine.id, ct.id, extract(year from v_today)::integer) as key
     ) k
     where ct.business_id = v_routine.business_id
       and ct.marketing_opt_in
       and d.day is not null
       and private.is_anniversary(d.day, v_today)
       and not private.dedupe_key_taken(v_routine.business_id, k.key)
     order by ct.id
     limit p_limit;

  elsif v_routine.type = 'appointment_reminder' then
    return query
    select a.contact_id, a.id, k.key, private.routine_context(ct, a, v_settings, v_language)
      from public.appointments a
      join public.contacts ct on ct.id = a.contact_id
     cross join lateral (
       select format('reminder:%s:%s:%s', v_routine.id, a.id, extract(epoch from a.start_time)::bigint) as key
     ) k
     where a.business_id = v_routine.business_id
       and a.status in ('pending', 'confirmed')
       and a.start_time > now()
       and a.start_time <= now() + v_offset
       and a.created_at <= a.start_time - v_offset
       and (not v_marketing or ct.marketing_opt_in)
       and not private.dedupe_key_taken(v_routine.business_id, k.key)
     order by a.start_time
     limit p_limit;

  elsif v_routine.type = 'review_request' then
    return query
    select a.contact_id, a.id, k.key, private.routine_context(ct, a, v_settings, v_language)
      from public.appointments a
      join public.contacts ct on ct.id = a.contact_id
     cross join lateral (select format('review:%s:%s', v_routine.id, a.id) as key) k
     where a.business_id = v_routine.business_id
       and a.status = 'completed'
       and a.completed_at <= now() - v_offset
       and a.completed_at > now() - v_offset - interval '2 days'
       and not exists (select 1 from public.reviews rv where rv.appointment_id = a.id)
       and not exists (
         select 1 from public.messages m
          where m.appointment_id = a.id
            and m.dedupe_key like 'review:manual:%'
            and m.status <> 'failed'
       )
       and (not v_marketing or ct.marketing_opt_in)
       and not private.dedupe_key_taken(v_routine.business_id, k.key)
     order by a.completed_at
     limit p_limit;
  end if;
end;
$$;

comment on function public.routine_targets(uuid, integer) is
  'Worker: contacts an automation routine should message now, with dedupe keys and template values. Service role only.';

-- Routines with something to do now, each business's first before anyone's
-- second: daily ones once they are due, the others while someone is (or a
-- reservation has waited for a day, see complete_routine_run). One whose data
-- cannot be read is left out; the others go on.
create or replace function public.due_routines(p_limit integer default 500)
returns setof public.automation_routines
language plpgsql
stable
set search_path = ''
set statement_timeout = '25s' -- PostgREST applies it to the call
as $$
declare
  v_row      record;
  v_routine  public.automation_routines;
  v_due      boolean;
  v_count    integer := 0;
begin
  for v_row in
    select r as routine, s.timezone
      from public.automation_routines r
      join public.businesses b on b.id = r.business_id
      join public.business_settings s on s.business_id = r.business_id
     where r.is_active
       and b.status = 'active'
     order by row_number() over (partition by r.business_id order by r.type, r.id), r.id
  loop
    v_routine := v_row.routine;
    begin
      if v_routine.type in ('birthday', 'special_date') then
        v_due := private.daily_routine_is_due(v_routine, v_row.timezone);
      else
        v_due := exists (select 1 from public.routine_targets(v_routine.id, 1))
          or exists (
            select 1 from public.messages m
             where m.automation_routine_id = v_routine.id
               and m.status = 'pending'
               and m.wamid is null
               and m.created_at < now() - interval '24 hours'
          );
      end if;
    exception when others then
      raise warning 'routine % could not be checked: %', v_routine.id, sqlerrm;
      v_due := false;
    end;
    if v_due then
      return next v_routine;
      v_count := v_count + 1;
      exit when v_count >= p_limit;
    end if;
  end loop;
end;
$$;

comment on function public.due_routines(integer) is
  'Worker: active automation routines with something to do now. Service role only.';

-- Records that a routine has caught up. Reservations still waiting for a retry
-- keep a daily routine due; ones stuck for 24 hours are given up as failed.
-- Returns false while reservations are outstanding, and for a daily routine
-- whose time has not come yet (it has not run today).
create or replace function public.complete_routine_run(p_routine_id uuid)
returns boolean
language plpgsql
set search_path = ''
as $$
begin
  update public.messages m
     set status = 'failed', error_message = 'Not sent within 24 hours; gave up'
   where m.automation_routine_id = p_routine_id
     and m.status = 'pending'
     and m.wamid is null
     and m.created_at < now() - interval '24 hours';

  update public.automation_routines r
     set last_run_at = now()
    from public.business_settings s
   where r.id = p_routine_id
     and s.business_id = r.business_id
     and (r.type not in ('birthday', 'special_date') or private.daily_routine_is_due(r, s.timezone))
     and not exists (
       select 1 from public.messages m
        where m.automation_routine_id = p_routine_id and m.status = 'pending' and m.wamid is null
     );
  return found;
end;
$$;

comment on function public.complete_routine_run(uuid) is
  'Worker: set last_run_at once a due routine has no outstanding reservations. Service role only.';


-- =============================================================================
-- 4. Social posts
-- =============================================================================

-- Scheduled posts whose time has come (retries back off 2, 4, 8 … 64 minutes
-- per attempt), and posts whose Instagram container is still processing (polled
-- at most every 30 seconds).
create or replace function private.social_post_is_due(p_post public.social_posts)
returns boolean
language sql
stable
set search_path = ''
as $$
  select (p_post.status = 'scheduled'
          and p_post.scheduled_for <= now()
          and (p_post.last_attempt_at is null
               or p_post.last_attempt_at < now() - make_interval(mins => (2 ^ least(p_post.attempts, 6))::integer)))
      or (p_post.status = 'publishing'
          and p_post.ig_container_id is not null
          and p_post.ig_media_id is null
          and p_post.last_attempt_at < now() - interval '30 seconds');
$$;

-- Claims posts that are due. A post left 'publishing' without a container for
-- 10 minutes was interrupted mid-publish: it is failed rather than retried,
-- because Meta may already have published it.
create or replace function public.claim_social_posts(p_limit integer default 5)
returns setof public.social_posts
language plpgsql
set search_path = ''
as $$
begin
  update public.social_posts p
     set status = 'failed',
         error_log = concat_ws(E'\n', p.error_log,
           'Publishing was interrupted. Check Facebook and Instagram before retrying.')
   where p.status = 'publishing'
     and p.ig_container_id is null
     and p.last_attempt_at < now() - interval '10 minutes';

  return query
  with due as (
    select p.id, row_number() over (partition by p.business_id order by p.scheduled_for, p.id) as turn
      from public.social_posts p
      join public.businesses b on b.id = p.business_id
     where b.status = 'active'
       and p.status in ('scheduled', 'publishing')
       and private.social_post_is_due(p)
  ),
  picked as (
    select p.id
      from public.social_posts p
      join due d on d.id = p.id
     where private.social_post_is_due(p) -- again: another run may have claimed it meanwhile
     order by d.turn, p.scheduled_for, p.id -- each business's first before anyone's second
     limit p_limit
     for update of p skip locked
  ),
  claimed as (
    update public.social_posts p
       set status          = 'publishing',
           attempts        = p.attempts + case when p.status = 'scheduled' then 1 else 0 end,
           last_attempt_at = now()
      from picked
     where p.id = picked.id
    returning p.*
  )
  select * from claimed;
end;
$$;

comment on function public.claim_social_posts(integer) is
  'Worker: claim due social posts and Instagram containers to poll (SKIP LOCKED). Service role only.';


-- =============================================================================
-- 5. Privileges: service role only
-- =============================================================================

revoke all on function
  private.dedupe_key_taken(uuid, text),
  private.social_post_is_due(public.social_posts),
  private.daily_routine_is_due(public.automation_routines, text),
  private.is_anniversary(date, date),
  private.customer_day(timestamp, text),
  private.routine_context(public.contacts, public.appointments, public.business_settings, text)
from public;

grant execute on function
  private.dedupe_key_taken(uuid, text),
  private.social_post_is_due(public.social_posts),
  private.daily_routine_is_due(public.automation_routines, text),
  private.is_anniversary(date, date),
  private.customer_day(timestamp, text),
  private.routine_context(public.contacts, public.appointments, public.business_settings, text)
to service_role;

revoke all on function
  public.due_campaigns(integer),
  public.start_campaign(uuid),
  public.sending_campaigns(integer),
  public.claim_campaign_recipients(uuid, integer),
  public.release_campaign_recipients(uuid[], boolean),
  public.finish_campaigns(),
  public.queue_whatsapp_message(uuid, text, jsonb, text, public.message_type, uuid, uuid, uuid, uuid, uuid),
  public.due_routines(integer),
  public.routine_targets(uuid, integer),
  public.complete_routine_run(uuid),
  public.claim_social_posts(integer)
from public, anon, authenticated;

grant execute on function
  public.due_campaigns(integer),
  public.start_campaign(uuid),
  public.sending_campaigns(integer),
  public.claim_campaign_recipients(uuid, integer),
  public.release_campaign_recipients(uuid[], boolean),
  public.finish_campaigns(),
  public.queue_whatsapp_message(uuid, text, jsonb, text, public.message_type, uuid, uuid, uuid, uuid, uuid),
  public.due_routines(integer),
  public.routine_targets(uuid, integer),
  public.complete_routine_run(uuid),
  public.claim_social_posts(integer)
to service_role;
