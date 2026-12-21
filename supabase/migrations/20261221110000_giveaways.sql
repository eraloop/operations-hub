-- Giveaways (founder/competitors.md, idea 5): a free prize draw that brings new customers, with their consent, into the business.
--
-- The owner (or a manager) writes the prize and when entries close, and opens it. People enter on its page in the business's app with
-- their name and WhatsApp number (a signed-in customer with one tap). Entering is free and needs no purchase; each WhatsApp number
-- enters once. Whether they want the business's offers is their own choice, a box left unticked (entering never depends on it). After
-- the closing time the owner draws the winners at random, in the database, and tells them on WhatsApp from the giveaway's page; a
-- winner who does not answer can be passed over for another draw.
--
-- Meta's rules (memory: meta-rates-quality-contest-facts): a free draw is allowed; no entry may ask for or reward sharing or tagging,
-- so there are no extra chances for sharing; the rules on the page release Meta and say the giveaway is not Meta's. A customer may
-- still share it with their invite link: a new person who enters through it is recorded as brought by them (the way 'giveaway'),
-- with no extra entry for anyone; the referral rewards count only when that person later comes.

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table public.giveaways (
  id            uuid primary key default gen_random_uuid(),
  business_id   uuid not null references public.businesses (id) on delete cascade,
  -- The giveaway's address in the business's app: /c/<app_key>/giveaway/<giveaway_key>.
  giveaway_key  text not null default left(replace(gen_random_uuid()::text, '-', ''), 12),
  title         text not null,
  prize         text not null,
  details       text,
  winners       integer not null default 1,
  ends_at       timestamptz not null,
  -- draft (only the team sees it), open (takes entries until ends_at), drawn (the winners are chosen), cancelled
  status        text not null default 'draft',
  drawn_at      timestamptz,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),

  constraint giveaways_business_id_id_key unique (business_id, id),
  constraint giveaways_key_key unique (business_id, giveaway_key),
  constraint giveaways_key_valid check (giveaway_key ~ '^[0-9a-f]{12}$'),
  constraint giveaways_title_valid check (btrim(title) <> '' and char_length(title) <= 120),
  constraint giveaways_prize_valid check (btrim(prize) <> '' and char_length(prize) <= 200),
  constraint giveaways_details_valid check (details is null or char_length(details) <= 1000),
  constraint giveaways_winners_valid check (winners between 1 and 20),
  constraint giveaways_status_valid check (status in ('draft', 'open', 'drawn', 'cancelled')),
  constraint giveaways_drawn_valid check ((status = 'drawn') = (drawn_at is not null))
);

create index giveaways_business_idx on public.giveaways (business_id, created_at desc);

comment on table public.giveaways is 'Free prize draws a business runs (owner and managers). Public pages show open, drawn and cancelled ones; never who entered or won.';

create table public.giveaway_entries (
  id           uuid primary key default gen_random_uuid(),
  business_id  uuid not null,
  giveaway_id  uuid not null,
  contact_id   uuid not null,
  -- page: the giveaway's page; app: a customer signed in to the app
  via          text not null,
  -- They ticked "send me offers" when entering (the proof of that consent, with created_at).
  offers       boolean not null default false,
  -- Drawn: 1, 2… in the order drawn. Null: not (or no longer) a winner.
  winner_rank  smallint,
  -- A winner who did not answer, passed over for another draw: never drawn again for this giveaway.
  passed_at    timestamptz,
  -- The team told the winner (on WhatsApp, from the giveaway's page).
  told_at      timestamptz,
  created_at   timestamptz not null default now(),

  constraint giveaway_entries_business_id_id_key unique (business_id, id),
  constraint giveaway_entries_one_each unique (giveaway_id, contact_id),
  constraint giveaway_entries_via_valid check (via in ('page', 'app')),
  constraint giveaway_entries_rank_valid check (winner_rank is null or winner_rank between 1 and 20),
  constraint giveaway_entries_passed_valid check (passed_at is null or winner_rank is null),
  constraint giveaway_entries_told_valid check (told_at is null or winner_rank is not null),
  constraint giveaway_entries_giveaway_fkey foreign key (business_id, giveaway_id)
    references public.giveaways (business_id, id) on delete cascade,
  constraint giveaway_entries_contact_fkey foreign key (business_id, contact_id)
    references public.contacts (business_id, id) on delete cascade
);

create unique index giveaway_entries_rank_key on public.giveaway_entries (giveaway_id, winner_rank) where winner_rank is not null;
create index giveaway_entries_contact_idx on public.giveaway_entries (contact_id);
create index giveaway_entries_recent_idx on public.giveaway_entries (business_id, created_at) where via = 'page';

comment on table public.giveaway_entries is 'Who entered a giveaway (written by the server''s entry function only), whether they asked for offers, and the winners.';

-- (planner statistics leak: nothing of one business may show in another's row estimates)
alter table public.giveaways
  alter column giveaway_key set statistics 0,
  alter column title set statistics 0,
  alter column prize set statistics 0,
  alter column details set statistics 0,
  alter column winners set statistics 0,
  alter column ends_at set statistics 0,
  alter column status set statistics 0,
  alter column drawn_at set statistics 0,
  alter column created_at set statistics 0,
  alter column updated_at set statistics 0;
alter table public.giveaway_entries
  alter column giveaway_id set statistics 0,
  alter column contact_id set statistics 0,
  alter column via set statistics 0,
  alter column offers set statistics 0,
  alter column winner_rank set statistics 0,
  alter column passed_at set statistics 0,
  alter column told_at set statistics 0,
  alter column created_at set statistics 0;

create trigger set_updated_at before update on public.giveaways for each row execute function private.set_updated_at();
create trigger keep_business before update of business_id on public.giveaways
  for each row when (new.business_id is distinct from old.business_id) execute function private.keep_business();

-- What the team may change: a draft freely; an open one's title, details and closing time (not the prize nor how many win: people
-- entered for those), and cancel it; a drawn or cancelled one not at all. Opening needs a closing time still to come. Only the draw
-- (draw_giveaway) makes it drawn.
create or replace function private.giveaway_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  -- (the server; and the draw: only draw_giveaway can write drawn_at, the team's grants leave it out)
  if private.is_service_role() or (old.status = 'open' and new.status = 'drawn' and old.drawn_at is null and new.drawn_at is not null) then
    return new;
  end if;
  if old.status in ('drawn', 'cancelled') then
    raise exception 'A giveaway that is drawn or cancelled does not change' using errcode = 'check_violation', hint = 'finished';
  end if;
  if new.status = 'drawn' or (old.status = 'open' and new.status = 'draft') then
    raise exception 'Not a change the team makes' using errcode = 'check_violation', hint = 'status';
  end if;
  if old.status = 'open' and (new.prize is distinct from old.prize or new.winners is distinct from old.winners) then
    raise exception 'People entered for this prize: it does not change once open' using errcode = 'check_violation', hint = 'open_prize';
  end if;
  if new.status = 'open' and new.ends_at <= now() and (old.status <> 'open' or new.ends_at is distinct from old.ends_at) then
    raise exception 'The closing time must be later than now' using errcode = 'check_violation', hint = 'ends_at';
  end if;
  return new;
end;
$$;

create trigger giveaway_guard before update on public.giveaways for each row execute function private.giveaway_guard();

-- ---------------------------------------------------------------------------
-- Row-level security: the team reads; owners and managers write giveaways; entries are written by the functions below
-- ---------------------------------------------------------------------------

alter table public.giveaways enable row level security;
alter table public.giveaway_entries enable row level security;

create policy "Members see the giveaways"
  on public.giveaways for select to authenticated
  using (business_id = any ((select private.business_ids())::uuid[]));
create policy "Managers add giveaways"
  on public.giveaways for insert to authenticated
  with check (business_id = any ((select private.managed_business_ids())::uuid[]) and status in ('draft', 'open') and drawn_at is null);
create policy "Managers change giveaways"
  on public.giveaways for update to authenticated
  using (business_id = any ((select private.managed_business_ids())::uuid[]))
  with check (business_id = any ((select private.managed_business_ids())::uuid[]));
-- (only a draft: an entry is the proof of someone's consent to offers)
create policy "Managers delete draft giveaways"
  on public.giveaways for delete to authenticated
  using (business_id = any ((select private.managed_business_ids())::uuid[]) and status = 'draft');
create policy "Members see the giveaway entries"
  on public.giveaway_entries for select to authenticated
  using (business_id = any ((select private.business_ids())::uuid[]));

revoke all on table public.giveaways, public.giveaway_entries from public, anon, authenticated;
grant select, delete on table public.giveaways to authenticated;
grant insert (business_id, title, prize, details, winners, ends_at, status) on table public.giveaways to authenticated;
grant update (title, prize, details, winners, ends_at, status) on table public.giveaways to authenticated;
grant select on table public.giveaway_entries to authenticated;
grant all on table public.giveaways, public.giveaway_entries to service_role;

-- A new giveaway that opens at once needs a closing time still to come (as an update to open does).
create or replace function private.giveaway_insert_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.status = 'open' and new.ends_at <= now() and not private.is_service_role() then
    raise exception 'The closing time must be later than now' using errcode = 'check_violation', hint = 'ends_at';
  end if;
  return new;
end;
$$;

create trigger giveaway_insert_guard before insert on public.giveaways for each row execute function private.giveaway_insert_guard();

-- ---------------------------------------------------------------------------
-- Invitations: the way 'giveaway'; and a person who entered a giveaway before is already known to the business
-- ---------------------------------------------------------------------------

alter table public.attributions drop constraint attributions_shape;
alter table public.attributions add constraint attributions_shape check (
  case kind
    when 'sale' then visit_id is not null and invitee_id is null and via is null
    else visit_id is null and invitee_id is not null and coalesce(via in ('whatsapp', 'booking', 'check_in', 'staff', 'event', 'giveaway'), false)
  end
);

-- As in 20261214180000_events.sql, plus the way 'giveaway', and a giveaway entered before counts as being known already.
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
  if p_via is null or p_via not in ('whatsapp', 'booking', 'check_in', 'event', 'giveaway') then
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
  -- New: never visited, no appointment from before this booking, and no event signed up for nor giveaway entered before this one (one
  -- made in the last minutes is the one that brought them).
  if exists (select 1 from public.visits v where v.contact_id = p_contact_id and v.status = 'completed')
     or exists (select 1 from public.appointments ap where ap.contact_id = p_contact_id and ap.created_at < now() - interval '15 minutes')
     or exists (select 1 from public.event_signups es where es.contact_id = p_contact_id and es.created_at < now() - interval '15 minutes')
     or exists (select 1 from public.giveaway_entries ge where ge.contact_id = p_contact_id and ge.created_at < now() - interval '15 minutes') then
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
-- Entering
-- ---------------------------------------------------------------------------

-- What a giveaway's page shows (service role only): null for a draft or no such giveaway. Never who entered or won, except whether the
-- customer signed in (p_contact_id) entered and won.
create or replace function public.public_giveaway(p_business_id uuid, p_giveaway_key text, p_contact_id uuid default null)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
           'id', g.id, 'title', g.title, 'prize', g.prize, 'details', g.details, 'winners', g.winners, 'ends_at', g.ends_at,
           'status', g.status, 'entered', ge.id is not null, 'won', coalesce(ge.winner_rank is not null, false),
           'business_name', coalesce(nullif(btrim(s.business_name), ''), b.name),
           'timezone', coalesce(s.timezone, 'UTC'), 'phone_region', coalesce(s.default_phone_region, 'US')
         )
    from public.giveaways g
    join public.businesses b on b.id = g.business_id and b.status = 'active'
    left join public.business_settings s on s.business_id = g.business_id
    left join public.giveaway_entries ge on ge.giveaway_id = g.id and ge.contact_id = p_contact_id
   where g.business_id = p_business_id and g.giveaway_key = lower(btrim(coalesce(p_giveaway_key, ''))) and g.status <> 'draft';
$$;

-- Enters someone (service role only: the server's own pages). Either a customer who is signed in (p_contact_id) or a person who gave
-- their name and number (the customer with that number is found, or a new one is made). p_offers: they ticked the box for offers.
-- p_ref_code: the invite code of the link they came through, if any. Returns {"ok": true, "already": bool, "contact_id": ...} or
-- {"ok": false, "reason": "closed" | "over" | "busy" | "unknown_contact"}.
create or replace function public.giveaway_enter(
  p_business_id uuid, p_giveaway_id uuid, p_full_name text, p_phone_e164 text, p_contact_id uuid, p_ref_code text, p_offers boolean,
  p_via text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_giveaway public.giveaways;
  v_contact  public.contacts;
  v_entry    uuid;
  v_offers   boolean := coalesce(p_offers, false);
begin
  if p_via is null or p_via not in ('page', 'app') then
    raise exception 'Unknown way' using errcode = 'invalid_parameter_value';
  end if;
  select g.* into v_giveaway
    from public.giveaways g join public.businesses b on b.id = g.business_id and b.status = 'active'
   where g.id = p_giveaway_id and g.business_id = p_business_id and g.status = 'open';
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'closed');
  end if;
  if v_giveaway.ends_at <= now() then
    return jsonb_build_object('ok', false, 'reason', 'over');
  end if;

  if p_contact_id is not null then
    select c.* into v_contact from public.contacts c where c.id = p_contact_id and c.business_id = p_business_id;
    if not found then
      return jsonb_build_object('ok', false, 'reason', 'unknown_contact');
    end if;
  elsif btrim(coalesce(p_full_name, '')) = '' or p_phone_e164 is null or p_phone_e164 !~ '^\+[1-9][0-9]{6,14}$' then
    raise exception 'A name and a phone number are needed' using errcode = 'invalid_parameter_value';
  else
    select c.* into v_contact from public.contacts c where c.business_id = p_business_id and c.phone_e164 = p_phone_e164;
  end if;

  -- One at a time for a giveaway (the same person twice at once enters once; the draw takes the same lock, so nobody enters a giveaway
  -- once it is drawn).
  perform pg_advisory_xact_lock(hashtextextended('giveaway:' || v_giveaway.id::text, 0));
  if not exists (select 1 from public.giveaways g where g.id = v_giveaway.id and g.status = 'open') then
    return jsonb_build_object('ok', false, 'reason', 'closed');
  end if;
  if v_contact.id is not null then
    select ge.id into v_entry from public.giveaway_entries ge where ge.giveaway_id = v_giveaway.id and ge.contact_id = v_contact.id;
    if v_entry is not null then
      return jsonb_build_object('ok', true, 'already', true, 'contact_id', v_contact.id);
    end if;
  end if;
  -- Not a flood: at most 60 entries from the page in ten minutes for a giveaway, and 300 in an hour for a business (a script making
  -- customers is slowed to a pace the team can follow; real people wait a few minutes).
  if p_via = 'page' and (
       (select count(*) from public.giveaway_entries ge where ge.giveaway_id = v_giveaway.id and ge.via = 'page' and ge.created_at > now() - interval '10 minutes') >= 60
    or (select count(*) from public.giveaway_entries ge where ge.business_id = p_business_id and ge.via = 'page' and ge.created_at > now() - interval '1 hour') >= 300) then
    return jsonb_build_object('ok', false, 'reason', 'busy');
  end if;

  if v_contact.id is null then
    insert into public.contacts (business_id, full_name, phone_e164, marketing_opt_in, tags, acquisition_source)
    values (p_business_id, left(btrim(p_full_name), 160), p_phone_e164, v_offers, array['Giveaway'], 'giveaway')
    on conflict (business_id, phone_e164) do update
       set full_name = coalesce(nullif(btrim(public.contacts.full_name), ''), excluded.full_name)
    returning * into v_contact;
    select ge.id into v_entry from public.giveaway_entries ge where ge.giveaway_id = v_giveaway.id and ge.contact_id = v_contact.id;
    if v_entry is not null then
      return jsonb_build_object('ok', true, 'already', true, 'contact_id', v_contact.id);
    end if;
  end if;

  -- The box for offers, for someone the business knew already: ticked, they get offers from now on. From the open page (anyone can
  -- type a number there) never over a no they gave before: a "stop" (sent as a word, or in WhatsApp's settings), the team switching
  -- offers off, a no on another form. A customer signed in to the app is them, and may change their mind.
  update public.contacts c
     set marketing_opt_in = true,
         tags = case when 'Giveaway' = any (c.tags) or cardinality(c.tags) >= 50 then c.tags else array_append(c.tags, 'Giveaway') end
   where c.id = v_contact.id
     and v_offers and not c.marketing_opt_in
     and (p_via = 'app' or (c.marketing_stopped_at is null and c.marketing_opt_in_changed_at is null));
  if not found then
    update public.contacts c
       set tags = array_append(c.tags, 'Giveaway')
     where c.id = v_contact.id and not ('Giveaway' = any (c.tags)) and cardinality(c.tags) < 50;
  end if;
  -- What the entry keeps as their yes: the box ticked, and offers on for them now (not a box ticked over a no that stands).
  v_offers := v_offers and coalesce((select c.marketing_opt_in from public.contacts c where c.id = v_contact.id), false);

  insert into public.giveaway_entries (business_id, giveaway_id, contact_id, via, offers)
  values (p_business_id, v_giveaway.id, v_contact.id, p_via, v_offers);

  -- Through a friend's link: recorded when the person is new (no extra entry for anyone; the answer is not told).
  if p_ref_code is not null and btrim(p_ref_code) <> '' then
    perform public.record_invite(p_business_id, p_ref_code, v_contact.id, 'giveaway');
  end if;
  return jsonb_build_object('ok', true, 'already', false, 'contact_id', v_contact.id);
end;
$$;

-- ---------------------------------------------------------------------------
-- The draw, and telling the winners
-- ---------------------------------------------------------------------------

-- Draws the winners of a giveaway whose entries have closed (owner or manager): as many as it has prizes, at random among everyone
-- who entered. Returns how many were drawn (fewer when fewer entered). Raises: no_data_found (no such giveaway of theirs),
-- check_violation with the hint not_open or not_closed.
create or replace function public.draw_giveaway(p_giveaway_id uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_giveaway public.giveaways;
  v_drawn    integer;
begin
  select g.* into v_giveaway from public.giveaways g
   where g.id = p_giveaway_id and g.business_id = any (private.managed_business_ids())
     for update;
  if not found then
    raise exception 'No such giveaway' using errcode = 'no_data_found';
  end if;
  if v_giveaway.status <> 'open' then
    raise exception 'Only an open giveaway is drawn' using errcode = 'check_violation', hint = 'not_open';
  end if;
  if v_giveaway.ends_at > now() then
    raise exception 'Entries are still open' using errcode = 'check_violation', hint = 'not_closed';
  end if;
  -- (an entry being made now finishes first: the next statement sees it)
  perform pg_advisory_xact_lock(hashtextextended('giveaway:' || v_giveaway.id::text, 0));

  -- (as many as there are prizes, in a random order; then numbered 1, 2… in that order)
  with shuffled as (
    select ge.id from public.giveaway_entries ge where ge.giveaway_id = v_giveaway.id order by random() limit v_giveaway.winners
  ),
  picked as (
    select x.id, row_number() over () as rank from shuffled x
  )
  update public.giveaway_entries ge set winner_rank = p.rank from picked p where ge.id = p.id;
  get diagnostics v_drawn = row_count;

  update public.giveaways g set status = 'drawn', drawn_at = now() where g.id = v_giveaway.id;
  return v_drawn;
end;
$$;

-- A winner who did not answer is passed over (owner or manager): another is drawn in their place, at random among those who entered and
-- have not won nor been passed over. Returns the new winner's entry id, or null when nobody is left. Raises: no_data_found (no such
-- winner of theirs), check_violation with the hint told (they were told already: that prize is theirs).
create or replace function public.pass_giveaway_winner(p_entry_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_entry public.giveaway_entries;
  v_next  uuid;
begin
  select ge.* into v_entry from public.giveaway_entries ge
   where ge.id = p_entry_id and ge.business_id = any (private.managed_business_ids()) and ge.winner_rank is not null;
  if not found then
    raise exception 'No such winner' using errcode = 'no_data_found';
  end if;
  -- (one change at a time for a giveaway's winners)
  perform 1 from public.giveaways g where g.id = v_entry.giveaway_id for update;
  select ge.* into v_entry from public.giveaway_entries ge where ge.id = p_entry_id and ge.winner_rank is not null;
  if not found then
    raise exception 'No such winner' using errcode = 'no_data_found';
  end if;
  if v_entry.told_at is not null then
    raise exception 'They were told they won' using errcode = 'check_violation', hint = 'told';
  end if;

  update public.giveaway_entries ge set winner_rank = null, passed_at = now() where ge.id = v_entry.id;
  select ge.id into v_next
    from public.giveaway_entries ge
   where ge.giveaway_id = v_entry.giveaway_id and ge.winner_rank is null and ge.passed_at is null
   order by random()
   limit 1;
  if v_next is not null then
    update public.giveaway_entries ge set winner_rank = v_entry.winner_rank where ge.id = v_next;
  end if;
  return v_next;
end;
$$;

-- The team told a winner (or takes it back). Anyone of the team. Returns true. Raises no_data_found (no such winner of theirs).
create or replace function public.set_giveaway_winner_told(p_entry_id uuid, p_told boolean)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.giveaway_entries ge
     set told_at = case when coalesce(p_told, false) then coalesce(ge.told_at, now()) end
   where ge.id = p_entry_id and ge.business_id = any (private.business_ids()) and ge.winner_rank is not null;
  if not found then
    raise exception 'No such winner' using errcode = 'no_data_found';
  end if;
  return true;
end;
$$;

-- How many entered each giveaway, and how many of them asked for offers (as the signed-in member: their business's only).
create or replace function public.giveaway_counts(p_giveaway_ids uuid[])
returns table (giveaway_id uuid, entries bigint, offers bigint)
language sql
stable
set search_path = ''
as $$
  select ge.giveaway_id, count(*), count(*) filter (where ge.offers)
    from public.giveaway_entries ge
   where ge.giveaway_id = any (p_giveaway_ids)
   group by ge.giveaway_id;
$$;

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------

revoke all on function private.giveaway_guard(), private.giveaway_insert_guard() from public;

revoke all on function
  public.public_giveaway(uuid, text, uuid),
  public.giveaway_enter(uuid, uuid, text, text, uuid, text, boolean, text),
  public.draw_giveaway(uuid),
  public.pass_giveaway_winner(uuid),
  public.set_giveaway_winner_told(uuid, boolean),
  public.giveaway_counts(uuid[])
from public, anon, authenticated;
grant execute on function public.public_giveaway(uuid, text, uuid), public.giveaway_enter(uuid, uuid, text, text, uuid, text, boolean, text) to service_role;
grant execute on function
  public.draw_giveaway(uuid), public.pass_giveaway_winner(uuid), public.set_giveaway_winner_told(uuid, boolean), public.giveaway_counts(uuid[])
to authenticated, service_role;
