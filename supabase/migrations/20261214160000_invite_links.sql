-- Invite links (step 14). Every customer has a personal code, in a link of the business's own app and in a WhatsApp message
-- ("JOIN <code>"). When someone new comes through it (books, checks in, or writes to the business's WhatsApp number), the
-- business records who brought them. A referral counts when the invited person has a first visit with something priced on it:
-- until then it waits. Rewards for it are step 15.
--
-- Rules, all in the database:
--   * only new people: the invited contact was made a moment ago by the booking, check-in or WhatsApp message that brought
--     them, and has no completed visit; the team may also say who brought someone who has not visited yet;
--   * nobody invites themselves; the first to bring someone keeps them (the team may correct it);
--   * a referral never counts a visit that is cancelled or reopened, nor one with nothing priced on it;
--   * the inviter sees counts, never who the others are; the team sees names.
-- The same table as the resellers' sales (attributions), kind 'invite'.

create table public.referrer_codes (
  id          uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  contact_id  uuid not null,
  -- Eight letters and digits without the look-alikes (I, L, O, U), the way a typed code is read off a screen.
  code        text not null,
  created_at  timestamptz not null default now(),

  constraint referrer_codes_code_valid check (code ~ '^[0-9A-HJKMNP-TV-Z]{8}$'),
  constraint referrer_codes_one_per_contact unique (business_id, contact_id),
  constraint referrer_codes_code_key unique (business_id, code),
  constraint referrer_codes_contact_fkey foreign key (business_id, contact_id)
    references public.contacts (business_id, id) on delete cascade
);

comment on table public.referrer_codes is
  'A customer''s personal invite code (public: it is in the link they share). Made on first use by referrer_code().';

alter table public.referrer_codes enable row level security;
create policy "Members see the invite codes"
  on public.referrer_codes for select to authenticated
  using (business_id = any ((select private.business_ids())::uuid[]));
revoke all on table public.referrer_codes from public, anon, authenticated;
grant select on table public.referrer_codes to authenticated;
grant all on table public.referrer_codes to service_role;

-- ---------------------------------------------------------------------------
-- Invitations in the attributions table
-- ---------------------------------------------------------------------------

alter table public.attributions drop constraint attributions_kind_valid;
alter table public.attributions alter column visit_id drop not null;
alter table public.attributions
  add column invitee_id uuid,
  -- invite: how the new person came (the team's own record is 'staff')
  add column via text,
  add constraint attributions_kind_valid check (kind in ('sale', 'invite')),
  add constraint attributions_shape check (
    case kind
      when 'sale' then visit_id is not null and invitee_id is null and via is null
      -- (coalesce: a missing way must fail the check, not pass as unknown)
      else visit_id is null and invitee_id is not null and coalesce(via in ('whatsapp', 'booking', 'check_in', 'staff'), false)
    end
  ),
  add constraint attributions_invitee_fkey foreign key (business_id, invitee_id)
    references public.contacts (business_id, id) on delete cascade;

-- The first to bring someone keeps them. (Sales have no invitee, and nulls are never equal: one plain index serves the invitee's
-- foreign key too, so removing a customer does not scan the table.)
create unique index attributions_one_inviter on public.attributions (invitee_id);
create index attributions_invites_idx on public.attributions (business_id, referrer_id) where kind = 'invite';

-- As in 20261214150000_reseller_sales.sql, plus invitations: nobody invites themselves (an inviter need not be a reseller).
create or replace function private.attribution_valid()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_buyer    uuid;
  v_reseller boolean;
begin
  if new.kind = 'invite' then
    if new.referrer_id = new.invitee_id then
      raise exception 'Nobody can invite themselves' using errcode = 'check_violation', hint = 'self_invite';
    end if;
    return new;
  end if;
  select v.contact_id into v_buyer from public.visits v where v.id = new.visit_id;
  if new.referrer_id = v_buyer then
    raise exception 'A reseller cannot sell to themselves' using errcode = 'check_violation', hint = 'self_sale';
  end if;
  select c.is_reseller into v_reseller from public.contacts c where c.id = new.referrer_id;
  if not coalesce(v_reseller, false) then
    raise exception 'Only a reseller can have sales under their name' using errcode = 'check_violation', hint = 'not_reseller';
  end if;
  return new;
end;
$$;

drop trigger attribution_valid on public.attributions;
create trigger attribution_valid before insert or update of referrer_id, visit_id, invitee_id on public.attributions
  for each row execute function private.attribution_valid();

-- ---------------------------------------------------------------------------
-- When a person's referral counts: their first completed visit that is worth something (a price, not wholly discounted), within
-- sixty days of the day they were recorded as brought (null: not yet, or too late: a referral is for people who come now)
-- ---------------------------------------------------------------------------

create or replace function private.referral_first_visit(p_invitee_id uuid, p_since timestamptz)
returns timestamptz
language sql
stable
security definer
set search_path = ''
as $$
  select min(v.completed_at)
    from public.visits v
   where v.contact_id = p_invitee_id and v.status = 'completed' and v.completed_at is not null
     and v.completed_at >= p_since and v.completed_at <= p_since + interval '60 days'
     and private.visit_has_value(v.id);
$$;

-- ---------------------------------------------------------------------------
-- Codes
-- ---------------------------------------------------------------------------

create or replace function private.make_referrer_code()
returns text
language plpgsql
volatile
set search_path = ''
as $$
declare
  v_code text;
begin
  -- At least two digits: a code typed after JOIN is then never an ordinary word (WORKSHOP, TOMORROW, BIRTHDAY).
  loop
    select string_agg(substr('0123456789ABCDEFGHJKMNPQRSTVWXYZ', (get_byte(b.bytes, i) % 32) + 1, 1), '' order by i) into v_code
      from (select decode(md5(random()::text || clock_timestamp()::text), 'hex') as bytes) b
     cross join generate_series(0, 7) i;
    exit when length(regexp_replace(v_code, '[^0-9]', '', 'g')) >= 2;
  end loop;
  return v_code;
end;
$$;

-- A customer's code, made the first time it is asked for. Null for a customer who is not the business's.
create or replace function public.referrer_code(p_business_id uuid, p_contact_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_code text;
  v_try  integer;
begin
  if not exists (select 1 from public.contacts c where c.id = p_contact_id and c.business_id = p_business_id) then
    return null;
  end if;
  select r.code into v_code from public.referrer_codes r where r.business_id = p_business_id and r.contact_id = p_contact_id;
  if v_code is not null then
    return v_code;
  end if;
  for v_try in 1..8 loop
    insert into public.referrer_codes (business_id, contact_id, code) values (p_business_id, p_contact_id, private.make_referrer_code())
    on conflict do nothing;
    select r.code into v_code from public.referrer_codes r where r.business_id = p_business_id and r.contact_id = p_contact_id;
    exit when v_code is not null;
  end loop;
  return v_code;
end;
$$;

-- The same for the team, for one of their customers.
create or replace function public.contact_referrer_code(p_contact_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_business uuid;
begin
  select c.business_id into v_business from public.contacts c where c.id = p_contact_id;
  if v_business is null or not (v_business = any (private.business_ids())) then
    raise exception 'Not your customer' using errcode = 'insufficient_privilege';
  end if;
  return public.referrer_code(v_business, p_contact_id);
end;
$$;

-- ---------------------------------------------------------------------------
-- Recording who brought someone
-- ---------------------------------------------------------------------------

-- A new person came through a code: by a booking, a check-in or a WhatsApp message (the server calls this right after
-- it made or found the contact). Returns {"ok": true} or {"ok": false, "reason": ...}: unknown_code, unknown_contact, self,
-- not_new (they have visited, or had an appointment before now: not someone new), already_invited (someone brought them first),
-- too_many (this customer has brought a great many in a day: the team looks at that).
create or replace function public.record_invite(p_business_id uuid, p_code text, p_contact_id uuid, p_via text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_referrer uuid;
  v_contact  public.contacts;
  v_made     integer;
begin
  if p_via is null or p_via not in ('whatsapp', 'booking', 'check_in') then
    raise exception 'Unknown way' using errcode = 'invalid_parameter_value';
  end if;
  select r.contact_id into v_referrer
    from public.referrer_codes r join public.businesses b on b.id = r.business_id
   where r.business_id = p_business_id and r.code = upper(btrim(coalesce(p_code, ''))) and b.status = 'active';
  if v_referrer is null then
    return jsonb_build_object('ok', false, 'reason', 'unknown_code');
  end if;
  select c.* into v_contact from public.contacts c where c.id = p_contact_id and c.business_id = p_business_id;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'unknown_contact');
  end if;
  if v_referrer = p_contact_id then
    return jsonb_build_object('ok', false, 'reason', 'self');
  end if;
  -- New: never visited, and no appointment from before this booking (one made in the last minutes is the one that brought them). A
  -- lead who wrote to the business last week and now books is new; a regular is not.
  if exists (select 1 from public.visits v where v.contact_id = p_contact_id and v.status = 'completed')
     or exists (select 1 from public.appointments ap where ap.contact_id = p_contact_id and ap.created_at < now() - interval '15 minutes') then
    return jsonb_build_object('ok', false, 'reason', 'not_new');
  end if;
  if (select count(*) from public.attributions a where a.referrer_id = v_referrer and a.kind = 'invite' and a.via <> 'staff' and a.created_at > now() - interval '1 day') >= 20 then
    return jsonb_build_object('ok', false, 'reason', 'too_many');
  end if;
  insert into public.attributions (business_id, kind, referrer_id, invitee_id, via)
  values (p_business_id, 'invite', v_referrer, p_contact_id, p_via)
  on conflict (invitee_id) do nothing;
  get diagnostics v_made = row_count;
  if v_made = 0 then
    return jsonb_build_object('ok', false, 'reason', 'already_invited');
  end if;
  return jsonb_build_object('ok', true);
end;
$$;

-- The team says who brought a customer (or, with null, that nobody did): for someone who has not visited yet, or to take it
-- away. It replaces whoever brought them. Returns whether anything changed. Raises: P0002 (no such customer), check_violation
-- with a hint: self_invite, not_new.
create or replace function public.set_contact_invited_by(p_contact_id uuid, p_referrer_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_contact public.contacts;
  v_before  uuid;
begin
  -- (no key update: recording two customers as each other's inviter at once must not wait in a circle on the foreign keys)
  select c.* into v_contact from public.contacts c where c.id = p_contact_id for no key update;
  if not found or not (v_contact.business_id = any (private.business_ids()) or private.is_service_role()) then
    raise exception 'This customer does not exist' using errcode = 'no_data_found';
  end if;
  select a.referrer_id into v_before from public.attributions a where a.invitee_id = p_contact_id and a.kind = 'invite';
  if p_referrer_id is null then
    delete from public.attributions a where a.invitee_id = p_contact_id and a.kind = 'invite';
    return v_before is not null;
  end if;
  if v_before = p_referrer_id then
    return false;
  end if;
  if exists (select 1 from public.visits v where v.contact_id = p_contact_id and v.status = 'completed') then
    raise exception 'They have visited already: only new people can be brought' using errcode = 'check_violation', hint = 'not_new';
  end if;
  insert into public.attributions (business_id, kind, referrer_id, invitee_id, via, recorded_by)
  values (v_contact.business_id, 'invite', p_referrer_id, p_contact_id, 'staff', auth.uid())
  on conflict (invitee_id)
  do update set referrer_id = excluded.referrer_id, via = 'staff', recorded_by = excluded.recorded_by, created_at = now();
  return true;
end;
$$;

-- ---------------------------------------------------------------------------
-- What the team and the customer see
-- ---------------------------------------------------------------------------

-- For the team: a customer's code (null until they have one), who brought them, and who they brought, each waiting for a first
-- visit or counted.
create or replace function public.contact_invites(p_contact_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_business uuid;
begin
  select c.business_id into v_business from public.contacts c where c.id = p_contact_id;
  if v_business is null or not (v_business = any (private.business_ids())) then
    raise exception 'Not your customer' using errcode = 'insufficient_privilege';
  end if;
  return jsonb_build_object(
    'code', (select r.code from public.referrer_codes r where r.business_id = v_business and r.contact_id = p_contact_id),
    'invited_by', (
      select jsonb_build_object('contact_id', a.referrer_id, 'name', coalesce(nullif(btrim(c.full_name), ''), c.whatsapp_profile_name, c.phone_e164, case when c.whatsapp_username is not null then '@' || c.whatsapp_username end, 'A customer'), 'via', a.via, 'since', a.created_at)
        from public.attributions a join public.contacts c on c.id = a.referrer_id
       where a.invitee_id = p_contact_id and a.kind = 'invite'
    ),
    -- (the latest two hundred)
    'brought', coalesce((
      select jsonb_agg(jsonb_build_object(
               'contact_id', f.invitee_id, 'name', f.name, 'via', f.via, 'since', f.created_at,
               'first_visit_at', private.referral_first_visit(f.invitee_id, f.created_at)
             ) order by f.created_at desc)
        from (
          select a.invitee_id, a.via, a.created_at,
                 coalesce(nullif(btrim(c.full_name), ''), c.whatsapp_profile_name, c.phone_e164, case when c.whatsapp_username is not null then '@' || c.whatsapp_username end, 'A customer') as name
            from public.attributions a join public.contacts c on c.id = a.invitee_id
           where a.referrer_id = p_contact_id and a.kind = 'invite'
           order by a.created_at desc
           limit 200
        ) f
    ), '[]'::jsonb)
  );
end;
$$;

-- For the customer, in their own app: their code (made now if they have none), and how many people they brought and how many of
-- those have visited: counts only, never who. The server asks for a customer that is signed in.
create or replace function public.customer_invites(p_business_id uuid, p_contact_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_code text := public.referrer_code(p_business_id, p_contact_id);
begin
  if v_code is null then
    return null;
  end if;
  return jsonb_build_object(
    'code', v_code,
    'brought', (select count(*) from public.attributions a where a.business_id = p_business_id and a.referrer_id = p_contact_id and a.kind = 'invite'),
    'visited', (select count(*) from public.attributions a
                 where a.business_id = p_business_id and a.referrer_id = p_contact_id and a.kind = 'invite'
                   and exists (
                     select 1 from public.visits v
                      where v.contact_id = a.invitee_id and v.status = 'completed' and v.completed_at is not null
                        and v.completed_at >= a.created_at and v.completed_at <= a.created_at + interval '60 days'
                        and private.visit_has_value(v.id)))
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------

revoke all on function
  private.referral_first_visit(uuid, timestamptz), private.make_referrer_code(),
  public.referrer_code(uuid, uuid), public.contact_referrer_code(uuid),
  public.record_invite(uuid, text, uuid, text), public.set_contact_invited_by(uuid, uuid),
  public.contact_invites(uuid), public.customer_invites(uuid, uuid)
from public, anon, authenticated;

grant execute on function public.referrer_code(uuid, uuid), public.record_invite(uuid, text, uuid, text), public.customer_invites(uuid, uuid) to service_role;
grant execute on function public.contact_referrer_code(uuid), public.set_contact_invited_by(uuid, uuid), public.contact_invites(uuid) to authenticated, service_role;
