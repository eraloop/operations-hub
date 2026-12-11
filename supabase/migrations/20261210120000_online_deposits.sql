-- =============================================================================
-- Online deposits with each salon's own Fapshi account (step 9c-1, the beauty pilot)
--
--   1. deposit_accounts: a business's own Fapshi collection service. Its keys
--      are in Vault and never readable by members; the webhook address the
--      owner gives Fapshi carries a token naming the business (shown to owners
--      only). The money goes to the salon, never through the platform; refunds
--      are the salon's own, in Fapshi. Disconnecting keeps the keys until the
--      payment pages already out have ended (at most a day).
--   2. business_settings: deposits_online (ask for a service's deposit with a
--      Fapshi link when the customer books on WhatsApp, with the assistant or
--      on the booking page; live keys only), deposit_pay_minutes (time to pay,
--      at most 12 hours) and deposit_release (release a booking whose deposit
--      is not paid in time).
--   3. appointment_deposits: one Fapshi payment page per request. Paid only
--      when Fapshi's own answer says SUCCESSFUL. At the deadline the page is
--      closed at Fapshi first, then Fapshi is asked again: the booking is
--      released only when that answer says unpaid. A request follows its
--      booking (cancelled, moved too close, deposit changed or received by
--      hand: it ends and its page is closed); a payment that comes after its
--      request ended is flagged for the team ('late'), as is a paid deposit
--      whose booking was cancelled.
--   4. The work of the minute job (app route /api/jobs/deposits): claimed in
--      turns, at most five per business, with a growing wait between tries,
--      until each page is over (or Fapshi's 24 hours are long past).
-- =============================================================================


-- =============================================================================
-- 1. The salon's Fapshi account
-- =============================================================================

create table public.deposit_accounts (
  business_id        uuid primary key references public.businesses (id) on delete cascade,
  mode               text not null,
  api_user_vault_id  uuid not null,
  api_key_vault_id   uuid not null,
  -- Which Fapshi service (a digest of the mode and API user): pages of another one cannot be checked with these keys.
  account_ref        text not null,
  -- What Fapshi calls the service (its balance answer), to show which one is connected.
  service_name       text,
  -- The secret part of the webhook address given to Fapshi: it names the business.
  webhook_token      text not null default (replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '')),
  connected_by       uuid references auth.users (id) on delete set null,
  connected_at       timestamptz not null default now(),
  -- Disconnecting: no new pages; the keys stay until the pages already out have ended.
  disconnected_at    timestamptz,
  -- Fapshi refused the keys (they were changed or revoked at Fapshi): shown to the owner.
  keys_problem       text,
  updated_at         timestamptz not null default now(),

  constraint deposit_accounts_mode_valid check (mode in ('sandbox', 'live')),
  constraint deposit_accounts_webhook_token_key unique (webhook_token),
  constraint deposit_accounts_service_name_valid check (service_name is null or char_length(service_name) <= 120),
  constraint deposit_accounts_keys_problem_valid check (keys_problem is null or char_length(keys_problem) <= 300)
);

comment on table public.deposit_accounts is
  'A business''s own Fapshi collection service for deposits: keys in Vault (service role only), the webhook token in the address given to Fapshi.';

alter table public.deposit_accounts
  alter column webhook_token set statistics 0,
  alter column service_name set statistics 0;

create trigger set_updated_at before update on public.deposit_accounts for each row execute function private.set_updated_at();

alter table public.deposit_accounts enable row level security;
create policy "Members see whether deposits are connected"
  on public.deposit_accounts for select to authenticated
  using (business_id = any ((select private.business_ids())::uuid[]));

revoke all on table public.deposit_accounts from public, anon, authenticated;
-- Not the keys' Vault ids, nor the webhook token (owners get the address from the server).
grant select (business_id, mode, service_name, connected_at, disconnected_at, keys_problem, updated_at) on table public.deposit_accounts to authenticated;
grant all on table public.deposit_accounts to service_role;

-- Gone (disconnected, or the business deleted): the keys go.
create or replace function private.forget_deposit_keys()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.forget_secret(old.api_user_vault_id);
  perform private.forget_secret(old.api_key_vault_id);
  return null;
end;
$$;

create trigger forget_deposit_keys
  after delete on public.deposit_accounts
  for each row execute function private.forget_deposit_keys();

-- The server stores the keys once Fapshi accepted them (the app checked them).
-- Sandbox keys switch online deposits off: test pages are for the team's own trials.
create or replace function public.save_deposit_account(
  p_business_id   uuid,
  p_mode          text,
  p_api_user      text,
  p_api_key       text,
  p_service_name  text,
  p_user_id       uuid
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user  uuid;
  v_key   uuid;
begin
  if not private.is_service_role() then
    raise exception 'Fapshi keys are saved by the server' using errcode = 'insufficient_privilege';
  end if;
  if p_mode is null or p_mode not in ('sandbox', 'live') then
    raise exception 'mode must be sandbox or live' using errcode = 'invalid_parameter_value';
  end if;
  if not exists (select 1 from public.businesses b where b.id = p_business_id and b.status <> 'deleting') then
    raise exception 'business % does not exist', p_business_id using errcode = 'foreign_key_violation';
  end if;
  -- After a removal of the account under way (its keys go with it), not before.
  perform 1 from public.deposit_accounts a where a.business_id = p_business_id for update;
  v_user := private.put_secret(format('business:%s:fapshi_api_user', p_business_id), p_api_user, 'Fapshi API user of the business''s deposit account');
  v_key := private.put_secret(format('business:%s:fapshi_api_key', p_business_id), p_api_key, 'Fapshi API key of the business''s deposit account');
  insert into public.deposit_accounts (business_id, mode, api_user_vault_id, api_key_vault_id, account_ref, service_name, connected_by)
  values (
    p_business_id, p_mode, v_user, v_key,
    encode(sha256(convert_to(p_mode || ':' || btrim(p_api_user), 'UTF8')), 'hex'),
    left(nullif(btrim(p_service_name), ''), 120),
    p_user_id
  )
  on conflict (business_id) do update
     set mode = excluded.mode,
         api_user_vault_id = excluded.api_user_vault_id,
         api_key_vault_id = excluded.api_key_vault_id,
         account_ref = excluded.account_ref,
         service_name = excluded.service_name,
         connected_by = excluded.connected_by,
         connected_at = now(),
         disconnected_at = null,
         keys_problem = null;
  if p_mode = 'sandbox' then
    update public.business_settings s set deposits_online = false where s.business_id = p_business_id and s.deposits_online;
  end if;
end;
$$;

-- The keys, for the server only: to make pages (active businesses), and to check
-- and close the pages already out (also while suspended or disconnecting).
create or replace function public.get_deposit_account(p_business_id uuid)
returns table (mode text, api_user text, api_key text, account_ref text, webhook_token text, can_ask boolean)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not private.is_service_role() then
    raise exception 'Fapshi keys can only be read with the service role' using errcode = 'insufficient_privilege';
  end if;
  return query
  select a.mode,
         (select d.decrypted_secret from vault.decrypted_secrets d where d.id = a.api_user_vault_id),
         (select d.decrypted_secret from vault.decrypted_secrets d where d.id = a.api_key_vault_id),
         a.account_ref,
         a.webhook_token,
         b.status = 'active' and a.disconnected_at is null
    from public.deposit_accounts a
    join public.businesses b on b.id = a.business_id
   where a.business_id = p_business_id
     and b.status <> 'deleting';
end;
$$;

-- Fapshi refused the keys (or accepts them again): the owner sees it.
create or replace function public.note_deposit_keys_problem(p_business_id uuid, p_problem text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not private.is_service_role() then
    raise exception 'Only the server notes this' using errcode = 'insufficient_privilege';
  end if;
  update public.deposit_accounts a
     set keys_problem = left(nullif(btrim(p_problem), ''), 300)
   where a.business_id = p_business_id
     and a.keys_problem is distinct from left(nullif(btrim(p_problem), ''), 300);
end;
$$;


-- =============================================================================
-- 2. The settings
-- =============================================================================

alter table public.business_settings
  add column deposits_online      boolean not null default false,
  add column deposit_pay_minutes  integer not null default 120,
  add column deposit_release      boolean not null default true,
  add constraint business_settings_deposit_pay_minutes_range check (deposit_pay_minutes between 15 and 720);

comment on column public.business_settings.deposits_online is
  'Ask for a service''s deposit with a Fapshi link (the business''s own live account) when customers book on WhatsApp, with the assistant or on the booking page.';
comment on column public.business_settings.deposit_pay_minutes is
  'How long a customer has to pay a deposit (at most 12 hours, and at the latest 15 minutes before the appointment).';
comment on column public.business_settings.deposit_release is
  'Release (cancel) a booking whose deposit is not paid in time.';

grant update (deposits_online, deposit_pay_minutes, deposit_release) on table public.business_settings to authenticated;

-- Online deposits need a connected live account: Fapshi's test numbers would pay sandbox pages for free.
create or replace function private.deposits_need_account()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if not exists (
    select 1 from public.deposit_accounts a
     where a.business_id = new.business_id and a.mode = 'live' and a.disconnected_at is null
  ) then
    raise exception 'Connect a live Fapshi account first' using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

create trigger deposits_need_account
  before update of deposits_online on public.business_settings
  for each row
  when (new.deposits_online and not old.deposits_online)
  execute function private.deposits_need_account();


-- =============================================================================
-- 3. Deposits asked with a Fapshi page
-- =============================================================================

create table public.appointment_deposits (
  id               uuid primary key default gen_random_uuid(),
  business_id      uuid not null references public.businesses (id) on delete cascade,
  -- Kept when the booking is deleted: a payment may still come, and a paid deposit stays on record.
  appointment_id   uuid,
  amount           integer not null,
  --   pending: the page is out; paid; unpaid: not paid in time, the booking
  --   kept; released: not paid in time (Fapshi said so), the booking
  --   cancelled; cancelled: the request ended first (booking cancelled, moved
  --   too close, deposit changed or received by hand, link not delivered,
  --   Fapshi disconnected); late: paid after the request ended; failed: Fapshi
  --   gave no page; refunded: the team refunded it in Fapshi.
  status           text not null default 'pending',
  mode             text not null,
  -- The Fapshi service that made the page (deposit_accounts.account_ref).
  account_ref      text not null,
  fapshi_trans_id  text,
  link             text,
  due_at           timestamptz not null,
  paid_at          timestamptz,
  -- 'mobile money' or 'orange money', as Fapshi says (not the payer's number or name).
  medium           text,
  -- What Fapshi last said (CREATED, PENDING: someone is paying now, SUCCESSFUL, FAILED, EXPIRED), and when it last answered.
  fapshi_status    text,
  checked_at       timestamptz,
  -- When the app last asked Fapshi (one question at a time: it allows 6 a minute per payment).
  asked_at         timestamptz,
  ended_at         timestamptz,
  -- The page was closed at Fapshi (expire-pay) or never existed.
  link_closed_at   timestamptz,
  -- Nothing more to do: paid, over at Fapshi, or given up after Fapshi's 24 hours.
  done_at          timestamptz,
  -- When the job may work on it again, and the tries in a row that got no answer.
  check_after      timestamptz not null default now(),
  retries          integer not null default 0,
  checks           integer not null default 0,
  last_error       text,
  -- The team sorted out a late payment, or a paid deposit of a cancelled booking.
  handled_at       timestamptz,
  handled_by       uuid references auth.users (id) on delete set null,
  created_by       uuid references auth.users (id) on delete set null,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),

  constraint appointment_deposits_business_id_id_key unique (business_id, id),
  constraint appointment_deposits_appointment_fkey foreign key (business_id, appointment_id)
    references public.appointments (business_id, id) on delete set null (appointment_id),
  constraint appointment_deposits_trans_key unique (fapshi_trans_id),
  constraint appointment_deposits_status_valid check (status in ('pending', 'paid', 'unpaid', 'released', 'cancelled', 'late', 'failed', 'refunded')),
  constraint appointment_deposits_mode_valid check (mode in ('sandbox', 'live')),
  constraint appointment_deposits_amount_valid check (amount between 100 and 100000000),
  constraint appointment_deposits_link_valid check (link is null or (link ~ '^https://' and char_length(link) <= 500)),
  constraint appointment_deposits_medium_valid check (medium is null or char_length(medium) <= 40),
  constraint appointment_deposits_fapshi_status_valid check (fapshi_status is null or fapshi_status ~ '^[A-Z_]{1,20}$'),
  constraint appointment_deposits_error_valid check (last_error is null or char_length(last_error) <= 500)
);

alter table public.appointment_deposits
  alter column link set statistics 0,
  alter column fapshi_trans_id set statistics 0,
  alter column last_error set statistics 0;

-- One request at a time per booking (a new one once it ended unpaid, or was refunded).
create unique index appointment_deposits_open_key on public.appointment_deposits (appointment_id) where status in ('pending', 'paid');
create index appointment_deposits_appointment_idx on public.appointment_deposits (appointment_id, created_at desc);
create index appointment_deposits_work_idx on public.appointment_deposits (check_after)
  where status = 'pending' or (done_at is null and status in ('unpaid', 'released', 'cancelled'));
create index appointment_deposits_attention_idx on public.appointment_deposits (business_id)
  where handled_at is null and status in ('late', 'paid');

comment on table public.appointment_deposits is
  'Deposits asked with a Fapshi page of the business''s own account: the page, its deadline and what Fapshi said. Written by the server only.';

create trigger set_updated_at before update on public.appointment_deposits for each row execute function private.set_updated_at();
create trigger keep_business before update of business_id on public.appointment_deposits
  for each row when (new.business_id is distinct from old.business_id) execute function private.keep_business();

alter table public.appointment_deposits enable row level security;
create policy "Members see their deposits"
  on public.appointment_deposits for select to authenticated
  using (business_id = any ((select private.business_ids())::uuid[]));

revoke all on table public.appointment_deposits from public, anon, authenticated;
grant select on table public.appointment_deposits to authenticated;
grant all on table public.appointment_deposits to service_role;

-- A deposit to ask for this booking of this business: the open request if
-- there is one (its page again), or a new one with its deadline (the time to
-- pay, at the latest 15 minutes before the appointment, at least 10 minutes
-- away). Not when there is nothing to ask, nor too close to the time.
create or replace function public.begin_deposit(p_business_id uuid, p_appointment_id uuid, p_created_by uuid default null)
returns public.appointment_deposits
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_appt     public.appointments;
  v_pay      integer;
  v_account  public.deposit_accounts;
  v_due      timestamptz;
  v_row      public.appointment_deposits;
begin
  if not private.is_service_role() then
    raise exception 'Deposits are asked by the server' using errcode = 'insufficient_privilege';
  end if;
  select a.* into v_appt from public.appointments a where a.id = p_appointment_id and a.business_id = p_business_id for update;
  if not found then
    raise exception 'Appointment not found' using errcode = 'no_data_found';
  end if;
  select a.* into v_account
    from public.deposit_accounts a
    join public.businesses b on b.id = a.business_id and b.status = 'active'
   where a.business_id = p_business_id and a.disconnected_at is null;
  if not found then
    raise exception 'No Fapshi account is connected' using errcode = 'check_violation';
  end if;

  select d.* into v_row
    from public.appointment_deposits d
   where d.appointment_id = v_appt.id and d.status in ('pending', 'paid');
  if found then
    if v_row.status = 'pending' and v_row.due_at <= now() + interval '5 minutes' then
      raise exception 'The time to pay the current link is up; it ends in a minute' using errcode = 'check_violation';
    end if;
    if v_row.status = 'pending' and v_row.account_ref <> v_account.account_ref then
      raise exception 'The current link was made with other Fapshi keys; it ends in a minute' using errcode = 'check_violation';
    end if;
    return v_row;
  end if;

  if v_appt.status not in ('pending', 'confirmed') or v_appt.deposit_paid then
    raise exception 'This booking needs no deposit now' using errcode = 'check_violation';
  end if;
  if coalesce(v_appt.deposit_amount, 0) < 100 then
    raise exception 'The deposit is below what Fapshi takes (100 XAF)' using errcode = 'check_violation';
  end if;
  select s.deposit_pay_minutes into v_pay from public.business_settings s where s.business_id = p_business_id;
  v_due := least(now() + make_interval(mins => coalesce(v_pay, 120)), v_appt.start_time - interval '15 minutes');
  if v_due < now() + interval '10 minutes' then
    raise exception 'Too close to the appointment to ask a deposit online' using errcode = 'check_violation';
  end if;

  insert into public.appointment_deposits (business_id, appointment_id, amount, mode, account_ref, due_at, created_by, check_after)
  values (p_business_id, v_appt.id, v_appt.deposit_amount, v_account.mode, v_account.account_ref, v_due, p_created_by, now() + interval '5 minutes')
  returning * into v_row;
  return v_row;
end;
$$;

-- Fapshi's page for a request still waiting for it (otherwise the app closes the page again).
create or replace function public.attach_deposit_page(p_deposit_id uuid, p_trans_id text, p_link text)
returns public.appointment_deposits
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.appointment_deposits;
begin
  if not private.is_service_role() then
    raise exception 'Deposits are asked by the server' using errcode = 'insufficient_privilege';
  end if;
  update public.appointment_deposits d
     set fapshi_trans_id = p_trans_id, link = p_link, last_error = null,
         check_after = least(now() + interval '3 minutes', d.due_at)
   where d.id = p_deposit_id and d.status = 'pending' and d.fapshi_trans_id is null
  returning * into v_row;
  if not found then
    raise exception 'Deposit not found, ended, or it already has a page' using errcode = 'no_data_found';
  end if;
  return v_row;
end;
$$;

-- Fapshi gave no page: the request ends, the booking stays as it is.
create or replace function public.deposit_page_failed(p_deposit_id uuid, p_error text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not private.is_service_role() then
    raise exception 'Deposits are asked by the server' using errcode = 'insufficient_privilege';
  end if;
  update public.appointment_deposits d
     set status = 'failed', ended_at = now(), link_closed_at = now(), done_at = now(),
         last_error = left(coalesce(p_error, 'Fapshi gave no page'), 500)
   where d.id = p_deposit_id and d.status = 'pending' and d.fapshi_trans_id is null;
end;
$$;

-- A waiting request ends without releasing its booking (the link could not be
-- delivered, the keys changed): its page is closed by the job.
create or replace function public.end_deposit_request(p_deposit_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not private.is_service_role() then
    raise exception 'Deposits are ended by the server' using errcode = 'insufficient_privilege';
  end if;
  update public.appointment_deposits d
     set status = 'cancelled', ended_at = now(), check_after = now(), last_error = left(p_reason, 500)
   where d.id = p_deposit_id and d.status = 'pending';
end;
$$;

-- One question to Fapshi at a time: true when this caller may ask now.
create or replace function public.claim_deposit_check(p_deposit_id uuid, p_min_seconds integer)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not private.is_service_role() then
    raise exception 'Deposits are checked by the server' using errcode = 'insufficient_privilege';
  end if;
  update public.appointment_deposits d
     set asked_at = now()
   where d.id = p_deposit_id
     and (d.asked_at is null or d.asked_at < now() - make_interval(secs => greatest(p_min_seconds, 1)));
  return found;
end;
$$;

-- What Fapshi said about a deposit's page. Only SUCCESSFUL with the amount
-- counts as paid (a failed attempt can be tried again on the same page). Paid
-- after its request ended, it is flagged for the team ('late'), unless the
-- booking is still on and still needs exactly this deposit (not received
-- otherwise, no other request): then it is simply paid. The booking's deposit
-- is received only with live money. The booking is locked before the deposit, as everywhere.
create or replace function public.settle_deposit(
  p_deposit_id  uuid,
  p_status      text,
  p_amount      integer default null,
  p_medium      text default null,
  p_error       text default null
)
returns public.appointment_deposits
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_appt_id  uuid;
  v_appt     public.appointments;
  v_row      public.appointment_deposits;
  v_status   text := upper(coalesce(p_status, 'UNKNOWN'));
  v_known    boolean;
  v_active   boolean;
begin
  if not private.is_service_role() then
    raise exception 'Deposits are checked by the server' using errcode = 'insufficient_privilege';
  end if;
  select d.appointment_id into v_appt_id from public.appointment_deposits d where d.id = p_deposit_id;
  if not found then
    raise exception 'Deposit not found' using errcode = 'no_data_found';
  end if;
  if v_appt_id is not null then
    select a.* into v_appt from public.appointments a where a.id = v_appt_id for no key update;
  end if;
  select d.* into v_row from public.appointment_deposits d where d.id = p_deposit_id for update;

  v_known := v_status in ('CREATED', 'PENDING', 'SUCCESSFUL', 'FAILED', 'EXPIRED');
  v_active := v_appt.id is not null and v_appt.status in ('pending', 'confirmed', 'checked_in', 'in_progress');

  -- Over already (paid, flagged, refunded): what Fapshi says again changes nothing.
  if v_row.status in ('paid', 'late', 'refunded') then
    update public.appointment_deposits d
       set checks = d.checks + 1, checked_at = case when v_known then now() else d.checked_at end
     where d.id = v_row.id
    returning * into v_row;
    return v_row;
  end if;

  if v_status = 'SUCCESSFUL' and p_amount is not null and p_amount >= v_row.amount
     and v_row.status in ('pending', 'unpaid', 'released', 'cancelled', 'failed') then
    if v_row.status = 'pending'
       or (v_row.status in ('unpaid', 'cancelled')
           and v_active
           and not v_appt.deposit_paid
           and coalesce(v_appt.deposit_amount, 0) = v_row.amount
           and not exists (
             select 1 from public.appointment_deposits o
              where o.appointment_id = v_appt.id and o.id <> v_row.id and o.status in ('pending', 'paid')
           )) then
      update public.appointment_deposits d
         set status = 'paid', paid_at = now(), medium = left(p_medium, 40), ended_at = coalesce(d.ended_at, now()),
             link_closed_at = coalesce(d.link_closed_at, now()), done_at = now(), last_error = null,
             fapshi_status = 'SUCCESSFUL', checked_at = now(), checks = d.checks + 1, retries = 0
       where d.id = v_row.id
      returning * into v_row;
      if v_row.mode = 'live' and v_active and not v_appt.deposit_paid and coalesce(v_appt.deposit_amount, 0) <= v_row.amount then
        update public.appointments a set deposit_paid = true where a.id = v_appt.id;
      end if;
    else
      update public.appointment_deposits d
         set status = 'late', paid_at = now(), medium = left(p_medium, 40), link_closed_at = coalesce(d.link_closed_at, now()),
             done_at = now(), fapshi_status = 'SUCCESSFUL', checked_at = now(), checks = d.checks + 1, retries = 0
       where d.id = v_row.id
      returning * into v_row;
    end if;
    return v_row;
  end if;

  update public.appointment_deposits d
     set checks = d.checks + 1,
         retries = case when v_known then 0 else d.retries + 1 end,
         fapshi_status = case when v_known then v_status else d.fapshi_status end,
         checked_at = case when v_known then now() else d.checked_at end,
         last_error = case
                        when p_error is not null then left(p_error, 500)
                        when v_status = 'SUCCESSFUL' and p_amount is null then 'Fapshi said paid without an amount: check it in Fapshi'
                        when v_status = 'SUCCESSFUL' then format('Fapshi says %s XAF were paid, not %s: check it in Fapshi', p_amount, d.amount)
                        when v_status = 'FAILED' and d.status = 'pending' then 'A payment attempt failed; the customer can try again on the same page'
                        else null
                      end,
         check_after = case
                         when d.status <> 'pending' then d.check_after
                         when d.due_at <= now() then now() + interval '1 minute'
                         else least(
                                now() + case
                                          when d.due_at <= now() + interval '10 minutes' then interval '1 minute'
                                          when d.due_at <= now() + interval '1 hour' then interval '3 minutes'
                                          else interval '10 minutes'
                                        end,
                                d.due_at)
                       end
   where d.id = v_row.id
  returning * into v_row;
  return v_row;
end;
$$;

-- Fapshi could not be asked (no answer, or the keys did not work): asked again
-- later, waiting longer each time (2, 4, 8 ... up to 60 minutes).
create or replace function public.deposit_retry_later(p_deposit_id uuid, p_error text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not private.is_service_role() then
    raise exception 'Deposits are checked by the server' using errcode = 'insufficient_privilege';
  end if;
  update public.appointment_deposits d
     set retries = d.retries + 1,
         check_after = case
                         when d.status = 'pending' and d.due_at > now()
                           then least(now() + make_interval(mins => least(power(2, least(d.retries + 1, 6))::integer, 60)), d.due_at)
                         else now() + make_interval(mins => least(power(2, least(d.retries + 1, 6))::integer, 60))
                       end,
         last_error = left(coalesce(p_error, d.last_error), 500)
   where d.id = p_deposit_id;
end;
$$;

-- The page was closed at Fapshi (expire-pay answered, or it was over already).
create or replace function public.deposit_page_closed(p_deposit_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not private.is_service_role() then
    raise exception 'Deposits are ended by the server' using errcode = 'insufficient_privilege';
  end if;
  update public.appointment_deposits d set link_closed_at = coalesce(d.link_closed_at, now()), check_after = now()
   where d.id = p_deposit_id;
end;
$$;

-- Fapshi still takes payments on a page thought closed (it answered CREATED or
-- FAILED after the close): it is closed again on the next turn.
create or replace function public.deposit_page_not_closed(p_deposit_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not private.is_service_role() then
    raise exception 'Deposits are ended by the server' using errcode = 'insufficient_privilege';
  end if;
  update public.appointment_deposits d set link_closed_at = null, check_after = least(d.check_after, now() + interval '1 minute')
   where d.id = p_deposit_id and d.done_at is null;
end;
$$;

-- An ended request needs nothing more: its page is over at Fapshi (asked after
-- it was closed), or Fapshi's 24 hours are long past.
create or replace function public.deposit_done(p_deposit_id uuid, p_note text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not private.is_service_role() then
    raise exception 'Deposits are ended by the server' using errcode = 'insufficient_privilege';
  end if;
  update public.appointment_deposits d
     set done_at = coalesce(d.done_at, now()), link_closed_at = coalesce(d.link_closed_at, now()),
         last_error = coalesce(left(p_note, 500), d.last_error)
   where d.id = p_deposit_id and d.status <> 'pending';
end;
$$;

-- Not paid in time. Released (the booking cancelled) only when the page was
-- closed at Fapshi and Fapshi then answered EXPIRED (nobody can pay it any
-- more), the request was a live one of an active business, the booking is
-- still ahead and still asks this deposit, and the owner releases unpaid
-- bookings; otherwise, with p_release false, the request ends and the booking
-- is kept. Returns whether the booking was released.
create or replace function public.end_unpaid_deposit(p_deposit_id uuid, p_release boolean default true)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_appt_id   uuid;
  v_appt      public.appointments;
  v_row       public.appointment_deposits;
  v_release   boolean;
  v_verified  boolean;
  v_freed     boolean := false;
begin
  if not private.is_service_role() then
    raise exception 'Deposits are ended by the server' using errcode = 'insufficient_privilege';
  end if;
  select d.appointment_id into v_appt_id from public.appointment_deposits d where d.id = p_deposit_id;
  if not found then
    return false;
  end if;
  if v_appt_id is not null then
    select a.* into v_appt from public.appointments a where a.id = v_appt_id for no key update;
  end if;
  select d.* into v_row from public.appointment_deposits d where d.id = p_deposit_id for update;
  if v_row.status <> 'pending' or v_row.due_at > now() then
    return false;
  end if;

  v_verified := coalesce(
    v_row.link_closed_at is not null
    and v_row.checked_at >= v_row.link_closed_at
    and v_row.fapshi_status = 'EXPIRED',
    false);
  if p_release and not v_verified then
    -- Not known to be unpaid: the app asks again first.
    return false;
  end if;
  select s.deposit_release into v_release from public.business_settings s where s.business_id = v_row.business_id;

  if p_release and coalesce(v_release, true) and v_appt.id is not null and v_row.mode = 'live'
     and exists (select 1 from public.businesses b where b.id = v_row.business_id and b.status = 'active') then
    update public.appointments a
       set status = 'cancelled'
     where a.id = v_appt.id
       and a.status in ('pending', 'confirmed')
       and not a.deposit_paid
       and a.start_time > now()
       and coalesce(a.deposit_amount, 0) = v_row.amount;
    v_freed := found;
  end if;
  update public.appointment_deposits d
     set status = case when v_freed then 'released' else 'unpaid' end,
         ended_at = now(),
         check_after = now(),
         done_at = case when v_verified then now() else d.done_at end,
         last_error = case when v_freed then 'Not paid in time: the booking was released' else 'Not paid in time: the booking is kept' end
   where d.id = v_row.id;
  return v_freed;
end;
$$;

-- The minute job's turn: waiting work, at most five per business, each taken
-- by one run (held two minutes; the job then sets when to look again).
create or replace function public.claim_deposits_due(p_limit integer default 40)
returns setof public.appointment_deposits
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not private.is_service_role() then
    raise exception 'Deposits are checked by the server' using errcode = 'insufficient_privilege';
  end if;
  return query
  with ranked as (
    select d.id, d.check_after, row_number() over (partition by d.business_id order by d.check_after, d.id) as turn
      from public.appointment_deposits d
     where d.check_after <= now()
       and (d.status = 'pending' or (d.done_at is null and d.status in ('unpaid', 'released', 'cancelled')))
  ), picked as (
    select r.id from ranked r where r.turn <= 5 order by r.check_after, r.id limit greatest(p_limit, 1)
  ), locked as (
    select d.id
      from public.appointment_deposits d
      join picked p on p.id = d.id
     where d.check_after <= now()
       and (d.status = 'pending' or (d.done_at is null and d.status in ('unpaid', 'released', 'cancelled')))
       for update of d skip locked
  )
  update public.appointment_deposits d
     set check_after = now() + interval '2 minutes'
    from locked l
   where d.id = l.id
     and d.check_after <= now()
     and (d.status = 'pending' or (d.done_at is null and d.status in ('unpaid', 'released', 'cancelled')))
  returning d.*;
end;
$$;

-- Accounts disconnected whose pages have all ended (or a day after): gone, keys and all.
create or replace function public.finish_deposit_disconnects()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  if not private.is_service_role() then
    raise exception 'Only the server removes accounts' using errcode = 'insufficient_privilege';
  end if;
  delete from public.deposit_accounts a
   where a.disconnected_at is not null
     and (a.disconnected_at < now() - interval '25 hours'
          or not exists (
            select 1 from public.appointment_deposits d
             where d.business_id = a.business_id
               and d.account_ref = a.account_ref
               and (d.status = 'pending' or (d.done_at is null and d.status in ('unpaid', 'released', 'cancelled')))
          ));
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- Disconnecting: online deposits off, waiting requests end (their bookings
-- kept); the keys stay until the pages already out have ended, then go.
create or replace function public.disconnect_deposit_account(p_business_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not private.is_service_role() then
    raise exception 'Fapshi keys are removed by the server' using errcode = 'insufficient_privilege';
  end if;
  update public.business_settings s set deposits_online = false where s.business_id = p_business_id and s.deposits_online;
  update public.deposit_accounts a set disconnected_at = coalesce(a.disconnected_at, now()) where a.business_id = p_business_id;
  update public.appointment_deposits d
     set status = 'cancelled', ended_at = now(), check_after = now(), last_error = 'Fapshi was disconnected'
   where d.business_id = p_business_id and d.status = 'pending';
  perform public.finish_deposit_disconnects();
end;
$$;

-- The team sorted out a late payment or the paid deposit of a cancelled (or
-- deleted) booking: refunded in Fapshi (owners only), or kept for another
-- booking. Only deposits that no booking needs any more.
create or replace function public.resolve_deposit(p_deposit_id uuid, p_refunded boolean)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_appt_id  uuid;
  v_appt     public.appointments;
  v_row      public.appointment_deposits;
begin
  select d.appointment_id into v_appt_id
    from public.appointment_deposits d
   where d.id = p_deposit_id
     and d.business_id = any (private.business_ids());
  if not found then
    raise exception 'Deposit not found' using errcode = 'no_data_found';
  end if;
  if p_refunded and not exists (
    select 1 from public.appointment_deposits d where d.id = p_deposit_id and d.business_id = any (private.owned_business_ids())
  ) then
    raise exception 'Only the business owner marks a deposit as refunded' using errcode = 'insufficient_privilege';
  end if;
  if v_appt_id is not null then
    select a.* into v_appt from public.appointments a where a.id = v_appt_id for no key update;
  end if;
  select d.* into v_row from public.appointment_deposits d where d.id = p_deposit_id for update;
  if v_row.handled_at is not null
     or not (v_row.status = 'late' or (v_row.status = 'paid' and (v_appt.id is null or v_appt.status = 'cancelled'))) then
    return false;
  end if;
  update public.appointment_deposits d
     set handled_at = now(), handled_by = auth.uid(),
         status = case when p_refunded then 'refunded' else d.status end
   where d.id = v_row.id;
  -- Refunded: the booking no longer has this deposit.
  if p_refunded and v_row.status = 'paid' and v_appt_id is not null then
    update public.appointments a set deposit_paid = false where a.id = v_appt_id and a.deposit_paid;
  end if;
  return true;
end;
$$;

create or replace function public.deposits_to_sort_out(p_limit integer default 50)
returns table (
  id                     uuid,
  amount                 integer,
  status                 text,
  mode                   text,
  paid_at                timestamptz,
  start_time             timestamptz,
  contact_id             uuid,
  full_name              text,
  whatsapp_profile_name  text,
  phone_e164             text,
  whatsapp_username      text
)
language sql
stable
set search_path = ''
as $$
  select d.id, d.amount, d.status, d.mode, d.paid_at, a.start_time,
         ct.id, ct.full_name, ct.whatsapp_profile_name, ct.phone_e164, ct.whatsapp_username
    from public.appointment_deposits d
    left join public.appointments a on a.id = d.appointment_id
    left join public.contacts ct on ct.id = a.contact_id
   where d.handled_at is null
     and (d.status = 'late' or (d.status = 'paid' and (d.appointment_id is null or a.status = 'cancelled')))
   order by d.paid_at desc nulls last, d.id
   limit least(greatest(p_limit, 1), 200);
$$;

comment on function public.deposits_to_sort_out(integer) is
  'Deposits paid that no booking needs any more: paid after their deadline, or for a booking then cancelled or deleted (members, by Row-Level Security).';

comment on function public.resolve_deposit(uuid, boolean) is
  'A member marks a late payment, or the paid deposit of a cancelled booking, as sorted out (refunded in Fapshi or kept).';

-- The booking changes: cancelled, marked a no-show or done, its deposit
-- received by hand or changed, or moved so that the time to pay no longer
-- fits before it: the waiting request ends (the booking is kept) and its page
-- is closed by the job.
create or replace function private.appointment_deposit_follows()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (new.status in ('cancelled', 'no_show', 'completed') and old.status is distinct from new.status)
     or (new.deposit_paid and not old.deposit_paid) then
    update public.appointment_deposits d
       set status = 'cancelled', ended_at = now(), check_after = now(),
           last_error = case when new.deposit_paid and not old.deposit_paid then 'The deposit was received another way' else 'The booking ended' end
     where d.appointment_id = new.id and d.status = 'pending';
  end if;
  if new.deposit_amount is distinct from old.deposit_amount then
    update public.appointment_deposits d
       set status = 'cancelled', ended_at = now(), check_after = now(), last_error = 'The deposit changed: send a new link'
     where d.appointment_id = new.id and d.status = 'pending' and d.amount is distinct from new.deposit_amount;
  end if;
  if new.start_time is distinct from old.start_time then
    update public.appointment_deposits d
       set status = 'cancelled', ended_at = now(), check_after = now(),
           last_error = 'The booking moved too close to pay online: ask for the deposit in person'
     where d.appointment_id = new.id and d.status = 'pending'
       and (d.due_at > new.start_time - interval '15 minutes' or new.start_time < now() + interval '25 minutes');
  end if;
  return null;
end;
$$;

create trigger appointment_deposit_follows
  after update of status, deposit_paid, deposit_amount, start_time on public.appointments
  for each row execute function private.appointment_deposit_follows();

-- A deposit paid online is not undone by an edit: refund it first (resolve_deposit).
create or replace function private.keep_paid_deposit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (select 1 from public.appointment_deposits d where d.appointment_id = new.id and d.status = 'paid' and d.mode = 'live') then
    raise exception 'The deposit was paid online: mark it refunded first' using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

create trigger keep_paid_deposit
  before update of deposit_paid on public.appointments
  for each row
  when (old.deposit_paid and not new.deposit_paid)
  execute function private.keep_paid_deposit();

-- A booking deleted (or its customer): a waiting request ends, its page is
-- closed; the deposit's record stays (appointment_id becomes null).
create or replace function private.end_deposits_of_deleted_booking()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.appointment_deposits d
     set status = 'cancelled', ended_at = now(), check_after = now(), last_error = 'The booking was deleted'
   where d.appointment_id = old.id and d.status = 'pending';
  return old;
end;
$$;

create trigger end_deposits_of_deleted_booking
  before delete on public.appointments
  for each row execute function private.end_deposits_of_deleted_booking();

-- Every minute, only when deposit work is waiting (or a disconnected account is to be removed).
select cron.schedule('hub-deposits', '* * * * *', $job$
  select private.invoke_app('/api/jobs/deposits')
   where exists (select 1 from public.appointment_deposits d
                  where d.check_after <= now()
                    and (d.status = 'pending' or (d.done_at is null and d.status in ('unpaid', 'released', 'cancelled'))))
      or exists (select 1 from public.deposit_accounts a where a.disconnected_at is not null)
$job$);


-- =============================================================================
-- 4. Privileges
-- =============================================================================

revoke all on function
  private.forget_deposit_keys(),
  private.deposits_need_account(),
  private.appointment_deposit_follows(),
  private.keep_paid_deposit(),
  private.end_deposits_of_deleted_booking(),
  public.save_deposit_account(uuid, text, text, text, text, uuid),
  public.get_deposit_account(uuid),
  public.note_deposit_keys_problem(uuid, text),
  public.disconnect_deposit_account(uuid),
  public.begin_deposit(uuid, uuid, uuid),
  public.attach_deposit_page(uuid, text, text),
  public.deposit_page_failed(uuid, text),
  public.end_deposit_request(uuid, text),
  public.claim_deposit_check(uuid, integer),
  public.settle_deposit(uuid, text, integer, text, text),
  public.deposit_retry_later(uuid, text),
  public.deposit_page_closed(uuid),
  public.deposit_page_not_closed(uuid),
  public.deposit_done(uuid, text),
  public.end_unpaid_deposit(uuid, boolean),
  public.claim_deposits_due(integer),
  public.finish_deposit_disconnects(),
  public.resolve_deposit(uuid, boolean),
  public.deposits_to_sort_out(integer)
from public, anon, authenticated;

grant execute on function
  public.save_deposit_account(uuid, text, text, text, text, uuid),
  public.get_deposit_account(uuid),
  public.note_deposit_keys_problem(uuid, text),
  public.disconnect_deposit_account(uuid),
  public.begin_deposit(uuid, uuid, uuid),
  public.attach_deposit_page(uuid, text, text),
  public.deposit_page_failed(uuid, text),
  public.end_deposit_request(uuid, text),
  public.claim_deposit_check(uuid, integer),
  public.settle_deposit(uuid, text, integer, text, text),
  public.deposit_retry_later(uuid, text),
  public.deposit_page_closed(uuid),
  public.deposit_page_not_closed(uuid),
  public.deposit_done(uuid, text),
  public.end_unpaid_deposit(uuid, boolean),
  public.claim_deposits_due(integer),
  public.finish_deposit_disconnects()
to service_role;
grant execute on function public.resolve_deposit(uuid, boolean), public.deposits_to_sort_out(integer) to authenticated;
