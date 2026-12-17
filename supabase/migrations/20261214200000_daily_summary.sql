-- The owner's morning email: yesterday's money and visits, today's bookings, and what needs them. Sent once a day, after 07:00 in the
-- business's own time (the app's hourly job asks which businesses are due), to the business's owners, when the business has something to say.
-- On for every business; the owner turns it off in Settings.

alter table public.business_settings
  add column daily_summary_enabled boolean not null default true,
  add column daily_summary_last_on date;

-- The same summary on WhatsApp, to the owner's own number: the owner types it in Settings, proves it is theirs by sending MY SUMMARY from it to the
-- business's number (the app sees who the message is from), and switches it on. It goes out as an approved template message (a business may only
-- write first with one), from the business's own WhatsApp: the business pays Meta for each message. Sent to nobody else, and not kept in the inbox
-- (the team reads the inbox; the summary has the money in it). The number lives in a table of its own that only the owner can read (the team can
-- read the business's settings, and must not read this).
create table public.owner_summary_whatsapp (
  business_id uuid primary key references public.businesses (id) on delete cascade,
  -- The owner's own WhatsApp number.
  phone_e164  text not null,
  enabled     boolean not null default false,
  -- When a message from that number proved it is theirs (written by the database only; a new number takes it away).
  verified_at timestamptz,
  -- The owner who typed the number: it is sent to only while they are still an owner.
  set_by      uuid references auth.users (id) on delete set null,
  updated_at  timestamptz not null default now(),

  constraint owner_summary_whatsapp_phone_valid check (phone_e164 ~ '^\+[1-9][0-9]{6,14}$')
);

comment on table public.owner_summary_whatsapp is 'The owner''s own WhatsApp number for the morning summary, and whether it is proved and on. Owner-only: the team does not read it.';

create or replace function private.owner_summary_whatsapp_set()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' or new.phone_e164 is distinct from old.phone_e164 then
    new.verified_at := null;
  end if;
  -- The owner who last changed it vouches for it (the summary is sent while they are an owner).
  if auth.uid() is not null then
    new.set_by := auth.uid();
  end if;
  new.updated_at := now();
  return new;
end;
$$;

create trigger owner_summary_whatsapp_set before insert or update on public.owner_summary_whatsapp
  for each row execute function private.owner_summary_whatsapp_set();

alter table public.owner_summary_whatsapp enable row level security;
create policy "Owners read their summary number" on public.owner_summary_whatsapp for select to authenticated
  using (business_id = any ((select private.owned_business_ids())::uuid[]));
create policy "Owners add their summary number" on public.owner_summary_whatsapp for insert to authenticated
  with check (business_id = any ((select private.owned_business_ids())::uuid[]));
create policy "Owners change their summary number" on public.owner_summary_whatsapp for update to authenticated
  using (business_id = any ((select private.owned_business_ids())::uuid[]))
  with check (business_id = any ((select private.owned_business_ids())::uuid[]));
create policy "Owners remove their summary number" on public.owner_summary_whatsapp for delete to authenticated
  using (business_id = any ((select private.owned_business_ids())::uuid[]));
revoke all on table public.owner_summary_whatsapp from public, anon, authenticated;
grant select, delete on table public.owner_summary_whatsapp to authenticated;
grant insert (business_id, phone_e164, enabled), update (phone_e164, enabled) on table public.owner_summary_whatsapp to authenticated;
grant all on table public.owner_summary_whatsapp to service_role;

comment on column public.business_settings.daily_summary_enabled is 'The owners get an email every morning with yesterday and today. The owner turns it off in Settings.';
comment on column public.business_settings.daily_summary_last_on is 'The business day (its own time) of the last summary claimed (sent, or nothing to say): one a day.';

-- The businesses that exist now start tomorrow, not with a "good morning" in the middle of the day of the update.
update public.business_settings set daily_summary_last_on = (now() at time zone coalesce(timezone, 'UTC'))::date;

grant update (daily_summary_enabled) on table public.business_settings to authenticated;

-- The businesses whose summary is due: active, between 07:00 and 12:00 where they are (a morning email), not done today, with an owner who has
-- joined, and the email on or the owner's WhatsApp number deliverable (proved, on, WhatsApp connected, and the owner who typed it still an owner).
create or replace function public.daily_summaries_due()
returns table (business_id uuid, business_name text, time_zone text, local_date date, owner_emails text[], email_enabled boolean, whatsapp_to text, whatsapp_language text)
language sql
stable
security definer
set search_path = ''
as $$
  select s.business_id, coalesce(nullif(btrim(s.business_name), ''), b.name), coalesce(s.timezone, 'UTC'),
         (now() at time zone coalesce(s.timezone, 'UTC'))::date,
         (select coalesce(array_agg(u.email::text order by u.email), '{}')
            from public.business_members m
            join auth.users u on u.id = m.user_id
           where m.business_id = s.business_id and m.role = 'owner' and m.joined_at is not null and u.email is not null),
         s.daily_summary_enabled,
         w.to_number,
         s.customer_language::text
    from public.business_settings s
    join public.businesses b on b.id = s.business_id
    left join lateral (
      select ow.phone_e164 as to_number
        from public.owner_summary_whatsapp ow
       where ow.business_id = s.business_id and ow.enabled and ow.verified_at is not null and s.whatsapp_phone_number_id is not null
         and exists (select 1 from public.business_members m where m.business_id = s.business_id and m.user_id = ow.set_by and m.role = 'owner' and m.joined_at is not null)
    ) w on true
   where b.status = 'active'
     and (s.daily_summary_enabled or w.to_number is not null)
     and extract(hour from now() at time zone coalesce(s.timezone, 'UTC')) between 7 and 11
     and (s.daily_summary_last_on is null or s.daily_summary_last_on < (now() at time zone coalesce(s.timezone, 'UTC'))::date)
     and exists (
       select 1 from public.business_members m join auth.users u on u.id = m.user_id
        where m.business_id = s.business_id and m.role = 'owner' and m.joined_at is not null and u.email is not null)
     and private.is_service_role()
   order by s.business_id;
$$;

-- What a business's morning email says (service role only): yesterday and today in the business's own days. Every number is a count or an
-- amount in francs; "paid" is what was paid at the visits completed yesterday (after discounts).
create or replace function public.daily_summary(p_business_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_tz        text;
  v_today     date;
  v_from      timestamptz;
  v_mid       timestamptz;
  v_to        timestamptz;
  v_oldest    timestamptz;
  v_whatsapp  boolean;
begin
  if not private.is_service_role() then
    raise exception 'Not allowed' using errcode = 'insufficient_privilege';
  end if;
  -- (as the Overview's alert: Meta ended it with a reason, Meta has a message, or its access ends within a week)
  select coalesce(s.timezone, 'UTC'),
         (s.whatsapp_disconnected_at is not null and nullif(btrim(coalesce(s.whatsapp_disconnect_reason, '')), '') is not null)
           or nullif(btrim(coalesce(s.whatsapp_notice, '')), '') is not null
           or (s.whatsapp_phone_number_id is not null and s.whatsapp_access_ends_at is not null and s.whatsapp_access_ends_at < now() + interval '7 days')
    into v_tz, v_whatsapp
    from public.business_settings s join public.businesses b on b.id = s.business_id
   where s.business_id = p_business_id and b.status = 'active';
  if not found then
    return null;
  end if;
  v_today := (now() at time zone v_tz)::date;
  v_mid := v_today::timestamp at time zone v_tz;          -- the start of today
  v_from := (v_today - 1)::timestamp at time zone v_tz;   -- the start of yesterday
  v_to := (v_today + 1)::timestamp at time zone v_tz;     -- the end of today
  -- (since the customer's own last message: a reply from the team does not make the wait shorter)
  select min(coalesce(ct.last_customer_message_at, c.last_message_at)) into v_oldest
    from public.conversations c join public.contacts ct on ct.id = c.contact_id
   where c.business_id = p_business_id and c.unread_count > 0 and not c.is_archived;

  return jsonb_build_object(
    'day', (v_today - 1),
    'visits', (select count(*) from public.visits v where v.business_id = p_business_id and v.status = 'completed' and v.completed_at >= v_from and v.completed_at < v_mid),
    'paid', coalesce((select sum(private.visit_paid(v.id)) from public.visits v where v.business_id = p_business_id and v.status = 'completed' and v.completed_at >= v_from and v.completed_at < v_mid), 0),
    -- (people who came for the first time yesterday: not every contact made by a message or an import)
    'new_customers', (select count(distinct v.contact_id) from public.visits v
                       where v.business_id = p_business_id and v.status = 'completed' and v.completed_at >= v_from and v.completed_at < v_mid
                         and not exists (select 1 from public.visits p where p.contact_id = v.contact_id and p.status = 'completed' and p.completed_at < v_from)),
    -- (packages sold yesterday, net of what was given back: money in, as the analytics count it)
    'packages_sold', (select count(*) from public.customer_packages cp where cp.business_id = p_business_id and cp.sold_at >= v_from and cp.sold_at < v_mid),
    'packages_amount', coalesce((select sum(cp.price_paid - coalesce(cp.refunded_amount, 0)) from public.customer_packages cp where cp.business_id = p_business_id and cp.sold_at >= v_from and cp.sold_at < v_mid), 0),
    'no_shows', (select count(*) from public.appointments a where a.business_id = p_business_id and a.status = 'no_show' and a.start_time >= v_from and a.start_time < v_mid),
    'today_bookings', (select count(*) from public.appointments a where a.business_id = p_business_id and a.status in ('pending', 'confirmed') and a.start_time >= v_mid and a.start_time < v_to),
    'first_booking_at', (select min(a.start_time) from public.appointments a where a.business_id = p_business_id and a.status in ('pending', 'confirmed') and a.start_time >= now() and a.start_time < v_to),
    'to_confirm', (select count(*) from public.appointments a where a.business_id = p_business_id and a.status = 'pending' and a.start_time >= now() and a.start_time < now() + interval '14 days'),
    'unanswered', (select count(*) from public.conversations c where c.business_id = p_business_id and c.unread_count > 0 and not c.is_archived),
    'oldest_unanswered_at', v_oldest,
    'bad_reviews', (select count(*) from public.reviews r where r.business_id = p_business_id and r.rating <= 3 and r.resolved_at is null),
    'failed_posts', (select count(*) from public.social_posts p where p.business_id = p_business_id and p.status = 'failed'),
    'rewards_waiting', (select count(*) from public.reward_grants g where g.business_id = p_business_id and g.status = 'pending'),
    'low_stock', (select count(*) from public.catalog_items i
                   where i.business_id = p_business_id and i.item_type = 'product' and i.is_active and i.archived_at is null
                     and i.stock_quantity is not null and i.stock_quantity <= i.low_stock_threshold),
    'whatsapp_problem', coalesce(v_whatsapp, false)
  );
end;
$$;

-- The app takes this business day before it sends (so that two runs at once cannot both write): true when it is ours, false when it was
-- taken already (by another run, or earlier today).
create or replace function public.claim_daily_summary(p_business_id uuid, p_on date)
returns boolean
language sql
security definer
set search_path = ''
as $$
  with taken as (
    update public.business_settings s
       set daily_summary_last_on = p_on
     where s.business_id = p_business_id and private.is_service_role()
       and (s.daily_summary_last_on is null or s.daily_summary_last_on < p_on)
    returning 1)
  select exists (select 1 from taken);
$$;

-- Nothing could be sent (nobody was reached, or the numbers could not be read): the day is given back, so that the next hour tries again.
create or replace function public.unclaim_daily_summary(p_business_id uuid, p_on date)
returns boolean
language sql
security definer
set search_path = ''
as $$
  with given as (
    update public.business_settings s
       set daily_summary_last_on = p_on - 1
     where s.business_id = p_business_id and private.is_service_role() and s.daily_summary_last_on = p_on
    returning 1)
  select exists (select 1 from given);
$$;

-- A message came from this number to the business's WhatsApp (service role only: the app, after Meta's webhook): when it is the number the owner
-- typed, it is proved. The number is digits only (as WhatsApp gives it, with or without a leading plus). Returns {"matches": true when it is that
-- number, "newly": true when this proved it just now}.
create or replace function public.verify_summary_whatsapp(p_business_id uuid, p_phone text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_number   text;
  v_verified timestamptz;
  v_digits   text := regexp_replace(coalesce(p_phone, ''), '^\+', '');
begin
  if not private.is_service_role() then
    raise exception 'Not allowed' using errcode = 'insufficient_privilege';
  end if;
  if v_digits !~ '^[1-9][0-9]{6,14}$' then
    return jsonb_build_object('matches', false, 'newly', false);
  end if;
  select ow.phone_e164, ow.verified_at into v_number, v_verified
    from public.owner_summary_whatsapp ow join public.businesses b on b.id = ow.business_id
   where ow.business_id = p_business_id and b.status = 'active' and ow.phone_e164 = '+' || v_digits
     -- (the owner who typed it must still be an owner: one who left no longer gets the summary on request either)
     and exists (select 1 from public.business_members m where m.business_id = ow.business_id and m.user_id = ow.set_by and m.role = 'owner' and m.joined_at is not null);
  if not found then
    return jsonb_build_object('matches', false, 'newly', false);
  end if;
  if v_verified is null then
    update public.owner_summary_whatsapp set verified_at = now() where business_id = p_business_id and verified_at is null and phone_e164 = v_number;
  end if;
  return jsonb_build_object('matches', true, 'newly', v_verified is null);
end;
$$;

revoke all on function public.daily_summaries_due(), public.daily_summary(uuid), public.claim_daily_summary(uuid, date), public.unclaim_daily_summary(uuid, date), public.verify_summary_whatsapp(uuid, text) from public, anon, authenticated;
grant execute on function public.daily_summaries_due(), public.daily_summary(uuid), public.claim_daily_summary(uuid, date), public.unclaim_daily_summary(uuid, date), public.verify_summary_whatsapp(uuid, text) to service_role;

-- Every hour the app is asked; it sends to the businesses whose morning has come (Vault secrets "site_url" and "worker_secret", as for the
-- plan reminders: without them nothing happens).
select cron.schedule('hub-daily-summary', '23 * * * *', $job$ select private.invoke_app('/api/jobs/daily-summary') $job$);
