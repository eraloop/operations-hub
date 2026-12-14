-- Notifications on the customer's phone: a reminder before an appointment, and "you earned a reward". A customer who is
-- signed in switches them on from the app (their phone asks first); they stop with one tap, with signing out of that
-- phone, or when the business turns the app off.
--
-- What is kept: the phone's address at its push service (Google, Mozilla, Apple or Microsoft: nothing else is accepted)
-- and the two keys that phone made for us. The server sends from a queue: every message is one row per phone, made
-- once (a key says what it is about), claimed with a lease so that two runs never send the same one, and tried again
-- a few times when the push service is slow. A phone the push service no longer knows is forgotten.
--
-- Two switches per phone, each with the day it was switched on: reminders (about the customer's own visits and
-- rewards) and offers (what the business wants to tell them: switched on only by the customer, with the words they saw).
-- The offers are sent from step 12; the switch and its record are here so that nothing is ever sent without it.

-- ---------------------------------------------------------------------------
-- The server's key pair (made once, on first use; a lost pair would silence every phone). It lives in the public
-- schema, with nobody allowed to read it, because that is what a backup keeps: a restore brings it back.
-- ---------------------------------------------------------------------------

create table public.push_server_keys (
  only_row    boolean primary key default true check (only_row),
  -- 65 bytes (the point) and 32 bytes (the secret), base64url without padding.
  public_key  text not null check (public_key ~ '^[A-Za-z0-9_-]{87}$'),
  private_key text not null check (private_key ~ '^[A-Za-z0-9_-]{43}$'),
  created_at  timestamptz not null default now()
);
alter table public.push_server_keys enable row level security;
revoke all on table public.push_server_keys from public, anon, authenticated;
grant all on table public.push_server_keys to service_role;

comment on table public.push_server_keys is
  'The one key pair the server signs notifications with (VAPID). Read and written by the server only, through push_keys() and save_push_keys().';

create or replace function public.push_keys()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object('public_key', k.public_key, 'private_key', k.private_key) from public.push_server_keys k;
$$;

-- The first pair wins: whoever is second is handed the first one's.
create or replace function public.save_push_keys(p_public text, p_private text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.push_server_keys (public_key, private_key) values (p_public, p_private) on conflict do nothing;
  return public.push_keys();
end;
$$;

-- ---------------------------------------------------------------------------
-- Phones
-- ---------------------------------------------------------------------------

alter table public.customer_sessions add column installed_at timestamptz;
comment on column public.customer_sessions.installed_at is
  'When this session was first used from the app on the phone''s home screen (not in a browser tab).';

create table public.push_subscriptions (
  id             uuid primary key default gen_random_uuid(),
  business_id    uuid not null references public.businesses (id) on delete cascade,
  contact_id     uuid not null,
  -- The sign-in this phone belongs to: when it ends (signing out, sign-in turned off, a new number), so does this.
  session_id     uuid not null references public.customer_sessions (id) on delete cascade,
  endpoint       text not null,
  p256dh         text not null,
  auth           text not null,
  reminders      boolean not null default true,
  reminders_at   timestamptz not null default now(),
  offers         boolean not null default false,
  offers_at      timestamptz,
  -- The words the customer saw when they switched offers on.
  offers_wording text,
  created_at     timestamptz not null default now(),
  last_sent_at   timestamptz,

  constraint push_subscriptions_endpoint_key unique (endpoint),
  constraint push_subscriptions_contact_fkey foreign key (business_id, contact_id)
    references public.contacts (business_id, id) on delete cascade,
  -- Only the push services of the big browsers: the server sends to this address, so it must never be anyone else's.
  constraint push_subscriptions_endpoint_valid check (
    length(endpoint) <= 2048
    and endpoint ~ '^https://(fcm\.googleapis\.com|([a-z0-9-]+\.)*push\.services\.mozilla\.com|([a-z0-9-]+\.)*push\.apple\.com|([a-z0-9-]+\.)*notify\.windows\.com)/[^\s]+$'
  ),
  constraint push_subscriptions_keys_valid check (p256dh ~ '^[A-Za-z0-9_-]{87}$' and auth ~ '^[A-Za-z0-9_-]{22}$'),
  constraint push_subscriptions_offers_recorded check (not offers or (offers_at is not null and offers_wording is not null))
);

create index push_subscriptions_contact_idx on public.push_subscriptions (business_id, contact_id);
create index push_subscriptions_session_idx on public.push_subscriptions (session_id);

comment on table public.push_subscriptions is
  'A customer''s phone that agreed to notifications. Secrets (address and keys): written and read by the server only.';

-- One message to one phone.
create table public.push_outbox (
  id              uuid primary key default gen_random_uuid(),
  subscription_id uuid not null references public.push_subscriptions (id) on delete cascade,
  business_id     uuid not null references public.businesses (id) on delete cascade,
  -- reminder (an appointment is near), reward (one was earned), offer (from step 12)
  kind            text not null,
  -- What it is about: the same message is never made twice for a phone.
  dedupe_key      text not null,
  -- What the words need (the server writes them, in the business's language, when it sends).
  payload         jsonb not null,
  status          text not null default 'queued',
  send_after      timestamptz not null default now(),
  -- Not sent after this: it would be stale.
  expires_at      timestamptz not null,
  attempts        integer not null default 0,
  lease_until     timestamptz,
  lease_token     uuid,
  last_error      text,
  created_at      timestamptz not null default now(),
  done_at         timestamptz,

  constraint push_outbox_dedupe_key unique (subscription_id, dedupe_key),
  constraint push_outbox_kind_valid check (kind in ('reminder', 'reward', 'offer')),
  constraint push_outbox_status_valid check (status in ('queued', 'sent', 'failed', 'skipped')),
  constraint push_outbox_payload_valid check (jsonb_typeof(payload) = 'object')
);

create index push_outbox_due_idx on public.push_outbox (send_after) where status = 'queued';
create index push_outbox_done_idx on public.push_outbox (done_at) where done_at is not null;
create index push_outbox_business_idx on public.push_outbox (business_id);

comment on table public.push_outbox is
  'Notifications waiting to go out, one per phone. Claimed with a lease (claim_push_batch) and finished (finish_push) by the server.';

alter table public.push_subscriptions enable row level security;
alter table public.push_outbox enable row level security;
revoke all on table public.push_subscriptions, public.push_outbox from public, anon, authenticated;
grant all on table public.push_subscriptions, public.push_outbox to service_role;

-- ---------------------------------------------------------------------------
-- A phone's sign-in ending ends its notifications (signing out, sign-in turned off, a new number: all revoke it)
-- ---------------------------------------------------------------------------

create or replace function private.push_session_ended()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.push_subscriptions where session_id = new.id;
  return new;
end;
$$;

create trigger push_session_ended after update of revoked_at on public.customer_sessions
  for each row when (old.revoked_at is null and new.revoked_at is not null)
  execute function private.push_session_ended();

-- ---------------------------------------------------------------------------
-- The customer's own phone (the server asks with the session's hash, like the sign-in functions)
-- ---------------------------------------------------------------------------

-- The signed-in session: its id and customer; nothing when it is unknown, ended, expired, or the business has the app off.
create or replace function private.push_session(p_business_id uuid, p_session_hash bytea, out session_id uuid, out contact_id uuid)
returns record
language sql
stable
security definer
set search_path = ''
as $$
  select s.id, s.contact_id
    from public.customer_sessions s
    join public.business_settings bs on bs.business_id = s.business_id
    join public.businesses b on b.id = s.business_id
   where s.business_id = p_business_id and s.token_hash = p_session_hash
     and s.revoked_at is null and s.expires_at > now()
     and b.status = 'active' and bs.customer_app_enabled;
$$;

-- This phone agrees to reminders and rewards. Raises: no_data_found/no_session (not signed in here),
-- 23514/endpoint_taken (this address belongs to another business's app). A customer keeps at most five phones.
create or replace function public.save_push_subscription(p_business_id uuid, p_session_hash bytea, p_endpoint text, p_p256dh text, p_auth text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_session  uuid;
  v_contact  uuid;
  v_existing public.push_subscriptions;
  v_id       uuid;
begin
  select ps.session_id, ps.contact_id into v_session, v_contact from private.push_session(p_business_id, p_session_hash) ps;
  if v_session is null then
    raise exception 'Not signed in' using errcode = 'no_data_found', hint = 'no_session';
  end if;
  select * into v_existing from public.push_subscriptions where endpoint = p_endpoint for update;
  if found and v_existing.business_id <> p_business_id then
    raise exception 'This phone belongs to another app' using errcode = 'check_violation', hint = 'endpoint_taken';
  end if;

  insert into public.push_subscriptions (business_id, contact_id, session_id, endpoint, p256dh, auth)
  values (p_business_id, v_contact, v_session, p_endpoint, p_p256dh, p_auth)
  on conflict (endpoint) do update
     set contact_id = excluded.contact_id,
         session_id = excluded.session_id,
         p256dh     = excluded.p256dh,
         auth       = excluded.auth,
         -- Another person on the same phone: what the one agreed to is not the other's.
         reminders      = case when public.push_subscriptions.contact_id = excluded.contact_id then public.push_subscriptions.reminders else true end,
         reminders_at   = case when public.push_subscriptions.contact_id = excluded.contact_id then public.push_subscriptions.reminders_at else now() end,
         offers         = case when public.push_subscriptions.contact_id = excluded.contact_id then public.push_subscriptions.offers else false end,
         offers_at      = case when public.push_subscriptions.contact_id = excluded.contact_id then public.push_subscriptions.offers_at else null end,
         offers_wording = case when public.push_subscriptions.contact_id = excluded.contact_id then public.push_subscriptions.offers_wording else null end
  returning id into v_id;

  delete from public.push_subscriptions d
   where d.id in (
     -- The one just saved stays, with the four newest of the others.
     select p.id from public.push_subscriptions p
      where p.business_id = p_business_id and p.contact_id = v_contact and p.id <> v_id
      order by p.created_at desc, p.id
     offset 4
   );
  return v_id;
end;
$$;

-- Whether this phone (by its address) is on for the signed-in customer, and its switches; null when it is not.
create or replace function public.push_subscription_state(p_business_id uuid, p_session_hash bytea, p_endpoint text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object('reminders', s.reminders, 'offers', s.offers)
    from private.push_session(p_business_id, p_session_hash) ps
    join public.push_subscriptions s on s.business_id = p_business_id and s.contact_id = ps.contact_id and s.endpoint = p_endpoint
     -- (a phone kept from a sign-in that has since been replaced is no longer on)
     and s.session_id = ps.session_id;
$$;

-- This phone stops (the customer's own: another customer's phone is not theirs to end).
create or replace function public.remove_push_subscription(p_business_id uuid, p_session_hash bytea, p_endpoint text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_contact uuid;
  v_n       integer;
begin
  select ps.contact_id into v_contact from private.push_session(p_business_id, p_session_hash) ps;
  if v_contact is null then
    return false;
  end if;
  delete from public.push_subscriptions s where s.business_id = p_business_id and s.contact_id = v_contact and s.endpoint = p_endpoint;
  get diagnostics v_n = row_count;
  return v_n > 0;
end;
$$;

-- A phone signs in again (a new link or code) while it still holds an earlier sign-in: the earlier one ends, so no sign-in
-- is left behind that nobody can reach or sign out of. The same customer keeps their notifications on this phone (they
-- move to the new sign-in); a different customer on the same phone does not inherit them: they end with the old one.
create or replace function public.replace_customer_session(p_business_id uuid, p_old_hash bytea, p_new_hash bytea)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_old public.customer_sessions;
  v_new public.customer_sessions;
begin
  if p_old_hash is null or p_new_hash is null or p_old_hash = p_new_hash then
    return;
  end if;
  select * into v_old from public.customer_sessions s where s.business_id = p_business_id and s.token_hash = p_old_hash and s.revoked_at is null for update;
  if not found then
    return;
  end if;
  select * into v_new from public.customer_sessions s where s.business_id = p_business_id and s.token_hash = p_new_hash and s.revoked_at is null;
  if found and v_new.contact_id = v_old.contact_id then
    update public.push_subscriptions p set session_id = v_new.id where p.session_id = v_old.id;
  end if;
  update public.customer_sessions s set revoked_at = now() where s.id = v_old.id;
end;
$$;

-- The app was opened from the phone's home screen (not a browser tab): the owner's count of installed apps.
create or replace function public.note_app_opened(p_business_id uuid, p_session_hash bytea)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.customer_sessions s set installed_at = now()
   where s.business_id = p_business_id and s.token_hash = p_session_hash and s.installed_at is null
     and s.revoked_at is null and s.expires_at > now();
$$;

-- ---------------------------------------------------------------------------
-- Making the messages
-- ---------------------------------------------------------------------------

-- A message for each phone of the customer whose switch for this kind is on (offers have their own). Once only per key.
create or replace function private.push_enqueue(
  p_business_id uuid, p_contact_id uuid, p_kind text, p_key text, p_payload jsonb, p_send_after timestamptz, p_expires_at timestamptz
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_made integer;
begin
  insert into public.push_outbox (subscription_id, business_id, kind, dedupe_key, payload, send_after, expires_at)
  select s.id, s.business_id, p_kind, p_key, p_payload, p_send_after, p_expires_at
    from public.push_subscriptions s
   where s.business_id = p_business_id and s.contact_id = p_contact_id
     and case when p_kind = 'offer' then s.offers else s.reminders end
  on conflict (subscription_id, dedupe_key) do nothing;
  get diagnostics v_made = row_count;
  return v_made;
end;
$$;

-- "You earned a reward". A notification must never stop a sale or a reward: whatever goes wrong here is only noted.
create or replace function private.push_reward_earned()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  begin
    perform private.push_enqueue(
      new.business_id, new.contact_id, 'reward', format('reward:%s', new.id),
      jsonb_build_object('grant_id', new.id, 'kind', new.reward_kind, 'percent', new.reward_percent, 'amount', new.reward_amount,
                         'item', new.reward_item_name, 'text', new.reward_text, 'valid_until', new.valid_until),
      now(), now() + interval '3 days'
    );
  exception when others then
    raise warning 'push: could not queue a reward notification: %', sqlerrm;
  end;
  return null;
end;
$$;

-- Moved over from the old card (imported) is not earned now: no notification.
create trigger push_reward_earned after insert on public.reward_grants
  for each row when (new.status = 'available' and not new.imported)
  execute function private.push_reward_earned();

-- A day before and two hours before, for each phone with reminders on (the same two moments as the default WhatsApp
-- reminders). The appointment is looked at again when the message goes out: a moved or cancelled one is not reminded.
-- Booked later than the reminder's moment: no reminder for that moment.
create or replace function private.enqueue_push_reminders()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_made integer;
begin
  if not exists (select 1 from public.push_subscriptions s where s.reminders) then
    return 0;
  end if;
  insert into public.push_outbox (subscription_id, business_id, kind, dedupe_key, payload, send_after, expires_at)
  select s.id, a.business_id, 'reminder',
         format('reminder:%s:%s:%s', a.id, extract(epoch from a.start_time)::bigint, h.hours),
         jsonb_build_object('appointment_id', a.id, 'start_time', a.start_time, 'service', a.service_name, 'hours', h.hours),
         now(), a.start_time - h.cutoff
    from public.push_subscriptions s
    join public.appointments a on a.business_id = s.business_id and a.contact_id = s.contact_id
   cross join (values (24, interval '4 hours'), (2, interval '30 minutes')) as h(hours, cutoff)
   where s.reminders
     and a.status in ('pending', 'confirmed')
     and a.start_time > now() + h.cutoff
     and a.start_time <= now() + make_interval(hours => h.hours)
     and a.created_at <= a.start_time - make_interval(hours => h.hours)
  -- (An appointment moved away and back to the same time: its reminder, put aside meanwhile, is wanted again.)
  on conflict (subscription_id, dedupe_key) do update
     set status = 'queued', done_at = null, last_error = null, attempts = 0, lease_until = null, lease_token = null,
         send_after = now(), expires_at = excluded.expires_at
   where public.push_outbox.status = 'skipped';
  get diagnostics v_made = row_count;
  return v_made;
end;
$$;

-- ---------------------------------------------------------------------------
-- Sending (the server's: it claims a batch, sends, and says how each went)
-- ---------------------------------------------------------------------------

-- Up to p_limit messages that are due, each with what it takes to send it, leased for two minutes. What can no longer
-- be sent is put aside first (too late, the appointment changed, tried five times).
create or replace function public.claim_push_batch(p_limit integer default 50)
returns table (
  outbox_id uuid, lease uuid, kind text, payload jsonb, endpoint text, p256dh text, auth text,
  business_name text, language text, time_zone text, app_key text, look text, expires_at timestamptz
)
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.push_outbox o
     set status = 'skipped', done_at = now(), lease_until = null, lease_token = null, last_error = 'too late'
   where o.status = 'queued' and o.expires_at <= now();
  update public.push_outbox o
     set status = 'failed', done_at = now(), lease_until = null, lease_token = null, last_error = coalesce(o.last_error, 'tried too many times')
   where o.status = 'queued' and o.attempts >= 5 and (o.lease_until is null or o.lease_until < now());
  update public.push_outbox o
     set status = 'skipped', done_at = now(), lease_until = null, lease_token = null, last_error = 'the reward is no longer available'
   where o.status = 'queued' and o.kind = 'reward' and o.send_after <= now() and o.payload ->> 'grant_id' is not null
     and not exists (select 1 from public.reward_grants g where g.id = (o.payload ->> 'grant_id')::uuid and g.status = 'available');
  update public.push_outbox o
     set status = 'skipped', done_at = now(), lease_until = null, lease_token = null, last_error = 'the sign-in ended'
    from public.push_subscriptions s
    join public.customer_sessions cs on cs.id = s.session_id
   where o.subscription_id = s.id and o.status = 'queued' and (cs.revoked_at is not null or cs.expires_at <= now());
  update public.push_outbox o
     set status = 'skipped', done_at = now(), lease_until = null, lease_token = null, last_error = 'the appointment changed'
   where o.status = 'queued' and o.kind = 'reminder' and o.send_after <= now()
     and not exists (
       select 1 from public.appointments a
        where a.id = (o.payload ->> 'appointment_id')::uuid
          and a.status in ('pending', 'confirmed')
          and a.start_time = (o.payload ->> 'start_time')::timestamptz
     );

  return query
  with due as (
    select o.id
      from public.push_outbox o
      join public.push_subscriptions s on s.id = o.subscription_id
      join public.customer_sessions cs on cs.id = s.session_id
      join public.business_settings bs on bs.business_id = s.business_id
      join public.businesses b on b.id = s.business_id
     where o.status = 'queued' and o.send_after <= now() and o.expires_at > now() and o.attempts < 5
       and (o.lease_until is null or o.lease_until < now())
       and case when o.kind = 'offer' then s.offers else s.reminders end
       and cs.revoked_at is null and cs.expires_at > now()
       and bs.customer_app_enabled and b.status = 'active'
     -- (reminders and rewards before offers: a morning of offers must not make a reminder miss its time)
     order by (o.kind = 'offer'), o.send_after, o.id
     limit greatest(1, least(coalesce(p_limit, 50), 200))
       for update of o skip locked
  ), claimed as (
    update public.push_outbox o
       set lease_until = now() + interval '2 minutes', lease_token = gen_random_uuid(), attempts = o.attempts + 1
      from due
     where o.id = due.id
    returning o.id, o.lease_token, o.kind, o.payload, o.subscription_id, o.expires_at
  )
  select c.id, c.lease_token, c.kind, c.payload, s.endpoint, s.p256dh, s.auth,
         coalesce(nullif(btrim(bs.business_name), ''), b.name),
         bs.customer_language::text, bs.timezone, bs.app_key,
         coalesce(br.assets_version, '0') || '-' || coalesce(substr(br.primary_color, 2), ''),
         c.expires_at
    from claimed c
    join public.push_subscriptions s on s.id = c.subscription_id
    join public.businesses b on b.id = s.business_id
    join public.business_settings bs on bs.business_id = s.business_id
    left join public.business_branding br on br.business_id = s.business_id;
end;
$$;

-- How one send went: sent; gone (the push service no longer knows the phone: forgotten); retry (try again later, a few
-- times); rejected (it will never work). Only the run that holds the lease may say so.
create or replace function public.finish_push(p_id uuid, p_lease uuid, p_outcome text, p_error text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.push_outbox;
begin
  if p_outcome is null or p_outcome not in ('sent', 'gone', 'retry', 'rejected') then
    raise exception 'Unknown outcome' using errcode = 'invalid_parameter_value';
  end if;
  select * into v_row from public.push_outbox o where o.id = p_id and o.lease_token = p_lease and o.status = 'queued' for update;
  if not found then
    return;
  end if;
  if p_outcome = 'sent' then
    update public.push_outbox set status = 'sent', done_at = now(), lease_until = null, lease_token = null, last_error = null where id = v_row.id;
    update public.push_subscriptions set last_sent_at = now() where id = v_row.subscription_id;
  elsif p_outcome = 'gone' then
    delete from public.push_subscriptions where id = v_row.subscription_id;
  elsif p_outcome = 'rejected' or v_row.attempts >= 5 then
    update public.push_outbox set status = 'failed', done_at = now(), lease_until = null, lease_token = null, last_error = left(coalesce(p_error, p_outcome), 300) where id = v_row.id;
  else
    update public.push_outbox
       set lease_until = null, lease_token = null, send_after = now() + (v_row.attempts * v_row.attempts) * interval '1 minute',
           last_error = left(coalesce(p_error, p_outcome), 300)
     where id = v_row.id;
  end if;
end;
$$;

-- A day's old rows go: what was done a week ago.
create or replace function private.sweep_push()
returns void
language sql
security definer
set search_path = ''
as $$
  delete from public.push_outbox where done_at < now() - interval '7 days';
$$;

-- Every five minutes, the reminders that have come due; every minute, the sending, only when something is waiting.
select cron.schedule('hub-push-reminders', '*/5 * * * *', $job$ select private.enqueue_push_reminders() $job$);
select cron.schedule('hub-push', '* * * * *', $job$
  select private.invoke_app('/api/jobs/push')
   where exists (select 1 from public.push_outbox o where o.status = 'queued' and o.send_after <= now() and (o.lease_until is null or o.lease_until < now()))
$job$);
select cron.schedule('hub-sweep-push', '41 3 * * *', $job$ select private.sweep_push() $job$);

-- ---------------------------------------------------------------------------
-- The owner's count (the checkpoint: do customers open their link, install the app, switch notifications on?)
-- ---------------------------------------------------------------------------

create or replace function public.customer_app_numbers()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_business uuid := private.current_business_id();
  v_since    timestamptz := now() - interval '30 days';
begin
  if v_business is null or not (v_business = any (private.business_ids())) then
    raise exception 'No business' using errcode = 'insufficient_privilege';
  end if;
  return jsonb_build_object(
    'links_sent',          (select count(*) from public.customer_links l where l.business_id = v_business and l.created_at >= v_since and l.created_via in ('whatsapp', 'staff')),
    'links_used',          (select count(*) from public.customer_links l where l.business_id = v_business and l.consumed_at >= v_since and l.created_via in ('whatsapp', 'staff')),
    'customers_active',    (select count(distinct s.contact_id) from public.customer_sessions s where s.business_id = v_business and s.revoked_at is null and s.last_seen_at >= v_since),
    'customers_installed', (select count(distinct s.contact_id) from public.customer_sessions s where s.business_id = v_business and s.revoked_at is null and s.installed_at is not null and s.last_seen_at >= v_since),
    'customers_notified',  (select count(distinct p.contact_id) from public.push_subscriptions p join public.customer_sessions s on s.id = p.session_id where p.business_id = v_business and s.revoked_at is null and s.expires_at > now())
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- Privileges: the server's, and the owner's count
-- ---------------------------------------------------------------------------

revoke all on function
  private.push_session_ended(), private.push_session(uuid, bytea), private.push_enqueue(uuid, uuid, text, text, jsonb, timestamptz, timestamptz),
  private.push_reward_earned(), private.enqueue_push_reminders(), private.sweep_push(),
  public.push_keys(), public.save_push_keys(text, text),
  public.save_push_subscription(uuid, bytea, text, text, text), public.push_subscription_state(uuid, bytea, text),
  public.remove_push_subscription(uuid, bytea, text), public.note_app_opened(uuid, bytea), public.replace_customer_session(uuid, bytea, bytea),
  public.claim_push_batch(integer), public.finish_push(uuid, uuid, text, text),
  public.customer_app_numbers()
from public, anon, authenticated;

grant execute on function
  public.push_keys(), public.save_push_keys(text, text),
  public.save_push_subscription(uuid, bytea, text, text, text), public.push_subscription_state(uuid, bytea, text),
  public.remove_push_subscription(uuid, bytea, text), public.note_app_opened(uuid, bytea), public.replace_customer_session(uuid, bytea, bytea),
  public.claim_push_batch(integer), public.finish_push(uuid, uuid, text, text)
to service_role;
grant execute on function public.customer_app_numbers() to authenticated, service_role;
