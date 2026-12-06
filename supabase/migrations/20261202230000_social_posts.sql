-- =============================================================================
-- Social media: composer, content calendar and queue
-- (PROJECT_SPEC.md, Module G, Step 4.6)
-- =============================================================================
--   * social_posts_guard(): the publishing lifecycle. Signed-in staff create
--     and edit drafts and scheduled posts (and retry failed ones); only the
--     worker marks posts publishing, published or failed and records what
--     Meta returned; a published post is final for everyone.
--   * social_posts_in_range(): the content calendar. Published posts sit on
--     their publish time, everything else on its planned time.
--   * social_post_counts(): posts per status, for the queue tabs.
--   * The social-media bucket is capped at 50 MB per file (the composer's
--     limit for videos; images are re-encoded well below it).
-- The worker (claim_social_posts, process-scheduled-jobs) is unchanged.
-- =============================================================================


-- =============================================================================
-- 1. Lifecycle guard
-- =============================================================================

-- Staff are recognised by the database role PostgREST switches to for signed-in
-- users; the worker uses service_role, migrations and maintenance run as owner.
create or replace function private.social_posts_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_staff boolean := current_user = 'authenticated';
begin
  if tg_op = 'DELETE' then
    if v_staff and old.status = 'publishing' then
      raise exception 'This post is being published right now; wait until it has finished'
        using errcode = 'check_violation';
    end if;
    return old;
  end if;

  if tg_op = 'INSERT' then
    if v_staff and (
         new.status not in ('draft', 'scheduled')
         or new.fb_post_id is not null or new.ig_container_id is not null or new.ig_media_id is not null
         or new.published_at is not null or new.attempts <> 0 or new.last_attempt_at is not null
       ) then
      raise exception 'New posts start as drafts or scheduled posts' using errcode = 'check_violation';
    end if;
    return new;
  end if;

  -- UPDATE
  if old.status = 'published'
     and (new.status, new.platforms, new.caption, new.media_urls, new.scheduled_for, new.fb_post_id, new.ig_media_id, new.published_at)
         is distinct from
         (old.status, old.platforms, old.caption, old.media_urls, old.scheduled_for, old.fb_post_id, old.ig_media_id, old.published_at) then
    raise exception 'This post is published and can no longer change; duplicate it to post it again'
      using errcode = 'check_violation';
  end if;

  if v_staff then
    if old.status = 'publishing' then
      raise exception 'This post is being published right now and cannot change' using errcode = 'check_violation';
    end if;
    if new.status not in ('draft', 'scheduled') then
      raise exception 'Only the publishing worker marks posts as publishing, published or failed'
        using errcode = 'check_violation';
    end if;
    if (new.fb_post_id, new.ig_media_id, new.published_at) is distinct from (old.fb_post_id, old.ig_media_id, old.published_at)
       or (new.ig_container_id is not null and new.ig_container_id is distinct from old.ig_container_id) then
      raise exception 'What Facebook and Instagram returned is recorded by the worker' using errcode = 'check_violation';
    end if;
    -- A retry may start the attempt count over; counting is the worker's job.
    if (new.attempts <> old.attempts and new.attempts <> 0)
       or (new.last_attempt_at is not null and new.last_attempt_at is distinct from old.last_attempt_at) then
      raise exception 'Publish attempts are counted by the worker' using errcode = 'check_violation';
    end if;
  end if;

  return new;
end;
$$;

create trigger social_posts_guard
  before insert or update or delete on public.social_posts
  for each row execute function private.social_posts_guard();


-- =============================================================================
-- 2. Content calendar and queue
-- =============================================================================

create or replace function public.social_posts_in_range(p_from timestamptz, p_to timestamptz)
returns setof public.social_posts
language plpgsql
stable
set search_path = ''
as $$
begin
  if p_to <= p_from or p_to - p_from > interval '100 days' then
    raise exception 'Choose a range of up to 100 days' using errcode = 'invalid_parameter_value';
  end if;
  return query
  select p.*
    from public.social_posts p
   where coalesce(p.published_at, p.scheduled_for) >= p_from
     and coalesce(p.published_at, p.scheduled_for) < p_to
   order by coalesce(p.published_at, p.scheduled_for), p.id;
end;
$$;

comment on function public.social_posts_in_range(timestamptz, timestamptz) is
  'Content calendar: posts whose publish time (or planned time) falls in [p_from, p_to), at most 100 days.';

create or replace function public.social_post_counts()
returns table (status public.social_post_status, posts bigint)
language sql
stable
set search_path = ''
as $$
  select p.status, count(*)
    from public.social_posts p
   group by p.status
   order by p.status;
$$;

comment on function public.social_post_counts() is
  'Queue tabs: number of posts per status (rows the caller may read).';


-- =============================================================================
-- 3. Storage: one file per upload, at most 50 MB
-- =============================================================================

update storage.buckets set file_size_limit = 52428800 where id = 'social-media';


-- =============================================================================
-- 4. Privileges
-- =============================================================================

revoke all on function private.social_posts_guard() from public, anon;

revoke all on function
  public.social_posts_in_range(timestamptz, timestamptz),
  public.social_post_counts()
from public, anon, service_role;

grant execute on function
  public.social_posts_in_range(timestamptz, timestamptz),
  public.social_post_counts()
to authenticated; -- members: Row-Level Security decides what they see
