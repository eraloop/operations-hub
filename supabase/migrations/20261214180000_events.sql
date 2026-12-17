-- Events and webinars (step 16). A business announces an event (in person or online), people sign up on its page in the
-- business's own app (or the team adds them), and the team ticks who came. The online meeting link is shown only to people who
-- signed up. A customer shares the event with their own link (the event's address plus their invite code): a new person who signs
-- up through it is recorded as brought by them (the same invitations as step 14, with the way 'event').
--
-- For a referral, a friend's first counted thing is the earlier of their first visit worth something and the first event the team
-- ticked them as having attended (a free webinar has no price on it). A rule that asks a minimum spend does not count events.
--
-- Rules, all in the database:
--   * only a published event whose time is not over takes sign-ups; a full one is closed (the team may still add people);
--   * one sign-up per person per event; a person signing up again changes nothing;
--   * attendance is ticked by the team, from an hour before the event begins; never by the person.

create table public.events (
  id          uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  -- The event's address in the business's app: /c/<app_key>/event/<event_key>.
  event_key   text not null default left(replace(gen_random_uuid()::text, '-', ''), 12),
  title       text not null,
  description text,
  kind        text not null default 'in_person',
  location    text,
  -- The meeting link of an online event: shown to people who signed up, never on the public page before.
  online_url  text,
  starts_at   timestamptz not null,
  ends_at     timestamptz not null,
  capacity    integer,
  status      text not null default 'draft',
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),

  constraint events_business_id_id_key unique (business_id, id),
  constraint events_key_key unique (business_id, event_key),
  constraint events_key_valid check (event_key ~ '^[0-9a-f]{12}$'),
  constraint events_title_valid check (btrim(title) <> '' and char_length(title) <= 120),
  constraint events_description_valid check (description is null or char_length(description) <= 2000),
  constraint events_kind_valid check (kind in ('in_person', 'online')),
  constraint events_location_valid check (location is null or char_length(location) <= 200),
  constraint events_online_url_valid check (online_url is null or (online_url ~ '^https://[^[:space:]]+$' and char_length(online_url) <= 500)),
  constraint events_times_valid check (ends_at > starts_at and ends_at <= starts_at + interval '14 days'),
  constraint events_capacity_valid check (capacity is null or capacity between 1 and 100000),
  constraint events_status_valid check (status in ('draft', 'published', 'cancelled')),
  -- An online event goes public with its meeting link, or people would sign up for nothing.
  constraint events_online_has_link check (status <> 'published' or kind <> 'online' or online_url is not null)
);

create index events_business_idx on public.events (business_id, starts_at desc);

comment on table public.events is 'Events and webinars a business announces (owner). Public pages show only published ones, and never the meeting link.';
comment on column public.events.online_url is 'The meeting link of an online event, for people who signed up.';

create table public.event_signups (
  id          uuid primary key default gen_random_uuid(),
  business_id uuid not null,
  event_id    uuid not null,
  contact_id  uuid not null,
  -- registered (signed up), attended (the team ticked them), no_show
  status      text not null default 'registered',
  -- page: the event's page; app: signed in to the app; staff: the team added them
  via         text not null,
  attended_at timestamptz,
  -- The first time they were ticked: ticking someone again (after an undo) gives back this moment, not a new one, so that an undo and a
  -- re-tick can never make a friend count again for a reward the owner declined.
  first_attended_at timestamptz,
  created_at  timestamptz not null default now(),

  constraint event_signups_business_id_id_key unique (business_id, id),
  constraint event_signups_one_per_event unique (event_id, contact_id),
  constraint event_signups_status_valid check (status in ('registered', 'attended', 'no_show')),
  constraint event_signups_via_valid check (via in ('page', 'app', 'staff')),
  constraint event_signups_attended_valid check ((status = 'attended') = (attended_at is not null)),
  constraint event_signups_event_fkey foreign key (business_id, event_id)
    references public.events (business_id, id) on delete cascade,
  constraint event_signups_contact_fkey foreign key (business_id, contact_id)
    references public.contacts (business_id, id) on delete cascade
);

create index event_signups_contact_idx on public.event_signups (contact_id);
create index event_signups_attended_idx on public.event_signups (contact_id, attended_at) where status = 'attended';

comment on table public.event_signups is 'Who signed up for an event, and whether they came. Written by the database functions only.';

create trigger set_updated_at before update on public.events for each row execute function private.set_updated_at();
create trigger keep_business before update of business_id on public.events
  for each row when (new.business_id is distinct from old.business_id) execute function private.keep_business();

-- When someone is ticked as attended, and not otherwise.
create or replace function private.event_signup_attended()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status = 'attended' then
    new.first_attended_at := case when tg_op = 'UPDATE' then coalesce(old.first_attended_at, now()) else now() end;
    new.attended_at := case when tg_op = 'UPDATE' and old.status = 'attended' then old.attended_at else new.first_attended_at end;
  else
    new.attended_at := null;
    new.first_attended_at := case when tg_op = 'UPDATE' then old.first_attended_at end;
  end if;
  return new;
end;
$$;

create trigger event_signup_attended before insert or update of status on public.event_signups
  for each row execute function private.event_signup_attended();

-- ---------------------------------------------------------------------------
-- Row-level security: the team reads; the owner writes events; sign-ups are written by the functions below
-- ---------------------------------------------------------------------------

alter table public.events enable row level security;
alter table public.event_signups enable row level security;

create policy "Members see the events"
  on public.events for select to authenticated
  using (business_id = any ((select private.business_ids())::uuid[]));
create policy "Owners write the events"
  on public.events for all to authenticated
  using (business_id = any ((select private.owned_business_ids())::uuid[]))
  with check (business_id = any ((select private.owned_business_ids())::uuid[]));
create policy "Members see the event sign-ups"
  on public.event_signups for select to authenticated
  using (business_id = any ((select private.business_ids())::uuid[]));

revoke all on table public.events, public.event_signups from public, anon, authenticated;
grant select on table public.event_signups to authenticated;
grant select, insert, update, delete on table public.events to authenticated;
grant all on table public.events, public.event_signups to service_role;

-- ---------------------------------------------------------------------------
-- What a reward can be earned with: a visit, or an event somebody attended
-- ---------------------------------------------------------------------------

alter table public.reward_grant_sources drop constraint reward_grant_sources_pkey;
alter table public.reward_grant_sources
  add column id uuid not null default gen_random_uuid(),
  add column signup_id uuid,
  alter column visit_id drop not null;
alter table public.reward_grant_sources
  add constraint reward_grant_sources_pkey primary key (id),
  add constraint reward_grant_sources_one_origin check ((visit_id is null) <> (signup_id is null)),
  add constraint reward_grant_sources_signup_fkey foreign key (business_id, signup_id)
    references public.event_signups (business_id, id) on delete cascade;
create unique index reward_grant_sources_visit_key on public.reward_grant_sources (grant_id, visit_id) where visit_id is not null;
create unique index reward_grant_sources_signup_key on public.reward_grant_sources (grant_id, signup_id) where signup_id is not null;
create index reward_grant_sources_signup_idx on public.reward_grant_sources (signup_id) where signup_id is not null;

comment on table public.reward_grant_sources is 'What a reward was earned with: visits, and (for friends) events a friend attended. If one stops counting, an unused reward is withdrawn.';

-- ---------------------------------------------------------------------------
-- Invitations: the way 'event'; and a person who is already known to the business (signed up for an event before) is not new
-- ---------------------------------------------------------------------------

alter table public.attributions drop constraint attributions_shape;
alter table public.attributions add constraint attributions_shape check (
  case kind
    when 'sale' then visit_id is not null and invitee_id is null and via is null
    else visit_id is null and invitee_id is not null and coalesce(via in ('whatsapp', 'booking', 'check_in', 'staff', 'event'), false)
  end
);

-- As in 20261214160000_invite_links.sql, plus the way 'event', and an event signed up for before counts as being known already.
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
  if p_via is null or p_via not in ('whatsapp', 'booking', 'check_in', 'event') then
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
  -- New: never visited, no appointment from before this booking, and no event signed up for before this one (one made in the last
  -- minutes is the one that brought them).
  if exists (select 1 from public.visits v where v.contact_id = p_contact_id and v.status = 'completed')
     or exists (select 1 from public.appointments ap where ap.contact_id = p_contact_id and ap.created_at < now() - interval '15 minutes')
     or exists (select 1 from public.event_signups es where es.contact_id = p_contact_id and es.created_at < now() - interval '15 minutes') then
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

-- ---------------------------------------------------------------------------
-- The engine, with events: when a referral counts
-- ---------------------------------------------------------------------------

-- As in 20261214160000_invite_links.sql, plus events: the earlier of their first visit worth something and the first event they
-- attended, within sixty days of the day they were recorded as brought.
create or replace function private.referral_first_visit(p_invitee_id uuid, p_since timestamptz)
returns timestamptz
language sql
stable
security definer
set search_path = ''
as $$
  select min(x.at) from (
    select v.completed_at as at
      from public.visits v
     where v.contact_id = p_invitee_id and v.status = 'completed' and v.completed_at is not null
       and v.completed_at >= p_since and v.completed_at <= p_since + interval '60 days'
       and private.visit_has_value(v.id)
    union all
    -- (an event counts within sixty days of the later of the day they were recorded and the day the event began: someone who signs up
    -- months ahead of an event still counts when they come to it)
    select es.attended_at
      from public.event_signups es join public.events ev on ev.id = es.event_id
     where es.contact_id = p_invitee_id and es.status = 'attended' and es.attended_at is not null
       and es.attended_at >= p_since and es.attended_at <= greatest(p_since, ev.starts_at) + interval '60 days'
  ) x;
$$;

-- As in 20261214170000_referral_rewards.sql, plus events for friends (when the rule asks no minimum spend).
create or replace function private.reward_qualifying(p_rule public.reward_rules, p_contact uuid, p_after timestamptz)
returns table (visit_id uuid, done_at timestamptz, weight integer)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if p_rule.kind = 'sales' then
    return query
    select v.id, v.completed_at, 1
      from public.attributions a
      join public.visits v on v.id = a.visit_id and v.business_id = a.business_id
     where a.business_id = p_rule.business_id and a.referrer_id = p_contact and a.kind = 'sale'
       and v.status = 'completed' and v.completed_at is not null and v.completed_at > p_after
       and private.visit_has_value(v.id)
       and exists (
         select 1 from public.visit_items i
          where i.visit_id = v.id and coalesce(i.unit_price, 0) > 0
            and (p_rule.target_category_id is null or i.category_id = p_rule.target_category_id)
            and (p_rule.target_item_id is null or i.catalog_item_id = p_rule.target_item_id));
    return;
  end if;
  if p_rule.kind = 'friends' then
    -- Each friend the customer brought counts once, by the first of: a visit worth something (and at least what the rule asks to be
    -- paid), or an event the team ticked them as attended (only when the rule asks no minimum: nothing is paid for an event). Within
    -- sixty days of the day they were recorded as brought (for an event: of the later of that day and the day the event began). (The id
    -- returned is the visit's or the event sign-up's.)
    return query
    select fv.src_id, fv.done_at, 1
      from public.attributions a
      cross join lateral (
        select c.src_id, c.done_at from (
          select v.id as src_id, v.completed_at as done_at from public.visits v
           where v.contact_id = a.invitee_id and v.status = 'completed' and v.completed_at is not null
             and v.completed_at >= a.created_at and v.completed_at <= a.created_at + interval '60 days'
             and private.visit_has_value(v.id)
             and (p_rule.min_spend is null or private.visit_paid(v.id) >= p_rule.min_spend)
          union all
          select es.id, es.attended_at from public.event_signups es join public.events ev on ev.id = es.event_id
           where p_rule.min_spend is null
             and es.contact_id = a.invitee_id and es.status = 'attended' and es.attended_at is not null
             and es.attended_at >= a.created_at and es.attended_at <= greatest(a.created_at, ev.starts_at) + interval '60 days'
        ) c
        order by c.done_at, c.src_id
        limit 1
      ) fv
     where a.business_id = p_rule.business_id and a.referrer_id = p_contact and a.kind = 'invite' and fv.done_at > p_after;
    return;
  end if;
  return query
  select v.id, v.completed_at,
         case p_rule.kind
           when 'visits' then 1
           else coalesce((
             select sum(i.quantity)::integer from public.visit_items i
              where i.visit_id = v.id
                and (p_rule.target_category_id is null or i.category_id = p_rule.target_category_id)
                and (p_rule.target_item_id is null or i.catalog_item_id = p_rule.target_item_id)
           ), 0)
         end
    from public.visits v
   where v.contact_id = p_contact
     and v.status = 'completed'
     and v.completed_at is not null
     and v.completed_at > p_after
     and (
       (p_rule.kind = 'visits' and (
          exists (
            select 1 from public.visit_items i
             where i.visit_id = v.id and i.item_type = 'service'
               and (p_rule.target_category_id is null or i.category_id = p_rule.target_category_id)
               and (p_rule.target_item_id is null or i.catalog_item_id = p_rule.target_item_id))
          -- (a visit with nothing recorded on it, as the old loyalty card counted them, is a visit of any service)
          or (p_rule.target_category_id is null and p_rule.target_item_id is null
              and not exists (select 1 from public.visit_items i where i.visit_id = v.id))))
       or (p_rule.kind = 'items' and exists (
          select 1 from public.visit_items i
           where i.visit_id = v.id
             and (p_rule.target_category_id is null or i.category_id = p_rule.target_category_id)
             and (p_rule.target_item_id is null or i.catalog_item_id = p_rule.target_item_id)))
     );
end;
$$;

-- As in 20261214170000_referral_rewards.sql, plus: an event a friend attended is one of the things a reward can be earned with (it
-- stops counting when the team un-ticks it or removes them, or the friend is no longer brought by them).
create or replace function private.evaluate_rewards(p_contact_id uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_contact  public.contacts;
  v_tz       text;
  v_today    date;
  v_rule     public.reward_rules;
  v_grant    public.reward_grants;
  v_card     record;
  v_made     integer := 0;
  v_new      uuid;
  v_item     text;
  v_code     text;
  v_try      integer;
  v_rkind    text;
  v_rmin     integer;
begin
  select c.* into v_contact
    from public.contacts c join public.businesses b on b.id = c.business_id
   where c.id = p_contact_id and b.status = 'active';
  if not found then
    return 0;
  end if;
  select s.timezone into v_tz from public.business_settings s where s.business_id = v_contact.business_id;
  v_tz := coalesce(v_tz, 'UTC');
  -- Cheap exit for the many businesses with no rules, before any lock.
  if not exists (select 1 from public.reward_rules r where r.business_id = v_contact.business_id and r.active)
     and not exists (select 1 from public.reward_grants g where g.contact_id = p_contact_id and g.status in ('available', 'pending')) then
    return 0;
  end if;

  perform pg_advisory_xact_lock(hashtextextended('rewards:' || p_contact_id::text, 0));
  v_today := (now() at time zone v_tz)::date;

  -- A reward whose visits do not all count any more (cancelled, removed, a sale moved to another reseller, an event un-ticked) is
  -- withdrawn if it was not used and has not run out (one that ran out already ended its card: cancelling an old visit does not give
  -- a new reward), and if it has visits of its own (one moved over from the old loyalty card has none).
  for v_grant in
    select * from public.reward_grants g
     where g.contact_id = p_contact_id and not g.imported
       -- (one the owner approved is the customer's: it is not taken back for what happens to a friend's visit afterwards)
       and ((g.status = 'available' and g.valid_until >= v_today and g.approved_at is null) or g.status = 'pending')
  loop
    select r.kind, r.min_spend into v_rkind, v_rmin from public.reward_rules r where r.id = v_grant.rule_id;
    -- (A visit counts for the reward if it is still completed and is their own, or a sale still recorded under them that is still worth
    -- something, or a friend's visit that is: whatever the rule has become since it was earned. An event counts while the friend is still
    -- brought by them and is still ticked as having attended.)
    if (select count(*) from public.reward_grant_sources s join public.visits v on v.id = s.visit_id
         where s.grant_id = v_grant.id and v.status = 'completed'
           and (v.contact_id = p_contact_id
                or (exists (select 1 from public.attributions a where a.visit_id = v.id and a.kind = 'sale' and a.referrer_id = p_contact_id)
                    and private.visit_has_value(v.id))
                or (coalesce(v_rkind, 'friends') = 'friends'
                    and exists (select 1 from public.attributions a where a.invitee_id = v.contact_id and a.kind = 'invite' and a.referrer_id = p_contact_id)
                    and private.visit_has_value(v.id)
                    and (v_rmin is null or private.visit_paid(v.id) >= v_rmin)))
       )
       -- (an event counts for a rule that asks no minimum: nothing is paid at an event)
       + (select count(*) from public.reward_grant_sources s join public.event_signups es on es.id = s.signup_id
           where s.grant_id = v_grant.id and es.status = 'attended' and v_rmin is null and coalesce(v_rkind, 'friends') = 'friends'
             and exists (select 1 from public.attributions a where a.invitee_id = es.contact_id and a.kind = 'invite' and a.referrer_id = p_contact_id)
       ) < v_grant.source_count then
      update public.reward_grants
         set status = 'withdrawn', withdrawn_at = now(), withdrawn_reason = 'A visit it was earned with no longer counts'
       where id = v_grant.id;
    end if;
  end loop;

  for v_rule in
    select * from public.reward_rules r where r.business_id = v_contact.business_id and r.active order by r.created_at, r.id
  loop
    continue when not private.reward_applies(v_rule, v_contact);
    -- One reward of a rule at a time.
    continue when exists (
      select 1 from public.reward_grants g
       where g.rule_id = v_rule.id and g.contact_id = p_contact_id
         and ((g.status = 'available' and g.valid_until >= v_today) or g.status = 'pending')
    );
    select * into v_card from private.reward_card(v_rule, p_contact_id, private.reward_after(v_rule, p_contact_id, v_tz), v_tz);
    continue when not v_card.full;

    select i.name into v_item from public.catalog_items i where i.id = v_rule.reward_item_id;
    -- A code nobody has in this business (a clash is a few in millions: try again).
    for v_try in 1..8 loop
      v_code := 'RW' || upper(substr(md5(random()::text || clock_timestamp()::text), 1, 6));
      exit when not exists (select 1 from public.reward_grants g where g.business_id = v_contact.business_id and g.code = v_code);
    end loop;
    insert into public.reward_grants (
      business_id, contact_id, rule_id, code, reward_kind, reward_percent, reward_amount, reward_item_id, reward_item_name,
      reward_text, valid_until, source_count, earned_by_visit, status
    )
    values (
      v_contact.business_id, p_contact_id, v_rule.id, v_code,
      v_rule.reward_kind, v_rule.reward_percent, v_rule.reward_amount, v_rule.reward_item_id, v_item, v_rule.reward_text,
      v_today + v_rule.reward_valid_days, cardinality(v_card.visit_ids), v_card.visit_ids[cardinality(v_card.visit_ids)],
      -- (what friends earn waits for the owner's approval; the days it is good for start then)
      case when v_rule.kind = 'friends' then 'pending' else 'available' end
    )
    returning id into v_new;
    -- (each id is a visit, or an event sign-up)
    insert into public.reward_grant_sources (grant_id, business_id, visit_id, signup_id)
    select v_new, v_contact.business_id, v.id, null from public.visits v where v.id = any (v_card.visit_ids)
    union all
    select v_new, v_contact.business_id, null, es.id from public.event_signups es where es.id = any (v_card.visit_ids);
    v_made := v_made + 1;
  end loop;
  return v_made;
end;
$$;

-- An event signed up for, ticked, un-ticked or removed changes the count of whoever brought that person. At the end of the
-- transaction, like a visit.
create or replace function private.on_event_signup_rewards()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.evaluate_rewards_of(
    (select coalesce(array_agg(a.referrer_id), '{}') from public.attributions a
      where a.invitee_id = case when tg_op = 'DELETE' then old.contact_id else new.contact_id end and a.kind = 'invite')
  );
  return null;
end;
$$;

create constraint trigger evaluate_rewards_event
  after insert or update of status or delete on public.event_signups
  deferrable initially deferred
  for each row
  execute function private.on_event_signup_rewards();

-- ---------------------------------------------------------------------------
-- What the team and the customer see of invitations
-- ---------------------------------------------------------------------------

-- As in 20261214160000_invite_links.sql: how many of those they brought have come now includes events.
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
                   and private.referral_first_visit(a.invitee_id, a.created_at) is not null)
  );
end;
$$;

-- The last moment a reward's card counted up to: the latest of the visits and events it was earned with.
create or replace function private.grant_counted_until(p_grant_id uuid)
returns timestamptz
language sql
stable
security definer
set search_path = ''
as $$
  select max(x.at) from (
    select v.completed_at as at from public.reward_grant_sources s join public.visits v on v.id = s.visit_id where s.grant_id = p_grant_id
    union all
    select es.attended_at from public.reward_grant_sources s join public.event_signups es on es.id = s.signup_id where s.grant_id = p_grant_id
  ) x;
$$;

-- As in 20261214170000_referral_rewards.sql, plus: a friend who counted by an event is shown with the event's name.
create or replace function public.pending_rewards()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_business uuid := private.current_business_id();
  v_tz       text;
begin
  if v_business is null or not (v_business = any (private.owned_business_ids())) then
    raise exception 'No business' using errcode = 'insufficient_privilege';
  end if;
  select coalesce(s.timezone, 'UTC') into v_tz from public.business_settings s where s.business_id = v_business;
  v_tz := coalesce(v_tz, 'UTC');
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', g.id, 'contact_id', g.contact_id,
             'name', coalesce(nullif(btrim(c.full_name), ''), c.whatsapp_profile_name, c.phone_e164, case when c.whatsapp_username is not null then '@' || c.whatsapp_username end, 'A customer'),
             'phone', c.phone_e164,
             'rule_id', g.rule_id, 'earned_at', g.earned_at, 'earned_on', (g.earned_at at time zone v_tz)::date, 'source_count', g.source_count,
             'reward', jsonb_build_object('kind', g.reward_kind, 'percent', g.reward_percent, 'amount', g.reward_amount, 'item', g.reward_item_name, 'text', g.reward_text),
             'friends', coalesce((
               select jsonb_agg(jsonb_build_object(
                        'contact_id', f.id,
                        'name', coalesce(nullif(btrim(f.full_name), ''), f.whatsapp_profile_name, f.phone_e164, case when f.whatsapp_username is not null then '@' || f.whatsapp_username end, 'A customer'),
                        'phone', f.phone_e164,
                        'at', x.at, 'on', (x.at at time zone v_tz)::date, 'via', a.via, 'paid', x.paid, 'event', x.event
                      ) order by x.at)
                 from public.reward_grant_sources s
                 cross join lateral (
                   select v.contact_id as contact_id, v.completed_at as at, private.visit_paid(v.id) as paid, null::text as event
                     from public.visits v where v.id = s.visit_id and v.status = 'completed'
                   union all
                   select es.contact_id, es.attended_at, null::bigint, e.title
                     from public.event_signups es join public.events e on e.id = es.event_id where es.id = s.signup_id and es.status = 'attended'
                 ) x
                 join public.contacts f on f.id = x.contact_id
                 join public.attributions a on a.invitee_id = f.id and a.kind = 'invite'
                where s.grant_id = g.id and f.id <> g.contact_id
             ), '[]'::jsonb)
           ) order by g.earned_at)
      from public.reward_grants g
      join public.contacts c on c.id = g.contact_id
     where g.business_id = v_business and g.status = 'pending'
  ), '[]'::jsonb);
end;
$$;

-- ---------------------------------------------------------------------------
-- Signing up
-- ---------------------------------------------------------------------------

-- What an event's page shows (service role only): null when there is no such published or cancelled event. The meeting link only
-- for a customer who signed up (p_contact_id). Not what the team sees: they read the table.
create or replace function public.public_event(p_business_id uuid, p_event_key text, p_contact_id uuid default null)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
           'id', e.id, 'title', e.title, 'description', e.description, 'kind', e.kind, 'location', e.location,
           'starts_at', e.starts_at, 'ends_at', e.ends_at, 'status', e.status,
           'full', e.capacity is not null and (select count(*) from public.event_signups x where x.event_id = e.id) >= e.capacity,
           'signed_up', es.id is not null,
           'online_url', case when es.id is not null then e.online_url end,
           'timezone', coalesce(s.timezone, 'UTC'), 'phone_region', coalesce(s.default_phone_region, 'US')
         )
    from public.events e
    join public.businesses b on b.id = e.business_id and b.status = 'active'
    left join public.business_settings s on s.business_id = e.business_id
    left join public.event_signups es on es.event_id = e.id and es.contact_id = p_contact_id
   where e.business_id = p_business_id and e.event_key = lower(btrim(coalesce(p_event_key, ''))) and e.status in ('published', 'cancelled');
$$;

-- Signs someone up (service role only: the server's own pages). Either a customer who is signed in (p_contact_id) or a person who
-- gave their name and number (a customer of the business with that number is found; otherwise a new one is made). p_ref_code is the
-- invite code in the link they came through, if any. Returns {"ok": true, "already": bool, "contact_id": ..., "online_url": ...}
-- or {"ok": false, "reason": "closed" | "over" | "full" | "busy" | "unknown_contact"}.
create or replace function public.event_sign_up(
  p_business_id uuid, p_event_id uuid, p_full_name text, p_phone_e164 text, p_contact_id uuid, p_ref_code text, p_via text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_event   public.events;
  v_contact uuid;
  v_signup  uuid;
  v_taken   integer;
begin
  if p_via is null or p_via not in ('page', 'app') then
    raise exception 'Unknown way' using errcode = 'invalid_parameter_value';
  end if;
  select e.* into v_event
    from public.events e join public.businesses b on b.id = e.business_id and b.status = 'active'
   where e.id = p_event_id and e.business_id = p_business_id and e.status = 'published';
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'closed');
  end if;
  if v_event.ends_at <= now() then
    return jsonb_build_object('ok', false, 'reason', 'over');
  end if;

  if p_contact_id is not null then
    select c.id into v_contact from public.contacts c where c.id = p_contact_id and c.business_id = p_business_id;
    if v_contact is null then
      return jsonb_build_object('ok', false, 'reason', 'unknown_contact');
    end if;
  elsif btrim(coalesce(p_full_name, '')) = '' or p_phone_e164 is null or p_phone_e164 !~ '^\+[1-9][0-9]{6,14}$' then
    raise exception 'A name and a phone number are needed' using errcode = 'invalid_parameter_value';
  else
    -- (a customer the business already has, by number; a new one is made only once there is a place for them)
    select c.id into v_contact from public.contacts c where c.business_id = p_business_id and c.phone_e164 = p_phone_e164;
  end if;

  -- One at a time for an event, so that the last places are not given twice.
  perform pg_advisory_xact_lock(hashtextextended('event:' || v_event.id::text, 0));
  if v_contact is not null then
    select es.id into v_signup from public.event_signups es where es.event_id = v_event.id and es.contact_id = v_contact;
    if v_signup is not null then
      return jsonb_build_object('ok', true, 'already', true, 'contact_id', v_contact, 'online_url', v_event.online_url);
    end if;
  end if;
  select count(*) into v_taken from public.event_signups es where es.event_id = v_event.id;
  if v_event.capacity is not null and v_taken >= v_event.capacity then
    return jsonb_build_object('ok', false, 'reason', 'full');
  end if;
  -- Not a flood: at most 40 people from the page in ten minutes for an event, and 300 in an hour for a business (a script filling the
  -- places, or making customers, is slowed to a pace the team can follow; real people wait a few minutes).
  if p_via = 'page' and (
       (select count(*) from public.event_signups es where es.event_id = v_event.id and es.via = 'page' and es.created_at > now() - interval '10 minutes') >= 40
    or (select count(*) from public.event_signups es where es.business_id = p_business_id and es.via = 'page' and es.created_at > now() - interval '1 hour') >= 300) then
    return jsonb_build_object('ok', false, 'reason', 'busy');
  end if;

  if v_contact is null then
    insert into public.contacts (business_id, full_name, phone_e164, marketing_opt_in, tags, acquisition_source)
    values (p_business_id, left(btrim(p_full_name), 160), p_phone_e164, false, array['Event'], 'event')
    on conflict (business_id, phone_e164) do update
       set full_name = coalesce(nullif(btrim(public.contacts.full_name), ''), excluded.full_name)
    returning id into v_contact;
    -- (made by someone else in the same moment, who also signed them up here: the same answer as above)
    select es.id into v_signup from public.event_signups es where es.event_id = v_event.id and es.contact_id = v_contact;
    if v_signup is not null then
      return jsonb_build_object('ok', true, 'already', true, 'contact_id', v_contact, 'online_url', v_event.online_url);
    end if;
  end if;
  insert into public.event_signups (business_id, event_id, contact_id, via) values (p_business_id, v_event.id, v_contact, p_via);

  -- Through a friend's link: counted when the person is new (the answer is not told: whether a code is real is not for a visitor).
  if p_ref_code is not null and btrim(p_ref_code) <> '' then
    perform public.record_invite(p_business_id, p_ref_code, v_contact, 'event');
  end if;
  return jsonb_build_object('ok', true, 'already', false, 'contact_id', v_contact, 'online_url', v_event.online_url);
end;
$$;

-- For the customer's own app: the business's coming events (a published one that is not over), at most ten, with whether they signed
-- up and, if so, the meeting link.
create or replace function public.customer_events(p_business_id uuid, p_contact_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'key', x.event_key, 'title', x.title, 'kind', x.kind, 'location', x.location, 'starts_at', x.starts_at, 'ends_at', x.ends_at,
           'full', x.full, 'signed_up', x.signed_up, 'online_url', x.online_url, 'timezone', x.timezone
         ) order by x.starts_at), '[]'::jsonb)
    from (
      select e.event_key, e.title, e.kind, e.location, e.starts_at, e.ends_at, coalesce(s.timezone, 'UTC') as timezone,
             e.capacity is not null and (select count(*) from public.event_signups n where n.event_id = e.id) >= e.capacity as full,
             es.id is not null as signed_up,
             case when es.id is not null then e.online_url end as online_url
        from public.events e
        join public.businesses b on b.id = e.business_id and b.status = 'active'
        left join public.business_settings s on s.business_id = e.business_id
        left join public.event_signups es on es.event_id = e.id and es.contact_id = p_contact_id
       where e.business_id = p_business_id and e.status = 'published' and e.ends_at > now()
       order by e.starts_at
       limit 10
    ) x;
$$;

-- ---------------------------------------------------------------------------
-- The team: attendance, walk-ins, removing
-- ---------------------------------------------------------------------------

-- Ticks a sign-up as attended, a no-show, or back to registered (any of the team, from an hour before the event begins).
-- Returns true. Raises: no_data_found (no such sign-up, or not the team's), check_violation with the hint cancelled or too_early.
create or replace function public.set_event_attendance(p_signup_id uuid, p_status text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_signup public.event_signups;
  v_event  public.events;
begin
  if p_status is null or p_status not in ('registered', 'attended', 'no_show') then
    raise exception 'Unknown status' using errcode = 'invalid_parameter_value';
  end if;
  -- (no key update: a reward being earned in the same moment points at this sign-up, and that needs only a share of its key)
  select es.* into v_signup from public.event_signups es where es.id = p_signup_id for no key update;
  if not found or not (v_signup.business_id = any (private.business_ids()) or private.is_service_role()) then
    raise exception 'No such sign-up' using errcode = 'no_data_found';
  end if;
  select e.* into v_event from public.events e where e.id = v_signup.event_id;
  -- (a cancelled event takes nobody as having come; mistakes can still be undone)
  if v_event.status = 'cancelled' and p_status = 'attended' then
    raise exception 'This event is cancelled' using errcode = 'check_violation', hint = 'cancelled';
  end if;
  if p_status <> 'registered' and v_event.starts_at > now() + interval '1 hour' then
    raise exception 'The event has not begun' using errcode = 'check_violation', hint = 'too_early';
  end if;
  update public.event_signups set status = p_status where id = p_signup_id;
  return true;
end;
$$;

-- The team adds someone (a walk-in, or somebody who asked on WhatsApp), even past the places: the team knows its room. Returns the
-- sign-up's id (the same one if they were already on the list). Raises: no_data_found, check_violation with the hint cancelled.
create or replace function public.add_event_attendee(p_event_id uuid, p_contact_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_event  public.events;
  v_signup uuid;
begin
  select e.* into v_event from public.events e where e.id = p_event_id;
  if not found or not (v_event.business_id = any (private.business_ids()) or private.is_service_role())
     or not exists (select 1 from public.contacts c where c.id = p_contact_id and c.business_id = v_event.business_id) then
    raise exception 'No such event or customer' using errcode = 'no_data_found';
  end if;
  if v_event.status = 'cancelled' then
    raise exception 'This event is cancelled' using errcode = 'check_violation', hint = 'cancelled';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('event:' || v_event.id::text, 0));
  insert into public.event_signups (business_id, event_id, contact_id, via) values (v_event.business_id, v_event.id, p_contact_id, 'staff')
  on conflict (event_id, contact_id) do nothing
  returning id into v_signup;
  if v_signup is null then
    select es.id into v_signup from public.event_signups es where es.event_id = v_event.id and es.contact_id = p_contact_id;
  end if;
  return v_signup;
end;
$$;

-- Takes someone off the list. Returns true. Raises: no_data_found.
create or replace function public.remove_event_signup(p_signup_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_signup public.event_signups;
begin
  select es.* into v_signup from public.event_signups es where es.id = p_signup_id;
  if not found or not (v_signup.business_id = any (private.business_ids()) or private.is_service_role()) then
    raise exception 'No such sign-up' using errcode = 'no_data_found';
  end if;
  -- The rewards of whoever brought this person are looked at one at a time, and that lock comes before the row (as everywhere), in a
  -- fixed order: a reward being earned in the same moment waits for us, or we for it, never both.
  perform pg_advisory_xact_lock(hashtextextended('rewards:' || r.referrer_id::text, 0))
    from (select distinct a.referrer_id from public.attributions a where a.invitee_id = v_signup.contact_id and a.kind = 'invite' order by 1) r;
  delete from public.event_signups where id = p_signup_id;
  return true;
end;
$$;

-- How many are on each event's list and how many came (the team's: only their own events). Counted by the database, not by reading the list.
create or replace function public.event_counts(p_event_ids uuid[])
returns table (event_id uuid, signups bigint, attended bigint)
language sql
stable
set search_path = ''
as $$
  select es.event_id, count(*), count(*) filter (where es.status = 'attended')
    from public.event_signups es
   where es.event_id = any (p_event_ids)
   group by es.event_id;
$$;

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------

revoke all on function
  private.event_signup_attended(), private.on_event_signup_rewards(), private.grant_counted_until(uuid),
  public.public_event(uuid, text, uuid), public.event_sign_up(uuid, uuid, text, text, uuid, text, text), public.customer_events(uuid, uuid),
  public.set_event_attendance(uuid, text), public.add_event_attendee(uuid, uuid), public.remove_event_signup(uuid), public.event_counts(uuid[])
from public, anon, authenticated;
grant execute on function public.public_event(uuid, text, uuid), public.event_sign_up(uuid, uuid, text, text, uuid, text, text), public.customer_events(uuid, uuid) to service_role;
grant execute on function public.set_event_attendance(uuid, text), public.add_event_attendee(uuid, uuid), public.remove_event_signup(uuid), public.event_counts(uuid[]) to authenticated, service_role;
-- (re-made above: they keep the privileges they had)
revoke all on function public.record_invite(uuid, text, uuid, text), public.customer_invites(uuid, uuid), public.pending_rewards(), private.referral_first_visit(uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.record_invite(uuid, text, uuid, text), public.customer_invites(uuid, uuid) to service_role;
grant execute on function public.pending_rewards() to authenticated, service_role;
