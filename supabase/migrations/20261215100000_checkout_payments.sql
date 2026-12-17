-- Mobile Money payment at checkout: the customer pays the bill on their own phone (a QR code or a link at the counter, or the link on WhatsApp)
-- through the business's own Fapshi account (the one deposits use: its keys, its webhook), and the visit is finished with that payment.
--
-- Nothing counts as paid until Fapshi itself says so (payment-status), with the amount asked. A payment taken with sandbox keys is a test: it
-- can never finish a visit. A payment is used on one visit only, by the bill's own figures (what is collected at checkout is the bill less a
-- deposit paid ahead). The money is in the business's Fapshi account, so the end-of-day count has a way of paying of its own for it ('fapshi').

create table public.checkout_payments (
  id              uuid primary key default gen_random_uuid(),
  business_id     uuid not null references public.businesses (id) on delete cascade,
  -- The customer being served, and the visit this payment paid once the visit is saved with it.
  contact_id      uuid,
  visit_id        uuid,
  amount          integer not null,
  -- pending: the page is out; paid; cancelled: the team closed it; expired: Fapshi's page ended unpaid; failed: Fapshi gave no page.
  status          text not null default 'pending',
  mode            text not null,
  -- The Fapshi service that made the page (deposit_accounts.account_ref).
  account_ref     text not null,
  fapshi_trans_id text,
  link            text,
  -- "mobile money" or "orange money", as Fapshi says; method: what it is in the app (mtn_momo, orange_money, other when Fapshi says nothing known).
  medium          text,
  method          public.visit_payment_method,
  fapshi_status   text,
  -- When Fapshi was last asked (one question at a time: it allows 6 a minute per payment), and when the sweep last looked.
  asked_at        timestamptz,
  swept_at        timestamptz,
  last_error      text,
  created_by      uuid references auth.users (id) on delete set null,
  created_at      timestamptz not null default now(),
  paid_at         timestamptz,
  -- The page was closed at Fapshi (or never existed).
  closed_at       timestamptz,
  -- The deposit paid ahead that was taken off the bill when the payment was put on its visit (kept: a later change of the booking does not move it).
  deposit_ahead   integer,
  -- A request that ended (cancelled, expired) is looked at once more a while later, in case the customer paid as it ended.
  second_look_done boolean not null default false,
  -- The owner or a manager dealt with money that came in and is on no visit (recorded elsewhere, or given back from Fapshi).
  sorted_at       timestamptz,
  sorted_by       uuid references auth.users (id) on delete set null,
  sorted_note     text,

  constraint checkout_payments_business_id_id_key unique (business_id, id),
  constraint checkout_payments_trans_key unique (fapshi_trans_id),
  constraint checkout_payments_contact_fkey foreign key (business_id, contact_id) references public.contacts (business_id, id) on delete set null (contact_id),
  constraint checkout_payments_visit_fkey foreign key (business_id, visit_id) references public.visits (business_id, id) on delete set null (visit_id),
  constraint checkout_payments_amount_valid check (amount between 100 and 10000000),
  constraint checkout_payments_status_valid check (status in ('pending', 'paid', 'cancelled', 'expired', 'failed')),
  constraint checkout_payments_mode_valid check (mode in ('sandbox', 'live')),
  constraint checkout_payments_link_valid check (link is null or (link ~ '^https://' and char_length(link) <= 500)),
  constraint checkout_payments_medium_valid check (medium is null or char_length(medium) <= 40),
  constraint checkout_payments_method_valid check (method is null or method in ('mtn_momo', 'orange_money', 'other')),
  constraint checkout_payments_error_valid check (last_error is null or char_length(last_error) <= 500),
  constraint checkout_payments_sorted_note_valid check (sorted_note is null or char_length(sorted_note) <= 300),
  constraint checkout_payments_deposit_ahead_valid check (deposit_ahead is null or deposit_ahead >= 0),
  -- Only a payment that came in is used on a visit.
  constraint checkout_payments_visit_only_when_paid check (visit_id is null or status = 'paid')
);

create unique index checkout_payments_visit_key on public.checkout_payments (visit_id) where visit_id is not null;
create index checkout_payments_open_idx on public.checkout_payments (created_at) where status = 'pending';
create index checkout_payments_contact_idx on public.checkout_payments (business_id, contact_id, created_at desc) where contact_id is not null;
create index checkout_payments_unlinked_idx on public.checkout_payments (business_id, paid_at desc) where status = 'paid';
create index checkout_payments_looked_idx on public.checkout_payments (closed_at) where status in ('cancelled', 'expired') and not second_look_done;

comment on table public.checkout_payments is 'Mobile Money payments asked of a customer at checkout through the business''s own Fapshi account. Written only by the functions below.';

alter table public.checkout_payments enable row level security;

create policy "Owners and managers read the checkout payments"
  on public.checkout_payments for select to authenticated
  using (business_id = any ((select private.managed_business_ids())::uuid[]));

revoke all on table public.checkout_payments from public, anon, authenticated, service_role;
grant select on table public.checkout_payments to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- The server's: asking, checking, closing
-- ---------------------------------------------------------------------------

-- A request for a payment (the same one again while it waits: a double tap, a window opened again). Raises (hint): bad_amount, no_customer, too_many.
create or replace function public.begin_checkout_payment(
  p_business_id uuid,
  p_contact_id  uuid,
  p_amount      integer,
  p_created_by  uuid,
  p_mode        text,
  p_account_ref text
)
returns public.checkout_payments
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.checkout_payments;
begin
  if not private.is_service_role() then
    raise exception 'Payments are asked by the server' using errcode = 'insufficient_privilege';
  end if;
  if p_amount is null or p_amount not between 100 and 10000000 then
    raise exception 'A Mobile Money payment is from 100 to 10,000,000 XAF' using errcode = 'invalid_parameter_value', hint = 'bad_amount';
  end if;
  if p_mode is null or p_mode not in ('sandbox', 'live') or coalesce(p_account_ref, '') = '' then
    raise exception 'No Fapshi account' using errcode = 'invalid_parameter_value';
  end if;
  if not exists (select 1 from public.businesses b where b.id = p_business_id and b.status = 'active') then
    raise exception 'The business is not active' using errcode = 'no_data_found';
  end if;
  if p_contact_id is not null and not exists (select 1 from public.contacts c where c.id = p_contact_id and c.business_id = p_business_id) then
    raise exception 'No such customer' using errcode = 'no_data_found', hint = 'no_customer';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('checkout_payment:' || p_business_id::text, 0));
  select p.* into v_row
    from public.checkout_payments p
   where p.business_id = p_business_id and p.contact_id is not distinct from p_contact_id and p.amount = p_amount and p.account_ref = p_account_ref
     and p.status = 'pending' and p.created_at > now() - interval '30 minutes'
   order by p.created_at desc limit 1;
  if found then
    return v_row;
  end if;
  if (select count(*) from public.checkout_payments p where p.business_id = p_business_id and p.status = 'pending' and p.created_at > now() - interval '2 hours') >= 20 then
    raise exception 'Too many payments are waiting: cancel the ones nobody will pay' using errcode = 'check_violation', hint = 'too_many';
  end if;
  insert into public.checkout_payments (business_id, contact_id, amount, mode, account_ref, created_by)
  values (p_business_id, p_contact_id, p_amount, p_mode, p_account_ref, p_created_by)
  returning * into v_row;
  return v_row;
end;
$$;

-- Fapshi's page for it.
create or replace function public.attach_checkout_page(p_id uuid, p_trans_id text, p_link text)
returns public.checkout_payments
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.checkout_payments;
begin
  if not private.is_service_role() then
    raise exception 'Payments are asked by the server' using errcode = 'insufficient_privilege';
  end if;
  select p.* into v_row from public.checkout_payments p where p.id = p_id for update;
  if not found then
    raise exception 'Payment not found' using errcode = 'no_data_found';
  end if;
  if v_row.status <> 'pending' or v_row.link is not null then
    raise exception 'This request has ended or has its page already' using errcode = 'check_violation', hint = 'ended';
  end if;
  update public.checkout_payments p set fapshi_trans_id = left(p_trans_id, 100), link = p_link where p.id = v_row.id returning * into v_row;
  return v_row;
end;
$$;

-- Fapshi gave no page.
create or replace function public.checkout_payment_failed(p_id uuid, p_error text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not private.is_service_role() then
    raise exception 'Payments are asked by the server' using errcode = 'insufficient_privilege';
  end if;
  update public.checkout_payments p
     set status = 'failed', closed_at = coalesce(p.closed_at, now()), last_error = left(nullif(btrim(p_error), ''), 500)
   where p.id = p_id and p.status = 'pending' and p.link is null;
end;
$$;

-- One question to Fapshi at a time per payment (the screen, the customer's page, the webhook and the sweep share it).
create or replace function public.claim_checkout_check(p_id uuid, p_min_seconds integer)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not private.is_service_role() then
    raise exception 'Payments are checked by the server' using errcode = 'insufficient_privilege';
  end if;
  update public.checkout_payments p
     set asked_at = now()
   where p.id = p_id and (p.asked_at is null or p.asked_at < now() - make_interval(secs => greatest(p_min_seconds, 1)));
  return found;
end;
$$;

-- What Fapshi said. Only SUCCESSFUL with exactly the amount asked is paid (also after the request was cancelled or expired: the money is
-- real, and the team must see it). A failed attempt can be tried again on the same page, so the request keeps waiting.
create or replace function public.settle_checkout_payment(
  p_id     uuid,
  p_status text,
  p_amount integer default null,
  p_medium text default null,
  p_error  text default null
)
returns public.checkout_payments
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row    public.checkout_payments;
  v_status text := upper(coalesce(p_status, 'UNKNOWN'));
  v_known  boolean := upper(coalesce(p_status, 'UNKNOWN')) in ('CREATED', 'PENDING', 'SUCCESSFUL', 'FAILED', 'EXPIRED');
begin
  if not private.is_service_role() then
    raise exception 'Payments are checked by the server' using errcode = 'insufficient_privilege';
  end if;
  select p.* into v_row from public.checkout_payments p where p.id = p_id for update;
  if not found then
    raise exception 'Payment not found' using errcode = 'no_data_found';
  end if;
  if v_row.status = 'paid' then
    return v_row;
  end if;
  if v_status = 'SUCCESSFUL' and p_amount is not null and p_amount = v_row.amount then
    update public.checkout_payments p
       set status = 'paid', paid_at = now(), medium = left(p_medium, 40),
           method = case when lower(coalesce(p_medium, '')) like '%orange%' then 'orange_money'::public.visit_payment_method
                         when lower(coalesce(p_medium, '')) like '%mtn%' or lower(coalesce(p_medium, '')) like '%mobile%' then 'mtn_momo'::public.visit_payment_method
                         else 'other'::public.visit_payment_method end,
           fapshi_status = 'SUCCESSFUL', closed_at = coalesce(p.closed_at, now()), last_error = null
     where p.id = v_row.id
    returning * into v_row;
    return v_row;
  end if;
  update public.checkout_payments p
     set fapshi_status = case when v_known then v_status else p.fapshi_status end,
         status = case when v_status = 'EXPIRED' and p.status = 'pending' then 'expired' else p.status end,
         closed_at = case when v_status = 'EXPIRED' then coalesce(p.closed_at, now()) else p.closed_at end,
         last_error = case
                        when p_error is not null then left(p_error, 500)
                        when v_status = 'SUCCESSFUL' and p_amount is null then 'Fapshi said paid without an amount: check it in Fapshi'
                        when v_status = 'SUCCESSFUL' then format('Fapshi says %s XAF were paid, not %s: check it in Fapshi', p_amount, p.amount)
                        when v_status = 'FAILED' then 'A payment attempt failed; the customer can try again on the same page'
                        else null
                      end
   where p.id = v_row.id
  returning * into v_row;
  return v_row;
end;
$$;

-- The team gave up on a request (its page is closed at Fapshi first).
create or replace function public.cancel_checkout_payment(p_id uuid)
returns public.checkout_payments
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.checkout_payments;
begin
  if not private.is_service_role() then
    raise exception 'Payments are closed by the server' using errcode = 'insufficient_privilege';
  end if;
  update public.checkout_payments p set status = 'cancelled', closed_at = coalesce(p.closed_at, now())
   where p.id = p_id and p.status = 'pending'
  returning * into v_row;
  if not found then
    select p.* into v_row from public.checkout_payments p where p.id = p_id;
  end if;
  return v_row;
end;
$$;

-- Requests nobody finished: pending for half an hour, looked at (and closed at Fapshi) by the sweep, at most every five minutes each; and requests that
-- ended (cancelled, expired) are looked at once more ten minutes after, in case the customer paid as they ended. Fapshi's links end after 24 hours:
-- past 26, a request is over whatever Fapshi says (what Fapshi said about an amount that did not match is kept).
create or replace function public.claim_checkout_stale(p_limit integer default 20)
returns setof public.checkout_payments
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not private.is_service_role() then
    raise exception 'Payments are swept by the server' using errcode = 'insufficient_privilege';
  end if;
  update public.checkout_payments p
     set status = 'expired', closed_at = coalesce(p.closed_at, now()),
         last_error = case when p.last_error like 'Fapshi say%' then p.last_error else 'Fapshi ends its links after 24 hours' end
   where p.status = 'pending' and p.created_at < now() - interval '26 hours';
  return query
  with due as (
    select p.id from public.checkout_payments p
     where ((p.status = 'pending' and p.created_at < now() - interval '30 minutes')
            or (p.status in ('cancelled', 'expired') and not p.second_look_done and p.fapshi_trans_id is not null
                and p.closed_at < now() - interval '10 minutes' and p.created_at > now() - interval '26 hours'))
       and (p.swept_at is null or p.swept_at < now() - interval '5 minutes')
     order by p.created_at
     limit greatest(least(p_limit, 100), 1)
     for update skip locked),
  taken as (
    update public.checkout_payments p set swept_at = now() from due where p.id = due.id returning p.*)
  select t.* from taken t;
end;
$$;

-- The second look at an ended request was made (Fapshi answered).
create or replace function public.checkout_second_look_done(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not private.is_service_role() then
    raise exception 'Payments are swept by the server' using errcode = 'insufficient_privilege';
  end if;
  update public.checkout_payments p set second_look_done = true where p.id = p_id and p.status in ('cancelled', 'expired');
end;
$$;

-- ---------------------------------------------------------------------------
-- The team's: is it usable on this visit, and use it
-- ---------------------------------------------------------------------------

-- Why a payment cannot be used on a visit (a hint), or null. `p_amount_paid` is "Amount paid in all": what Fapshi took is that less a deposit paid ahead.
create or replace function private.checkout_payment_problem(p_payment public.checkout_payments, p_visit_id uuid, p_contact_id uuid, p_amount_paid integer)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_visit public.visits;
  v_ahead bigint := 0;
begin
  if p_payment.id is null then
    return 'payment_gone';
  end if;
  if p_payment.status <> 'paid' then
    return 'payment_not_paid';
  end if;
  -- (a payment used on a visit stays usable on it: this is for one not used yet)
  if p_payment.visit_id is null and p_payment.paid_at < now() - interval '30 days' then
    return 'payment_old';
  end if;
  if p_payment.mode <> 'live' then
    return 'test_payment';
  end if;
  if p_payment.visit_id is not null and p_payment.visit_id is distinct from p_visit_id then
    return 'already_used';
  end if;
  if p_contact_id is not null and p_payment.contact_id is not null and p_payment.contact_id <> p_contact_id then
    return 'not_theirs';
  end if;
  if p_visit_id is not null then
    select v.* into v_visit from public.visits v where v.id = p_visit_id and v.business_id = p_payment.business_id;
    if not found then
      return 'visit_gone';
    end if;
    -- (a visit is paid by one payment)
    if exists (select 1 from public.checkout_payments o where o.visit_id = p_visit_id and o.id <> p_payment.id) then
      return 'visit_has_payment';
    end if;
    if p_contact_id is not null and v_visit.contact_id <> p_contact_id then
      return 'not_theirs';
    end if;
    -- (what was taken off when the payment was put on this visit, if it is on it; else what the booking has now)
    v_ahead := case when p_payment.visit_id = p_visit_id and p_payment.deposit_ahead is not null then p_payment.deposit_ahead else private.deposit_paid_ahead(v_visit.appointment_id) end;
  end if;
  if p_amount_paid is null or greatest(p_amount_paid - v_ahead, 0) <> p_payment.amount then
    return 'amount_differs';
  end if;
  return null;
end;
$$;

-- Before the visit is saved: can this payment be used? Raises (hint) the reason: payment_gone, payment_not_paid, test_payment, already_used,
-- not_theirs, visit_gone, amount_differs.
create or replace function public.check_checkout_payment_use(p_payment_id uuid, p_visit_id uuid, p_contact_id uuid, p_amount_paid integer)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_business uuid := private.current_business_id();
  v_payment  public.checkout_payments;
  v_problem  text;
begin
  if v_business is null or not (v_business = any (private.business_ids())) then
    raise exception 'Only members of the business can take payments' using errcode = 'insufficient_privilege';
  end if;
  select p.* into v_payment from public.checkout_payments p where p.id = p_payment_id and p.business_id = v_business;
  v_problem := private.checkout_payment_problem(v_payment, p_visit_id, p_contact_id, p_amount_paid);
  if v_problem is not null then
    raise exception 'This payment cannot be used on this visit (%)', v_problem using errcode = 'check_violation', hint = v_problem;
  end if;
end;
$$;

-- After the visit is saved: the payment pays it. The visit says how (the way Fapshi took it, and Fapshi's reference). Raises as above, and
-- visit_not_completed; nothing is changed then. Again for the same visit is fine.
create or replace function public.attach_checkout_payment(p_payment_id uuid, p_visit_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_business uuid := private.current_business_id();
  v_payment  public.checkout_payments;
  v_visit    public.visits;
  v_problem  text;
begin
  if v_business is null or not (v_business = any (private.business_ids())) then
    raise exception 'Only members of the business can take payments' using errcode = 'insufficient_privilege';
  end if;
  select v.* into v_visit from public.visits v where v.id = p_visit_id and v.business_id = v_business for no key update;
  if not found then
    raise exception 'This payment cannot be used on this visit (visit_gone)' using errcode = 'check_violation', hint = 'visit_gone';
  end if;
  select p.* into v_payment from public.checkout_payments p where p.id = p_payment_id and p.business_id = v_business for update;
  if v_visit.status <> 'completed' then
    raise exception 'This payment cannot be used on this visit (visit_not_completed)' using errcode = 'check_violation', hint = 'visit_not_completed';
  end if;
  v_problem := private.checkout_payment_problem(v_payment, v_visit.id, v_visit.contact_id, v_visit.amount_paid);
  if v_problem is not null then
    raise exception 'This payment cannot be used on this visit (%)', v_problem using errcode = 'check_violation', hint = v_problem;
  end if;
  update public.checkout_payments p
     set visit_id = v_visit.id, deposit_ahead = coalesce(p.deposit_ahead, private.deposit_paid_ahead(v_visit.appointment_id)::integer)
   where p.id = v_payment.id and p.visit_id is null;
  update public.visits v
     set payment_method = coalesce(v_payment.method, 'other'::public.visit_payment_method), payment_reference = left(v_payment.fapshi_trans_id, 120)
   where v.id = v_visit.id and (v.payment_method is distinct from coalesce(v_payment.method, 'other'::public.visit_payment_method) or v.payment_reference is distinct from left(v_payment.fapshi_trans_id, 120));
  return true;
end;
$$;

-- A visit that a Mobile Money payment paid keeps what that payment fixed: the way it was paid, and the amount collected (the bill less a deposit
-- paid ahead). Whatever saves the visit again (an edit of a finished visit, a reopened one finished again) cannot move them: the payment is in
-- the business's Fapshi account whatever the screen says.
create or replace function private.visit_keeps_its_payment()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_payment public.checkout_payments;
begin
  select p.* into v_payment from public.checkout_payments p where p.visit_id = new.id and p.status = 'paid';
  if not found then
    return new;
  end if;
  if greatest(coalesce(new.amount_paid, 0) - coalesce(v_payment.deposit_ahead, private.deposit_paid_ahead(new.appointment_id)), 0) <> v_payment.amount
     or new.payment_method is distinct from coalesce(v_payment.method, 'other'::public.visit_payment_method) then
    raise exception 'This visit was paid by Mobile Money through Fapshi: its amount and way of paying cannot be changed (amount_differs)'
      using errcode = 'check_violation', hint = 'amount_differs';
  end if;
  return new;
end;
$$;

create trigger visit_keeps_its_payment
  before update of amount_paid, payment_method, status on public.visits
  for each row
  when (new.status = 'completed')
  execute function private.visit_keeps_its_payment();

-- What the floor shows of the payments that paid visits.
create or replace function public.visit_checkout_payments(p_visit_ids uuid[])
returns table (visit_id uuid, payment_id uuid, amount integer, method public.visit_payment_method, reference text)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_business uuid := private.current_business_id();
begin
  if v_business is null or not (v_business = any (private.business_ids())) then
    raise exception 'Only members of the business can see payments' using errcode = 'insufficient_privilege';
  end if;
  return query
  select p.visit_id, p.id, p.amount, p.method, p.fapshi_trans_id
    from public.checkout_payments p
   where p.business_id = v_business and p.visit_id = any (p_visit_ids) and p.status = 'paid';
end;
$$;

-- Money for the owner and managers to deal with: it came in through Fapshi (live money) and is on no completed visit (the customer paid, then the visit
-- was cancelled or never finished), or Fapshi says it took money that does not match the request. Not what was dealt with (`sort_out_checkout_payment`).
-- The last `p_days` days, newest first.
create or replace function public.unlinked_checkout_payments(p_days integer default 30)
returns table (payment_id uuid, amount integer, method public.visit_payment_method, reference text, paid_at timestamptz, customer text, visit_status public.visit_status, note text)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_business uuid := private.current_business_id();
begin
  if v_business is null or not (v_business = any (private.managed_business_ids())) then
    raise exception 'No business' using errcode = 'insufficient_privilege';
  end if;
  if p_days is null or p_days not between 1 and 90 then
    raise exception 'Between 1 and 90 days' using errcode = 'invalid_parameter_value';
  end if;
  return query
  select p.id, p.amount, p.method, p.fapshi_trans_id, coalesce(p.paid_at, p.asked_at, p.created_at),
         coalesce(nullif(btrim(c.full_name), ''), c.whatsapp_profile_name, c.phone_e164, case when c.whatsapp_username is not null then '@' || c.whatsapp_username end, 'A customer'),
         v.status,
         case when p.status <> 'paid' then p.last_error end
    from public.checkout_payments p
    left join public.contacts c on c.id = p.contact_id
    left join public.visits v on v.id = p.visit_id
   where p.business_id = v_business and p.mode = 'live' and p.sorted_at is null
     and coalesce(p.paid_at, p.asked_at, p.created_at) > now() - make_interval(days => p_days)
     and ((p.status = 'paid' and (p.visit_id is null or v.status is distinct from 'completed'))
          or (p.status <> 'paid' and p.fapshi_status = 'SUCCESSFUL'))
   order by 5 desc
   limit 100;
end;
$$;

-- The owner or a manager dealt with it (the sale recorded another way, or the money given back from Fapshi): it leaves the list.
create or replace function public.sort_out_checkout_payment(p_payment_id uuid, p_note text default null)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_business uuid := private.current_business_id();
begin
  if v_business is null or not (v_business = any (private.managed_business_ids())) then
    raise exception 'No business' using errcode = 'insufficient_privilege';
  end if;
  update public.checkout_payments p
     set sorted_at = now(), sorted_by = auth.uid(), sorted_note = left(nullif(btrim(p_note), ''), 300)
   where p.id = p_payment_id and p.business_id = v_business and p.sorted_at is null
     and (p.status = 'paid' or p.fapshi_status = 'SUCCESSFUL');
  return found;
end;
$$;

-- Whether this business can take Mobile Money payments at the counter, and whether its account is a test one (no keys: the page only needs this).
create or replace function public.deposit_account_status()
returns table (can_ask boolean, test boolean)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_business uuid := private.current_business_id();
begin
  if v_business is null or not (v_business = any (private.business_ids())) then
    raise exception 'Only members of the business can see this' using errcode = 'insufficient_privilege';
  end if;
  return query
  select b.status = 'active' and a.disconnected_at is null, a.mode = 'sandbox'
    from public.deposit_accounts a join public.businesses b on b.id = a.business_id
   where a.business_id = v_business;
end;
$$;

-- ---------------------------------------------------------------------------
-- The end-of-day count: a way of paying of its own for what Fapshi took
-- ---------------------------------------------------------------------------

alter table public.day_close_lines drop constraint day_close_lines_method_valid;
alter table public.day_close_lines add constraint day_close_lines_method_valid
  check (method in ('cash', 'mtn_momo', 'orange_money', 'fapshi', 'card', 'bank_transfer', 'other', 'none'));

-- As in 20261215090000_day_close.sql, plus: a visit paid through Fapshi is counted as 'fapshi'.
create or replace function private.day_visit_money(p_business uuid, p_tz text, p_from date, p_to date)
returns table (visit_id uuid, day date, method text, amount bigint, at timestamptz, contact_id uuid, reference text)
language sql
stable
security definer
set search_path = ''
as $$
  select v.id,
         (v.completed_at at time zone p_tz)::date,
         -- paid through the business's Fapshi account (a Mobile Money payment taken at checkout): the money is in Fapshi, not in the drawer or on a statement
         case when cp.id is not null then 'fapshi' else coalesce(v.payment_method::text, 'none') end,
         case
           when cp.id is not null then cp.amount::bigint
           else greatest(
                  coalesce(
                    v.amount_paid::bigint,
                    greatest(coalesce((select sum(i.unit_price::bigint * i.quantity) from public.visit_items i where i.visit_id = v.id), 0::bigint) - v.package_amount - v.discount_amount, 0::bigint))
                  - private.deposit_paid_ahead(v.appointment_id),
                  0::bigint)
         end,
         v.completed_at, v.contact_id, v.payment_reference
    from public.visits v
    left join public.checkout_payments cp on cp.visit_id = v.id and cp.status = 'paid' and cp.mode = 'live'
   where v.business_id = p_business and v.status = 'completed'
     and v.completed_at >= (p_from::timestamp at time zone p_tz)
     and v.completed_at < (p_to::timestamp at time zone p_tz);
$$;


-- As in 20261215090000_day_close.sql, plus: 'fapshi' can be counted (against the day's total on the Fapshi dashboard).
create or replace function public.save_day_close(
  p_day      date,
  p_opening  bigint,
  p_paid_out bigint,
  p_left     bigint,
  p_counted  jsonb,
  p_note     text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_business uuid := private.current_business_id();
  v_tz       text;
  v_today    date;
  v_methods  constant text[] := array['cash', 'mtn_momo', 'orange_money', 'fapshi', 'card', 'bank_transfer', 'other'];
  v_key      text;
  v_value    jsonb;
  v_number   numeric;
  v_counted  jsonb := '{}'::jsonb;
  v_cash     bigint;
  v_left     bigint := p_left;
  v_version  integer;
  v_close    uuid;
  v_row      record;
  v_expected bigint;
  v_diff     bigint := 0;
begin
  if v_business is null or not (v_business = any (private.managed_business_ids())) then
    raise exception 'No business' using errcode = 'insufficient_privilege';
  end if;
  select coalesce(s.timezone, 'UTC') into v_tz from public.business_settings s where s.business_id = v_business;
  v_tz := coalesce(v_tz, 'UTC');
  v_today := (now() at time zone v_tz)::date;
  if p_day is null or p_day > v_today or p_day < v_today - 90 then
    raise exception 'Choose a day from the last 90 days, up to today' using errcode = 'invalid_parameter_value', hint = 'bad_day';
  end if;
  if p_opening is null or p_opening not between 0 and 100000000000 or p_paid_out is null or p_paid_out not between 0 and 100000000000
     or (v_left is not null and v_left not between 0 and 100000000000) then
    raise exception 'Amounts are whole numbers from 0' using errcode = 'invalid_parameter_value', hint = 'bad_amount';
  end if;
  if p_counted is null or jsonb_typeof(p_counted) <> 'object' then
    raise exception 'Nothing was counted' using errcode = 'invalid_parameter_value', hint = 'nothing_counted';
  end if;
  for v_key, v_value in select * from jsonb_each(p_counted) loop
    if not (v_key = any (v_methods)) then
      raise exception 'Not a way of paying' using errcode = 'invalid_parameter_value', hint = 'bad_method';
    end if;
    if jsonb_typeof(v_value) = 'null' then
      continue;
    end if;
    if jsonb_typeof(v_value) <> 'number' then
      raise exception 'Amounts are whole numbers from 0' using errcode = 'invalid_parameter_value', hint = 'bad_amount';
    end if;
    v_number := (v_value #>> '{}')::numeric;
    if v_number <> trunc(v_number) or v_number not between 0 and 100000000000 then
      raise exception 'Amounts are whole numbers from 0' using errcode = 'invalid_parameter_value', hint = 'bad_amount';
    end if;
    v_counted := v_counted || jsonb_build_object(v_key, v_number::bigint);
  end loop;
  if v_counted = '{}'::jsonb then
    raise exception 'Nothing was counted' using errcode = 'invalid_parameter_value', hint = 'nothing_counted';
  end if;
  -- What stays in the drawer: all of it unless said, never more than was counted; nothing to say when the cash was not counted.
  v_cash := (v_counted ->> 'cash')::bigint;
  if v_cash is null then
    v_left := null;
  else
    v_left := coalesce(v_left, v_cash);
    if v_left > v_cash then
      raise exception 'More cannot be left in the drawer than was counted' using errcode = 'invalid_parameter_value', hint = 'left_too_much';
    end if;
  end if;

  -- One count of a day at a time: two at the same moment get a version each.
  perform pg_advisory_xact_lock(hashtextextended('day_close:' || v_business::text || ':' || p_day::text, 0));
  select coalesce(max(c.version), 0) + 1 into v_version from public.day_closes c where c.business_id = v_business and c.day = p_day;
  insert into public.day_closes (business_id, day, version, opening_cash, cash_paid_out, cash_left, note, counted_by)
  values (v_business, p_day, v_version, p_opening, p_paid_out, v_left, left(nullif(btrim(p_note), ''), 500), auth.uid())
  returning id into v_close;

  for v_row in
    select x.method, coalesce(t.takings, 0)::bigint as takings
      from unnest(v_methods || array['none']) as x (method)
      left join (
        select m.method, sum(case when m.kind = 'refund' then -m.amount else m.amount end)::bigint as takings
          from private.day_money(v_business, v_tz, p_day, p_day + 1) m
         group by m.method) t on t.method = x.method
  loop
    v_expected := v_row.takings + case when v_row.method = 'cash' then p_opening - p_paid_out else 0 end;
    if v_row.takings <> 0 or (v_counted ->> v_row.method) is not null or (v_row.method = 'cash' and (p_opening <> 0 or p_paid_out <> 0)) then
      insert into public.day_close_lines (close_id, business_id, method, takings, expected, counted)
      values (v_close, v_business, v_row.method, v_row.takings, v_expected, (v_counted ->> v_row.method)::bigint);
      if (v_counted ->> v_row.method) is not null then
        v_diff := v_diff + (v_counted ->> v_row.method)::bigint - v_expected;
      end if;
    end if;
  end loop;
  return jsonb_build_object('id', v_close, 'version', v_version, 'difference', v_diff);
end;
$$;

-- ---------------------------------------------------------------------------
-- The sweep, and privileges
-- ---------------------------------------------------------------------------

-- Every five minutes, when a request has been waiting over half an hour (asked about, closed at Fapshi, asked once more), or one that ended ten
-- minutes ago has not been looked at once more: so a payment made late is not lost.
select cron.schedule('hub-checkout-payments', '*/5 * * * *', $job$
  select private.invoke_app('/api/jobs/checkout-payments')
   where exists (
     select 1 from public.checkout_payments p
      where (p.status = 'pending' and p.created_at < now() - interval '30 minutes' and p.created_at > now() - interval '27 hours')
         or (p.status in ('cancelled', 'expired') and not p.second_look_done and p.fapshi_trans_id is not null
             and p.closed_at < now() - interval '10 minutes' and p.created_at > now() - interval '26 hours'))
$job$);

revoke all on function
  public.begin_checkout_payment(uuid, uuid, integer, uuid, text, text), public.attach_checkout_page(uuid, text, text), public.checkout_payment_failed(uuid, text),
  public.claim_checkout_check(uuid, integer), public.settle_checkout_payment(uuid, text, integer, text, text), public.cancel_checkout_payment(uuid),
  public.claim_checkout_stale(integer), public.checkout_second_look_done(uuid), public.sort_out_checkout_payment(uuid, text), public.deposit_account_status(), private.checkout_payment_problem(public.checkout_payments, uuid, uuid, integer), private.visit_keeps_its_payment(),
  public.check_checkout_payment_use(uuid, uuid, uuid, integer), public.attach_checkout_payment(uuid, uuid), public.visit_checkout_payments(uuid[]),
  public.unlinked_checkout_payments(integer), private.day_visit_money(uuid, text, date, date), public.save_day_close(date, bigint, bigint, bigint, jsonb, text)
from public, anon, authenticated, service_role;

grant execute on function
  public.begin_checkout_payment(uuid, uuid, integer, uuid, text, text), public.attach_checkout_page(uuid, text, text), public.checkout_payment_failed(uuid, text),
  public.claim_checkout_check(uuid, integer), public.settle_checkout_payment(uuid, text, integer, text, text), public.cancel_checkout_payment(uuid),
  public.claim_checkout_stale(integer), public.checkout_second_look_done(uuid)
to service_role;

grant execute on function
  public.check_checkout_payment_use(uuid, uuid, uuid, integer), public.attach_checkout_payment(uuid, uuid), public.visit_checkout_payments(uuid[]),
  public.unlinked_checkout_payments(integer), public.sort_out_checkout_payment(uuid, text), public.deposit_account_status(),
  public.save_day_close(date, bigint, bigint, bigint, jsonb, text)
to authenticated, service_role;
