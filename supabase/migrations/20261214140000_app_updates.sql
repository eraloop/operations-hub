-- Offers and news in the customer's app (step 12). An update the team writes (the same one that goes to WhatsApp members and
-- to the business's pages) can also go to the app: a notification on the phones of the customers who switched on "offers and
-- news", and a News card in the app for every signed-in customer.
--
-- The rules that keep customers' trust: a customer switches offers on themselves, per phone, and the day and the exact words
-- they agreed to are kept (push_subscriptions.offers_at / offers_wording); STOP on WhatsApp switches offers off; a business
-- sends at most one a day and four a month to the app, and a notification goes out only between 08:00 and 20:00 where the
-- business is (one written at night waits for the morning). Nothing here is sent without all of that.

alter table public.community_updates
  add column to_app boolean not null default false,
  -- When it goes out (after the hours rule); null: not for the app.
  add column app_send_at timestamptz,
  -- How many customers had offers switched on when it was queued.
  add column app_recipients integer,
  add constraint community_updates_app_valid check (to_app = (app_send_at is not null) and (app_recipients is null or app_recipients >= 0));

comment on column public.community_updates.to_app is
  'Also sent to the customers'' app (notification for those with offers on, a News card for everyone signed in). Set only by queue_app_update.';

-- ---------------------------------------------------------------------------
-- What the owner may send, and when it goes
-- ---------------------------------------------------------------------------

-- A moment moved into the sending hours (08:00 to 20:00 where the business is): earlier than 08:00 waits for 08:00, 20:00
-- or later waits for 08:00 the next day.
create or replace function private.app_update_window(p_business_id uuid, p_at timestamptz)
returns timestamptz
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_tz    text;
  v_local timestamp;
begin
  select coalesce(s.timezone, 'UTC') into v_tz from public.business_settings s where s.business_id = p_business_id;
  v_tz := coalesce(v_tz, 'UTC');
  v_local := p_at at time zone v_tz;
  if v_local::time < time '08:00' then
    return (v_local::date + time '08:00') at time zone v_tz;
  elsif v_local::time >= time '20:00' then
    return ((v_local::date + 1) + time '08:00') at time zone v_tz;
  end if;
  return p_at;
end;
$$;

-- The plan for an update meant for a moment: when it really goes, who would be told, and whether the day or the month is
-- already full (reason: day_taken, month_full, app_off; null: it can go).
create or replace function private.app_update_plan(p_business_id uuid, p_at timestamptz, out send_at timestamptz, out recipients integer, out reason text, out month_count integer)
returns record
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_tz        text;
  v_on        boolean;
  v_day_count integer;
begin
  select coalesce(s.timezone, 'UTC'), s.customer_app_enabled into v_tz, v_on from public.business_settings s where s.business_id = p_business_id;
  send_at := private.app_update_window(p_business_id, coalesce(p_at, now()));
  select count(distinct p.contact_id)::integer into recipients from public.push_subscriptions p where p.business_id = p_business_id and p.offers;
  select count(*) filter (where (u.app_send_at at time zone v_tz)::date = (send_at at time zone v_tz)::date)::integer,
         count(*) filter (where date_trunc('month', u.app_send_at at time zone v_tz) = date_trunc('month', send_at at time zone v_tz))::integer
    into v_day_count, month_count
    from public.community_updates u
   where u.business_id = p_business_id and u.to_app;
  reason := case
    when not coalesce(v_on, false) then 'app_off'
    when v_day_count >= 1 then 'day_taken'
    when month_count >= 4 then 'month_full'
  end;
end;
$$;

-- For the team before they send: the same plan, nothing written.
create or replace function public.app_update_check(p_send_at timestamptz default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_business uuid := private.current_business_id();
  v_plan     record;
begin
  if v_business is null or not (v_business = any (private.business_ids())) then
    raise exception 'No business' using errcode = 'insufficient_privilege';
  end if;
  select * into v_plan from private.app_update_plan(v_business, p_send_at);
  return jsonb_build_object('send_at', v_plan.send_at, 'recipients', v_plan.recipients, 'reason', v_plan.reason, 'month_count', v_plan.month_count);
end;
$$;

-- The update goes to the app: it is written (with what carried it elsewhere), and a message is queued for every phone with
-- offers on, to go out at the time that is allowed. Raises (check_violation) with a hint: app_off, day_taken, month_full.
create or replace function public.queue_app_update(
  p_body text, p_photo_url text, p_campaign_id uuid, p_post_id uuid, p_send_at timestamptz default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_business uuid := private.current_business_id();
  v_plan     record;
  v_id       uuid;
  v_who      integer;
begin
  if v_business is null or not (v_business = any (private.business_ids())) then
    raise exception 'No business' using errcode = 'insufficient_privilege';
  end if;
  -- One at a time per business: two updates sent together cannot both take the day.
  perform pg_advisory_xact_lock(hashtextextended('app_update:' || v_business::text, 0));
  select * into v_plan from private.app_update_plan(v_business, p_send_at);
  if v_plan.reason is not null then
    raise exception 'This update cannot go to the app now (%)', v_plan.reason using errcode = 'check_violation', hint = v_plan.reason;
  end if;

  insert into public.community_updates (business_id, body, photo_url, campaign_id, social_post_id, created_by, to_app, app_send_at, app_recipients)
  values (v_business, btrim(p_body), p_photo_url, p_campaign_id, p_post_id, auth.uid(), true, v_plan.send_at, v_plan.recipients)
  returning id into v_id;

  insert into public.push_outbox (subscription_id, business_id, kind, dedupe_key, payload, send_after, expires_at)
  select s.id, s.business_id, 'offer', format('update:%s', v_id),
         jsonb_build_object('update_id', v_id, 'text', left(regexp_replace(btrim(p_body), '\s+', ' ', 'g'), 200)),
         v_plan.send_at, v_plan.send_at + interval '12 hours'
    from public.push_subscriptions s
   where s.business_id = v_business and s.offers
  on conflict (subscription_id, dedupe_key) do nothing;
  get diagnostics v_who = row_count;

  return jsonb_build_object('id', v_id, 'send_at', v_plan.send_at, 'recipients', v_plan.recipients, 'phones', v_who);
end;
$$;

-- An update that is deleted before it goes out does not go.
create or replace function private.app_update_deleted()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.push_outbox o where o.kind = 'offer' and o.status = 'queued' and o.business_id = old.business_id and o.payload ->> 'update_id' = old.id::text;
  return old;
end;
$$;

create trigger app_update_deleted before delete on public.community_updates
  for each row when (old.to_app) execute function private.app_update_deleted();

-- ---------------------------------------------------------------------------
-- The customer's switch (per phone), and STOP
-- ---------------------------------------------------------------------------

-- This phone agrees (or stops agreeing) to offers and news. Agreeing keeps the day and the exact words the customer saw.
-- Returns whether the phone was found (the customer's own).
create or replace function public.set_push_offers(p_business_id uuid, p_session_hash bytea, p_endpoint text, p_on boolean, p_wording text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_contact uuid;
  v_id      uuid;
begin
  select ps.contact_id into v_contact from private.push_session(p_business_id, p_session_hash) ps;
  if v_contact is null then
    return false;
  end if;
  if p_on and (p_wording is null or btrim(p_wording) = '' or char_length(p_wording) > 600) then
    raise exception 'The words the customer agreed to are needed' using errcode = 'invalid_parameter_value';
  end if;
  update public.push_subscriptions s
     set offers = p_on,
         offers_at = case when p_on then now() end,
         offers_wording = case when p_on then btrim(p_wording) end
   where s.business_id = p_business_id and s.contact_id = v_contact and s.endpoint = p_endpoint
  returning s.id into v_id;
  if v_id is null then
    return false;
  end if;
  if not p_on then
    delete from public.push_outbox o where o.subscription_id = v_id and o.kind = 'offer' and o.status = 'queued';
  end if;
  return true;
end;
$$;

-- A customer who says STOP (or whom the team marks as not wanting marketing) no longer gets offers in the app: every phone of
-- theirs has them switched off, and what waited for them is dropped. A stop that arrives late, older than the customer's own
-- agreement in the app, does not undo that agreement (p_stopped_at). Not for reminders and rewards: they are not marketing.
create or replace function private.app_offers_stop(p_contact_id uuid, p_stopped_at timestamptz default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.push_outbox o
   using public.push_subscriptions s
   where o.subscription_id = s.id and s.contact_id = p_contact_id and s.offers and (p_stopped_at is null or s.offers_at <= p_stopped_at)
     and o.kind = 'offer' and o.status = 'queued';
  update public.push_subscriptions s
     set offers = false, offers_at = null, offers_wording = null
   where s.contact_id = p_contact_id and s.offers and (p_stopped_at is null or s.offers_at <= p_stopped_at);
end;
$$;

-- As in 20261203100000_whatsapp_marketing_stop.sql, plus the app's offers (the stop counts even for a customer who had
-- never agreed to WhatsApp marketing: their offers in the app were a separate agreement).
create or replace function private.stop_marketing(p_contact_id uuid, p_stopped_at timestamptz)
returns void
language plpgsql
set search_path = ''
as $$
begin
  update public.contacts c
     set marketing_opt_in     = false,
         marketing_stopped_at = p_stopped_at
   where c.id = p_contact_id
     and c.marketing_opt_in
     and (c.marketing_opt_in_changed_at is null or c.marketing_opt_in_changed_at <= p_stopped_at);
  perform private.app_offers_stop(p_contact_id, p_stopped_at);
end;
$$;

-- As in 20261211120000_community_updates.sql, plus the app's offers.
create or replace function private.messages_opt_out_keywords()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_text    text;
  v_contact uuid;
begin
  -- Compare ignoring case, accents, surrounding whitespace and punctuation ("Stop!" = STOP, "Arrêt" = ARRET).
  v_text := private.fold_keyword(new.content);
  if v_text = '' then
    return null;
  end if;

  if v_text = 'STOP' or exists (
    select 1
      from public.business_settings s
     cross join lateral unnest(s.opt_out_keywords) as k(keyword)
     where s.business_id = new.business_id
       and private.fold_keyword(k.keyword) = v_text
  ) then
    update public.contacts ct
       set marketing_opt_in = false
      from public.conversations c
     where c.id = new.conversation_id
       and ct.id = c.contact_id
       and ct.marketing_opt_in;
    select c.contact_id into v_contact from public.conversations c where c.id = new.conversation_id;
    if v_contact is not null then
      perform private.app_offers_stop(v_contact);
    end if;
  end if;

  return null;
end;
$$;

-- The team turning a customer's consent off by hand ends their offers in the app too.
create or replace function private.offers_off_on_consent_off()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.app_offers_stop(new.id);
  return null;
end;
$$;

create trigger offers_off_on_consent_off after update of marketing_opt_in on public.contacts
  for each row when (old.marketing_opt_in and not new.marketing_opt_in)
  execute function private.offers_off_on_consent_off();

-- ---------------------------------------------------------------------------
-- What the app shows: the latest updates sent to it (for any signed-in customer; the server checks the sign-in)
-- ---------------------------------------------------------------------------

create or replace function public.customer_news(p_business_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', n.id, 'body', n.body, 'photo_url', n.photo_url, 'at', n.app_send_at) order by n.app_send_at desc), '[]'::jsonb)
    from (
      select u.id, u.body, u.photo_url, u.app_send_at
        from public.community_updates u
        join public.business_settings s on s.business_id = u.business_id
        join public.businesses b on b.id = u.business_id
       where u.business_id = p_business_id and u.to_app and u.app_send_at <= now() and u.app_send_at > now() - interval '60 days'
         and s.customer_app_enabled and b.status = 'active'
       order by u.app_send_at desc
       limit 3
    ) n;
$$;

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------

revoke all on function
  private.app_update_window(uuid, timestamptz), private.app_update_plan(uuid, timestamptz), private.app_update_deleted(),
  private.app_offers_stop(uuid, timestamptz), private.offers_off_on_consent_off(),
  public.app_update_check(timestamptz), public.queue_app_update(text, text, uuid, uuid, timestamptz),
  public.set_push_offers(uuid, bytea, text, boolean, text), public.customer_news(uuid)
from public, anon, authenticated;

grant execute on function public.app_update_check(timestamptz), public.queue_app_update(text, text, uuid, uuid, timestamptz) to authenticated, service_role;
grant execute on function public.set_push_offers(uuid, bytea, text, boolean, text), public.customer_news(uuid) to service_role;
