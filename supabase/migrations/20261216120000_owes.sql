-- Owes: what customers still have to pay the business, kept like the notebook it replaces.
--
-- One line per thing that happened to a customer's account:
--   owed      they took something and will pay later (at checkout, on a visit; or added by hand, for what was in the notebook already);
--   paid      they paid some or all of it, on some day, in some way (cash, Mobile Money, ...);
--   forgiven  the owner or a manager let some or all of it go.
-- What a customer owes is owed less paid less forgiven, and is never below nothing. A payment settles the oldest debt first.
--
-- A visit's "amount paid" keeps meaning what was collected at the visit: what is owed is not in it, so End of day does not count it as cash. The
-- money counts on the day it is paid, by the way it was paid.
--
-- Everything is written through the functions below. Anyone in the team can write down a debt and take a payment; making a debt smaller without
-- money (forgiving it, undoing a line, lowering what a visit left owing) is for the owner and managers.

create table public.owed_entries (
  id          uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  contact_id  uuid not null,
  kind        text not null,
  amount      integer not null,
  -- The visit that left it owing (an 'owed' line only; a visit has one line at most).
  visit_id    uuid,
  -- How a payment was made, and the Mobile Money id typed with it (a 'paid' line only).
  method      public.visit_payment_method,
  reference   text,
  -- What it was for, or why it was let go.
  note        text,
  -- The day they said they would pay by (an 'owed' line only).
  due_on      date,
  -- When it happened: the visit's end for a visit's debt, the day said for one out of the notebook, now for a payment.
  at          timestamptz not null default now(),
  -- A debt's place in the order payments settle them: when it happened, unless it was written down after the customer had already paid
  -- something (private.owed_place).
  settle_at   timestamptz not null default now(),
  created_at  timestamptz not null default now(),
  recorded_by uuid references auth.users (id) on delete set null,
  -- A line that no longer counts, and why: its visit is not completed any more ('visit'), the visit was saved without it ('changed'),
  -- or the owner or a manager undid it ('undone'). It stays, to be seen.
  voided_at   timestamptz,
  voided_by   uuid references auth.users (id) on delete set null,
  voided_why  text,
  -- The screen's own id for one press of a button: a second request with it records nothing.
  request_id  uuid,

  constraint owed_entries_kind_valid check (kind in ('owed', 'paid', 'forgiven')),
  constraint owed_entries_amount_valid check (amount between 1 and 1000000000),
  constraint owed_entries_visit_valid check (visit_id is null or kind = 'owed'),
  constraint owed_entries_method_valid check ((kind = 'paid') = (method is not null)),
  constraint owed_entries_reference_valid check (reference is null or (kind = 'paid' and char_length(reference) <= 120)),
  constraint owed_entries_note_valid check (note is null or char_length(note) <= 300),
  constraint owed_entries_due_valid check (due_on is null or kind = 'owed'),
  constraint owed_entries_voided_valid check ((voided_at is null) = (voided_why is null) and (voided_why is null or voided_why in ('visit', 'changed', 'undone'))),
  constraint owed_entries_contact_fkey foreign key (business_id, contact_id)
    references public.contacts (business_id, id) on delete cascade,
  constraint owed_entries_visit_fkey foreign key (business_id, visit_id)
    references public.visits (business_id, id) on delete cascade
);

create unique index owed_entries_visit_once on public.owed_entries (visit_id) where visit_id is not null;
create unique index owed_entries_request_once on public.owed_entries (business_id, request_id) where request_id is not null;
create index owed_entries_contact_idx on public.owed_entries (business_id, contact_id, at);
create index owed_entries_paid_idx on public.owed_entries (business_id, at) where kind = 'paid' and voided_at is null;

comment on table public.owed_entries is 'What customers owe the business, line by line: owed, paid, forgiven. Written through functions only (set_visit_owed, add_owed, record_owed_payment, forgive_owed, undo_owed_entry).';

alter table public.owed_entries enable row level security;
create policy "Members see what customers owe"
  on public.owed_entries for select to authenticated
  using (business_id = any ((select private.business_ids())::uuid[]));
revoke all on table public.owed_entries from public, anon, authenticated;
grant select on table public.owed_entries to authenticated;
grant all on table public.owed_entries to service_role;

-- The screens refresh when a line is added or changed.
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime' and not puballtables)
     and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'owed_entries') then
    alter publication supabase_realtime add table public.owed_entries;
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- What is owed (private: the public functions check who is asking)
-- ---------------------------------------------------------------------------

create or replace function private.owed_balance(p_business uuid, p_contact uuid)
returns bigint
language sql
stable
set search_path = ''
as $$
  select coalesce(sum(case when e.kind = 'owed' then e.amount else -e.amount end), 0)::bigint
    from public.owed_entries e
   where e.business_id = p_business and e.contact_id = p_contact and e.voided_at is null;
$$;

-- Where a debt written down now (or coming back now) stands in the settling order: at its own time, but behind everything when the customer has
-- already paid or been let off something. What was settled stays settled: a debt from last month typed in today does not take the payment of a
-- visit that was paid off, and make that visit's receipt say money is owed.
create or replace function private.owed_place(p_business uuid, p_contact uuid, p_at timestamptz)
returns timestamptz
language sql
volatile
set search_path = ''
as $$
  select case
           when exists (select 1 from public.owed_entries e
                         where e.business_id = p_business and e.contact_id = p_contact and e.kind <> 'owed' and e.voided_at is null)
           then greatest(p_at, clock_timestamp())
           else p_at
         end;
$$;

-- Each debt that counts, with what is still to pay of it: what was paid and forgiven goes to the oldest debt first.
create or replace function private.owed_open(p_business uuid, p_contact uuid default null)
returns table (entry_id uuid, contact_id uuid, visit_id uuid, at timestamptz, due_on date, amount integer, left_to_pay bigint)
language sql
stable
set search_path = ''
as $$
  with settled as (
    select e.contact_id, sum(e.amount)::bigint as total
      from public.owed_entries e
     where e.business_id = p_business and (p_contact is null or e.contact_id = p_contact)
       and e.voided_at is null and e.kind <> 'owed'
     group by e.contact_id),
  debts as (
    select e.id, e.contact_id, e.visit_id, e.at, e.due_on, e.amount,
           sum(e.amount::bigint) over (partition by e.contact_id order by e.settle_at, e.created_at, e.id rows between unbounded preceding and current row) as upto
      from public.owed_entries e
     where e.business_id = p_business and (p_contact is null or e.contact_id = p_contact)
       and e.voided_at is null and e.kind = 'owed')
  select d.id, d.contact_id, d.visit_id, d.at, d.due_on, d.amount,
         least(d.amount::bigint, greatest(d.upto - coalesce(s.total, 0), 0))
    from debts d left join settled s on s.contact_id = d.contact_id;
$$;

-- ---------------------------------------------------------------------------
-- A visit that leaves something owing
-- ---------------------------------------------------------------------------

-- What a completed visit left owing: p_amount (nothing, or 0: none) and the day they said they would pay by. Returns what the customer owes
-- in all afterwards. Making it smaller or taking it away is for the owner and managers, except by the person who wrote it, within an hour (a
-- slip at the counter). Raises, by hint: bad_amount, bad_due, visit_gone, visit_not_completed, manager_only, paid_already (they have paid more
-- than would be owed). With p_check_only nothing is written and the visit need not be completed yet: a checkout asks before it saves the visit,
-- so that a refusal comes before anything is changed (a reopened visit is judged by what it will owe again once it is completed).
create or replace function public.set_visit_owed(p_visit_id uuid, p_amount integer, p_due_on date default null, p_check_only boolean default false)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_business uuid := private.current_business_id();
  v_visit    public.visits;
  v_entry    public.owed_entries;
  v_amount   integer := coalesce(p_amount, 0);
  v_has      boolean;
  v_had      integer := 0;
  v_back     integer := 0;
  v_left     bigint;
  v_after    bigint;
  v_tz       text;
  v_today    date;
begin
  if v_business is null or not (v_business = any (private.business_ids())) then
    raise exception 'Only members of the business can record what is owed' using errcode = 'insufficient_privilege';
  end if;
  if v_amount < 0 or v_amount > 1000000000 then
    raise exception 'An amount is a whole number of francs' using errcode = 'invalid_parameter_value', hint = 'bad_amount';
  end if;
  select v.* into v_visit from public.visits v where v.id = p_visit_id and v.business_id = v_business for no key update;
  if not found then
    raise exception 'Visit not found' using errcode = 'no_data_found', hint = 'visit_gone';
  end if;
  -- One change to a customer's account at a time.
  perform 1 from public.contacts c where c.id = v_visit.contact_id and c.business_id = v_business for no key update;
  select e.* into v_entry from public.owed_entries e where e.visit_id = v_visit.id for update;
  v_has := found;
  if v_has and v_entry.voided_at is null then
    v_had := v_entry.amount;
  elsif v_has and p_check_only and v_entry.voided_why = 'visit' and v_visit.status <> 'completed' then
    -- Completing the visit brings this back first; the change is judged against it.
    v_had := v_entry.amount;
    v_back := v_entry.amount;
  end if;

  if v_amount > 0 then
    if v_visit.status <> 'completed' and not p_check_only then
      raise exception 'Only a completed visit leaves something owing' using errcode = 'check_violation', hint = 'visit_not_completed';
    end if;
    select coalesce(s.timezone, 'UTC') into v_tz from public.business_settings s where s.business_id = v_business;
    v_tz := coalesce(v_tz, 'UTC');
    v_today := (now() at time zone v_tz)::date;
    -- (a day already set stays, even once it has passed; a new one is from the visit's day to three years on)
    if p_due_on is not null and (not v_has or v_entry.due_on is distinct from p_due_on)
       and (p_due_on < coalesce((v_visit.completed_at at time zone v_tz)::date, v_today) or p_due_on > v_today + 1095) then
      raise exception 'The day to pay by is from the day of the visit' using errcode = 'invalid_parameter_value', hint = 'bad_due';
    end if;
  end if;

  if v_amount < v_had
     and not (v_business = any (private.managed_business_ids()))
     and not (v_entry.recorded_by = auth.uid() and v_entry.created_at > now() - interval '1 hour') then
    raise exception 'Only the owner or a manager can lower what a customer owes' using errcode = 'insufficient_privilege', hint = 'manager_only';
  end if;
  -- Not below what has been paid of this very debt, whatever else they owe: that money would move on to another debt and settle it unseen.
  if v_has and v_entry.voided_at is null and v_amount < v_had then
    select o.left_to_pay into v_left from private.owed_open(v_business, v_entry.contact_id) o where o.entry_id = v_entry.id;
    if v_amount < v_had - coalesce(v_left, 0) then
      raise exception 'They have paid part of this already' using errcode = 'check_violation', hint = 'paid_already';
    end if;
  end if;
  v_after := private.owed_balance(v_business, v_visit.contact_id) + v_back - v_had + v_amount;
  if v_after < 0 then
    raise exception 'They have paid part of this already' using errcode = 'check_violation', hint = 'paid_already';
  end if;
  if p_check_only then
    return v_after;
  end if;

  if v_amount = 0 then
    if v_had > 0 then
      update public.owed_entries e set voided_at = now(), voided_by = auth.uid(), voided_why = 'changed' where e.id = v_entry.id;
    end if;
  elsif not v_has then
    insert into public.owed_entries (business_id, contact_id, kind, amount, visit_id, due_on, at, settle_at, recorded_by)
    values (v_business, v_visit.contact_id, 'owed', v_amount, v_visit.id, p_due_on, v_visit.completed_at, private.owed_place(v_business, v_visit.contact_id, v_visit.completed_at), auth.uid());
  elsif v_entry.voided_at is not null then
    -- Owed again after it was taken away: a new line in all but its id (who wrote it, and when, are now).
    update public.owed_entries e
       set amount = v_amount, due_on = p_due_on, at = v_visit.completed_at, settle_at = private.owed_place(v_business, v_visit.contact_id, v_visit.completed_at),
           contact_id = v_visit.contact_id, created_at = now(), recorded_by = auth.uid(), voided_at = null, voided_by = null, voided_why = null
     where e.id = v_entry.id;
  elsif v_entry.amount <> v_amount or v_entry.due_on is distinct from p_due_on then
    update public.owed_entries e set amount = v_amount, due_on = p_due_on where e.id = v_entry.id;
  end if;
  return v_after;
end;
$$;

-- A visit that stops being completed (cancelled, reopened) no longer leaves anything owing, unless part of what this visit left owing has been paid
-- or let off: then the change is refused (hint owed_paid) until that payment is undone. A visit completed again owes again what it owed.
create or replace function private.visit_owed_follows()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_entry public.owed_entries;
begin
  select e.* into v_entry from public.owed_entries e where e.visit_id = new.id;
  if not found then
    return null;
  end if;
  perform 1 from public.contacts c where c.id = new.contact_id and c.business_id = new.business_id for no key update;
  select e.* into v_entry from public.owed_entries e where e.visit_id = new.id for update;
  if old.status = 'completed' and new.status <> 'completed' then
    if v_entry.voided_at is null then
      -- (of this debt, not of the whole account: a visit that was paid off stays, even while the customer owes for another)
      if coalesce((select o.left_to_pay from private.owed_open(new.business_id, v_entry.contact_id) o where o.entry_id = v_entry.id), 0) < v_entry.amount then
        raise exception 'The customer has paid part of what this visit left owing' using errcode = 'check_violation', hint = 'owed_paid';
      end if;
      update public.owed_entries e set voided_at = now(), voided_by = auth.uid(), voided_why = 'visit' where e.id = v_entry.id;
    end if;
  elsif old.status <> 'completed' and new.status = 'completed' then
    if v_entry.voided_why = 'visit' then
      update public.owed_entries e
         set voided_at = null, voided_by = null, voided_why = null, at = new.completed_at, settle_at = private.owed_place(new.business_id, v_entry.contact_id, new.completed_at)
       where e.id = v_entry.id;
    end if;
  end if;
  return null;
end;
$$;

create trigger visits_owed_follows
  after update of status on public.visits
  for each row when (old.status is distinct from new.status)
  execute function private.visit_owed_follows();

-- The team cannot delete visits (20261210110000). Should one be removed on its own all the same, its debt goes with it, unless part of it was paid.
-- (A customer or a business being removed takes everything with it, paid or not.)
create or replace function private.visit_owed_delete()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_entry public.owed_entries;
begin
  if pg_trigger_depth() > 1
     or not exists (select 1 from public.contacts c where c.id = old.contact_id)
     or not exists (select 1 from public.businesses b where b.id = old.business_id and b.status <> 'deleting') then
    return old;
  end if;
  select e.* into v_entry from public.owed_entries e where e.visit_id = old.id and e.voided_at is null;
  if not found then
    return old;
  end if;
  perform 1 from public.contacts c where c.id = old.contact_id for no key update;
  if coalesce((select o.left_to_pay from private.owed_open(old.business_id, v_entry.contact_id) o where o.entry_id = v_entry.id), 0) < v_entry.amount then
    raise exception 'The customer has paid part of what this visit left owing' using errcode = 'check_violation', hint = 'owed_paid';
  end if;
  return old;
end;
$$;

create trigger visits_owed_delete
  before delete on public.visits
  for each row execute function private.visit_owed_delete();

-- ---------------------------------------------------------------------------
-- A debt by hand, a payment, letting go, undoing
-- ---------------------------------------------------------------------------

-- A debt that is not from a visit recorded here (what was in the notebook, or taken without a visit): how much, for what, since which day
-- (today if not said) and by when they said they would pay. Returns what the customer owes in all. Raises, by hint: bad_amount, bad_since,
-- bad_due, contact_gone.
create or replace function public.add_owed(p_contact_id uuid, p_amount integer, p_note text default null, p_since date default null, p_due_on date default null, p_request_id uuid default null)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_business uuid := private.current_business_id();
  v_tz       text;
  v_today    date;
  v_since    date;
begin
  if v_business is null or not (v_business = any (private.business_ids())) then
    raise exception 'Only members of the business can record what is owed' using errcode = 'insufficient_privilege';
  end if;
  if p_amount is null or p_amount not between 1 and 1000000000 then
    raise exception 'An amount is a whole number of francs, from 1' using errcode = 'invalid_parameter_value', hint = 'bad_amount';
  end if;
  perform 1 from public.contacts c where c.id = p_contact_id and c.business_id = v_business for no key update;
  if not found then
    raise exception 'Customer not found' using errcode = 'no_data_found', hint = 'contact_gone';
  end if;
  if p_request_id is not null and exists (select 1 from public.owed_entries e where e.business_id = v_business and e.request_id = p_request_id) then
    return private.owed_balance(v_business, p_contact_id);
  end if;
  select coalesce(s.timezone, 'UTC') into v_tz from public.business_settings s where s.business_id = v_business;
  v_tz := coalesce(v_tz, 'UTC');
  v_today := (now() at time zone v_tz)::date;
  v_since := coalesce(p_since, v_today);
  if v_since > v_today or v_since < v_today - 3660 then
    raise exception 'Since a day up to today' using errcode = 'invalid_parameter_value', hint = 'bad_since';
  end if;
  if p_due_on is not null and (p_due_on < v_since or p_due_on > v_today + 1095) then
    raise exception 'The day to pay by is after the day it began' using errcode = 'invalid_parameter_value', hint = 'bad_due';
  end if;
  insert into public.owed_entries (business_id, contact_id, kind, amount, note, due_on, at, settle_at, recorded_by, request_id)
  values (v_business, p_contact_id, 'owed', p_amount, left(nullif(btrim(p_note), ''), 300), p_due_on,
          case when v_since = v_today then now() else (v_since::timestamp + interval '12 hours') at time zone v_tz end,
          private.owed_place(v_business, p_contact_id, case when v_since = v_today then now() else (v_since::timestamp + interval '12 hours') at time zone v_tz end),
          auth.uid(), p_request_id);
  return private.owed_balance(v_business, p_contact_id);
end;
$$;

-- Money a customer paid towards what they owe, now. Returns what they owe afterwards. Raises, by hint: bad_amount, bad_method, contact_gone,
-- nothing_owed, too_much (more than they owe).
create or replace function public.record_owed_payment(p_contact_id uuid, p_amount integer, p_method public.visit_payment_method, p_reference text default null, p_request_id uuid default null)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_business uuid := private.current_business_id();
  v_balance  bigint;
begin
  if v_business is null or not (v_business = any (private.business_ids())) then
    raise exception 'Only members of the business can record what is owed' using errcode = 'insufficient_privilege';
  end if;
  if p_amount is null or p_amount not between 1 and 1000000000 then
    raise exception 'An amount is a whole number of francs, from 1' using errcode = 'invalid_parameter_value', hint = 'bad_amount';
  end if;
  if p_method is null then
    raise exception 'Say how they paid' using errcode = 'invalid_parameter_value', hint = 'bad_method';
  end if;
  perform 1 from public.contacts c where c.id = p_contact_id and c.business_id = v_business for no key update;
  if not found then
    raise exception 'Customer not found' using errcode = 'no_data_found', hint = 'contact_gone';
  end if;
  v_balance := private.owed_balance(v_business, p_contact_id);
  -- (asked after the lock: the same press arriving twice finds the first one's line)
  if p_request_id is not null and exists (select 1 from public.owed_entries e where e.business_id = v_business and e.request_id = p_request_id) then
    return v_balance;
  end if;
  if v_balance <= 0 then
    raise exception 'This customer owes nothing' using errcode = 'check_violation', hint = 'nothing_owed';
  end if;
  if p_amount > v_balance then
    raise exception 'That is more than they owe' using errcode = 'check_violation', hint = 'too_much';
  end if;
  insert into public.owed_entries (business_id, contact_id, kind, amount, method, reference, recorded_by, request_id)
  values (v_business, p_contact_id, 'paid', p_amount, p_method, left(nullif(btrim(p_reference), ''), 120), auth.uid(), p_request_id);
  return v_balance - p_amount;
end;
$$;

-- Some or all of what a customer owes, let go by the owner or a manager. Returns what they owe afterwards. Raises, by hint: bad_amount,
-- contact_gone, nothing_owed, too_much.
create or replace function public.forgive_owed(p_contact_id uuid, p_amount integer, p_note text default null, p_request_id uuid default null)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_business uuid := private.current_business_id();
  v_balance  bigint;
begin
  if v_business is null or not (v_business = any (private.managed_business_ids())) then
    raise exception 'Only the owner or a manager can let a debt go' using errcode = 'insufficient_privilege', hint = 'manager_only';
  end if;
  if p_amount is null or p_amount not between 1 and 1000000000 then
    raise exception 'An amount is a whole number of francs, from 1' using errcode = 'invalid_parameter_value', hint = 'bad_amount';
  end if;
  perform 1 from public.contacts c where c.id = p_contact_id and c.business_id = v_business for no key update;
  if not found then
    raise exception 'Customer not found' using errcode = 'no_data_found', hint = 'contact_gone';
  end if;
  v_balance := private.owed_balance(v_business, p_contact_id);
  if p_request_id is not null and exists (select 1 from public.owed_entries e where e.business_id = v_business and e.request_id = p_request_id) then
    return v_balance;
  end if;
  if v_balance <= 0 then
    raise exception 'This customer owes nothing' using errcode = 'check_violation', hint = 'nothing_owed';
  end if;
  if p_amount > v_balance then
    raise exception 'That is more than they owe' using errcode = 'check_violation', hint = 'too_much';
  end if;
  insert into public.owed_entries (business_id, contact_id, kind, amount, note, recorded_by, request_id)
  values (v_business, p_contact_id, 'forgiven', p_amount, left(nullif(btrim(p_note), ''), 300), auth.uid(), p_request_id);
  return v_balance - p_amount;
end;
$$;

-- A line written by mistake, undone by the owner or a manager: it stays in the history, struck through, and no longer counts. A visit's debt is
-- changed on the visit instead. Returns what the customer owes afterwards. Raises, by hint: entry_gone, from_visit, paid_already (undoing this
-- debt would leave less owed than they have paid).
create or replace function public.undo_owed_entry(p_entry_id uuid)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_business uuid := private.current_business_id();
  v_entry    public.owed_entries;
begin
  if v_business is null or not (v_business = any (private.managed_business_ids())) then
    raise exception 'Only the owner or a manager can undo a line' using errcode = 'insufficient_privilege', hint = 'manager_only';
  end if;
  select e.* into v_entry from public.owed_entries e where e.id = p_entry_id and e.business_id = v_business;
  if not found then
    raise exception 'No such line' using errcode = 'no_data_found', hint = 'entry_gone';
  end if;
  perform 1 from public.contacts c where c.id = v_entry.contact_id and c.business_id = v_business for no key update;
  select e.* into v_entry from public.owed_entries e where e.id = p_entry_id for update;
  if not found then
    raise exception 'No such line' using errcode = 'no_data_found', hint = 'entry_gone';
  end if;
  if v_entry.voided_at is not null then
    return private.owed_balance(v_business, v_entry.contact_id);
  end if;
  if v_entry.visit_id is not null then
    raise exception 'This is from a visit: change it on the visit' using errcode = 'check_violation', hint = 'from_visit';
  end if;
  if v_entry.kind = 'owed'
     and coalesce((select o.left_to_pay from private.owed_open(v_business, v_entry.contact_id) o where o.entry_id = v_entry.id), 0) < v_entry.amount then
    raise exception 'They have paid part of this already' using errcode = 'check_violation', hint = 'paid_already';
  end if;
  update public.owed_entries e set voided_at = now(), voided_by = auth.uid(), voided_why = 'undone' where e.id = v_entry.id;
  return private.owed_balance(v_business, v_entry.contact_id);
end;
$$;

-- ---------------------------------------------------------------------------
-- What the screens read
-- ---------------------------------------------------------------------------

-- Who owes, for the Owes page: how many customers, what they owe in all (for the owner and managers; null for staff), and the first p_limit
-- of them: those past the day they said first, then those who have owed longest.
create or replace function public.owed_overview(p_limit integer default 300)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_business uuid := private.current_business_id();
  v_limit    integer := greatest(1, least(coalesce(p_limit, 300), 1000));
  v_tz       text;
  v_today    date;
  v_manager  boolean;
begin
  if v_business is null or not (v_business = any (private.business_ids())) then
    raise exception 'No business' using errcode = 'insufficient_privilege';
  end if;
  v_manager := v_business = any (private.managed_business_ids());
  select coalesce(s.timezone, 'UTC') into v_tz from public.business_settings s where s.business_id = v_business;
  v_tz := coalesce(v_tz, 'UTC');
  v_today := (now() at time zone v_tz)::date;

  return (
    with people as (
      select o.contact_id,
             sum(o.left_to_pay)::bigint as balance,
             coalesce(sum(o.left_to_pay) filter (where o.due_on is null or o.due_on <= v_today), 0)::bigint as due_now,
             (min(o.at) filter (where o.left_to_pay > 0) at time zone v_tz)::date as since,
             min(o.due_on) filter (where o.left_to_pay > 0) as due_on
        from private.owed_open(v_business) o
       group by o.contact_id
      having sum(o.left_to_pay) > 0),
    ranked as (
      select p.*, c.phone_e164,
             coalesce(nullif(btrim(c.full_name), ''), c.whatsapp_profile_name, c.phone_e164, case when c.whatsapp_username is not null then '@' || c.whatsapp_username end, 'A customer') as name,
             (select max(e.at) from public.owed_entries e where e.business_id = v_business and e.contact_id = p.contact_id and e.kind = 'paid' and e.voided_at is null) as last_paid,
             row_number() over (order by (p.due_on is not null and p.due_on < v_today) desc, p.since, p.contact_id) as rank
        from people p
        join public.contacts c on c.business_id = v_business and c.id = p.contact_id)
    select jsonb_build_object(
      'today', v_today,
      'people', count(*),
      'total', case when v_manager then coalesce(sum(r.balance), 0) end,
      'manager', v_manager,
      'items', coalesce(jsonb_agg(jsonb_build_object(
        'contact_id', r.contact_id, 'name', r.name, 'phone', r.phone_e164, 'balance', r.balance, 'due_now', r.due_now,
        'since', r.since, 'due_on', r.due_on, 'last_paid', (r.last_paid at time zone v_tz)::date
      ) order by r.rank) filter (where r.rank <= v_limit), '[]'::jsonb))
      from ranked r);
end;
$$;

-- One customer's account, for their page: what they owe and the last 100 lines, newest first (with those that no longer count).
create or replace function public.contact_owed(p_contact_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_business uuid := private.current_business_id();
  v_tz       text;
  v_today    date;
begin
  if v_business is null or not (v_business = any (private.business_ids())) then
    raise exception 'No business' using errcode = 'insufficient_privilege';
  end if;
  if not exists (select 1 from public.contacts c where c.id = p_contact_id and c.business_id = v_business) then
    raise exception 'Customer not found' using errcode = 'no_data_found', hint = 'contact_gone';
  end if;
  select coalesce(s.timezone, 'UTC') into v_tz from public.business_settings s where s.business_id = v_business;
  v_tz := coalesce(v_tz, 'UTC');
  v_today := (now() at time zone v_tz)::date;
  return jsonb_build_object(
    'today', v_today,
    'manager', v_business = any (private.managed_business_ids()),
    'balance', private.owed_balance(v_business, p_contact_id),
    'due_now', (select coalesce(sum(o.left_to_pay), 0) from private.owed_open(v_business, p_contact_id) o where o.due_on is null or o.due_on <= v_today),
    'due_on', (select min(o.due_on) from private.owed_open(v_business, p_contact_id) o where o.left_to_pay > 0),
    'entries', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', x.id, 'kind', x.kind, 'amount', x.amount, 'day', (x.at at time zone v_tz)::date,
               'visit_id', x.visit_id, 'method', x.method, 'reference', x.reference, 'note', x.note, 'due_on', x.due_on,
               'voided', x.voided_why,
               'what', case when x.visit_id is null then null else (select left(string_agg(i.item_name || case when i.quantity > 1 then ' x' || i.quantity else '' end, ', ' order by i.created_at, i.id), 200) from public.visit_items i where i.visit_id = x.visit_id) end)
             order by x.at desc, x.created_at desc, x.id desc)
        from (select e.* from public.owed_entries e
               where e.business_id = v_business and e.contact_id = p_contact_id
               order by e.at desc, e.created_at desc, e.id desc limit 100) x), '[]'::jsonb));
end;
$$;

-- What visits left owing, for the visits screen and receipts: what was written down, the day said, and what is still to pay of it. A visit that
-- was reopened is in it with what it will owe again.
create or replace function public.visits_owed(p_visit_ids uuid[])
returns table (visit_id uuid, amount integer, due_on date, left_to_pay bigint)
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
  return query
    select o.visit_id, o.amount, o.due_on, o.left_to_pay
      from (select distinct e.contact_id
              from public.owed_entries e
             where e.business_id = v_business and e.visit_id = any (p_visit_ids) and e.voided_at is null) who
     cross join lateral private.owed_open(v_business, who.contact_id) o
     where o.visit_id = any (p_visit_ids)
    union all
    -- A visit that was reopened: what it left owing, which it owes again once it is completed again.
    select e.visit_id, e.amount, e.due_on, e.amount::bigint
      from public.owed_entries e
      join public.visits v on v.business_id = e.business_id and v.id = e.visit_id
     where e.business_id = v_business and e.visit_id = any (p_visit_ids) and e.voided_why = 'visit' and v.status in ('checked_in', 'in_progress');
end;
$$;

-- ---------------------------------------------------------------------------
-- End of day: what customers paid towards what they owed counts on the day they paid it
-- ---------------------------------------------------------------------------

create or replace function private.day_owed_money(p_business uuid, p_tz text, p_from date, p_to date)
returns table (entry_id uuid, day date, method text, amount bigint, at timestamptz, contact_id uuid, reference text)
language sql
stable
security definer
set search_path = ''
as $$
  select e.id, (e.at at time zone p_tz)::date, e.method::text, e.amount::bigint, e.at, e.contact_id, e.reference
    from public.owed_entries e
   where e.business_id = p_business and e.kind = 'paid' and e.voided_at is null
     and e.at >= (p_from::timestamp at time zone p_tz) and e.at < (p_to::timestamp at time zone p_tz);
$$;

-- As in 20261215090000_day_close.sql, plus the kind 'owed'.
create or replace function private.day_money(p_business uuid, p_tz text, p_from date, p_to date)
returns table (day date, method text, kind text, n bigint, amount bigint)
language sql
stable
security definer
set search_path = ''
as $$
  select u.d, u.m, u.k, count(*)::bigint, sum(u.a)::bigint
    from (
      select vm.day as d, vm.method as m, 'visit'::text as k, vm.amount as a from private.day_visit_money(p_business, p_tz, p_from, p_to) vm where vm.amount > 0
      union all
      select pm.day, pm.method, pm.kind, pm.amount from private.day_package_money(p_business, p_tz, p_from, p_to) pm where pm.amount > 0
      union all
      select om.day, om.method, 'owed'::text, om.amount from private.day_owed_money(p_business, p_tz, p_from, p_to) om
    ) u
   group by u.d, u.m, u.k;
$$;

-- As in 20261215090000_day_close.sql, plus the payments towards what was owed.
create or replace function private.day_payment_rows(p_business uuid, p_tz text, p_day date)
returns table (kind text, at timestamptz, method text, amount bigint, who text, what text, reference text)
language sql
stable
security definer
set search_path = ''
as $$
  select r.kind, r.at, r.method, r.amount,
         coalesce(nullif(btrim(c.full_name), ''), c.whatsapp_profile_name, c.phone_e164, case when c.whatsapp_username is not null then '@' || c.whatsapp_username end, 'A customer'),
         r.what, coalesce(r.reference, '')
    from (
      select 'visit'::text as kind, vm.at, vm.method, vm.amount, vm.contact_id, vm.reference,
             (select string_agg(i.item_name || case when i.quantity > 1 then ' x' || i.quantity else '' end, ', ' order by i.created_at, i.id) from public.visit_items i where i.visit_id = vm.visit_id) as what
        from private.day_visit_money(p_business, p_tz, p_day, p_day + 1) vm
       where vm.amount > 0
      union all
      select pm.kind, pm.at, pm.method, pm.amount, pm.contact_id, pm.reference, pm.name
        from private.day_package_money(p_business, p_tz, p_day, p_day + 1) pm
       where pm.amount > 0
      union all
      select 'owed'::text, om.at, om.method, om.amount, om.contact_id, om.reference, null::text
        from private.day_owed_money(p_business, p_tz, p_day, p_day + 1) om
    ) r
    left join public.contacts c on c.id = r.contact_id
   order by r.at, r.kind;
$$;

-- As in 20261215090000_day_close.sql, plus for each way of paying how many payments towards what was owed, and how much.
create or replace function public.day_takings(p_day date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_business uuid := private.current_business_id();
  v_tz       text;
  v_today    date;
  v_current  public.day_closes;
  v_open     bigint;
  v_open_day date;
begin
  if v_business is null or not (v_business = any (private.managed_business_ids())) then
    raise exception 'No business' using errcode = 'insufficient_privilege';
  end if;
  select coalesce(s.timezone, 'UTC') into v_tz from public.business_settings s where s.business_id = v_business;
  v_tz := coalesce(v_tz, 'UTC');
  v_today := (now() at time zone v_tz)::date;
  if p_day is null or p_day > v_today or p_day < v_today - 730 then
    raise exception 'Choose a day, up to today' using errcode = 'invalid_parameter_value', hint = 'bad_day';
  end if;
  select c.* into v_current from public.day_closes c where c.business_id = v_business and c.day = p_day order by c.version desc limit 1;
  -- What the latest earlier count that said left in the drawer, and which day that was.
  select c.cash_left, c.day into v_open, v_open_day
    from public.day_closes c where c.business_id = v_business and c.day < p_day and c.cash_left is not null order by c.day desc, c.version desc limit 1;

  return jsonb_build_object(
    'day', p_day,
    'time_zone', v_tz,
    'methods', coalesce((
      select jsonb_agg(
               jsonb_build_object(
                 'method', g.method, 'visits', g.visits, 'visits_amount', g.visits_amount, 'packages', g.packages, 'packages_amount', g.packages_amount,
                 'owed', g.owed, 'owed_amount', g.owed_amount,
                 'refunds', g.refunds, 'refunds_amount', g.refunds_amount, 'takings', g.visits_amount + g.packages_amount + g.owed_amount - g.refunds_amount)
               order by g.method)
        from (
          select m.method,
                 coalesce(sum(m.n) filter (where m.kind = 'visit'), 0)::bigint as visits,
                 coalesce(sum(m.amount) filter (where m.kind = 'visit'), 0)::bigint as visits_amount,
                 coalesce(sum(m.n) filter (where m.kind = 'package'), 0)::bigint as packages,
                 coalesce(sum(m.amount) filter (where m.kind = 'package'), 0)::bigint as packages_amount,
                 coalesce(sum(m.n) filter (where m.kind = 'owed'), 0)::bigint as owed,
                 coalesce(sum(m.amount) filter (where m.kind = 'owed'), 0)::bigint as owed_amount,
                 coalesce(sum(m.n) filter (where m.kind = 'refund'), 0)::bigint as refunds,
                 coalesce(sum(m.amount) filter (where m.kind = 'refund'), 0)::bigint as refunds_amount
            from private.day_money(v_business, v_tz, p_day, p_day + 1) m
           group by m.method) g), '[]'::jsonb),
    'payments', coalesce((select jsonb_agg(to_jsonb(p) order by p.at, p.kind) from (select * from private.day_payment_rows(v_business, v_tz, p_day) r order by r.at, r.kind limit 400) p), '[]'::jsonb),
    'payments_total', (select count(*) from private.day_payment_rows(v_business, v_tz, p_day)),
    'online_deposits', (
      select jsonb_build_object('count', count(*), 'amount', coalesce(sum(d.amount), 0))
        from public.appointment_deposits d
       where d.business_id = v_business and d.status = 'paid' and d.mode = 'live'
         and d.paid_at >= (p_day::timestamp at time zone v_tz) and d.paid_at < ((p_day + 1)::timestamp at time zone v_tz)),
    'suggested_opening', v_open,
    'suggested_opening_day', v_open_day,
    'current', case when v_current.id is null then null else jsonb_build_object(
      'id', v_current.id,
      'version', v_current.version,
      'opening_cash', v_current.opening_cash,
      'cash_paid_out', v_current.cash_paid_out,
      'cash_left', v_current.cash_left,
      'note', v_current.note,
      'counted_by', v_current.counted_by,
      'counted_at', v_current.counted_at,
      'lines', (select coalesce(jsonb_agg(jsonb_build_object('method', l.method, 'takings', l.takings, 'expected', l.expected, 'counted', l.counted) order by l.method), '[]'::jsonb)
                  from public.day_close_lines l where l.close_id = v_current.id)) end,
    'versions', coalesce((
      select jsonb_agg(
               jsonb_build_object(
                 'version', c.version, 'counted_at', c.counted_at, 'counted_by', c.counted_by,
                 'difference', (select coalesce(sum(l.counted - l.expected), 0) from public.day_close_lines l where l.close_id = c.id and l.counted is not null),
                 -- how many ways of paying were counted and did not match, and how many that took money were not counted at all
                 'off', (select count(*) from public.day_close_lines l where l.close_id = c.id and l.counted is not null and l.counted <> l.expected),
                 'not_counted', (select count(*) from public.day_close_lines l where l.close_id = c.id and l.counted is null and l.takings <> 0 and l.method <> 'none'))
               order by c.version desc)
        from public.day_closes c where c.business_id = v_business and c.day = p_day), '[]'::jsonb));
end;
$$;

-- ---------------------------------------------------------------------------
-- What a customer spent, and the owner's morning email
-- ---------------------------------------------------------------------------

-- What a customer spent counts what they paid towards a debt, on top of what they paid at visits and for packages.
create or replace function private.owed_paid_refresh()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    if old.kind = 'paid' then
      perform private.refresh_contact_visits(old.contact_id);
    end if;
  elsif new.kind = 'paid' then
    perform private.refresh_contact_visits(new.contact_id);
  end if;
  return null;
end;
$$;

create trigger owed_paid_refresh
  after insert or update of voided_at or delete on public.owed_entries
  for each row execute function private.owed_paid_refresh();

-- As in 20261210140000_prepaid_packages.sql, plus the payments towards debts.
create or replace function private.refresh_contact_visits(p_contact_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_total            integer := 0;
  v_service_total    integer := 0;
  v_total_spent      bigint  := 0;
  v_last_visit       timestamptz;
  v_last_svc_visit   timestamptz;
  v_svc_name         text;
  v_svc_cat_id       uuid;
  v_svc_cat_name     text;
  v_prod_cat_id      uuid;
  v_prod_cat_name    text;
begin
  if p_contact_id is null then
    return;
  end if;

  select count(*)::integer,
         max(v.completed_at),
         count(*) filter (
           where exists (select 1 from public.visit_items vi where vi.visit_id = v.id and vi.item_type = 'service')
              or not exists (select 1 from public.visit_items vi where vi.visit_id = v.id)
         )::integer,
         max(v.completed_at) filter (
           where exists (select 1 from public.visit_items vi where vi.visit_id = v.id and vi.item_type = 'service')
              or not exists (select 1 from public.visit_items vi where vi.visit_id = v.id)
         ),
         coalesce(sum(
           coalesce(
             v.amount_paid,
             greatest(
               coalesce((
                 select sum(vi.unit_price * vi.quantity)::integer
                   from public.visit_items vi
                  where vi.visit_id = v.id and vi.unit_price is not null
               ), 0) - coalesce(v.discount_amount, 0),
               0
             )
           )
         ), 0)::bigint
    into v_total, v_last_visit, v_service_total, v_last_svc_visit, v_total_spent
    from public.visits v
   where v.contact_id = p_contact_id
     and v.status = 'completed';

  -- Prepaid packages bought: money paid ahead of the visits they cover (less what a cancellation refunded).
  v_total_spent := coalesce(v_total_spent, 0) + coalesce((
    select sum(cp.price_paid - coalesce(cp.refunded_amount, 0))::bigint
      from public.customer_packages cp
     where cp.contact_id = p_contact_id
  ), 0);

  -- What they paid towards what they owed, on the day they paid it.
  v_total_spent := v_total_spent + coalesce((
    select sum(e.amount)::bigint
      from public.owed_entries e
     where e.contact_id = p_contact_id and e.kind = 'paid' and e.voided_at is null
  ), 0);

  select vi.item_name,
         coalesce(cat.id, vi.category_id),
         coalesce(nullif(btrim(cat.message_label), ''), cat.name, vi.category_name)
    into v_svc_name, v_svc_cat_id, v_svc_cat_name
    from public.visits v
    join public.visit_items vi on vi.visit_id = v.id and vi.item_type = 'service'
    left join public.catalog_categories cat on cat.id = vi.category_id
   where v.contact_id = p_contact_id
     and v.status = 'completed'
   order by v.completed_at desc, coalesce(vi.duration_mins, 0) desc, coalesce(vi.unit_price, 0) desc, vi.created_at asc
   limit 1;

  select coalesce(cat.id, vi.category_id),
         coalesce(nullif(btrim(cat.message_label), ''), cat.name, vi.category_name)
    into v_prod_cat_id, v_prod_cat_name
    from public.visits v
    join public.visit_items vi on vi.visit_id = v.id and vi.item_type = 'product'
    left join public.catalog_categories cat on cat.id = vi.category_id
   where v.contact_id = p_contact_id
     and v.status = 'completed'
   order by v.completed_at desc, coalesce(vi.unit_price, 0) desc, vi.created_at asc
   limit 1;

  update public.contacts c
     set total_visits_count         = coalesce(v_total, 0),
         service_visits_count       = coalesce(v_service_total, 0),
         total_spent_amount         = coalesce(v_total_spent, 0),
         last_visit_at              = v_last_visit,
         last_service_visit_at      = v_last_svc_visit,
         last_service_name          = v_svc_name,
         last_service_category_id   = v_svc_cat_id,
         last_service_category_name = v_svc_cat_name,
         last_product_category_id   = v_prod_cat_id,
         last_product_category_name = v_prod_cat_name
   where c.id = p_contact_id;
end;
$$;

-- As in 20261214200000_daily_summary.sql, plus what customers paid yesterday towards what they owed.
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
    -- (what customers paid yesterday towards what they owed)
    'owed_paid', coalesce((select sum(e.amount) from public.owed_entries e where e.business_id = p_business_id and e.kind = 'paid' and e.voided_at is null and e.at >= v_from and e.at < v_mid), 0),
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

-- ---------------------------------------------------------------------------
-- "To send today": a sixth kind of message, the reminder of what is owed
-- ---------------------------------------------------------------------------

alter table public.send_list_done drop constraint send_list_done_kind_valid;
alter table public.send_list_done add constraint send_list_done_kind_valid check (kind in ('confirmation', 'reminder', 'thanks', 'birthday', 'pickup', 'owes'));

-- As in 20261216090000_send_list.sql, plus the kind "owes": amount (what has come due), due_on (the earliest day they said, or null).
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

  return jsonb_build_object('confirmation', v_confirm, 'reminder', v_remind, 'thanks', v_thanks, 'birthday', v_birth, 'pickup', v_pickup, 'owes', v_owes);
end;
$$;

-- As in 20261216090000_send_list.sql, plus the kind "owes": on the list while the customer owes anything.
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
  if p_kind is null or p_kind not in ('confirmation', 'reminder', 'thanks', 'birthday', 'pickup', 'owes')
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

-- ---------------------------------------------------------------------------
-- Activity: debts let go, lines undone, a visit's debt lowered or taken away
-- ---------------------------------------------------------------------------

create trigger audit_forgiven after insert on public.owed_entries for each row
  when (new.kind = 'forgiven')
  execute function private.audit_change('', 'kind', 'amount');
create trigger audit_update after update on public.owed_entries for each row
  when ((old.voided_at is null and new.voided_why in ('undone', 'changed')) or (old.voided_at is null and new.voided_at is null and new.amount < old.amount))
  execute function private.audit_change('', 'kind', 'amount', 'voided_why');

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------

revoke all on function
  private.owed_balance(uuid, uuid), private.owed_place(uuid, uuid, timestamptz), private.owed_open(uuid, uuid), private.visit_owed_follows(), private.visit_owed_delete(),
  private.day_owed_money(uuid, text, date, date), private.owed_paid_refresh(),
  public.set_visit_owed(uuid, integer, date, boolean), public.add_owed(uuid, integer, text, date, date, uuid),
  public.record_owed_payment(uuid, integer, public.visit_payment_method, text, uuid), public.forgive_owed(uuid, integer, text, uuid),
  public.undo_owed_entry(uuid), public.owed_overview(integer), public.contact_owed(uuid), public.visits_owed(uuid[])
from public, anon, authenticated, service_role;

grant execute on function
  public.set_visit_owed(uuid, integer, date, boolean), public.add_owed(uuid, integer, text, date, date, uuid),
  public.record_owed_payment(uuid, integer, public.visit_payment_method, text, uuid), public.forgive_owed(uuid, integer, text, uuid),
  public.undo_owed_entry(uuid), public.owed_overview(integer), public.contact_owed(uuid), public.visits_owed(uuid[])
to authenticated;
