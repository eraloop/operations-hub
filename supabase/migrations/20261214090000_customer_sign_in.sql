-- Customers signing in to their business's app, without a password: a private link (or a short code) that the
-- business sends them on WhatsApp, or shows in the shop, takes them in once; the phone then keeps a session.
--
-- Only hashes are kept: the link and the code can be read by nobody afterwards, the team included. A link works
-- once, for 7 days. A typed code is made only for a customer in the shop (24 hours) or for their own phone's app
-- (10 minutes): it is short, so wrong tries are counted per place and per business, and too many stop the guessing
-- (links, being 128 bits, are never counted). A session lasts 90 days from the last use. Nobody is ever let in
-- because of a phone number they type.

-- The owner turns the customers' sign-in on (nothing is sent before).
alter table public.business_settings
  add column customer_app_enabled boolean not null default false;

comment on column public.business_settings.customer_app_enabled is
  'Customers may sign in to the business''s app (links are sent, sessions honoured). Off: nothing of it works.';

grant update (customer_app_enabled) on table public.business_settings to authenticated;

-- ---------------------------------------------------------------------------
-- Links and sessions
-- ---------------------------------------------------------------------------

create table public.customer_links (
  id          uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  contact_id  uuid not null,
  -- sha256 of the 128-bit link secret; a keyed hash of the typed code (letters and digits, no dash, upper case).
  -- A link has a secret, a typed code a code, a link shown in the shop both.
  token_hash  bytea,
  code_hash   bytea,
  created_at  timestamptz not null default now(),
  -- The link's last moment, and the code's (earlier: a code is short).
  expires_at  timestamptz not null,
  code_expires_at timestamptz,
  consumed_at timestamptz,
  revoked_at  timestamptz,
  -- whatsapp: the customer asked (MY CARD); staff: the team sent it or showed it in the shop; app: the customer's
  -- own signed-in phone made a code for the app on its home screen
  created_via text not null,
  created_by  uuid references auth.users (id) on delete set null,

  constraint customer_links_token_key unique (token_hash),
  constraint customer_links_code_key unique (code_hash),
  constraint customer_links_contact_fkey foreign key (business_id, contact_id)
    references public.contacts (business_id, id) on delete cascade,
  constraint customer_links_hashes_valid check (
    num_nonnulls(token_hash, code_hash) >= 1
    and (token_hash is null or octet_length(token_hash) = 32)
    and (code_hash is null or octet_length(code_hash) = 32)
    and (code_hash is null) = (code_expires_at is null)
  ),
  constraint customer_links_via_valid check (created_via in ('whatsapp', 'staff', 'app'))
);

create index customer_links_contact_idx on public.customer_links (business_id, contact_id, created_at desc);

create table public.customer_sessions (
  id           uuid primary key default gen_random_uuid(),
  business_id  uuid not null references public.businesses (id) on delete cascade,
  contact_id   uuid not null,
  -- sha256 of the 256-bit secret the phone keeps in its cookie
  token_hash   bytea not null,
  created_at   timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  expires_at   timestamptz not null,
  revoked_at   timestamptz,
  link_id      uuid references public.customer_links (id) on delete set null,

  constraint customer_sessions_token_key unique (token_hash),
  constraint customer_sessions_contact_fkey foreign key (business_id, contact_id)
    references public.contacts (business_id, id) on delete cascade,
  constraint customer_sessions_hash_valid check (octet_length(token_hash) = 32)
);

create index customer_sessions_contact_idx on public.customer_sessions (business_id, contact_id);

comment on table public.customer_links is
  'Private sign-in links for customers. Hashes only; written through issue_customer_link and redeem_customer_link.';
comment on table public.customer_sessions is
  'A customer''s phone signed in to the business''s app. Hash only; written through redeem_customer_link.';

-- Wrong codes, to stop guessing. Not for anyone to read.
create table private.customer_sign_in_failures (
  business_id uuid not null,
  ip_hash     bytea not null,
  at          timestamptz not null default now()
);
create index customer_sign_in_failures_idx on private.customer_sign_in_failures (business_id, at);
create index customer_sign_in_failures_ip_idx on private.customer_sign_in_failures (ip_hash, at);

-- The team sees whether a link is out and where the customer is signed in, never the secrets.
alter table public.customer_links enable row level security;
alter table public.customer_sessions enable row level security;
create policy "Members see the links of their customers"
  on public.customer_links for select to authenticated
  using (business_id = any ((select private.business_ids())::uuid[]));
create policy "Members see where their customers are signed in"
  on public.customer_sessions for select to authenticated
  using (business_id = any ((select private.business_ids())::uuid[]));

revoke all on table public.customer_links, public.customer_sessions from public, anon, authenticated;
revoke all on table private.customer_sign_in_failures from public, anon, authenticated;
grant select (id, business_id, contact_id, created_at, expires_at, code_expires_at, consumed_at, revoked_at, created_via) on table public.customer_links to authenticated;
grant select (id, business_id, contact_id, created_at, last_seen_at, expires_at, revoked_at) on table public.customer_sessions to authenticated;
grant all on table public.customer_links, public.customer_sessions to service_role;

-- ---------------------------------------------------------------------------
-- Ending access by itself: turning the app's sign-in off, or a customer's number changing, ends every link and
-- phone (nothing comes back to life when the switch is turned on again)
-- ---------------------------------------------------------------------------

create or replace function private.customer_app_turned_off()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.customer_links set revoked_at = now() where business_id = new.business_id and consumed_at is null and revoked_at is null;
  update public.customer_sessions set revoked_at = now() where business_id = new.business_id and revoked_at is null;
  return new;
end;
$$;

create trigger customer_app_turned_off after update of customer_app_enabled on public.business_settings
  for each row when (old.customer_app_enabled and not new.customer_app_enabled)
  execute function private.customer_app_turned_off();

create or replace function private.customer_number_changed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.customer_links set revoked_at = now() where contact_id = new.id and consumed_at is null and revoked_at is null;
  update public.customer_sessions set revoked_at = now() where contact_id = new.id and revoked_at is null;
  return new;
end;
$$;

-- A number that is replaced by another: whoever held the old one is no longer the customer. (A number that is
-- first learnt, or a WhatsApp id that comes with it, changes nothing.)
create trigger customer_number_changed after update of phone_e164 on public.contacts
  for each row when (old.phone_e164 is not null and old.phone_e164 is distinct from new.phone_e164)
  execute function private.customer_number_changed();

-- Old rows go: wrong tries after a day, links after 90 days, sessions 30 days after they ended.
create or replace function private.sweep_customer_access()
returns void
language sql
security definer
set search_path = ''
as $$
  delete from private.customer_sign_in_failures where at < now() - interval '1 day';
  delete from public.customer_links where created_at < now() - interval '90 days';
  delete from public.customer_sessions where least(expires_at, coalesce(revoked_at, expires_at)) < now() - interval '30 days';
$$;

revoke all on function private.customer_app_turned_off(), private.customer_number_changed(), private.sweep_customer_access() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Functions (the server's: it makes the secrets and only tells the database their hashes)
-- ---------------------------------------------------------------------------

-- A new link for a customer, with a typed code too when one is wanted (a customer in the shop): the link lasts 7
-- days, the code 24 hours. Older links still unused stop working. Raises: app_off (the business has not turned
-- sign-in on), slow_down (five already in the last hour), no_data_found (no such customer).
create or replace function public.issue_customer_link(
  p_business_id uuid,
  p_contact_id  uuid,
  p_token_hash  bytea,
  p_code_hash   bytea,
  p_via         text,
  p_by          uuid default null
)
returns timestamptz
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_expires timestamptz := now() + interval '7 days';
begin
  perform private.sweep_customer_access();
  -- One at a time for a customer: the count and the replacing below must not interleave.
  perform pg_advisory_xact_lock(hashtextextended(p_contact_id::text, 18));
  if not exists (
    select 1 from public.business_settings s join public.businesses b on b.id = s.business_id
     where s.business_id = p_business_id and b.status = 'active' and s.customer_app_enabled
  ) then
    raise exception 'Customers cannot sign in to this business''s app' using errcode = 'check_violation', hint = 'app_off';
  end if;
  if not exists (select 1 from public.contacts c where c.id = p_contact_id and c.business_id = p_business_id) then
    raise exception 'This customer does not exist' using errcode = 'no_data_found';
  end if;
  if p_token_hash is null then
    raise exception 'A link needs its secret' using errcode = 'invalid_parameter_value';
  end if;
  if (select count(*) from public.customer_links l
       where l.business_id = p_business_id and l.contact_id = p_contact_id and l.created_via <> 'app' and l.created_at > now() - interval '1 hour') >= 5 then
    raise exception 'Too many links were made for this customer just now' using errcode = 'check_violation', hint = 'slow_down';
  end if;

  update public.customer_links
     set revoked_at = now()
   where business_id = p_business_id and contact_id = p_contact_id and created_via <> 'app' and consumed_at is null and revoked_at is null;

  insert into public.customer_links (business_id, contact_id, token_hash, code_hash, expires_at, code_expires_at, created_via, created_by)
  values (p_business_id, p_contact_id, p_token_hash, p_code_hash, v_expires, case when p_code_hash is not null then now() + interval '24 hours' end, p_via, p_by);
  return v_expires;
end;
$$;

-- A signed-in customer asks for a code for the app on their home screen (an installed app on an iPhone does not
-- share the browser's sign-in): good for 10 minutes, once. Needs a session that is valid now. Raises: no_session,
-- slow_down (ten in the last hour).
create or replace function public.issue_session_code(p_business_id uuid, p_session_hash bytea, p_code_hash bytea)
returns timestamptz
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_contact uuid;
  v_expires timestamptz := now() + interval '10 minutes';
begin
  perform private.sweep_customer_access();
  select s.contact_id into v_contact
    from public.customer_sessions s
    join public.business_settings bs on bs.business_id = s.business_id
    join public.businesses b on b.id = s.business_id
   where s.business_id = p_business_id and s.token_hash = p_session_hash
     and s.revoked_at is null and s.expires_at > now()
     and b.status = 'active' and bs.customer_app_enabled;
  if v_contact is null then
    raise exception 'Not signed in' using errcode = 'insufficient_privilege', hint = 'no_session';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(v_contact::text, 18));
  if (select count(*) from public.customer_links l
       where l.contact_id = v_contact and l.created_via = 'app' and l.created_at > now() - interval '1 hour') >= 10 then
    raise exception 'Too many codes were made just now' using errcode = 'check_violation', hint = 'slow_down';
  end if;
  update public.customer_links set revoked_at = now()
   where contact_id = v_contact and created_via = 'app' and consumed_at is null and revoked_at is null;
  insert into public.customer_links (business_id, contact_id, token_hash, code_hash, expires_at, code_expires_at, created_via)
  values (p_business_id, v_contact, null, p_code_hash, v_expires, v_expires, 'app');
  return v_expires;
end;
$$;

-- Takes a link (by its secret, or by the typed code) and opens a session for the customer behind it. Answers:
--   { ok: true, session_id, contact_id, expires_at }
--   { ok: false, reason: 'invalid' }   unknown, used, revoked or expired
--   { ok: false, reason: 'too_many' }  (typed codes only) too many wrong tries from this place (10 in 15 minutes)
--                                      or for this business (60): the link's secret is never limited, it cannot be guessed
--   { ok: false, reason: 'off' }       sign-in is off for this business
create or replace function public.redeem_customer_link(
  p_business_id  uuid,
  p_token_hash   bytea,
  p_code_hash    bytea,
  p_session_hash bytea,
  p_ip_hash      bytea default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ip      bytea := coalesce(p_ip_hash, '\x00'::bytea);
  v_link    public.customer_links;
  v_expires timestamptz := now() + interval '90 days';
  v_session uuid;
begin
  if (p_token_hash is null) = (p_code_hash is null) then
    raise exception 'Give a link or a code, not both' using errcode = 'invalid_parameter_value';
  end if;
  perform private.sweep_customer_access();
  if not exists (
    select 1 from public.business_settings s join public.businesses b on b.id = s.business_id
     where s.business_id = p_business_id and b.status = 'active' and s.customer_app_enabled
  ) then
    return jsonb_build_object('ok', false, 'reason', 'off');
  end if;

  if p_code_hash is not null then
    -- One at a time for a business: the count and the new failure below must not interleave, or a burst of
    -- guesses would all be counted as the first.
    perform pg_advisory_xact_lock(hashtextextended(p_business_id::text, 17));
    if (select count(*) from private.customer_sign_in_failures f where f.ip_hash = v_ip and f.at > now() - interval '15 minutes') >= 10
       or (select count(*) from private.customer_sign_in_failures f where f.business_id = p_business_id and f.at > now() - interval '15 minutes') >= 60 then
      return jsonb_build_object('ok', false, 'reason', 'too_many');
    end if;
  end if;

  select * into v_link
    from public.customer_links l
   where l.business_id = p_business_id
     and l.consumed_at is null and l.revoked_at is null
     and ((p_token_hash is not null and l.token_hash = p_token_hash and l.expires_at > now())
          or (p_code_hash is not null and l.code_hash = p_code_hash and l.code_expires_at > now() and l.expires_at > now()))
   for update;
  if not found then
    if p_code_hash is not null then
      insert into private.customer_sign_in_failures (business_id, ip_hash) values (p_business_id, v_ip);
    end if;
    return jsonb_build_object('ok', false, 'reason', 'invalid');
  end if;

  update public.customer_links set consumed_at = now() where id = v_link.id;
  insert into public.customer_sessions (business_id, contact_id, token_hash, expires_at, link_id)
  values (p_business_id, v_link.contact_id, p_session_hash, v_expires, v_link.id)
  returning id into v_session;
  return jsonb_build_object('ok', true, 'session_id', v_session, 'contact_id', v_link.contact_id, 'expires_at', v_expires);
end;
$$;

-- Who a session belongs to, or null (unknown, revoked, expired, the business suspended or sign-in off). Each use
-- keeps the session going: it ends 90 days after the last day it was used.
create or replace function public.customer_session_get(p_business_id uuid, p_session_hash bytea)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_session public.customer_sessions;
  v_name    text;
begin
  select s.* into v_session
    from public.customer_sessions s
    join public.business_settings bs on bs.business_id = s.business_id
    join public.businesses b on b.id = s.business_id
   where s.business_id = p_business_id and s.token_hash = p_session_hash
     and s.revoked_at is null and s.expires_at > now()
     and b.status = 'active' and bs.customer_app_enabled;
  if not found then
    return null;
  end if;
  if v_session.last_seen_at < now() - interval '1 day' then
    update public.customer_sessions set last_seen_at = now(), expires_at = now() + interval '90 days' where id = v_session.id;
  end if;
  select nullif(btrim(c.full_name), '') into v_name from public.contacts c where c.id = v_session.contact_id;
  return jsonb_build_object('contact_id', v_session.contact_id, 'name', v_name, 'first_name', nullif(split_part(coalesce(v_name, ''), ' ', 1), ''));
end;
$$;

-- The customer signs out on this phone.
create or replace function public.customer_sign_out(p_business_id uuid, p_session_hash bytea)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.customer_sessions set revoked_at = now()
   where business_id = p_business_id and token_hash = p_session_hash and revoked_at is null;
$$;

-- The team (or the server) ends all of a customer's access: unused links and every phone signed in. Returns how
-- many phones were signed out.
create or replace function public.revoke_customer_access(p_contact_id uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_business uuid;
  v_phones   integer;
begin
  select c.business_id into v_business from public.contacts c where c.id = p_contact_id;
  if v_business is null then
    raise exception 'This customer does not exist' using errcode = 'no_data_found';
  end if;
  if not (v_business = any (private.business_ids()) or private.is_service_role()) then
    raise exception 'Not your customer' using errcode = 'insufficient_privilege';
  end if;
  update public.customer_links set revoked_at = now() where contact_id = p_contact_id and consumed_at is null and revoked_at is null;
  update public.customer_sessions set revoked_at = now() where contact_id = p_contact_id and revoked_at is null;
  get diagnostics v_phones = row_count;
  return v_phones;
end;
$$;

-- What the app's pages show about a business: now also whether sign-in is on.
create or replace function public.public_app(p_key text)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  v_settings public.business_settings;
  v_name     text;
begin
  select s.* into v_settings
    from public.business_settings s
    join public.businesses b on b.id = s.business_id
   where s.app_key = lower(btrim(coalesce(p_key, '')))
     and b.status = 'active';
  if not found then
    return null;
  end if;
  select b.name into v_name from public.businesses b where b.id = v_settings.business_id;

  return jsonb_build_object(
    'business_id',       v_settings.business_id,
    'business_name',     coalesce(nullif(btrim(v_settings.business_name), ''), v_name),
    'customer_language', v_settings.customer_language,
    'booking_slug',      case when v_settings.web_booking_enabled then v_settings.checkin_slug end,
    'whatsapp_number',   case when v_settings.whatsapp_phone_number_id is not null then v_settings.whatsapp_display_phone_number end,
    'sign_in',           v_settings.customer_app_enabled
  );
end;
$$;

revoke all on function
  public.issue_customer_link(uuid, uuid, bytea, bytea, text, uuid),
  public.issue_session_code(uuid, bytea, bytea),
  public.redeem_customer_link(uuid, bytea, bytea, bytea, bytea),
  public.customer_session_get(uuid, bytea),
  public.customer_sign_out(uuid, bytea),
  public.revoke_customer_access(uuid)
from public, anon, authenticated;
-- The server's: it makes the secrets. Only ending someone's access is also the team's.
grant execute on function
  public.issue_customer_link(uuid, uuid, bytea, bytea, text, uuid),
  public.issue_session_code(uuid, bytea, bytea),
  public.redeem_customer_link(uuid, bytea, bytea, bytea, bytea),
  public.customer_session_get(uuid, bytea),
  public.customer_sign_out(uuid, bytea)
to service_role;
grant execute on function public.revoke_customer_access(uuid) to authenticated, service_role;
