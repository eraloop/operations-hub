-- =============================================================================
-- Step 10c: the wanted list (laptop reseller).
--
-- A customer asks to be told when what they want arrives: a model (a product
-- sold by unit), words its name or a unit's details must have ("16 GB",
-- "i7"), a top price, a lowest grade. When a unit for sale matches, a job
-- (every 5 minutes) sends them one WhatsApp message about it, with "Hold it" /
-- "Not this one" / "Stop looking": the app's free-form buttons within the
-- 24-hour window, otherwise the marketing template hub_wanted_found (Meta's
-- rule: "We found a {{car}} that meets your saved search" is marketing even
-- if requested). Asking is their agreement to these messages; they end when
-- they stop looking, hold or buy a unit they were told about, say an opt-out
-- keyword, stop marketing messages in WhatsApp, after 60 days, or when the
-- customer left three messages in a row unanswered (without writing or
-- asking again since). At most one message a day per customer, unless they
-- answered it; never the same unit twice to a customer. A message that cannot
-- go out yet (the template waits for Meta, a rate limit) is tried again later.
-- =============================================================================


-- =============================================================================
-- 1. The switch
-- =============================================================================

alter table public.business_settings
  add column wanted_enabled boolean not null default false;

comment on column public.business_settings.wanted_enabled is
  'The wanted list: customers ask to be told when what they want arrives (units of products sold by unit), and a matching unit is announced to them on WhatsApp. The owner''s switch, off by default.';

grant update (wanted_enabled) on table public.business_settings to authenticated;


-- =============================================================================
-- 2. Matching words
-- =============================================================================

-- Lower case, no accents or punctuation, a number and its unit as one word:
-- "16 GB", "16GB" and "16 Go" are all "16gb", "144 Hz" is "144hz", "65 W"
-- "65w"; "8 GB" never matches "128 GB". The French "1 To" (terabytes) is
-- "1tb", the English "8 to 16 GB" stays "8 to 16gb" (only a capital T, or
-- "to" written against the number, is a unit). Folding a folded text changes
-- nothing.
create or replace function private.wanted_fold(p_text text)
returns text
language sql
immutable
parallel safe
set search_path = ''
as $$
  select regexp_replace(regexp_replace(regexp_replace(regexp_replace(
           lower(regexp_replace(
             -- As private.fold_keyword, keeping the case for a moment.
             btrim(regexp_replace(regexp_replace(normalize(coalesce(p_text, ''), NFKD), '[̀-ͯ]', '', 'g'), '[^[:alnum:]]+', ' ', 'g')),
             '([0-9]) T[oO]\M', '\1TB', 'g')),
           '([0-9]) (gb|go|tb|mb|mo|ghz|mhz|hz|wh|w)\M', '\1\2', 'g'),
           '([0-9])go\M', '\1gb', 'g'),
           '([0-9])to\M', '\1tb', 'g'),
           '([0-9])mo\M', '\1mb', 'g');
$$;

-- Words as stored: lower-case letters and digits with single spaces, 1 to 40 characters (that they are
-- folded is checked when they are written: wanted_requests_terms_folded, so a better fold later never
-- blocks the rows written before it).
create or replace function private.wanted_terms_valid(p_terms text[])
returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce(bool_and(t is not null and char_length(t) between 1 and 40 and t = lower(t)
                           and t ~ '^[[:alnum:]]+( [[:alnum:]]+)*$'), true)
    from unnest(p_terms) t;
$$;

-- new, then a (like new), b, c: the lower, the better.
create or replace function private.grade_rank(p_grade text)
returns integer
language sql
immutable
set search_path = ''
as $$
  select case p_grade when 'new' then 0 when 'a' then 1 when 'b' then 2 when 'c' then 3 end;
$$;


-- =============================================================================
-- 3. What customers look for, and what they were told
-- =============================================================================

create table public.wanted_requests (
  id               uuid primary key default gen_random_uuid(),
  business_id      uuid not null default private.current_business_id() references public.businesses (id) on delete cascade,
  contact_id       uuid not null,
  -- A model (a product sold by unit); null: any whose name or details have the words.
  catalog_item_id  uuid,
  -- Words the product's name, its category or a unit's details must have, each at a word's start (folded).
  terms            text[] not null default '{}',
  max_price        integer,
  -- The lowest grade they take (new, a, b, c); null: any.
  min_grade        text,
  --   open; found (they held a unit they were told about); stopped (they, an
  --   opt-out keyword or a stop of marketing messages); expired (60 days, or
  --   three messages in a row unanswered); ended (the team).
  status           text not null default 'open',
  source           text not null,
  -- For the team only (never sent to the AI or to Meta).
  note             text,
  expires_on       date not null,
  -- When the customer asked for it (or asked again): messages unanswered before then no longer count.
  asked_at         timestamptz not null default now(),
  alerts           integer not null default 0,
  last_alert_at    timestamptz,
  -- When a message about it was last made (searches take turns, business by business).
  tried_at         timestamptz,
  -- A message that could not go out yet: not before then, and why (cleared once one goes out).
  next_try_at      timestamptz,
  waiting          text,
  ended_at         timestamptz,
  created_by       uuid references auth.users (id) on delete set null,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),

  constraint wanted_requests_business_id_id_key unique (business_id, id),
  constraint wanted_requests_contact_fkey foreign key (business_id, contact_id)
    references public.contacts (business_id, id) on delete cascade,
  constraint wanted_requests_item_fkey foreign key (business_id, catalog_item_id)
    references public.catalog_items (business_id, id) on delete cascade,
  constraint wanted_requests_what check (catalog_item_id is not null or cardinality(terms) > 0),
  constraint wanted_requests_terms_valid check (cardinality(terms) <= 4 and private.wanted_terms_valid(terms)),
  constraint wanted_requests_price_valid check (max_price is null or max_price between 1 and 100000000),
  constraint wanted_requests_grade_valid check (min_grade is null or min_grade in ('new', 'a', 'b', 'c')),
  constraint wanted_requests_status_valid check (status in ('open', 'found', 'stopped', 'expired', 'ended')),
  constraint wanted_requests_ended_valid check ((status = 'open') = (ended_at is null)),
  constraint wanted_requests_source_valid check (source in ('assistant', 'staff')),
  constraint wanted_requests_note_valid check (note is null or (btrim(note) <> '' and char_length(note) <= 300)),
  constraint wanted_requests_alerts_valid check (alerts >= 0),
  constraint wanted_requests_waiting_valid check (waiting is null or char_length(waiting) <= 300)
);

-- The same search twice is one (its price and grade as last said).
create unique index wanted_requests_same_key on public.wanted_requests
  (contact_id, coalesce(catalog_item_id, '00000000-0000-0000-0000-000000000000'::uuid), terms) where status = 'open';
create index wanted_requests_open_idx on public.wanted_requests (business_id, created_at) where status = 'open';
create index wanted_requests_contact_idx on public.wanted_requests (contact_id, created_at desc);
create index wanted_requests_item_idx on public.wanted_requests (catalog_item_id) where catalog_item_id is not null;

comment on table public.wanted_requests is
  'What customers asked to be told about when it arrives (the wanted list). Written through add_wanted / end_wanted and the alerts job.';

create trigger set_updated_at before update on public.wanted_requests for each row execute function private.set_updated_at();
create trigger keep_business before update of business_id on public.wanted_requests
  for each row when (new.business_id is distinct from old.business_id) execute function private.keep_business();

-- Words are folded when they are written (only then: rows written before a better fold stay valid).
create or replace function private.wanted_terms_folded()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and new.terms is not distinct from old.terms then
    return new;
  end if;
  if exists (select 1 from unnest(new.terms) t where t is distinct from private.wanted_fold(t)) then
    raise exception 'Words are stored folded' using errcode = 'check_violation', hint = 'terms_not_folded';
  end if;
  return new;
end;
$$;

create trigger wanted_requests_terms_folded before insert or update of terms on public.wanted_requests
  for each row execute function private.wanted_terms_folded();

alter table public.wanted_requests enable row level security;
create policy "Members see their wanted list"
  on public.wanted_requests for select to authenticated
  using (business_id = any ((select private.business_ids())::uuid[]));

revoke all on table public.wanted_requests from public, anon, authenticated;
grant select on table public.wanted_requests to authenticated;
grant all on table public.wanted_requests to service_role;

create table public.wanted_alerts (
  id           uuid primary key default gen_random_uuid(),
  business_id  uuid not null references public.businesses (id) on delete cascade,
  wanted_id    uuid not null,
  contact_id   uuid not null,
  -- Null once the team deleted the unit (the message stays in the search's history).
  unit_id      uuid,
  --   sending (the job has it); sent; failed (not sent: why in error).
  status       text not null default 'sending',
  --   buttons (within the 24-hour window); template.
  via          text,
  error        text,
  --   held; passed (not this one); missed (they wanted it, it was gone); stopped.
  answer       text,
  -- When they found it gone (kept if they tap again later): that unit may be announced to them again.
  missed_at    timestamptz,
  lease_until  timestamptz,
  sent_at      timestamptz,
  answered_at  timestamptz,
  created_at   timestamptz not null default now(),

  constraint wanted_alerts_business_id_id_key unique (business_id, id),
  constraint wanted_alerts_wanted_fkey foreign key (business_id, wanted_id)
    references public.wanted_requests (business_id, id) on delete cascade,
  constraint wanted_alerts_contact_fkey foreign key (business_id, contact_id)
    references public.contacts (business_id, id) on delete cascade,
  constraint wanted_alerts_unit_fkey foreign key (business_id, unit_id)
    references public.product_units (business_id, id) on delete set null (unit_id),
  constraint wanted_alerts_status_valid check (status in ('sending', 'sent', 'failed')),
  constraint wanted_alerts_via_valid check (via is null or via in ('buttons', 'template')),
  constraint wanted_alerts_answer_valid check (answer is null or answer in ('held', 'passed', 'missed', 'stopped')),
  constraint wanted_alerts_sending_valid check (status <> 'sending' or lease_until is not null),
  constraint wanted_alerts_error_valid check (error is null or char_length(error) <= 300)
);

-- A unit is announced once per search, and once to a customer while on its way or sent (one they wanted
-- while it was gone or held may come again: missed_at, which a later tap never clears).
create unique index wanted_alerts_once_key on public.wanted_alerts (wanted_id, unit_id) where missed_at is null;
create unique index wanted_alerts_contact_unit_key on public.wanted_alerts (contact_id, unit_id)
  where missed_at is null and status <> 'failed';
-- One message on its way per customer at a time.
create unique index wanted_alerts_one_sending_key on public.wanted_alerts (contact_id) where status = 'sending';
create index wanted_alerts_wanted_idx on public.wanted_alerts (wanted_id, sent_at desc);
create index wanted_alerts_contact_idx on public.wanted_alerts (contact_id, sent_at desc);
create index wanted_alerts_unit_idx on public.wanted_alerts (unit_id);

comment on table public.wanted_alerts is
  'Messages about a unit that matches a customer''s search, and their answer. Written by the alerts job and the WhatsApp buttons.';

alter table public.wanted_alerts enable row level security;
create policy "Members see their wanted alerts"
  on public.wanted_alerts for select to authenticated
  using (business_id = any ((select private.business_ids())::uuid[]));

revoke all on table public.wanted_alerts from public, anon, authenticated;
grant select on table public.wanted_alerts to authenticated;
grant all on table public.wanted_alerts to service_role;


-- Open screens see a search added by the assistant, answered or ended (row-level security applies to what
-- each member hears).
do $$
declare
  v_table text;
begin
  foreach v_table in array array['wanted_requests', 'wanted_alerts'] loop
    if exists (select 1 from pg_publication where pubname = 'supabase_realtime' and not puballtables)
       and not exists (
         select 1 from pg_publication_tables
          where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = v_table
       ) then
      execute format('alter publication supabase_realtime add table public.%I', v_table);
    end if;
  end loop;
end;
$$;


-- =============================================================================
-- 4. Matching units
-- =============================================================================

-- The units for sale that fit each of these open searches (unordered: callers pick the cheapest): of an
-- active product sold by unit in a visible category (that model, if one is named), at that grade or better,
-- at that price or less (the unit's own price, or the product's when it is exact: a "from" price or one the
-- team quotes never fits a top price), every word at a word's start in the category, the product's name or
-- the unit's details. Never one held for anyone, nor one on the bill of a visit opened in the last day and
-- still open, nor any of a product whose units for sale are all spoken for by holds (as reserve_unit
-- counts them). Each unit is read and folded once, whatever the searches.
create or replace function private.wanted_fits(p_wanted_ids uuid[])
returns table (wanted_id uuid, unit_id uuid, price integer, received_on date)
language sql
stable
set search_path = ''
as $$
  with w as materialized (
    select w.id, w.business_id, w.catalog_item_id, w.terms, w.max_price, w.min_grade
      from public.wanted_requests w
     where w.id = any (p_wanted_ids) and w.status = 'open'
  ),
  p as materialized (
    select p.id, p.category_id, p.name, p.price_amount, p.price_display
      from public.catalog_items p
     where p.business_id in (select distinct w.business_id from w)
       and p.is_active and p.archived_at is null and p.tracked_by_unit
       and private.units_for_sale(p.id) - private.product_held(p.id, null) > 0
  ),
  u as materialized (
    select u.id, u.business_id, u.catalog_item_id, u.grade, u.received_on,
           coalesce(u.price_amount, case when p.price_display <> 'hidden' then p.price_amount end) as price,
           coalesce(u.price_amount, case when p.price_display = 'fixed' then p.price_amount end) as exact_price,
           ' ' || private.wanted_fold(concat_ws(' ', c.name, p.name, u.specs)) as words
      from public.product_units u
      join p on p.id = u.catalog_item_id
      left join public.catalog_categories c on c.id = p.category_id
      left join public.business_settings s on s.business_id = u.business_id
     where u.business_id in (select distinct w.business_id from w)
       and u.status = 'available'
       and coalesce(c.is_active, true)
       and not exists (
         select 1 from public.product_reservations r
          where r.product_unit_id = u.id and r.status = 'reserved'
            and r.reserved_until >= (now() at time zone coalesce(s.timezone, 'UTC'))::date
       )
       and not exists (
         select 1 from public.visit_items vi
           join public.visits v on v.id = vi.visit_id
          where vi.product_unit_id = u.id and v.status in ('checked_in', 'in_progress')
            and v.checked_in_at > now() - interval '1 day'
       )
  )
  select w.id, u.id, u.price, u.received_on
    from w
    join u on u.business_id = w.business_id
   where (w.catalog_item_id is null or u.catalog_item_id = w.catalog_item_id)
     and (w.min_grade is null or private.grade_rank(u.grade) <= private.grade_rank(w.min_grade))
     and (w.max_price is null or coalesce(u.exact_price <= w.max_price, false))
     and not exists (select 1 from unnest(w.terms) t where position(' ' || t in u.words) = 0);
$$;

-- Of a customer's last three messages about their searches, those left unanswered since they last wrote
-- to the business or asked for a search (3: three in a row; they are not told more until they answer).
create or replace function private.wanted_streak(p_contact_id uuid)
returns integer
language sql
stable
set search_path = ''
as $$
  select count(*)::integer
    from (select a.answer, a.sent_at from public.wanted_alerts a
           where a.contact_id = p_contact_id and a.status = 'sent'
           order by a.sent_at desc limit 3) last_three
   where last_three.answer is null
     and last_three.sent_at > coalesce(greatest(
           (select ct.last_customer_message_at from public.contacts ct where ct.id = p_contact_id),
           (select max(w.asked_at) from public.wanted_requests w where w.contact_id = p_contact_id)
         ), '-infinity');
$$;


-- =============================================================================
-- 5. Adding and ending a search
-- =============================================================================

-- A search for a customer: by the assistant (the server, after they said yes) or the team. The same search
-- again goes on (its price and grade as now said, 60 days from today). On WhatsApp 3 open searches at most.
create or replace function public.add_wanted(
  p_contact_id       uuid,
  p_catalog_item_id  uuid default null,
  p_terms            text[] default '{}',
  p_max_price        integer default null,
  p_min_grade        text default null,
  p_source           text default 'staff',
  p_note             text default null
)
returns public.wanted_requests
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_business  uuid;
  v_settings  public.business_settings;
  v_terms     text[];
  v_today     date;
  v_row       public.wanted_requests;
begin
  select ct.business_id into v_business from public.contacts ct where ct.id = p_contact_id;
  if not found then
    raise exception 'Customer not found' using errcode = 'no_data_found';
  end if;
  if private.is_service_role() then
    if p_source is null or p_source not in ('assistant', 'staff') then
      raise exception 'Unknown source' using errcode = 'invalid_parameter_value';
    end if;
  elsif not (v_business = any (private.business_ids())) then
    raise exception 'Customer not found' using errcode = 'no_data_found';
  elsif p_source is distinct from 'staff' then
    raise exception 'Members add as the team' using errcode = 'insufficient_privilege';
  end if;

  -- The team adds only what a customer asked for, never for one who opted out of marketing messages (an
  -- opt-out keyword, the team, or a stop in WhatsApp): only they can ask again, on WhatsApp.
  if p_source = 'staff' and exists (
    select 1 from public.contacts ct
     where ct.id = p_contact_id
       and (ct.marketing_stopped_at is not null or (not ct.marketing_opt_in and ct.marketing_opt_in_changed_at is not null))
  ) then
    raise exception 'They opted out of marketing messages' using errcode = 'check_violation', hint = 'opted_out';
  end if;

  select s.* into v_settings from public.business_settings s where s.business_id = v_business;
  if not coalesce(v_settings.wanted_enabled, false) then
    raise exception 'The wanted list is off' using errcode = 'check_violation', hint = 'wanted_off';
  end if;
  if p_min_grade is not null and p_min_grade not in ('new', 'a', 'b', 'c') then
    raise exception 'Unknown grade' using errcode = 'invalid_parameter_value';
  end if;
  if p_max_price is not null and p_max_price not between 1 and 100000000 then
    raise exception 'Price out of range' using errcode = 'invalid_parameter_value';
  end if;
  if p_note is not null and char_length(btrim(p_note)) > 300 then
    raise exception 'Note too long' using errcode = 'invalid_parameter_value';
  end if;

  -- The words as they are matched: folded, each once (folded again once cut: a cut may end in "1 to").
  select coalesce(array_agg(f.t order by f.t), '{}') into v_terms
    from (select distinct private.wanted_fold(left(private.wanted_fold(x), 40)) as t from unnest(coalesce(p_terms, '{}')) x) f
   where f.t <> '';
  if cardinality(v_terms) > 4 then
    raise exception 'At most 4 words' using errcode = 'check_violation', hint = 'too_many_terms';
  end if;
  if p_catalog_item_id is null and cardinality(v_terms) = 0 then
    raise exception 'Say what they want: a model or words' using errcode = 'check_violation', hint = 'nothing_wanted';
  end if;
  if p_catalog_item_id is not null and not exists (
    select 1 from public.catalog_items ci
     where ci.id = p_catalog_item_id and ci.business_id = v_business
       and ci.tracked_by_unit and ci.is_active and ci.archived_at is null
  ) then
    raise exception 'Product not found' using errcode = 'no_data_found';
  end if;

  -- One customer's searches one at a time (the limit on WhatsApp).
  perform pg_advisory_xact_lock(hashtextextended('wanted:' || p_contact_id::text, 0));
  v_today := (now() at time zone coalesce(v_settings.timezone, 'UTC'))::date;

  -- Asked again: as now said, 60 days from today; earlier messages left unanswered no longer count.
  update public.wanted_requests w
     set max_price   = p_max_price,
         min_grade   = p_min_grade,
         expires_on  = v_today + 60,
         asked_at    = now(),
         next_try_at = null,
         waiting     = null,
         note       = coalesce(nullif(btrim(p_note), ''), w.note)
   where w.contact_id = p_contact_id and w.status = 'open'
     and w.catalog_item_id is not distinct from p_catalog_item_id and w.terms = v_terms
  returning w.* into v_row;
  if found then
    return v_row;
  end if;

  if p_source = 'assistant'
     and (select count(*) from public.wanted_requests w where w.contact_id = p_contact_id and w.status = 'open') >= 3 then
    raise exception 'Three searches already' using errcode = 'check_violation', hint = 'too_many_wanted';
  end if;

  insert into public.wanted_requests (business_id, contact_id, catalog_item_id, terms, max_price, min_grade, source, note, expires_on, created_by)
  values (v_business, p_contact_id, p_catalog_item_id, v_terms, p_max_price, p_min_grade, p_source,
          nullif(btrim(p_note), ''), v_today + 60, auth.uid())
  returning * into v_row;
  return v_row;
end;
$$;

-- A search ends: the team (ended), or for the customer through the server (stopped). Already over: as it is.
create or replace function public.end_wanted(p_wanted_id uuid, p_status text default 'ended')
returns public.wanted_requests
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.wanted_requests;
begin
  if p_status is null or p_status not in ('ended', 'stopped') or (p_status = 'stopped' and not private.is_service_role()) then
    raise exception 'Unknown ending' using errcode = 'invalid_parameter_value';
  end if;
  select w.* into v_row from public.wanted_requests w where w.id = p_wanted_id for update;
  if not found or (not private.is_service_role() and not (v_row.business_id = any (private.business_ids()))) then
    raise exception 'Search not found' using errcode = 'no_data_found';
  end if;
  if v_row.status <> 'open' then
    return v_row;
  end if;
  update public.wanted_requests w
     set status = p_status, ended_at = now()
   where w.id = v_row.id
  returning w.* into v_row;
  return v_row;
end;
$$;

-- For the team: how many units for sale fit each of these open searches of theirs now (all of them: null).
-- Searches nothing fits are left out.
create or replace function public.wanted_match_counts(p_ids uuid[] default null)
returns table (wanted_id uuid, matches integer)
language sql
stable
security definer
set search_path = ''
as $$
  select f.wanted_id, count(*)::integer
    from private.wanted_fits(array(
           select w.id from public.wanted_requests w
            where w.status = 'open'
              and w.business_id = any (private.business_ids())
              and (p_ids is null or w.id = any (p_ids))
         )) f
   group by f.wanted_id;
$$;

-- For the team: the latest message about each of these searches (row-level security applies).
create or replace function public.wanted_latest_alerts(p_ids uuid[])
returns setof public.wanted_alerts
language sql
stable
set search_path = ''
as $$
  select distinct on (a.wanted_id) a.*
    from public.wanted_alerts a
   where a.wanted_id = any (p_ids)
   order by a.wanted_id, a.created_at desc, a.id desc;
$$;


-- =============================================================================
-- 6. The alerts job
-- =============================================================================

-- A message to a customer could not go out yet: that search waits p_minutes, with why; their other open
-- searches too (the reason is about them, their number or the business), unless already waiting longer.
-- Callers hold the customer's searches.
create or replace function private.wanted_wait(p_contact_id uuid, p_wanted_id uuid, p_minutes integer, p_why text)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.wanted_requests w
     set next_try_at = now() + make_interval(mins => least(greatest(coalesce(p_minutes, 0), 0), 10080)),
         waiting     = left(nullif(btrim(p_why), ''), 300)
   where w.contact_id = p_contact_id
     and (w.id = p_wanted_id
          or (w.status = 'open' and coalesce(p_minutes, 0) > 0
              and (w.next_try_at is null or w.next_try_at < now() + make_interval(mins => least(greatest(p_minutes, 0), 10080)))));
$$;

-- The business's WhatsApp has trouble (a token Meta rejects, a rate limit, Meta down): all its open searches
-- wait p_minutes (unless waiting longer already), so the next runs do not try one customer after another.
-- Searches someone is changing right now are left as they are.
create or replace function public.wanted_business_wait(p_business_id uuid, p_minutes integer, p_why text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not private.is_service_role() then
    raise exception 'Only the server records alerts' using errcode = 'insufficient_privilege';
  end if;
  update public.wanted_requests w
     set next_try_at = now() + make_interval(mins => least(greatest(coalesce(p_minutes, 0), 0), 10080)),
         waiting     = left(nullif(btrim(p_why), ''), 300)
   where w.id in (
     select w2.id from public.wanted_requests w2
      where w2.business_id = p_business_id and w2.status = 'open'
        and (w2.next_try_at is null or w2.next_try_at < now() + make_interval(mins => least(greatest(coalesce(p_minutes, 0), 0), 10080)))
      order by w2.id
        for update skip locked
   );
end;
$$;

-- What to announce now, at most p_limit (one run claims at a time; another gets nothing). Searches past their
-- day, or of a customer who left three messages in a row unanswered (the last 3 days ago), end first.
-- Messages of a run that stopped (their lease over) are settled from the outbox: one that went out is noted
-- as sent (whatever became of the search since: the customer's buttons stay valid); one that did not is
-- forgotten (made again below if still right). Then, for open searches of active businesses with the list
-- on, not to be tried later, of customers without three unanswered in a row, with no message on its way and
-- none from the last 20 hours left unanswered: the best unit that fits, never announced for that search nor
-- to that customer (one they found gone may come again, not within the hour). One new message per customer
-- per run; searches take turns, business by business, the least recently tried first.
create or replace function public.claim_wanted_alerts(p_limit integer default 20)
returns table (alert_id uuid, business_id uuid, wanted_id uuid, contact_id uuid, unit_id uuid)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_left   integer := greatest(coalesce(p_limit, 20), 0);
  v_stale  record;
  v_row    public.wanted_alerts;
  v_msg    record;
  v_pick   record;
  v_alert  uuid;
begin
  if not private.is_service_role() then
    raise exception 'Only the server claims alerts' using errcode = 'insufficient_privilege';
  end if;
  if not pg_try_advisory_xact_lock(hashtextextended('wanted:claim', 0)) then
    return;
  end if;

  -- Searches before their messages, everywhere (outcomes, answers and holds take them in that order too);
  -- one someone is changing right now is left for the next run.
  update public.wanted_requests w
     set status = 'expired', ended_at = now()
   where w.id in (
     select w2.id
       from public.wanted_requests w2
       join public.business_settings s on s.business_id = w2.business_id
      where w2.status = 'open'
        and (w2.expires_on < (now() at time zone s.timezone)::date
             or (private.wanted_streak(w2.contact_id) >= 3
                 and (select max(a.sent_at) from public.wanted_alerts a
                       where a.contact_id = w2.contact_id and a.status = 'sent') < now() - interval '3 days'))
        for update of w2 skip locked
   );

  for v_stale in
    select a.id, a.wanted_id from public.wanted_alerts a
     where a.status = 'sending' and a.lease_until < now()
     order by a.lease_until, a.id
     limit 200
  loop
    perform 1 from public.wanted_requests w where w.id = v_stale.wanted_id for update skip locked;
    continue when not found;
    select a.* into v_row from public.wanted_alerts a
     where a.id = v_stale.id and a.status = 'sending' and a.lease_until < now()
       for update skip locked;
    continue when not found;
    -- The keys lib/server/wanted.ts gives the message (and its one second try); a pending one counts as out.
    select m.type, m.created_at into v_msg
      from public.messages m
     where m.business_id = v_row.business_id
       and m.dedupe_key in ('wanted:alert:' || v_row.id::text, 'wanted:alert:' || v_row.id::text || ':again')
       and m.status <> 'failed'
     order by m.created_at
     limit 1;
    if found then
      update public.wanted_alerts a
         set status = 'sent', via = case when v_msg.type = 'template' then 'template' else 'buttons' end,
             sent_at = v_msg.created_at, lease_until = null, error = null
       where a.id = v_row.id;
      update public.wanted_requests w
         set alerts = w.alerts + 1, last_alert_at = greatest(w.last_alert_at, v_msg.created_at), next_try_at = null, waiting = null
       where w.id = v_row.wanted_id;
    else
      delete from public.wanted_alerts a where a.id = v_row.id;
    end if;
  end loop;

  for v_pick in
    with eligible as (
      select w.id
        from public.wanted_requests w
        join public.business_settings s on s.business_id = w.business_id
        join public.businesses b on b.id = w.business_id
       where w.status = 'open' and s.wanted_enabled and b.status = 'active'
         -- WhatsApp connected (while it is not, nothing is tried: no unit is used up).
         and s.whatsapp_phone_number_id is not null and s.whatsapp_token_vault_id is not null
         and (w.next_try_at is null or w.next_try_at <= now())
         and not exists (
           select 1 from public.wanted_alerts a
            where a.contact_id = w.contact_id
              and (a.status = 'sending' or (a.status = 'sent' and a.answer is null and a.sent_at > now() - interval '20 hours'))
         )
         and private.wanted_streak(w.contact_id) < 3
    ),
    best as (
      select distinct on (f.wanted_id) f.wanted_id, f.unit_id
        from private.wanted_fits(array(select e.id from eligible e)) f
        join public.wanted_requests w on w.id = f.wanted_id
       where not exists (
               -- Told about it already: for this search (even if it did not go out), or on another one; unless
               -- they found it gone (more than an hour ago) and did not answer otherwise since.
               select 1 from public.wanted_alerts a
                where a.contact_id = w.contact_id and a.unit_id = f.unit_id
                  and (a.wanted_id = f.wanted_id or a.status <> 'failed')
                  and (a.missed_at is null or a.missed_at > now() - interval '1 hour' or a.answer is distinct from 'missed')
             )
       order by f.wanted_id, f.price nulls last, f.received_on, f.unit_id
    )
    select b.wanted_id, b.unit_id, w.business_id, w.contact_id
      from best b
      join public.wanted_requests w on w.id = b.wanted_id
     order by row_number() over (partition by w.business_id order by w.tried_at nulls first, w.id),
              w.tried_at nulls first, w.id
  loop
    exit when v_left <= 0;
    -- Not a search someone is changing right now; one message per customer per run.
    perform 1 from public.wanted_requests w where w.id = v_pick.wanted_id and w.status = 'open' for update skip locked;
    continue when not found;
    continue when exists (select 1 from public.wanted_alerts a where a.contact_id = v_pick.contact_id and a.status = 'sending');
    -- The unit and the customer as the new row's keys will hold them, never waiting (a checkout or a hold
    -- locks the unit, then finds the buyer's search: waiting here could deadlock); gone meanwhile: skipped.
    perform 1 from public.product_units u where u.id = v_pick.unit_id for key share skip locked;
    continue when not found;
    perform 1 from public.contacts ct where ct.id = v_pick.contact_id for key share skip locked;
    continue when not found;
    begin
      insert into public.wanted_alerts (business_id, wanted_id, contact_id, unit_id, lease_until)
      values (v_pick.business_id, v_pick.wanted_id, v_pick.contact_id, v_pick.unit_id, now() + interval '5 minutes')
      returning id into v_alert;
    exception when unique_violation or foreign_key_violation then
      continue;
    end;
    update public.wanted_requests w set tried_at = now() where w.id = v_pick.wanted_id;
    v_left := v_left - 1;
    alert_id := v_alert;
    business_id := v_pick.business_id;
    wanted_id := v_pick.wanted_id;
    contact_id := v_pick.contact_id;
    unit_id := v_pick.unit_id;
    return next;
  end loop;
end;
$$;

-- Right before the job sends a message: still to be sent (on its way, the search open, the list on, the
-- business active, the unit for sale and held for no one)? Not: the job drops it.
create or replace function public.wanted_alert_ready(p_alert_id uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not private.is_service_role() then
    raise exception 'Only the server sends alerts' using errcode = 'insufficient_privilege';
  end if;
  return exists (
    select 1
      from public.wanted_alerts a
      join public.wanted_requests w on w.id = a.wanted_id
      join public.business_settings s on s.business_id = a.business_id
      join public.businesses b on b.id = a.business_id
      join public.product_units u on u.id = a.unit_id
     where a.id = p_alert_id and a.status = 'sending' and a.lease_until > now()
       and w.status = 'open' and s.wanted_enabled and b.status = 'active'
       and u.status = 'available'
       and not exists (
         select 1 from public.product_reservations r
          where r.product_unit_id = u.id and r.status = 'reserved'
            and r.reserved_until >= (now() at time zone s.timezone)::date
       )
  );
end;
$$;

-- The job's outcome: sent (by buttons or the template); failed for good (that unit is not announced to them
-- for this search again: gone, refused by WhatsApp), the search waiting p_retry_minutes when given (a refusal
-- about the customer); to try again (the template waits for Meta, a rate limit, a run out of time): the
-- message is forgotten and the search waits p_retry_minutes, with why; dropped (no longer to be sent: the
-- search ended, the unit was held meanwhile): forgotten.
create or replace function public.wanted_alert_outcome(
  p_alert_id       uuid,
  p_outcome        text,
  p_via            text default null,
  p_error          text default null,
  p_retry_minutes  integer default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_wanted  uuid;
  v_contact uuid;
  v_alert   public.wanted_alerts;
begin
  if not private.is_service_role() then
    raise exception 'Only the server records alerts' using errcode = 'insufficient_privilege';
  end if;
  if p_outcome is null or p_outcome not in ('sent', 'failed', 'retry', 'dropped') then
    raise exception 'Unknown outcome' using errcode = 'invalid_parameter_value';
  end if;
  if p_outcome = 'sent' and (p_via is null or p_via not in ('buttons', 'template')) then
    raise exception 'Sent how?' using errcode = 'invalid_parameter_value';
  end if;

  -- The customer's searches first (in order), then the message (as the claim).
  select a.wanted_id, a.contact_id into v_wanted, v_contact from public.wanted_alerts a where a.id = p_alert_id;
  if not found then
    return;
  end if;
  perform 1 from public.wanted_requests w
   where w.contact_id = v_contact and (w.id = v_wanted or w.status = 'open')
   order by w.id
     for update;

  if p_outcome in ('retry', 'dropped') then
    delete from public.wanted_alerts a where a.id = p_alert_id and a.status = 'sending' returning a.* into v_alert;
    if found and p_outcome = 'retry' then
      perform private.wanted_wait(v_alert.contact_id, v_alert.wanted_id, p_retry_minutes, p_error);
    end if;
    return;
  end if;

  update public.wanted_alerts a
     set status      = p_outcome,
         via         = case when p_outcome = 'sent' then p_via end,
         error       = case when p_outcome = 'sent' then null else left(coalesce(nullif(btrim(p_error), ''), 'Not sent'), 300) end,
         sent_at     = case when p_outcome = 'sent' then now() end,
         lease_until = null
   where a.id = p_alert_id and a.status = 'sending'
  returning a.* into v_alert;
  if not found then
    return;
  end if;
  if p_outcome = 'sent' then
    update public.wanted_requests w
       set alerts = w.alerts + 1, last_alert_at = now(), next_try_at = null, waiting = null
     where w.id = v_alert.wanted_id;
  elsif p_retry_minutes is not null then
    perform private.wanted_wait(v_alert.contact_id, v_alert.wanted_id, p_retry_minutes, p_error);
  else
    -- Not this unit (gone): the next one may go at once; an earlier reason to wait no longer holds.
    update public.wanted_requests w
       set next_try_at = null, waiting = null
     where w.id = v_alert.wanted_id and w.waiting is not null;
  end if;
end;
$$;

-- WhatsApp reports later that a message about a unit was not delivered (its status webhook: Meta's limit
-- of marketing messages to one person, an unreachable number): the alert is failed (it no longer counts
-- as unanswered) and the search waits a day.
create or replace function private.wanted_message_failed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_alert public.wanted_alerts;
begin
  select a.* into v_alert
    from public.wanted_alerts a
   where a.business_id = new.business_id
     and a.id::text = substring(new.dedupe_key from '^wanted:alert:([0-9a-f-]{36})(:again)?$')
     and a.status = 'sent';
  if not found then
    return null;
  end if;
  -- The customer's searches first (in order), then the message (as the claim); all of them wait a day.
  perform 1 from public.wanted_requests w
   where w.contact_id = v_alert.contact_id and (w.id = v_alert.wanted_id or w.status = 'open')
   order by w.id
     for update;
  perform private.wanted_wait(v_alert.contact_id, v_alert.wanted_id, 1440,
    'WhatsApp did not deliver the last message (' || coalesce(nullif(btrim(new.error_message), ''), 'no reason given') || ')');
  update public.wanted_alerts a
     set status = 'failed', error = left(coalesce(nullif(btrim(new.error_message), ''), 'Not delivered'), 300)
   where a.id = v_alert.id and a.status = 'sent';
  return null;
end;
$$;

create trigger messages_wanted_failed
  after update of status on public.messages
  for each row
  when (new.direction = 'outbound' and new.status = 'failed' and old.status is distinct from 'failed'
        and new.dedupe_key like 'wanted:alert:%')
  execute function private.wanted_message_failed();

-- The customer's tap (the last one counts): held (the app held the unit for them: the search is found),
-- passed, missed (it was gone; the search goes on), stopped (the search ends).
create or replace function public.answer_wanted_alert(p_alert_id uuid, p_contact_id uuid, p_answer text)
returns public.wanted_alerts
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_wanted uuid;
  v_alert  public.wanted_alerts;
begin
  if not private.is_service_role() then
    raise exception 'Only the server records answers' using errcode = 'insufficient_privilege';
  end if;
  if p_answer is null or p_answer not in ('held', 'passed', 'missed', 'stopped') then
    raise exception 'Unknown answer' using errcode = 'invalid_parameter_value';
  end if;
  -- The search first, then its message (as the claim).
  select a.wanted_id into v_wanted from public.wanted_alerts a where a.id = p_alert_id and a.contact_id = p_contact_id;
  if not found then
    raise exception 'Alert not found' using errcode = 'no_data_found';
  end if;
  perform 1 from public.wanted_requests w where w.id = v_wanted for update;
  update public.wanted_alerts a
     set answer = p_answer, answered_at = now(),
         missed_at = case when p_answer = 'missed' then coalesce(a.missed_at, now()) else a.missed_at end
   where a.id = p_alert_id and a.contact_id = p_contact_id
  returning a.* into v_alert;
  if not found then
    raise exception 'Alert not found' using errcode = 'no_data_found';
  end if;
  if p_answer = 'held' then
    update public.wanted_requests w
       set status = 'found', ended_at = coalesce(w.ended_at, now())
     where w.id = v_alert.wanted_id and w.status in ('open', 'expired');
  elsif p_answer = 'stopped' then
    update public.wanted_requests w
       set status = 'stopped', ended_at = now()
     where w.id = v_alert.wanted_id and w.status = 'open';
  end if;
  return v_alert;
end;
$$;

-- A unit they were told about, held for them some other way (they answered by text and the assistant held
-- it, the team did) or sold to them: their message is answered (held) and its search found.
create or replace function private.wanted_found_unit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_contact uuid;
  v_unit    uuid;
begin
  if tg_table_name = 'product_reservations' then
    v_contact := new.contact_id;
    v_unit := new.product_unit_id;
  else
    v_contact := new.sold_contact_id;
    v_unit := new.id;
  end if;
  if v_contact is null or v_unit is null
     or not exists (select 1 from public.wanted_alerts a where a.contact_id = v_contact and a.unit_id = v_unit and a.status = 'sent') then
    return null;
  end if;
  -- Searches first (in order), then their messages (as the claim).
  perform 1 from public.wanted_requests w
   where w.id in (select a.wanted_id from public.wanted_alerts a
                   where a.contact_id = v_contact and a.unit_id = v_unit and a.status = 'sent')
   order by w.id
     for update;
  update public.wanted_requests w
     set status = 'found', ended_at = coalesce(w.ended_at, now())
   where w.status in ('open', 'expired')
     and w.id in (select a.wanted_id from public.wanted_alerts a
                   where a.contact_id = v_contact and a.unit_id = v_unit and a.status = 'sent');
  update public.wanted_alerts a
     set answer = 'held', answered_at = now()
   where a.contact_id = v_contact and a.unit_id = v_unit and a.status = 'sent' and a.answer is distinct from 'held';
  return null;
end;
$$;

create trigger product_reservations_wanted_found
  after insert on public.product_reservations
  for each row
  when (new.product_unit_id is not null and new.status = 'reserved')
  execute function private.wanted_found_unit();

create trigger product_units_wanted_found
  after update of sold_contact_id on public.product_units
  for each row
  when (new.sold_contact_id is not null and new.sold_contact_id is distinct from old.sold_contact_id)
  execute function private.wanted_found_unit();

-- Every 5 minutes, while a business with the wanted list on has an open search.
select cron.schedule('hub-wanted', '*/5 * * * *', $job$
  select private.invoke_app('/api/jobs/wanted')
   where exists (select 1 from public.wanted_requests w
                   join public.business_settings s on s.business_id = w.business_id
                  where w.status = 'open' and s.wanted_enabled)
$job$);


-- =============================================================================
-- 7. They stop: an opt-out keyword, a stop of marketing messages
-- =============================================================================

-- An opt-out keyword ends their open searches, also when they never had marketing consent; then their
-- refusal is noted on the contact (consent off, changed now), so the team cannot add a search for them.
create or replace function private.wanted_stop_on_keyword()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_contact uuid;
  v_text    text;
begin
  v_text := private.fold_keyword(new.content);
  if v_text = '' or not exists (
    select 1
      from public.business_settings s
     cross join lateral unnest(s.opt_out_keywords) as k(keyword)
     where s.business_id = new.business_id
       and private.fold_keyword(k.keyword) = v_text
  ) then
    return null;
  end if;
  select c.contact_id into v_contact from public.conversations c where c.id = new.conversation_id;
  if v_contact is null then
    return null;
  end if;
  update public.wanted_requests w
     set status = 'stopped', ended_at = now()
   where w.contact_id = v_contact and w.status = 'open';
  -- (messages_opt_out_keywords, before this one, turned a consent off: changed now already.)
  update public.contacts ct
     set marketing_opt_in_changed_at = now()
   where ct.id = v_contact and not ct.marketing_opt_in
     and (ct.marketing_opt_in_changed_at is null or ct.marketing_opt_in_changed_at < now());
  return null;
end;
$$;

create trigger messages_wanted_stop
  after insert on public.messages
  for each row
  when (new.direction = 'inbound' and new.type in ('text', 'button', 'interactive'))
  execute function private.wanted_stop_on_keyword();

-- Their marketing consent goes off, or they stop marketing messages in WhatsApp: their searches end too.
create or replace function private.wanted_stop_on_consent()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.wanted_requests w
     set status = 'stopped', ended_at = now()
   where w.contact_id = new.id and w.status = 'open';
  return null;
end;
$$;

create trigger contacts_wanted_stop
  after update of marketing_opt_in, marketing_stopped_at on public.contacts
  for each row
  when ((old.marketing_opt_in and not new.marketing_opt_in)
        or (old.marketing_stopped_at is null and new.marketing_stopped_at is not null))
  execute function private.wanted_stop_on_consent();

-- As in 20261203100000_whatsapp_marketing_stop.sql, plus: a stop in WhatsApp from a customer who never gave
-- marketing consent (stop_marketing leaves them as they are) is noted as their refusal (consent off, changed
-- then: the team cannot add a search for them; a later "resume" in WhatsApp gives no consent they never
-- gave), and the searches they asked for before the stop end (for those with consent, the contacts trigger
-- below ends them).
create or replace function public.apply_whatsapp_marketing_preference(
  p_business_id uuid,
  p_preference  text,
  p_changed_at  timestamptz,
  p_user_id     text default null,
  p_wa_id       text default null
)
returns uuid
language plpgsql
set search_path = ''
as $$
declare
  v_contact_id  uuid := private.find_whatsapp_contact(p_business_id, p_user_id, p_wa_id);
begin
  if p_preference is null or p_preference not in ('stop', 'resume') then
    raise exception 'unsupported marketing preference %', p_preference using errcode = 'invalid_parameter_value';
  end if;
  if v_contact_id is null then
    return null;
  end if;

  if p_preference = 'stop' then
    perform private.stop_marketing(v_contact_id, p_changed_at);
    update public.contacts c
       set marketing_opt_in_changed_at = p_changed_at
     where c.id = v_contact_id and not c.marketing_opt_in and c.marketing_stopped_at is null
       and (c.marketing_opt_in_changed_at is null or c.marketing_opt_in_changed_at < p_changed_at);
    update public.wanted_requests w
       set status = 'stopped', ended_at = now()
     where w.contact_id = v_contact_id and w.status = 'open' and w.asked_at <= p_changed_at;
  else
    update public.contacts c
       set marketing_opt_in = true
     where c.id = v_contact_id
       and c.marketing_stopped_at <= p_changed_at;
  end if;

  return v_contact_id;
end;
$$;

-- Meta refused a message because they stopped marketing messages in WhatsApp (error 131050): also when they
-- never had marketing consent (then their contact does not change).
create or replace function private.wanted_stop_on_marketing_error()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and old.error_code is not distinct from new.error_code then
    return null;
  end if;
  update public.wanted_requests w
     set status = 'stopped', ended_at = now()
    from public.conversations c
   where c.id = new.conversation_id and w.contact_id = c.contact_id and w.status = 'open';
  -- Without consent (stop_marketing leaves them as they are): noted as their refusal, as a stop in WhatsApp.
  update public.contacts ct
     set marketing_opt_in_changed_at = coalesce(new.failed_at, now())
    from public.conversations c
   where c.id = new.conversation_id and ct.id = c.contact_id
     and not ct.marketing_opt_in and ct.marketing_stopped_at is null
     and (ct.marketing_opt_in_changed_at is null or ct.marketing_opt_in_changed_at < coalesce(new.failed_at, now()));
  return null;
end;
$$;

create trigger messages_wanted_marketing_stopped
  after insert or update of error_code on public.messages
  for each row
  when (new.direction = 'outbound' and new.error_code = 131050)
  execute function private.wanted_stop_on_marketing_error();


-- =============================================================================
-- 8. Privileges
-- =============================================================================

revoke all on function
  private.wanted_fold(text),
  private.wanted_terms_valid(text[]),
  private.grade_rank(text),
  private.wanted_fits(uuid[]),
  private.wanted_streak(uuid),
  private.wanted_wait(uuid, uuid, integer, text),
  private.wanted_terms_folded(),
  private.wanted_found_unit(),
  private.wanted_message_failed(),
  private.wanted_stop_on_keyword(),
  private.wanted_stop_on_consent(),
  private.wanted_stop_on_marketing_error(),
  public.add_wanted(uuid, uuid, text[], integer, text, text, text),
  public.end_wanted(uuid, text),
  public.wanted_match_counts(uuid[]),
  public.wanted_latest_alerts(uuid[]),
  public.claim_wanted_alerts(integer),
  public.wanted_alert_ready(uuid),
  public.wanted_alert_outcome(uuid, text, text, text, integer),
  public.wanted_business_wait(uuid, integer, text),
  public.answer_wanted_alert(uuid, uuid, text)
from public, anon, authenticated;

-- Members add (as the team), end and count; the rest is the server's.
grant execute on function
  public.add_wanted(uuid, uuid, text[], integer, text, text, text),
  public.end_wanted(uuid, text),
  public.wanted_match_counts(uuid[]),
  public.wanted_latest_alerts(uuid[])
to authenticated, service_role;
grant execute on function
  public.claim_wanted_alerts(integer),
  public.wanted_alert_ready(uuid),
  public.wanted_alert_outcome(uuid, text, text, text, integer),
  public.wanted_business_wait(uuid, integer, text),
  public.answer_wanted_alert(uuid, uuid, text)
to service_role;
-- The table's check and trigger run as whoever writes (the server may write directly).
grant execute on function private.wanted_fold(text), private.wanted_terms_valid(text[]) to service_role;
