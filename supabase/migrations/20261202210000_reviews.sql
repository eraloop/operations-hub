-- =============================================================================
-- Reviews: ratings from WhatsApp, comments, the feedback feed and its numbers
-- (PROJECT_SPEC.md, Module F, Step 4.5)
-- =============================================================================
--   * reviews gain the WhatsApp messages behind them: the request the
--     customer answered (one review per request) and their latest rating tap.
--   * record_whatsapp_review(): stores a rating tap. One review per
--     appointment, or per request; tapping again changes the rating.
--   * capture_review_comment(): the customer's first text within an hour of
--     rating becomes the review's comment (the thank-you message asks for it).
--   * review_summary() / review_feed(): the Reviews page and the Overview.
-- Ratings of 3 stars or fewer "need attention" until staff resolve them.
-- =============================================================================


-- =============================================================================
-- 1. The messages behind a review
-- =============================================================================

alter table public.reviews
  add column request_message_id uuid,
  add column rating_message_id  uuid,
  add constraint reviews_request_message_id_fkey foreign key (business_id, request_message_id)
    references public.messages (business_id, id) on delete set null (request_message_id),
  add constraint reviews_rating_message_id_fkey foreign key (business_id, rating_message_id)
    references public.messages (business_id, id) on delete set null (rating_message_id);

create unique index reviews_request_message_id_key on public.reviews (request_message_id)
  where request_message_id is not null;
create index reviews_rating_message_id_idx on public.reviews (rating_message_id)
  where rating_message_id is not null;

comment on column public.reviews.request_message_id is
  'The review request (template or list message) this rating answers. At most one review per request.';
comment on column public.reviews.rating_message_id is
  'The customer''s latest rating tap; anchors the one-hour comment window. Null for reviews entered by staff.';


-- =============================================================================
-- 2. Rating taps (webhook)
-- =============================================================================

-- p_appointment_id and p_request_wamid come from the tapped button (payload
-- "review:<appointment id>:<rating>") and the message it replied to; both
-- are ignored unless they belong to this contact. Outcomes:
--   created    a new review
--   updated    the customer changed their rating (resolution is cleared)
--   unchanged  the same rating again
--   duplicate  Meta delivered the same tap twice
create or replace function public.record_whatsapp_review(
  p_contact_id      uuid,
  p_message_id      uuid,
  p_rating          integer,
  p_appointment_id  uuid default null,
  p_request_wamid   text default null
)
returns table (review_id uuid, outcome text)
language plpgsql
set search_path = ''
as $$
declare
  v_appointment  uuid;
  v_request      uuid;
  v_existing     public.reviews;
  v_id           uuid;
begin
  if p_rating is null or p_rating not between 1 and 5 then
    raise exception 'A rating is 1 to 5 stars' using errcode = 'check_violation';
  end if;

  select r.id into v_id from public.reviews r where r.rating_message_id = p_message_id limit 1;
  if v_id is not null then
    return query select v_id, 'duplicate'::text;
    return;
  end if;

  select a.id into v_appointment
    from public.appointments a
   where a.id = p_appointment_id
     and a.contact_id = p_contact_id;

  select m.id into v_request
    from public.messages m
    join public.conversations c on c.id = m.conversation_id
   where p_request_wamid is not null
     and m.wamid = p_request_wamid
     and m.direction = 'outbound'
     and c.contact_id = p_contact_id;

  for attempt in 1..3 loop
    select r.* into v_existing
      from public.reviews r
     where (v_appointment is not null and r.appointment_id = v_appointment)
        or (v_request is not null and r.request_message_id = v_request)
     order by r.appointment_id is not distinct from v_appointment desc
     limit 1
     for update;

    if found then
      update public.reviews r
         set rating             = p_rating,
             source             = 'whatsapp',
             rating_message_id  = p_message_id,
             appointment_id     = coalesce(r.appointment_id, v_appointment),
             request_message_id = coalesce(r.request_message_id, v_request),
             -- A changed rating is new feedback: it needs looking at again.
             resolved_at        = case when r.rating = p_rating then r.resolved_at end
       where r.id = v_existing.id;
      return query select v_existing.id, case when v_existing.rating = p_rating then 'unchanged' else 'updated' end;
      return;
    end if;

    insert into public.reviews (contact_id, appointment_id, rating, source, request_message_id, rating_message_id)
    values (p_contact_id, v_appointment, p_rating, 'whatsapp', v_request, p_message_id)
    on conflict do nothing
    returning id into v_id;
    if v_id is not null then
      return query select v_id, 'created'::text;
      return;
    end if;
    -- A tap for the same appointment or request was stored at the same moment: update that review.
  end loop;

  raise exception 'Could not record the rating' using errcode = 'serialization_failure';
end;
$$;

comment on function public.record_whatsapp_review(uuid, uuid, integer, uuid, text) is
  'Webhook: stores a WhatsApp rating tap (one review per appointment or request). Service role only.';

-- The customer's first text message within an hour of their latest rating
-- tap becomes that review's comment. Opt-out and booking keywords are
-- commands, not feedback. Returns the review, or null.
create or replace function public.capture_review_comment(p_message_id uuid)
returns uuid
language plpgsql
set search_path = ''
as $$
declare
  v_business_id uuid;
  v_contact_id  uuid;
  v_text        text;
  v_at          timestamptz;
  v_words       text;
  v_settings    public.business_settings;
  v_id          uuid;
begin
  select m.business_id, c.contact_id, btrim(m.content), m.message_at
    into v_business_id, v_contact_id, v_text, v_at
    from public.messages m
    join public.conversations c on c.id = m.conversation_id
   where m.id = p_message_id
     and m.direction = 'inbound'
     and m.type = 'text';
  if v_contact_id is null or coalesce(v_text, '') = '' then
    return null;
  end if;

  select * into v_settings from public.business_settings s where s.business_id = v_business_id;
  v_words := private.fold_keyword(v_text);
  if exists (
    select 1
      from unnest(v_settings.opt_out_keywords
                  || case when v_settings.booking_enabled then v_settings.booking_keywords else '{}'::text[] end) as k(keyword)
     where private.fold_keyword(k.keyword) = v_words
  ) then
    return null;
  end if;

  update public.reviews r
     set comment = v_text
   where r.id = (
           select r2.id
             from public.reviews r2
             join public.messages tap on tap.id = r2.rating_message_id
            where r2.contact_id = v_contact_id
              and r2.comment is null
              and v_at >= tap.message_at
              and v_at <= tap.message_at + interval '1 hour'
            order by tap.message_at desc
            limit 1
         )
     and r.comment is null
  returning r.id into v_id;
  return v_id;
end;
$$;

comment on function public.capture_review_comment(uuid) is
  'Webhook: saves an inbound text as the comment of the review rated in the hour before it. Service role only.';


-- =============================================================================
-- 3. Reviews page and Overview
-- =============================================================================

-- Numbers for reviews created in [p_from, p_to] (p_from null = all time), the
-- same-length period before it, and the reviews that need attention now
-- (3 stars or fewer, not resolved; not limited to the period).
create or replace function public.review_summary(p_from timestamptz default null, p_to timestamptz default null)
returns table (
  total             bigint,
  average           numeric,
  rating_1          bigint,
  rating_2          bigint,
  rating_3          bigint,
  rating_4          bigint,
  rating_5          bigint,
  with_comment      bigint,
  needs_attention   bigint,
  previous_total    bigint,
  previous_average  numeric
)
language sql
stable
set search_path = ''
as $$
  with period as (
    select p_from as from_at, coalesce(p_to, now()) as to_at
  ),
  current_reviews as (
    select r.rating, r.comment
      from public.reviews r
     cross join period p
     where (p.from_at is null or r.created_at >= p.from_at)
       and r.created_at <= p.to_at
  ),
  previous_reviews as (
    select r.rating
      from public.reviews r
     cross join period p
     where p.from_at is not null
       and r.created_at >= p.from_at - (p.to_at - p.from_at)
       and r.created_at < p.from_at
  )
  select count(*),
         round(avg(c.rating), 2),
         count(*) filter (where c.rating = 1),
         count(*) filter (where c.rating = 2),
         count(*) filter (where c.rating = 3),
         count(*) filter (where c.rating = 4),
         count(*) filter (where c.rating = 5),
         count(*) filter (where nullif(btrim(c.comment), '') is not null),
         (select count(*) from public.reviews r where r.rating <= 3 and r.resolved_at is null),
         (select count(*) from previous_reviews),
         (select round(avg(pr.rating), 2) from previous_reviews pr)
    from current_reviews c;
$$;

comment on function public.review_summary(timestamptz, timestamptz) is
  'Reviews: count, average and breakdown for [p_from, p_to], the previous period of the same length, and how many need attention.';

-- The feedback feed, newest first, with each review's contact, thread and
-- appointment. p_filter: all | attention (3 stars or fewer, unresolved) |
-- resolved | comments. total counts every match (for paging).
create or replace function public.review_feed(
  p_filter      text        default 'all',
  p_rating      integer     default null,
  p_search      text        default null,
  p_contact_id  uuid        default null,
  p_from        timestamptz default null,
  p_limit       integer     default 20,
  p_offset      integer     default 0
)
returns table (
  id                 uuid,
  contact_id         uuid,
  appointment_id     uuid,
  rating             smallint,
  comment            text,
  source             public.review_source,
  resolved_at        timestamptz,
  created_at         timestamptz,
  updated_at         timestamptz,
  display_name       text,
  phone_e164         text,
  conversation_id    uuid,
  service_name       text,
  appointment_start  timestamptz,
  total              bigint
)
language sql
stable
set search_path = ''
as $$
  with search as (
    select nullif(btrim(p_search), '') as words,
           regexp_replace(coalesce(p_search, ''), '\D', '', 'g') as digits
  )
  select r.id, r.contact_id, r.appointment_id, r.rating, r.comment, r.source, r.resolved_at, r.created_at, r.updated_at,
         coalesce(ct.full_name, ct.whatsapp_profile_name, ct.phone_e164, '@' || ct.whatsapp_username, 'Unknown'),
         ct.phone_e164,
         cv.id,
         a.service_name,
         a.start_time,
         count(*) over ()
    from public.reviews r
    join public.contacts ct on ct.id = r.contact_id
    left join public.conversations cv on cv.contact_id = r.contact_id
    left join public.appointments a on a.id = r.appointment_id
   cross join search s
   where (p_contact_id is null or r.contact_id = p_contact_id)
     and (p_rating is null or r.rating = p_rating)
     and (p_from is null or r.created_at >= p_from)
     and case coalesce(p_filter, 'all')
           when 'attention' then r.rating <= 3 and r.resolved_at is null
           when 'resolved'  then r.resolved_at is not null
           when 'comments'  then nullif(btrim(r.comment), '') is not null
           else true
         end
     and (
       s.words is null
       or ct.full_name             ilike private.contains_pattern(s.words)
       or ct.whatsapp_profile_name ilike private.contains_pattern(s.words)
       or ct.whatsapp_username     ilike private.contains_pattern(s.words)
       or r.comment                ilike private.contains_pattern(s.words)
       or a.service_name           ilike private.contains_pattern(s.words)
       or (length(s.digits) >= 3 and ct.phone_e164 like '%' || s.digits || '%')
     )
   order by r.created_at desc, r.id desc
   limit least(greatest(coalesce(p_limit, 20), 1), 100)
  offset greatest(coalesce(p_offset, 0), 0);
$$;

comment on function public.review_feed(text, integer, text, uuid, timestamptz, integer, integer) is
  'Reviews: the feedback feed (newest first) with contact, conversation and appointment; total counts all matches.';


-- =============================================================================
-- 4. Privileges
-- =============================================================================

revoke all on function
  public.record_whatsapp_review(uuid, uuid, integer, uuid, text),
  public.capture_review_comment(uuid),
  public.review_summary(timestamptz, timestamptz),
  public.review_feed(text, integer, text, uuid, timestamptz, integer, integer)
from public, anon, service_role;

grant execute on function
  public.review_summary(timestamptz, timestamptz),
  public.review_feed(text, integer, text, uuid, timestamptz, integer, integer)
to authenticated; -- members: Row-Level Security decides what they see

revoke all on function
  public.record_whatsapp_review(uuid, uuid, integer, uuid, text),
  public.capture_review_comment(uuid)
from authenticated;
grant execute on function
  public.record_whatsapp_review(uuid, uuid, integer, uuid, text),
  public.capture_review_comment(uuid)
to service_role;
