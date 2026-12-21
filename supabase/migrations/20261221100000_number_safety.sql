-- Keeping the WhatsApp number safe (founder/competitors.md, idea 4). Bans are the first complaint about WhatsApp tools; three rules:
--
-- 1. The number's health, as Meta rates it, is kept on the business: its quality rating (GREEN, YELLOW, RED…), its status (CONNECTED,
--    FLAGGED, RESTRICTED…) and how many people it may start conversations with a day. The app asks Meta every hour (and when Meta says
--    the number's limit changed): Meta's own webhook no longer announces a falling rating.
-- 2. While Meta rates the number RED, or has flagged or restricted it, offers stop: campaigns with a marketing template wait, and so do
--    automations with one, and "the item you asked for arrived" messages. What a customer needs (reminders, receipts, confirmations,
--    replies) still goes. Offers start again by themselves once the rating recovers.
-- 3. Automatic messages go out between 08:00 and 20:00 where the business is, as app notifications already do
--    (20261214140000_app_updates.sql): campaigns, birthday, special date, group, follow-up and win-back automations, review requests,
--    wanted alerts. A booking's reminder is not held (it must come before the appointment), nor anything that answers what the customer
--    just did. A daily automation set before 08:00 goes at 08:00; one set after 19:30 goes at 19:30.

-- ---------------------------------------------------------------------------
-- 1. The number's health
-- ---------------------------------------------------------------------------

alter table public.business_settings
  add column whatsapp_quality             text,
  add column whatsapp_number_status       text,
  add column whatsapp_messaging_limit     text,
  add column whatsapp_quality_number      text,
  add column whatsapp_quality_checked_at  timestamptz,
  add column whatsapp_at_risk_since       timestamptz,
  add constraint business_settings_whatsapp_quality_length check (whatsapp_quality is null or char_length(whatsapp_quality) <= 20),
  add constraint business_settings_whatsapp_number_status_length check (whatsapp_number_status is null or char_length(whatsapp_number_status) <= 40),
  add constraint business_settings_whatsapp_messaging_limit_length check (whatsapp_messaging_limit is null or char_length(whatsapp_messaging_limit) <= 40),
  add constraint business_settings_whatsapp_quality_number_length check (whatsapp_quality_number is null or char_length(whatsapp_quality_number) <= 64);

alter table public.business_settings alter column whatsapp_quality set statistics 0;
alter table public.business_settings alter column whatsapp_number_status set statistics 0;
alter table public.business_settings alter column whatsapp_messaging_limit set statistics 0;
alter table public.business_settings alter column whatsapp_quality_number set statistics 0;
alter table public.business_settings alter column whatsapp_quality_checked_at set statistics 0;
alter table public.business_settings alter column whatsapp_at_risk_since set statistics 0;

comment on column public.business_settings.whatsapp_quality is 'Meta''s quality rating of the WhatsApp number (GREEN, YELLOW, RED, UNKNOWN…), as last read.';
comment on column public.business_settings.whatsapp_number_status is 'Meta''s status of the number (CONNECTED, FLAGGED, RESTRICTED…), as last read.';
comment on column public.business_settings.whatsapp_messaging_limit is 'How many people the number may start conversations with in 24 hours (TIER_250, TIER_2K…), as last read.';
comment on column public.business_settings.whatsapp_quality_number is 'The phone number id the reading is about (a reading of an earlier number counts for nothing).';
comment on column public.business_settings.whatsapp_at_risk_since is 'Since when Meta rates the number RED, or has flagged or restricted it: offers wait. Null: not at risk.';

-- Whether offers wait because the number is at risk (only a reading of the number connected now counts).
create or replace function private.whatsapp_at_risk(p_business_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((
    select s.whatsapp_at_risk_since is not null
       and s.whatsapp_phone_number_id is not null
       and s.whatsapp_quality_number = s.whatsapp_phone_number_id
      from public.business_settings s
     where s.business_id = p_business_id
  ), false);
$$;

-- What Meta said about the number, kept (the app asks every hour). Not for a number that is no longer the one connected. Returns
-- whether the number is at risk now, and whether that just changed.
create or replace function public.record_number_health(
  p_business_id      uuid,
  p_phone_number_id  text,
  p_quality          text,
  p_status           text,
  p_limit            text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_quality  text := left(nullif(upper(btrim(coalesce(p_quality, ''))), ''), 20);
  v_status   text := left(nullif(upper(btrim(coalesce(p_status, ''))), ''), 40);
  v_limit    text := left(nullif(upper(btrim(coalesce(p_limit, ''))), ''), 40);
  v_risk     boolean;
  v_was      boolean;
begin
  if not private.is_service_role() then
    raise exception 'Only the server records the number''s health' using errcode = 'insufficient_privilege';
  end if;
  v_risk := coalesce(v_quality = 'RED', false) or coalesce(v_status in ('FLAGGED', 'RESTRICTED'), false);

  select private.whatsapp_at_risk(p_business_id) into v_was;
  update public.business_settings s
     set whatsapp_quality            = v_quality,
         whatsapp_number_status      = v_status,
         -- (a reading without the limit keeps the one known for this number)
         whatsapp_messaging_limit    = coalesce(v_limit, case when s.whatsapp_quality_number = p_phone_number_id then s.whatsapp_messaging_limit end),
         whatsapp_quality_checked_at = now(),
         whatsapp_at_risk_since      = case
                                         when not v_risk then null
                                         when s.whatsapp_quality_number = p_phone_number_id then coalesce(s.whatsapp_at_risk_since, now())
                                         else now()
                                       end,
         whatsapp_quality_number     = p_phone_number_id
   where s.business_id = p_business_id
     and s.whatsapp_phone_number_id = p_phone_number_id;
  if not found then
    return jsonb_build_object('recorded', false);
  end if;
  return jsonb_build_object('recorded', true, 'at_risk', v_risk, 'changed', v_risk is distinct from v_was);
end;
$$;

comment on function public.record_number_health(uuid, text, text, text, text) is
  'Server: keep Meta''s quality rating, status and messaging limit of the connected number; at risk (RED, FLAGGED, RESTRICTED): offers wait.';

-- The businesses whose number to ask about, the longest unasked first.
create or replace function public.numbers_to_check(p_limit integer default 50)
returns table (business_id uuid, phone_number_id text)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if not private.is_service_role() then
    raise exception 'Only the server checks numbers' using errcode = 'insufficient_privilege';
  end if;
  return query
  select s.business_id, s.whatsapp_phone_number_id
    from public.business_settings s
    join public.businesses b on b.id = s.business_id
   where b.status = 'active'
     and s.whatsapp_phone_number_id is not null
     and (s.whatsapp_quality_checked_at is null
          or s.whatsapp_quality_checked_at < now() - interval '50 minutes'
          or s.whatsapp_quality_number is distinct from s.whatsapp_phone_number_id)
   order by s.whatsapp_quality_checked_at nulls first, s.business_id
   limit greatest(least(coalesce(p_limit, 50), 500), 0);
end;
$$;

-- ---------------------------------------------------------------------------
-- 2 and 3. When automatic messages may go
-- ---------------------------------------------------------------------------

-- Whether it is between 08:00 and 20:00 where the business is. (The database tests, which run at any hour, set hub.sending_hours to
-- 'always' for their database in tests/sql/shim.sql; the suite of this migration sets it back to test the hours. Nothing else sets it.)
create or replace function private.sending_hours_open(p_business_id uuid, p_at timestamptz default now())
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(current_setting('hub.sending_hours', true), '') = 'always'
      or private.app_update_window(p_business_id, p_at) = p_at;
$$;

-- A daily automation's hour, moved into the sending hours (08:00 to 19:30: it must be able to run before 20:00).
create or replace function private.daytime(p_time time)
returns time
language sql
stable
set search_path = ''
as $$
  select case
           when p_time is null then null
           when coalesce(current_setting('hub.sending_hours', true), '') = 'always' then p_time
           else least(greatest(p_time, time '08:00'), time '19:30')
         end;
$$;

-- As in 20261202112256_scheduled_jobs_worker.sql, with the hour moved into the sending hours.
create or replace function private.daily_routine_is_due(p_routine public.automation_routines, p_timezone text)
returns boolean
language sql
stable
set search_path = ''
as $$
  select (now() at time zone p_timezone)::time >= private.daytime(p_routine.send_time)
     and (p_routine.last_run_at is null
          or (p_routine.last_run_at at time zone p_timezone)::date < (now() at time zone p_timezone)::date);
$$;

-- The latest day a monthly win back was to run, on or before p_today: the 1st, the 28th or the last day of a month.
create or replace function private.winback_run_date(p_run_day text, p_today date)
returns date
language sql
immutable
set search_path = ''
as $$
  select case coalesce(p_run_day, 'last_day')
           when 'day_1' then date_trunc('month', p_today)::date
           when 'day_28' then
             case when extract(day from p_today) >= 28 then date_trunc('month', p_today)::date + 27
                  else (date_trunc('month', p_today) - interval '1 month')::date + 27 end
           else
             case when extract(day from p_today + 1) = 1 then p_today
                  else date_trunc('month', p_today)::date - 1 end
         end;
$$;

-- As in 20261205100100_visits_catalog_and_winback.sql, with the hour moved into the sending hours, and a monthly run that could not go
-- on its day (the number at risk all day, the worker down) goes on a later day, once, up to a week late: never for a day before the
-- automation was made.
create or replace function private.winback_routine_is_due(p_routine public.automation_routines, p_timezone text)
returns boolean
language plpgsql
stable
set search_path = ''
as $$
declare
  v_local_now timestamp := now() at time zone p_timezone;
  v_today     date := v_local_now::date;
  v_schedule  text := coalesce(p_routine.winback_config ->> 'schedule', 'end_of_month');
  v_run_day   text := coalesce(p_routine.winback_config ->> 'run_day', 'last_day');
  v_run_date  date;
begin
  if v_local_now::time < private.daytime(p_routine.send_time) then
    return false;
  end if;
  if p_routine.last_run_at is not null and (p_routine.last_run_at at time zone p_timezone)::date >= v_today then
    return false;
  end if;

  if v_schedule = 'rolling_daily' then
    return true;
  end if;

  v_run_date := private.winback_run_date(v_run_day, v_today);
  return v_today - v_run_date <= 7
     and (p_routine.last_run_at is null or (p_routine.last_run_at at time zone p_timezone)::date < v_run_date)
     and (p_routine.created_at at time zone p_timezone)::date <= v_run_date;
end;
$$;

-- As in 20261210100100_followups_and_loyalty.sql, and: outside the sending hours only a booking's reminders are due; while the number is
-- at risk, no automation with a marketing template is.
create or replace function public.due_routines(p_limit integer default 500)
returns setof public.automation_routines
language plpgsql
stable
set search_path = ''
set statement_timeout = '25s'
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
    if v_routine.type <> 'appointment_reminder' and not private.sending_hours_open(v_routine.business_id) then
      continue;
    end if;
    if private.whatsapp_at_risk(v_routine.business_id)
       and exists (select 1 from public.whatsapp_templates t
                    where t.business_id = v_routine.business_id and t.id = v_routine.template_id and t.category = 'marketing') then
      continue;
    end if;
    begin
      if v_routine.type in ('birthday', 'special_date', 'smart_group', 'visit_followup') then
        v_due := private.daily_routine_is_due(v_routine, v_row.timezone);
      elsif v_routine.type = 'inactivity_winback' then
        v_due := private.winback_routine_is_due(v_routine, v_row.timezone)
          or exists (
            select 1 from public.messages m
             where m.automation_routine_id = v_routine.id
               and m.status = 'pending'
               and m.wamid is null
               and m.created_at < now() - interval '24 hours'
          );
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

-- As in 20261220100000_due_again_and_offer_limit.sql, and nothing is claimed outside the sending hours, nor, while the number is at risk,
-- for a campaign with a marketing template: the campaign waits (it stays "sending"; finish_campaigns ends only one with no one left).
create or replace function public.claim_campaign_recipients(p_campaign_id uuid, p_limit integer default 25)
returns table (recipient_id uuid, contact_id uuid, message_id uuid, attempts integer, contact jsonb)
language plpgsql
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_offer     boolean;
  v_business  uuid;
begin
  -- Cancelled or suspended since the run listed it: nothing more goes out.
  select c.business_id into v_business
    from public.campaigns c
    join public.businesses b on b.id = c.business_id
   where c.id = p_campaign_id
     and c.status = 'sending'
     and b.status = 'active';
  if not found then
    return;
  end if;

  -- A run that crashed mid-batch leaves rows in 'sending': back to the queue after 10 minutes.
  -- A campaign with a marketing template is an offer: who had one in the last 7 days is skipped (not this campaign's own message).
  select coalesce(t.category = 'marketing', false) into v_offer
    from public.campaigns c
    left join public.whatsapp_templates t on t.id = c.template_id and t.business_id = c.business_id
   where c.id = p_campaign_id;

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

  -- Night: the rest goes in the morning. An offer while the number is at risk: once it recovers.
  if not private.sending_hours_open(v_business) or (coalesce(v_offer, false) and private.whatsapp_at_risk(v_business)) then
    return;
  end if;

  return query
  with picked as (
    select r.id, (coalesce(v_offer, false) and private.offer_recently(r.business_id, r.contact_id, p_campaign_id, null)) as held
      from public.campaign_recipients r
     where r.campaign_id = p_campaign_id
       and r.status = 'pending'
     order by r.created_at, r.id
     limit p_limit
     for update skip locked
  ),
  claimed as (
    update public.campaign_recipients r
       set status        = case when ct.marketing_opt_in and not p.held then 'sending'::public.recipient_status else 'skipped' end,
           attempts      = r.attempts + case when ct.marketing_opt_in and not p.held then 1 else 0 end,
           error_message = case when not ct.marketing_opt_in then 'Contact opted out before sending'
                                when p.held then 'Had an offer in the last 7 days (at most one a week)'
                                else r.error_message end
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
  'Worker: claim the next recipients of a sending campaign (SKIP LOCKED), skipping opted-out or deleted contacts, and, for a marketing template, contacts who had an offer in the last 7 days. Nothing between 20:00 and 08:00 where the business is, nor for a marketing template while the number is at risk. Service role only.';

-- For senders outside the database's queue (wanted alerts): whether offers may go to this business's customers now, and if not, why
-- and when to look again.
create or replace function public.offers_wait(p_business_id uuid)
returns table (waits boolean, reason text, until timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if not private.is_service_role() then
    raise exception 'Only the server asks' using errcode = 'insufficient_privilege';
  end if;
  if private.whatsapp_at_risk(p_business_id) then
    return query select true, 'WhatsApp rates the number at risk: offers wait until it recovers', now() + interval '1 hour';
  elsif not private.sending_hours_open(p_business_id) then
    return query select true, 'Night: messages wait for 08:00', private.app_update_window(p_business_id, now());
  else
    return query select false, null::text, null::timestamptz;
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------

revoke all on function
  private.whatsapp_at_risk(uuid),
  private.sending_hours_open(uuid, timestamptz),
  private.daytime(time),
  private.winback_run_date(text, date)
from public;
-- (due_routines and claim_campaign_recipients run as the server, not as their owner)
grant execute on function
  private.whatsapp_at_risk(uuid),
  private.sending_hours_open(uuid, timestamptz),
  private.daytime(time),
  private.winback_run_date(text, date)
to service_role;
-- (the win back's own check calls it, wherever it is called from: plain date arithmetic)
grant execute on function private.winback_run_date(text, date) to authenticated;

revoke all on function
  public.record_number_health(uuid, text, text, text, text),
  public.numbers_to_check(integer),
  public.offers_wait(uuid)
from public, anon, authenticated;
grant execute on function
  public.record_number_health(uuid, text, text, text, text),
  public.numbers_to_check(integer),
  public.offers_wait(uuid)
to service_role;

-- Every hour: ask Meta about each connected number (the app does it; nothing without site_url).
select cron.schedule('hub-number-health', '17 * * * *', $job$ select private.invoke_app('/api/jobs/number-health') $job$);
