-- "To send today": the messages the team sends by hand, from its own WhatsApp, one tap each, with the words already written. It works with no
-- Meta approval at all; once the automatic messages are connected, the same moments are sent by themselves (and a message that already went
-- out by itself is not offered here).
--
-- Five kinds, each a moment a customer should hear from the business:
--   confirmation  a booking the team confirmed in the last three days (the customer should hear the time) and no message told them;
--   reminder      a confirmed booking in the next 36 hours (and not one the customer was told of in the last 12 hours, nor one still waiting
--                 on its confirmation message above);
--   thanks        a visit completed in the last 36 hours (one per customer): thank you, and the way to book again;
--   birthday      a customer whose birthday is today (not someone who said STOP or was switched off for marketing);
--   pickup        a product set aside for a customer that lapses in the next two days.
-- Win back (customers away for two months) stays its own list (20261214190000_today.sql).
--
-- Never twice: a message an automatic routine already sent (or has on its way) is not offered, and a reminder or birthday message sent by
-- hand here stops the automatic one for the same booking or birthday: private.dedupe_key_taken (who the routines pick) and
-- public.queue_whatsapp_message (what the worker may still send of what it picked earlier) both ask private.sent_by_hand.
--
-- The list is read by the team (send_list) and a message leaves it when the team taps "sent" or "not now" (mark_send_done). What was handled
-- is kept in send_list_done, one row per message, so that the same message does not come back. A rescheduled booking is a new message (its
-- key carries the start time); a birthday comes back next year (its key carries the year).

create table public.send_list_done (
  id          uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  contact_id  uuid not null,
  kind        text not null,
  -- "<id of the booking, visit, customer or reservation>:<a number that tells this message from the next one>".
  subject_key text not null,
  outcome     text not null,
  done_at     timestamptz not null default now(),
  done_by     uuid references auth.users (id) on delete set null,

  constraint send_list_done_kind_valid check (kind in ('confirmation', 'reminder', 'thanks', 'birthday', 'pickup')),
  constraint send_list_done_outcome_valid check (outcome in ('sent', 'skipped')),
  constraint send_list_done_key_valid check (subject_key ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:[0-9]{1,12}$'),
  constraint send_list_done_once unique (business_id, kind, subject_key),
  constraint send_list_done_contact_fkey foreign key (business_id, contact_id)
    references public.contacts (business_id, id) on delete cascade
);

create index send_list_done_contact_idx on public.send_list_done (contact_id);
create index send_list_done_recent_idx on public.send_list_done (business_id, done_at desc);

comment on table public.send_list_done is 'Messages of the "To send today" list that the team handled (sent by hand, or not now). Written through mark_send_done only.';

alter table public.send_list_done enable row level security;
create policy "Members see what was handled"
  on public.send_list_done for select to authenticated
  using (business_id = any ((select private.business_ids())::uuid[]));
revoke all on table public.send_list_done from public, anon, authenticated;
grant select on table public.send_list_done to authenticated;
grant all on table public.send_list_done to service_role;

-- A message to this customer under a dedupe key like this one went out, or is on its way (a failed one, and a reservation abandoned for five
-- minutes, did not). The pattern leaves the routine open: what a routine sent stays sent when the routine is deleted.
create or replace function private.message_went_out(p_business_id uuid, p_contact_id uuid, p_dedupe_like text)
returns boolean
language sql
stable
set search_path = ''
as $$
  select exists (
    select 1
      from public.conversations cv
      join public.messages m on m.business_id = cv.business_id and m.conversation_id = cv.id
     where cv.business_id = p_business_id
       and cv.contact_id = p_contact_id
       and m.dedupe_key like p_dedupe_like
       and m.status <> 'failed'
       and not (m.status = 'pending' and m.wamid is null and m.updated_at < now() - interval '5 minutes')
  );
$$;

-- When the booking was confirmed (or moved to a new time while confirmed): "confirmed in the last three days" cannot rest on updated_at,
-- which a note or a deposit also changes. Bookings confirmed before this migration have none and are not offered.
alter table public.appointments add column confirmed_at timestamptz;
comment on column public.appointments.confirmed_at is 'When the booking became confirmed, or was moved to another time while confirmed. Set by a trigger; emptied when it goes back to pending, is cancelled or missed.';

create or replace function private.appointments_confirmed_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.status = 'confirmed' then
    if tg_op = 'INSERT' then
      new.confirmed_at := now();
    else
      -- (from "completed" or "in progress" back to confirmed, a slip undone, it is the same confirmation as before)
      if (old.status is distinct from 'confirmed' and old.confirmed_at is null) or new.start_time is distinct from old.start_time then
        new.confirmed_at := now();
      end if;
      -- A booking taken up again after it was called off is reminded again.
      if old.status in ('cancelled', 'no_show') then
        new.reminder_sent := false;
      end if;
    end if;
  elsif new.status in ('pending', 'cancelled', 'no_show') then
    new.confirmed_at := null;
  end if;
  return new;
end;
$$;

create trigger appointments_confirmed_at
  before insert or update on public.appointments
  for each row execute function private.appointments_confirmed_at();

-- The WhatsApp assistant tells the customer "it is confirmed" in its own reply when it books and confirms by itself. That reply carries no
-- booking and no key: it is recognised as an assistant message to the customer in the quarter of an hour after the confirmation.
create or replace function private.assistant_told(p_business_id uuid, p_contact_id uuid, p_confirmed_at timestamptz)
returns boolean
language sql
stable
set search_path = ''
as $$
  select exists (
    select 1
      from public.conversations cv
      join public.messages m on m.business_id = cv.business_id and m.conversation_id = cv.id
     where cv.business_id = p_business_id
       and cv.contact_id = p_contact_id
       and m.direction = 'outbound'
       and m.assistant_turn_id is not null
       and m.status <> 'failed'
       and m.created_at >= p_confirmed_at
       and m.created_at < p_confirmed_at + interval '15 minutes'
  );
$$;

-- The bookings that wait for their "it is booked" message: confirmed in the last three days, still to come, nobody has checked in for them,
-- no message told the customer (an automatic one for this confirmation or this new time), not handled here. The reminder list leaves these out
-- (the confirmation message already says the time), and reads the same rows, so the two never list one booking at once.
create or replace function private.send_list_confirmations(p_business_id uuid)
returns table (id uuid, start_time timestamptz, service_name text, contact_id uuid, phone text, name text, key text)
language sql
stable
set search_path = ''
as $$
  select a.id, a.start_time, a.service_name, a.contact_id, c.phone_e164,
         coalesce(nullif(btrim(c.full_name), ''), c.whatsapp_profile_name, c.phone_e164),
         a.id::text || ':' || round(extract(epoch from a.start_time))::bigint
    from public.appointments a
    join public.contacts c on c.business_id = a.business_id and c.id = a.contact_id
   where a.business_id = p_business_id
     and a.status = 'confirmed'
     and a.start_time > now()
     and a.confirmed_at > now() - interval '3 days'
     and not a.reminder_sent
     and c.phone_e164 is not null
     and not exists (select 1 from public.visits v where v.business_id = a.business_id and v.appointment_id = a.id and v.status <> 'cancelled')
     and not (a.source = 'whatsapp' and private.assistant_told(a.business_id, a.contact_id, a.confirmed_at))
     and not exists (
       select 1 from public.messages m
        where m.business_id = a.business_id
          and m.dedupe_key in ('appt:booked:' || a.id::text, 'appt:rescheduled:' || a.id::text || ':' || round(extract(epoch from a.start_time))::bigint)
          and m.status <> 'failed'
          and not (m.status = 'pending' and m.wamid is null and m.updated_at < now() - interval '5 minutes')
          and m.created_at >= a.confirmed_at
     )
     -- (handled for this confirmation: a booking moved back to a time it had before, or taken up again, is news once more)
     and not exists (
       select 1 from public.send_list_done d
        where d.business_id = a.business_id and d.kind = 'confirmation'
          and d.subject_key = a.id::text || ':' || round(extract(epoch from a.start_time))::bigint
          and d.done_at >= a.confirmed_at
     );
$$;

-- Whether the message an automatic routine would send under this key was sent by hand from this list: the reminder of one booking at one
-- time (and for its current confirmation), the birthday message of one customer in one year. The routines' keys read
-- "<kind>:<routine>:<booking or customer>:<time or year>".
create or replace function private.sent_by_hand(p_business_id uuid, p_dedupe_key text)
returns boolean
language sql
stable
set search_path = ''
as $$
  select split_part(p_dedupe_key, ':', 1) in ('reminder', 'birthday')
     and exists (
       select 1 from public.send_list_done d
        where d.business_id = p_business_id
          and d.outcome = 'sent'
          and d.kind = split_part(p_dedupe_key, ':', 1)
          and d.subject_key = split_part(p_dedupe_key, ':', 3) || ':' || split_part(p_dedupe_key, ':', 4)
          and (d.kind <> 'reminder' or not exists (
            select 1 from public.appointments a
             where a.business_id = p_business_id
               and a.id = split_part(d.subject_key, ':', 1)::uuid
               and a.confirmed_at > d.done_at
          ))
     );
$$;

revoke all on function private.sent_by_hand(uuid, text) from public;
grant execute on function private.sent_by_hand(uuid, text) to service_role;

-- As before (20261202112256), and also taken when the same message was sent by hand: the routines do not pick it.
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
  or private.sent_by_hand(p_business_id, p_dedupe_key);
$$;

-- As before (20261202112256), with one more question before it reserves anything: the worker picks its customers first and sends to them in
-- batches, so the team may have sent the message by hand since it was picked.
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

-- The list, as the team of the business sees it. For each kind: how many there are in all, and the first p_limit (1 to 100; 30 if not given)
-- in the order the team should send them. Every item has "key" (what mark_send_done takes), "contact_id", "name" and "phone"; only customers
-- with a phone number are listed (one known only by a WhatsApp username cannot be written to this way).
--   confirmation, reminder: appointment_id, starts_at, service
--   thanks:                 visit_id, services, products (what the visit had, as text; either may be null)
--   birthday:               nothing more
--   pickup:                 product, quantity, until (the last day it is set aside, YYYY-MM-DD)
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

  return jsonb_build_object('confirmation', v_confirm, 'reminder', v_remind, 'thanks', v_thanks, 'birthday', v_birth, 'pickup', v_pickup);
end;
$$;

-- The team sent the message (outcome "sent") or leaves it (outcome "skipped"): it leaves the list. The key must be one this business's list
-- could carry about now (with a little room, for a tap just after midnight or a few hours late): a booking that moved, was cancelled, is no
-- longer confirmed or is far away, a visit that is not recently completed, a birthday that is not today (or yesterday), a reservation that
-- changed its last day or lapses long ago is "not on the list any more". Handling a message twice is fine ("sent" is never turned back
-- into "skipped"). A reminder sent by hand also marks the booking as reminded, as an automatic one does. Returns true. Raises: no_data_found
-- (not on the list), invalid_parameter_value (not a kind, an outcome or a key).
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
begin
  if v_business is null or not (v_business = any (private.business_ids())) then
    raise exception 'No business' using errcode = 'insufficient_privilege';
  end if;
  if p_kind is null or p_kind not in ('confirmation', 'reminder', 'thanks', 'birthday', 'pickup')
     or p_outcome is null or p_outcome not in ('sent', 'skipped')
     or p_key is null or p_key !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:[0-9]{1,12}$' then
    raise exception 'Not a message of the list' using errcode = 'invalid_parameter_value';
  end if;
  v_subject := split_part(p_key, ':', 1)::uuid;
  v_stamp := split_part(p_key, ':', 2)::bigint;
  v_today := (now() at time zone coalesce((select s.timezone from public.business_settings s where s.business_id = v_business), 'UTC'))::date;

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

-- Both read who is asking from the session (auth.uid()), so only a signed-in member can use them.
revoke all on function public.send_list(integer), public.mark_send_done(text, text, text) from public, anon, authenticated, service_role;
grant execute on function public.send_list(integer), public.mark_send_done(text, text, text) to authenticated;
revoke all on function private.message_went_out(uuid, uuid, text), private.assistant_told(uuid, uuid, timestamptz), private.send_list_confirmations(uuid) from public;
