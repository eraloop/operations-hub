-- Bringing customers back, at most one offer a week (founder decisions of 2026-12-20: founder/focus.md).
--
-- 1. "To send today" gets a seventh kind, due: a customer whose usual time between visits has passed (customer_insights: their own
--    rhythm, else the re-book cycle of what they had, else its category's, else the business's). The message asks them to come again, for
--    what they had last time. While a customer is due, Win back leaves them to this list (private.due_now), so nobody is on both.
-- 2. At most one offer a week per customer (private.offer_recently). An offer is a WhatsApp message with a marketing template (a campaign,
--    a community update, an automation, a wanted-list alert, one a person sent from the inbox), or a birthday, due or win-back message the
--    team sent by hand from the Today screen. "A week" is in days of the business's time zone: an offer today, or on one of the 6 days
--    before, counts (so a campaign every Monday reaches everyone every Monday, whatever the minute). After one:
--      - the Today screen leaves the customer out of Birthdays, Due to come back and Win back;
--      - a campaign (a community update too) skips them, with the reason, as it skips someone who opted out;
--      - an automation with a marketing template holds its message (offer_holds) and does not pick them again for it.
--    Never held, but counted when they are marketing: what the customer asked for (the wanted list, a waiting-list place) and what a person
--    sends from the inbox. Not offers at all, whatever their template's category (Meta may call a reminder marketing): a message about one
--    of the customer's bookings (a reminder, a review request), and confirmations, receipts, thanks, what is owed, pick-ups.
-- 3. Win back now records whether the team wrote (Message on WhatsApp: mark_winback_sent) or left the customer (Not now: mark_winback,
--    as before): only writing is an offer.

-- ---------------------------------------------------------------------------
-- 1. What the Today screen keeps
-- ---------------------------------------------------------------------------

alter table public.send_list_done drop constraint send_list_done_kind_valid;
alter table public.send_list_done add constraint send_list_done_kind_valid
  check (kind in ('confirmation', 'reminder', 'thanks', 'birthday', 'pickup', 'owes', 'due'));

alter table public.winback_nudges add column sent_at timestamptz;
comment on column public.winback_nudges.sent_at is
  'When the team last opened a message to the customer from Win back (Message on WhatsApp). Not now leaves it as it was. Counts as an offer.';

-- ---------------------------------------------------------------------------
-- 2. Offers held back by automations
-- ---------------------------------------------------------------------------

create table public.offer_holds (
  id          uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  contact_id  uuid not null,
  -- The key the automation would have sent the message under: it is taken, so the automation does not pick the customer again for it.
  dedupe_key  text not null,
  routine_id  uuid references public.automation_routines (id) on delete set null,
  held_at     timestamptz not null default now(),

  constraint offer_holds_once unique (business_id, dedupe_key),
  constraint offer_holds_contact_fkey foreign key (business_id, contact_id)
    references public.contacts (business_id, id) on delete cascade
);

create index offer_holds_contact_idx on public.offer_holds (contact_id);
create index offer_holds_routine_idx on public.offer_holds (routine_id) where routine_id is not null;

comment on table public.offer_holds is
  'Automatic offers (marketing templates) not sent because the customer had an offer in the 7 days before. Written by queue_whatsapp_message only.';

alter table public.offer_holds enable row level security;
revoke all on table public.offer_holds from public, anon, authenticated;
grant all on table public.offer_holds to service_role;

-- ---------------------------------------------------------------------------
-- 3. Whether a customer had an offer this week (today or the 6 days before, in the business's time zone)
-- ---------------------------------------------------------------------------

-- A message with a marketing template that went out or is on its way (not a failed one, nor a reservation abandoned for five minutes, nor
-- one about a booking); a birthday or due message the team sent from the Today screen; a win-back message the team opened.
-- p_except_campaign and p_except_key leave out the message being decided on (a campaign's own, a retried key).
create or replace function private.offer_recently(p_business_id uuid, p_contact_id uuid, p_except_campaign uuid default null, p_except_key text default null)
returns boolean
language sql
stable
set search_path = ''
as $$
  with since as (
    -- The start of the day six days ago, where the business is.
    select ((now() at time zone z.tz)::date - 6)::timestamp at time zone z.tz as at
      from (select coalesce((select s.timezone from public.business_settings s where s.business_id = p_business_id), 'UTC') as tz) z
  )
  select exists (
           select 1
             from public.conversations cv
             join public.messages m on m.business_id = cv.business_id and m.conversation_id = cv.id
             join public.whatsapp_templates t on t.business_id = m.business_id and t.id = m.template_id
            where cv.business_id = p_business_id
              and cv.contact_id = p_contact_id
              and m.direction = 'outbound'
              and t.category = 'marketing'
              and m.appointment_id is null
              and m.created_at >= (select at from since)
              and m.status <> 'failed'
              and not (m.status = 'pending' and m.wamid is null and m.updated_at < now() - interval '5 minutes')
              and (p_except_campaign is null or m.campaign_id is distinct from p_except_campaign)
              and (p_except_key is null or m.dedupe_key is distinct from p_except_key)
         )
      or exists (
           select 1 from public.send_list_done d
            where d.business_id = p_business_id
              and d.contact_id = p_contact_id
              and d.kind in ('birthday', 'due')
              and d.outcome = 'sent'
              and d.done_at >= (select at from since)
         )
      or exists (
           select 1 from public.winback_nudges n
            where n.business_id = p_business_id
              and n.contact_id = p_contact_id
              and n.sent_at >= (select at from since)
         );
$$;

revoke all on function private.offer_recently(uuid, uuid, uuid, text) from public;
grant execute on function private.offer_recently(uuid, uuid, uuid, text) to service_role;

-- Whether a customer is due to come back now: nothing booked, their usual time since the visit their rhythm counts from has passed, and
-- not yet one and a half times that (then they are at risk). "Due to come back" lists them and Win back leaves them out.
create or replace function private.due_now(p_insight public.customer_insights)
returns boolean
language sql
stable
set search_path = ''
as $$
  select p_insight.next_booking_at is null
     and p_insight.expected_back_at <= now()
     and now() < p_insight.anchor_at + make_interval(days => ceil(p_insight.usual_gap_days * 1.5)::integer);
$$;

revoke all on function private.due_now(public.customer_insights) from public;

-- As in 20261216090000_send_list.sql, and also taken when an automation's offer was held for it.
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
  )
  or private.sent_by_hand(p_business_id, p_dedupe_key)
  or exists (select 1 from public.offer_holds h where h.business_id = p_business_id and h.dedupe_key = p_dedupe_key);
$$;

-- As in 20261216090000_send_list.sql, and an offer within a week of the last one is not sent (see the top of this migration).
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
  if private.sent_by_hand(v_business_id, p_dedupe_key) then
    return null;
  end if;

  -- An offer (a marketing template, not about a booking) to someone who had one this week is not sent. Two senders asking about one
  -- customer at once take turns, so that the second sees the first one's message. An automation's message is held (offer_holds: it is not
  -- picked again); a campaign's recipient is released, and its next claim skips them with the reason (claim_campaign_recipients).
  if p_template_id is not null
     and p_appointment_id is null
     and exists (select 1 from public.whatsapp_templates t where t.id = p_template_id and t.business_id = v_business_id and t.category = 'marketing') then
    perform pg_advisory_xact_lock(hashtextextended('offer:' || p_contact_id::text, 0));
    if private.offer_recently(v_business_id, p_contact_id, p_campaign_id, p_dedupe_key) then
      if p_campaign_id is null then
        insert into public.offer_holds (business_id, contact_id, dedupe_key, routine_id)
        values (v_business_id, p_contact_id, p_dedupe_key, p_automation_routine_id)
        on conflict on constraint offer_holds_once do nothing;
      end if;
      return null;
    end if;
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

-- As in 20261202112256_scheduled_jobs_worker.sql, and a campaign with a marketing template skips who had an offer in the last 7 days.
create or replace function public.claim_campaign_recipients(p_campaign_id uuid, p_limit integer default 25)
returns table (recipient_id uuid, contact_id uuid, message_id uuid, attempts integer, contact jsonb)
language plpgsql
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_offer boolean;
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
  'Worker: claim the next recipients of a sending campaign (SKIP LOCKED), skipping opted-out or deleted contacts, and, for a marketing template, contacts who had an offer in the last 7 days. Service role only.';

-- ---------------------------------------------------------------------------
-- 4. The Today screen
-- ---------------------------------------------------------------------------

-- As in 20261214190000_today.sql, and not someone who had an offer this week, who is due to come back (that list has them), or whose due
-- message was handled in the last 30 days.
create or replace function public.winback_candidates(p_limit integer default 8)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_business uuid := private.current_business_id();
begin
  if v_business is null or not (v_business = any (private.business_ids())) then
    raise exception 'No business' using errcode = 'insufficient_privilege';
  end if;
  return (
    select jsonb_build_object(
             'total', count(*),
             'people', coalesce(jsonb_agg(jsonb_build_object(
                         'contact_id', x.id, 'name', x.name, 'phone', x.phone_e164, 'last_visit_at', x.last_visit_at, 'visits', x.total_visits_count
                       ) order by x.total_visits_count desc, x.last_visit_at desc, x.id) filter (where x.rank <= greatest(1, least(coalesce(p_limit, 8), 50))), '[]'::jsonb)
           )
      from (
        select c.id, c.phone_e164, c.last_visit_at, c.total_visits_count,
               coalesce(nullif(btrim(c.full_name), ''), c.whatsapp_profile_name, c.phone_e164) as name,
               row_number() over (order by c.total_visits_count desc, c.last_visit_at desc, c.id) as rank
          from public.contacts c
         where c.business_id = v_business
           and c.total_visits_count >= 1
           and c.last_visit_at <= now() - interval '60 days'
           and c.phone_e164 is not null
           and not c.is_reseller
           and c.marketing_stopped_at is null
           and not (not c.marketing_opt_in and c.marketing_opt_in_changed_at is not null)
           and not exists (select 1 from public.winback_nudges n where n.contact_id = c.id and n.nudged_at > now() - interval '30 days')
           and not private.offer_recently(v_business, c.id)
           and not exists (select 1 from public.customer_insights i where i.business_id = v_business and i.contact_id = c.id and private.due_now(i))
           and not exists (select 1 from public.send_list_done d where d.business_id = v_business and d.contact_id = c.id and d.kind = 'due'
                            and d.done_at > now() - interval '30 days')
           and not exists (select 1 from public.appointments a where a.contact_id = c.id
                            and (a.status in ('checked_in', 'in_progress') or (a.status in ('pending', 'confirmed') and a.start_time > now())))
           and not exists (select 1 from public.visits v where v.contact_id = c.id and v.status in ('checked_in', 'in_progress'))
           and not exists (select 1 from public.messages m join public.conversations cv on cv.id = m.conversation_id
                            where cv.contact_id = c.id and m.direction = 'outbound' and m.message_at > now() - interval '30 days')
      ) x
  );
end;
$$;

-- As mark_winback (20261214190000_today.sql), for Message on WhatsApp: the message was opened, which counts as an offer.
create or replace function public.mark_winback_sent(p_contact_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_business uuid;
begin
  select c.business_id into v_business from public.contacts c where c.id = p_contact_id;
  if v_business is null or not (v_business = any (private.business_ids())) then
    raise exception 'This customer does not exist' using errcode = 'no_data_found';
  end if;
  insert into public.winback_nudges (contact_id, business_id, nudged_by, sent_at)
  values (p_contact_id, v_business, auth.uid(), now())
  on conflict (contact_id) do update set nudged_at = now(), nudged_by = auth.uid(), sent_at = now();
  return true;
end;
$$;

revoke all on function public.mark_winback_sent(uuid) from public, anon, authenticated;
grant execute on function public.mark_winback_sent(uuid) to authenticated, service_role;

-- As in 20261216120000_owes.sql, plus the kind "due" (contact_id, name, phone, services, products: what they had last time, as text, either
-- may be null; last_on: that day, YYYY-MM-DD; weeks: whole weeks since; usual_days: their usual time between visits), and birthdays wait a
-- week after an offer.
create or replace function public.send_list(p_limit integer default 30)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_business uuid := private.current_business_id();
  v_limit    integer := greatest(1, least(coalesce(p_limit, 30), 100));
  v_tz       text;
  v_today    date;
  v_confirm  jsonb;
  v_remind   jsonb;
  v_thanks   jsonb;
  v_birth    jsonb;
  v_pickup   jsonb;
  v_owes     jsonb;
  v_due      jsonb;
begin
  if v_business is null or not (v_business = any (private.business_ids())) then
    raise exception 'No business' using errcode = 'insufficient_privilege';
  end if;
  select s.timezone into v_tz from public.business_settings s where s.business_id = v_business;
  v_tz := coalesce(v_tz, 'UTC');
  v_today := (now() at time zone v_tz)::date;

  -- Confirmation: see private.send_list_confirmations.
  select jsonb_build_object('total', count(*), 'items', coalesce(jsonb_agg(jsonb_build_object(
           'key', x.key, 'contact_id', x.contact_id, 'name', x.name, 'phone', x.phone,
           'appointment_id', x.id, 'starts_at', x.start_time, 'service', x.service_name
         ) order by x.start_time, x.id) filter (where x.rank <= v_limit), '[]'::jsonb))
    into v_confirm
    from (
      select k.*, row_number() over (order by k.start_time, k.id) as rank
        from private.send_list_confirmations(v_business) k
    ) x;

  -- Reminder: confirmed, within 36 hours, booked at least two hours ago (a customer who has just booked needs no reminder), nobody has
  -- checked in for it, not reminded by an automatic message, not told about it in the last 12 hours (by hand, or by an automatic booking
  -- or moved-time message), and not waiting on its confirmation message (that one already says the time).
  select jsonb_build_object('total', count(*), 'items', coalesce(jsonb_agg(jsonb_build_object(
           'key', x.key, 'contact_id', x.contact_id, 'name', x.name, 'phone', x.phone,
           'appointment_id', x.id, 'starts_at', x.start_time, 'service', x.service_name
         ) order by x.start_time, x.id) filter (where x.rank <= v_limit), '[]'::jsonb))
    into v_remind
    from (
      select a.id, a.start_time, a.service_name, a.contact_id, c.phone_e164 as phone,
             coalesce(nullif(btrim(c.full_name), ''), c.whatsapp_profile_name, c.phone_e164) as name,
             a.id::text || ':' || round(extract(epoch from a.start_time))::bigint as key,
             row_number() over (order by a.start_time, a.id) as rank
        from public.appointments a
        join public.contacts c on c.business_id = a.business_id and c.id = a.contact_id
       where a.business_id = v_business
         and a.status = 'confirmed'
         and a.start_time > now()
         and a.start_time <= now() + interval '36 hours'
         and a.created_at <= now() - interval '2 hours'
         and not a.reminder_sent
         and c.phone_e164 is not null
         and not exists (select 1 from public.visits v where v.business_id = v_business and v.appointment_id = a.id and v.status <> 'cancelled')
         and not exists (select 1 from private.send_list_confirmations(v_business) k where k.id = a.id)
         and not (a.source = 'whatsapp' and a.confirmed_at > now() - interval '12 hours' and private.assistant_told(v_business, a.contact_id, a.confirmed_at))
         and not exists (
           select 1 from public.messages m
            where m.business_id = v_business and m.appointment_id = a.id and m.status <> 'failed'
              and not (m.status = 'pending' and m.wamid is null and m.updated_at < now() - interval '5 minutes')
              and (
                m.dedupe_key like ('reminder:%:' || a.id::text || ':' || round(extract(epoch from a.start_time))::bigint)
                or (
                  m.created_at > now() - interval '12 hours'
                  and m.created_at >= coalesce(a.confirmed_at, '-infinity'::timestamptz)
                  and m.dedupe_key in ('appt:booked:' || a.id::text, 'appt:rescheduled:' || a.id::text || ':' || round(extract(epoch from a.start_time))::bigint)
                )
              )
         )
         and not exists (
           select 1 from public.send_list_done d
            where d.business_id = v_business
              and d.subject_key = a.id::text || ':' || round(extract(epoch from a.start_time))::bigint
              and d.done_at >= coalesce(a.confirmed_at, '-infinity'::timestamptz)
              and (d.kind = 'reminder' or (d.kind = 'confirmation' and d.outcome = 'sent' and d.done_at > now() - interval '12 hours'))
         )
    ) x;

  -- Thanks: the customer's latest visit completed in the last 36 hours (not one an automatic after-visit follow-up already went for).
  with latest as (
    select distinct on (v.contact_id) v.id, v.contact_id, v.completed_at
      from public.visits v
     where v.business_id = v_business
       and v.status = 'completed'
       and v.completed_at is not null
       and v.completed_at >= now() - interval '36 hours'
       and v.completed_at <= now()
     order by v.contact_id, v.completed_at desc, v.id
  ), shown as (
    select l.id, l.contact_id, l.completed_at, c.phone_e164 as phone,
           coalesce(nullif(btrim(c.full_name), ''), c.whatsapp_profile_name, c.phone_e164) as name,
           it.services, it.products,
           l.id::text || ':0' as key,
           row_number() over (order by l.completed_at desc, l.id) as rank
      from latest l
      join public.contacts c on c.business_id = v_business and c.id = l.contact_id
     cross join lateral (
       select left(string_agg(distinct vi.item_name, ', ') filter (where vi.item_type = 'service'), 120) as services,
              left(string_agg(distinct vi.item_name, ', ') filter (where vi.item_type = 'product'), 120) as products
         from public.visit_items vi
        where vi.visit_id = l.id
     ) it
     where c.phone_e164 is not null
       and not exists (
         select 1 from public.send_list_done d
          where d.business_id = v_business and d.kind = 'thanks' and d.subject_key = l.id::text || ':0'
       )
       and not private.message_went_out(v_business, l.contact_id, 'followup:%:' || l.id::text)
  )
  select jsonb_build_object('total', count(*), 'items', coalesce(jsonb_agg(jsonb_build_object(
           'key', s.key, 'contact_id', s.contact_id, 'name', s.name, 'phone', s.phone,
           'visit_id', s.id, 'services', s.services, 'products', s.products
         ) order by s.completed_at desc, s.id) filter (where s.rank <= v_limit), '[]'::jsonb))
    into v_thanks
    from shown s;

  -- Birthday: today, not for a reseller (a partner, not a customer), not for someone who stopped marketing messages or was switched off
  -- for them (never asked is fine, as with win-back), and not for one the automatic birthday message already went to this year.
  select jsonb_build_object('total', count(*), 'items', coalesce(jsonb_agg(jsonb_build_object(
           'key', x.key, 'contact_id', x.id, 'name', x.name, 'phone', x.phone
         ) order by x.name, x.id) filter (where x.rank <= v_limit), '[]'::jsonb))
    into v_birth
    from (
      select c.id, c.phone_e164 as phone,
             coalesce(nullif(btrim(c.full_name), ''), c.whatsapp_profile_name, c.phone_e164) as name,
             c.id::text || ':' || extract(year from v_today)::integer as key,
             row_number() over (order by coalesce(nullif(btrim(c.full_name), ''), c.whatsapp_profile_name, c.phone_e164), c.id) as rank
        from public.contacts c
       where c.business_id = v_business
         and c.birth_date is not null
         and private.is_anniversary(c.birth_date, v_today)
         and c.phone_e164 is not null
         and not c.is_reseller
         and c.marketing_stopped_at is null
         and not (not c.marketing_opt_in and c.marketing_opt_in_changed_at is not null)
         and not exists (
           select 1 from public.send_list_done d
            where d.business_id = v_business and d.kind = 'birthday' and d.subject_key = c.id::text || ':' || extract(year from v_today)::integer
         )
         and not private.message_went_out(v_business, c.id, 'birthday:%:' || c.id::text || ':' || extract(year from v_today)::integer)
         and not private.offer_recently(v_business, c.id)
    ) x;

  -- Pickup: set aside, and its last day is today or in the next two days.
  select jsonb_build_object('total', count(*), 'items', coalesce(jsonb_agg(jsonb_build_object(
           'key', x.key, 'contact_id', x.contact_id, 'name', x.name, 'phone', x.phone,
           'product', x.product_name, 'quantity', x.quantity, 'until', x.reserved_until
         ) order by x.reserved_until, x.id) filter (where x.rank <= v_limit), '[]'::jsonb))
    into v_pickup
    from (
      select r.id, r.contact_id, r.product_name, r.quantity, r.reserved_until, c.phone_e164 as phone,
             coalesce(nullif(btrim(c.full_name), ''), c.whatsapp_profile_name, c.phone_e164) as name,
             r.id::text || ':' || to_char(r.reserved_until, 'YYYYMMDD') as key,
             row_number() over (order by r.reserved_until, r.id) as rank
        from public.product_reservations r
        join public.contacts c on c.business_id = r.business_id and c.id = r.contact_id
       where r.business_id = v_business
         and r.status = 'reserved'
         and r.reserved_until >= v_today
         and r.reserved_until <= v_today + 2
         and c.phone_e164 is not null
         and not exists (
           select 1 from public.send_list_done d
            where d.business_id = v_business and d.kind = 'pickup' and d.subject_key = r.id::text || ':' || to_char(r.reserved_until, 'YYYYMMDD')
         )
    ) x;

  -- Owes: a customer with something to pay whose day has come: the day they said, or a week after it began when they said none. The amount
  -- is what has come due, not what they said they would pay later. Once handled, not again for a week.
  select jsonb_build_object('total', count(*), 'items', coalesce(jsonb_agg(jsonb_build_object(
           'key', x.key, 'contact_id', x.contact_id, 'name', x.name, 'phone', x.phone,
           'amount', x.amount, 'due_on', x.due_on
         ) order by x.anchor, x.contact_id) filter (where x.rank <= v_limit), '[]'::jsonb))
    into v_owes
    from (
      select p.contact_id, p.amount, p.due_on, p.anchor, c.phone_e164 as phone,
             coalesce(nullif(btrim(c.full_name), ''), c.whatsapp_profile_name, c.phone_e164) as name,
             p.contact_id::text || ':' || to_char(p.anchor, 'YYYYMMDD') as key,
             row_number() over (order by p.anchor, p.contact_id) as rank
        from (
          select o.contact_id, sum(o.left_to_pay)::bigint as amount, min(o.due_on) as due_on, min(o.anchor) as anchor
            from (select d.*, coalesce(d.due_on, (d.at at time zone v_tz)::date + 7) as anchor from private.owed_open(v_business) d) o
           where o.left_to_pay > 0 and o.anchor <= v_today
           group by o.contact_id
        ) p
        join public.contacts c on c.business_id = v_business and c.id = p.contact_id
       where c.phone_e164 is not null
         and not exists (
           select 1 from public.send_list_done d
            where d.business_id = v_business and d.kind = 'owes' and d.contact_id = p.contact_id
              and d.done_at > now() - interval '7 days'
         )
    ) x;

  -- Due to come back (private.due_now): a customer whose usual time between visits has passed (customer_insights: their own rhythm, else
  -- the re-book cycle of what they had, else its category's, else the business's) and not yet one and a half times that (then they are at
  -- risk). Not: a reseller, someone who stopped marketing messages or was switched off for them, someone with a booking coming, here now or
  -- here in the last 7 days, someone who had an offer this week. The key is the visit their rhythm counts from: handled, they do not come
  -- back until a new visit, however their usual time is worked out again. What they had at that visit says what to offer again.
  select jsonb_build_object('total', count(*), 'items', coalesce(jsonb_agg(jsonb_build_object(
           'key', x.key, 'contact_id', x.contact_id, 'name', x.name, 'phone', x.phone,
           'services', x.services, 'products', x.products, 'last_on', x.last_on, 'weeks', x.weeks, 'usual_days', x.usual_gap_days
         ) order by x.expected_back_at, x.contact_id) filter (where x.rank <= v_limit), '[]'::jsonb))
    into v_due
    from (
      select i.contact_id, i.expected_back_at, i.usual_gap_days, c.phone_e164 as phone,
             coalesce(nullif(btrim(c.full_name), ''), c.whatsapp_profile_name, c.phone_e164) as name,
             to_char((i.anchor_at at time zone v_tz)::date, 'YYYY-MM-DD') as last_on,
             floor(extract(epoch from now() - i.anchor_at) / 604800)::integer as weeks,
             it.services, it.products,
             i.contact_id::text || ':' || to_char((i.anchor_at at time zone v_tz)::date, 'YYYYMMDD') as key,
             row_number() over (order by i.expected_back_at, i.contact_id) as rank
        from public.customer_insights i
        join public.contacts c on c.business_id = i.business_id and c.id = i.contact_id
       cross join lateral (
         select left(string_agg(distinct vi.item_name, ', ') filter (where vi.item_type = 'service'), 120) as services,
                left(string_agg(distinct vi.item_name, ', ') filter (where vi.item_type = 'product'), 120) as products
           from public.visits v
           join public.visit_items vi on vi.business_id = v.business_id and vi.visit_id = v.id
          where v.business_id = i.business_id and v.contact_id = i.contact_id and v.status = 'completed' and v.completed_at = i.anchor_at
       ) it
       where i.business_id = v_business
         and private.due_now(i)
         and c.last_visit_at <= now() - interval '7 days'
         and c.phone_e164 is not null
         and not c.is_reseller
         and c.marketing_stopped_at is null
         and not (not c.marketing_opt_in and c.marketing_opt_in_changed_at is not null)
         and not exists (select 1 from public.appointments a where a.business_id = v_business and a.contact_id = c.id
                          and (a.status in ('checked_in', 'in_progress') or (a.status in ('pending', 'confirmed') and a.start_time > now())))
         and not exists (select 1 from public.visits w where w.business_id = v_business and w.contact_id = c.id and w.status in ('checked_in', 'in_progress'))
         and not exists (
           select 1 from public.send_list_done d
            where d.business_id = v_business and d.kind = 'due'
              and d.subject_key = i.contact_id::text || ':' || to_char((i.anchor_at at time zone v_tz)::date, 'YYYYMMDD')
         )
         and not private.offer_recently(v_business, c.id)
    ) x;

  return jsonb_build_object('confirmation', v_confirm, 'reminder', v_remind, 'thanks', v_thanks, 'birthday', v_birth, 'pickup', v_pickup, 'owes', v_owes, 'due', v_due);
end;
$$;

-- As in 20261216120000_owes.sql, plus the kind "due": on the list while the visit their rhythm counts from is the one the list showed.
create or replace function public.mark_send_done(p_kind text, p_key text, p_outcome text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_business uuid := private.current_business_id();
  v_subject  uuid;
  v_stamp    bigint;
  v_contact  uuid;
  v_since    timestamptz;
  v_today    date;
  v_tz       text;
begin
  if v_business is null or not (v_business = any (private.business_ids())) then
    raise exception 'No business' using errcode = 'insufficient_privilege';
  end if;
  if p_kind is null or p_kind not in ('confirmation', 'reminder', 'thanks', 'birthday', 'pickup', 'owes', 'due')
     or p_outcome is null or p_outcome not in ('sent', 'skipped')
     or p_key is null or p_key !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:[0-9]{1,12}$' then
    raise exception 'Not a message of the list' using errcode = 'invalid_parameter_value';
  end if;
  v_subject := split_part(p_key, ':', 1)::uuid;
  v_stamp := split_part(p_key, ':', 2)::bigint;
  v_tz := coalesce((select s.timezone from public.business_settings s where s.business_id = v_business), 'UTC');
  v_today := (now() at time zone v_tz)::date;

  if p_kind = 'confirmation' then
    select a.contact_id, a.confirmed_at into v_contact, v_since from public.appointments a
     where a.id = v_subject and a.business_id = v_business and a.status = 'confirmed'
       and round(extract(epoch from a.start_time))::bigint = v_stamp
       and a.start_time > now() - interval '1 day';
  elsif p_kind = 'reminder' then
    select a.contact_id, a.confirmed_at into v_contact, v_since from public.appointments a
     where a.id = v_subject and a.business_id = v_business and a.status = 'confirmed'
       and round(extract(epoch from a.start_time))::bigint = v_stamp
       and a.start_time > now() - interval '1 day' and a.start_time <= now() + interval '48 hours';
  elsif p_kind = 'thanks' then
    select v.contact_id into v_contact from public.visits v
     where v.id = v_subject and v.business_id = v_business and v.status = 'completed' and v_stamp = 0
       and v.completed_at >= now() - interval '48 hours';
  elsif p_kind = 'birthday' then
    select c.id into v_contact from public.contacts c
     where c.id = v_subject and c.business_id = v_business and c.birth_date is not null
       and ((private.is_anniversary(c.birth_date, v_today) and v_stamp = extract(year from v_today))
         or (private.is_anniversary(c.birth_date, v_today - 1) and v_stamp = extract(year from v_today - 1)));
  elsif p_kind = 'due' then
    -- (the visit their rhythm counts from is still the one the list showed, and they are due, or nearly: a new visit moves it)
    select i.contact_id into v_contact from public.customer_insights i
     where i.business_id = v_business and i.contact_id = v_subject
       and to_char((i.anchor_at at time zone v_tz)::date, 'YYYYMMDD')::bigint = v_stamp
       and i.expected_back_at <= now() + interval '1 day';
  elsif p_kind = 'owes' then
    select c.id into v_contact from public.contacts c
     where c.id = v_subject and c.business_id = v_business and private.owed_balance(v_business, c.id) > 0;
  else
    select r.contact_id into v_contact from public.product_reservations r
     where r.id = v_subject and r.business_id = v_business and r.status = 'reserved'
       and to_char(r.reserved_until, 'YYYYMMDD')::bigint = v_stamp
       and r.reserved_until >= v_today - 1 and r.reserved_until <= v_today + 3;
  end if;
  if v_contact is null then
    raise exception 'This message is not on the list any more' using errcode = 'no_data_found';
  end if;

  insert into public.send_list_done (business_id, contact_id, kind, subject_key, outcome, done_by)
  values (v_business, v_contact, p_kind, p_key, p_outcome, auth.uid())
  on conflict (business_id, kind, subject_key) do update
    -- ("sent" stays sent, unless it was about an earlier confirmation of the booking: then this answer is the first one)
    set outcome = case when public.send_list_done.outcome = 'sent' and (v_since is null or public.send_list_done.done_at >= v_since) then 'sent' else excluded.outcome end,
        done_at = now(),
        done_by = auth.uid();

  -- Only while the booking is still at the time the list showed (a move between the check and here resets the flag on purpose).
  if p_kind = 'reminder' and p_outcome = 'sent' then
    update public.appointments set reminder_sent = true
     where id = v_subject and business_id = v_business and not reminder_sent
       and round(extract(epoch from start_time))::bigint = v_stamp;
  end if;
  return true;
end;
$$;
