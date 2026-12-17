-- =============================================================================
-- The post kit: posting without any connected account.
--   1. A planned post (a draft with a day) can be shared by hand from a phone
--      and marked as posted, with the link if there is one. It is then a
--      published post flagged posted_by_hand. The app published nothing, so it
--      uses none of the plan's posts. A mis-tap can be taken back.
--   2. A business can have a manager check posts first (off by default): staff
--      then cannot schedule a post, or mark one as posted, until the owner or a
--      manager approved it, put another file in the place of its photos, or write
--      what is said in reply to its comments. Enforced here, whatever writes.
--   3. What the Today screen shows (post_today) and three numbers for the
--      owner's morning email (daily_summary).
-- =============================================================================


-- =============================================================================
-- 1. Columns
-- =============================================================================

alter table public.business_settings
  add column post_approval boolean not null default false;

comment on column public.business_settings.post_approval is
  'Posts written by staff wait for the owner or a manager: they are not scheduled or marked as posted until approved. Switched by set_post_approval().';

alter table public.social_posts
  add column posted_by_hand boolean not null default false,
  add column posted_link    text,
  add column approval       text,
  add column approval_note  text,
  add column plan_counted   boolean not null default false,
  add constraint social_posts_posted_link_valid check (
    posted_link is null or (posted_link ~* '^https?://[^[:space:]]+$' and char_length(posted_link) <= 1000)
  ),
  add constraint social_posts_posted_by_hand_valid check (not posted_by_hand or status = 'published'),
  add constraint social_posts_approval_valid check (approval is null or approval in ('waiting', 'approved', 'changes')),
  add constraint social_posts_approval_note_valid check (
    approval_note is null or (btrim(approval_note) <> '' and char_length(approval_note) <= 500)
  );

comment on column public.social_posts.posted_by_hand is
  'Somebody shared the post themselves and said so (mark_post_posted); the worker did not publish it.';
comment on column public.social_posts.posted_link is
  'Where a post shared by hand can be seen, if they pasted the link.';
comment on column public.social_posts.approval is
  'With business_settings.post_approval: waiting for a manager, approved, or sent back for changes. Null: not asked (or changed since).';
comment on column public.social_posts.approval_note is
  'What the manager said when they sent the post back.';
comment on column public.social_posts.plan_counted is
  'The post is in plan_usage already: one taken back and published again is not counted a second time.';

alter table public.social_posts
  alter column posted_link set statistics 0,
  alter column approval_note set statistics 0;

-- What a platform needs of a post holds for posts the worker publishes. One shared by hand has gone out already.
alter table public.social_posts
  drop constraint social_posts_platforms_required,
  add constraint social_posts_platforms_required check (
    status = 'draft' or posted_by_hand or cardinality(platforms) > 0
  ),
  drop constraint social_posts_instagram_requires_media,
  add constraint social_posts_instagram_requires_media check (
    status = 'draft' or posted_by_hand or not ('instagram' = any (platforms)) or cardinality(media_urls) > 0
  ),
  drop constraint social_posts_instagram_caption_limit,
  add constraint social_posts_instagram_caption_limit check (
    status = 'draft' or posted_by_hand or not ('instagram' = any (platforms))
    or char_length(coalesce(captions ->> 'instagram', caption, '')) <= 2200
  ),
  -- (one shared by hand may have its words only in a platform's own text: mark_post_posted checks there are some)
  drop constraint social_posts_has_content,
  add constraint social_posts_has_content check (
    status = 'draft' or posted_by_hand
    or cardinality(media_urls) > 0
    or btrim(coalesce(caption, '')) <> ''
    or btrim(coalesce(blog_title, '')) <> ''
    or btrim(coalesce(blog_body, '')) <> ''
  );


-- =============================================================================
-- 2. The lifecycle: as in 20261206010000, and a post marked as posted by hand
--    can be taken back (by unmark_post_posted; staff still cannot touch a
--    published post themselves).
-- =============================================================================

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
         or new.tiktok_publish_id is not null or new.tiktok_post_id is not null
         or new.linkedin_video_urn is not null or new.linkedin_post_id is not null
         or new.website_post_id is not null or new.website_post_url is not null
         or new.published_at is not null or new.attempts <> 0 or new.last_attempt_at is not null
       ) then
      raise exception 'New posts start as drafts or scheduled posts' using errcode = 'check_violation';
    end if;
    return new;
  end if;

  -- UPDATE
  if old.status = 'published'
     and not (not v_staff and old.posted_by_hand and not new.posted_by_hand and new.status in ('draft', 'failed'))
     and (
       new.status, new.platforms, new.caption, new.media_urls, new.scheduled_for,
       new.blog_title, new.blog_slug, new.blog_excerpt, new.blog_body,
       new.fb_post_id, new.ig_media_id, new.tiktok_post_id, new.linkedin_post_id,
       new.website_post_id, new.website_post_url, new.published_at
     ) is distinct from (
       old.status, old.platforms, old.caption, old.media_urls, old.scheduled_for,
       old.blog_title, old.blog_slug, old.blog_excerpt, old.blog_body,
       old.fb_post_id, old.ig_media_id, old.tiktok_post_id, old.linkedin_post_id,
       old.website_post_id, old.website_post_url, old.published_at
     ) then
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
    if (
      new.fb_post_id, new.ig_media_id, new.tiktok_post_id, new.linkedin_post_id,
      new.website_post_id, new.website_post_url, new.published_at
    ) is distinct from (
      old.fb_post_id, old.ig_media_id, old.tiktok_post_id, old.linkedin_post_id,
      old.website_post_id, old.website_post_url, old.published_at
    )
       or (new.ig_container_id is not null and new.ig_container_id is distinct from old.ig_container_id)
       or (new.tiktok_publish_id is not null and new.tiktok_publish_id is distinct from old.tiktok_publish_id)
       or (new.linkedin_video_urn is not null and new.linkedin_video_urn is distinct from old.linkedin_video_urn) then
      raise exception 'What platforms returned is recorded by the worker' using errcode = 'check_violation';
    end if;
    if (new.attempts <> old.attempts and new.attempts <> 0)
       or (new.last_attempt_at is not null and new.last_attempt_at is distinct from old.last_attempt_at) then
      raise exception 'Publish attempts are counted by the worker' using errcode = 'check_violation';
    end if;
  end if;

  return new;
end;
$$;

-- As in 20261204230000: a published post stays counted in its month. One shared by hand, of which the app published
-- no part, is not one of the plan's posts. One the app published in part counts once, however often it is marked as
-- posted, taken back or tried again.
create or replace function private.note_post_published()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status = 'published' and (tg_op = 'INSERT' or old.status is distinct from 'published')
     and not new.plan_counted
     and not (new.posted_by_hand
              and coalesce(new.fb_post_id, new.ig_media_id, new.tiktok_post_id, new.linkedin_post_id, new.website_post_id) is null) then
    insert into public.plan_usage (business_id, month, posts_published)
    values (new.business_id, coalesce(new.plan_month, private.business_month(new.business_id, coalesce(new.published_at, now()))), 1)
    on conflict (business_id, month) do update set posts_published = public.plan_usage.posts_published + 1;
    update public.social_posts p set plan_counted = true where p.id = new.id;
  end if;
  return null;
end;
$$;


-- =============================================================================
-- 3. A manager checks first (when the business wants that)
-- =============================================================================

-- For staff, while the business has approval on:
--   * what they change of a post is no longer what was approved;
--   * a scheduled post they change goes back to drafts (never refused: taking a
--     customer's photo out of a post must always work);
--   * nothing they do schedules a post that is not approved.
-- The owner or a manager scheduling a post is their approval of it.
create or replace function private.social_post_approval()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user <> 'authenticated' then
    return new;
  end if;
  if not exists (select 1 from public.business_settings s where s.business_id = new.business_id and s.post_approval) then
    return new;
  end if;
  if new.business_id = any (private.managed_business_ids()) then
    if new.status = 'scheduled' and (tg_op = 'INSERT' or old.status is distinct from 'scheduled') then
      new.approval := 'approved';
      new.approval_note := null;
    end if;
    return new;
  end if;

  if tg_op = 'UPDATE'
     and (new.caption, new.captions, new.media_urls, new.platforms, new.blog_title, new.blog_slug, new.blog_excerpt, new.blog_body)
         is distinct from
         (old.caption, old.captions, old.media_urls, old.platforms, old.blog_title, old.blog_slug, old.blog_excerpt, old.blog_body) then
    new.approval := null;
    new.approval_note := null;
    if new.status = 'scheduled' and old.status = 'scheduled' then
      new.status := 'draft';
    end if;
  end if;
  if new.status = 'scheduled' and new.approval is distinct from 'approved' then
    raise exception 'A manager has to approve this post before it can go out'
      using errcode = 'check_violation', hint = 'approval_needed';
  end if;
  return new;
end;
$$;

-- (By name, before the plan's count: social_post_approval < social_posts_plan_limit.)
create trigger social_post_approval
  before insert or update on public.social_posts
  for each row execute function private.social_post_approval();

-- Answers how many posts are scheduled already without a yes: switching on does not stop those, so the screen says so.
create or replace function public.set_post_approval(p_on boolean)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_business uuid := private.current_business_id();
begin
  if v_business is null or not (v_business = any (private.managed_business_ids())) then
    raise exception 'Only the owner or a manager decides whether posts are checked first'
      using errcode = 'insufficient_privilege', hint = 'manager_only';
  end if;
  update public.business_settings s set post_approval = coalesce(p_on, false) where s.business_id = v_business;
  if not coalesce(p_on, false) then
    return 0;
  end if;
  return (select count(*)::integer
            from public.social_posts p
           where p.business_id = v_business and p.status in ('scheduled', 'publishing') and p.approval is distinct from 'approved');
end;
$$;

comment on function public.set_post_approval(boolean) is
  'Switches "a manager checks posts first" for the current business, and answers how many posts are scheduled already without an approval. Owner or manager.';

-- Is there anything to post: a photo, a text, or a text for one platform.
create or replace function private.post_has_content(p_post public.social_posts)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select cardinality(p_post.media_urls) > 0
      or btrim(coalesce(p_post.caption, '') || coalesce(p_post.blog_title, '') || coalesce(p_post.blog_body, '')) <> ''
      or exists (select 1 from jsonb_each_text(p_post.captions) c where btrim(coalesce(c.value, '')) <> '');
$$;

create or replace function public.ask_post_approval(p_post_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_post public.social_posts;
begin
  select p.* into v_post
    from public.social_posts p
   where p.id = p_post_id and p.business_id = any (private.business_ids())
     for update;
  if not found then
    raise exception 'Post not found' using errcode = 'no_data_found', hint = 'post_gone';
  end if;
  if v_post.status not in ('draft', 'failed') then
    raise exception 'Only a draft can wait for approval' using errcode = 'check_violation', hint = 'not_a_draft';
  end if;
  if not private.post_has_content(v_post) then
    raise exception 'Write the post or add its photo first' using errcode = 'check_violation', hint = 'empty_post';
  end if;
  if v_post.approval = 'approved' then
    return;
  end if;
  update public.social_posts p set approval = 'waiting', approval_note = null where p.id = v_post.id;
end;
$$;

comment on function public.ask_post_approval(uuid) is
  'A draft waits for the owner or a manager to check it. Any member.';

-- p_seen is the post's updated_at as the manager's screen showed it: they approve what they read, not what somebody
-- wrote while they were reading.
create or replace function public.decide_post_approval(p_post_id uuid, p_approve boolean, p_seen timestamptz, p_note text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_post public.social_posts;
begin
  select p.* into v_post
    from public.social_posts p
   where p.id = p_post_id and p.business_id = any (private.business_ids())
     for update;
  if not found then
    raise exception 'Post not found' using errcode = 'no_data_found', hint = 'post_gone';
  end if;
  if not (v_post.business_id = any (private.managed_business_ids())) then
    raise exception 'Only the owner or a manager approves posts' using errcode = 'insufficient_privilege', hint = 'manager_only';
  end if;
  if p_approve is null or v_post.status not in ('draft', 'failed') or v_post.approval is distinct from 'waiting' then
    raise exception 'This post is not waiting for approval' using errcode = 'check_violation', hint = 'not_waiting';
  end if;
  if p_seen is null or date_trunc('milliseconds', p_seen) is distinct from date_trunc('milliseconds', v_post.updated_at) then
    raise exception 'This post was changed since you opened it' using errcode = 'check_violation', hint = 'post_changed';
  end if;
  update public.social_posts p
     set approval      = case when p_approve then 'approved' else 'changes' end,
         approval_note = case when p_approve then null else nullif(left(btrim(coalesce(p_note, '')), 500), '') end
   where p.id = v_post.id;
end;
$$;

comment on function public.decide_post_approval(uuid, boolean, timestamptz, text) is
  'Approves a waiting post, or sends it back with a few words. Owner or manager.';

-- What is said in reply to a post's comments goes out in the business's name without anybody looking: while posts are
-- checked first, the owner or a manager writes it. Staff can always switch it off.
create or replace function private.comment_reply_approval()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user <> 'authenticated'
     or new.business_id = any (private.managed_business_ids())
     or not exists (select 1 from public.business_settings s where s.business_id = new.business_id and s.post_approval) then
    return new;
  end if;
  if tg_op = 'UPDATE'
     and (new.keywords, new.message, new.whatsapp_button, new.public_reply) is not distinct from (old.keywords, old.message, old.whatsapp_button, old.public_reply)
     and (new.enabled = old.enabled or not new.enabled) then
    return new;
  end if;
  raise exception 'The owner or a manager writes what is said in reply to comments'
    using errcode = 'check_violation', hint = 'approval_needed';
end;
$$;

create trigger comment_reply_approval
  before insert or update on public.comment_reply_rules
  for each row execute function private.comment_reply_approval();

-- A post names its photos by their address: whoever could put another file there would change an approved post without
-- changing the post. While posts are checked first, staff cannot write over a file of a post that waits or is approved,
-- nor put one back in its place. (They can still remove it: a customer's photo must always be removable.)
create or replace function private.checked_post_file(p_bucket text, p_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_bucket = 'social-media'
     and exists (
       select 1
         from public.social_posts p
         join public.business_settings s on s.business_id = p.business_id
        where s.post_approval
          and p.approval in ('waiting', 'approved')
          and p.business_id = any (private.business_ids())
          and not (p.business_id = any (private.managed_business_ids()))
          and p.business_id::text = split_part(p_name, '/', 1)
          and exists (select 1 from unnest(p.media_urls) u where right(u, char_length(p_name) + 14) = '/social-media/' || p_name)
     );
$$;

create policy "A checked post keeps its files"
  on storage.objects as restrictive for update to authenticated
  using (not private.checked_post_file(bucket_id, name))
  with check (not private.checked_post_file(bucket_id, name));

create policy "No other file in a checked post's place"
  on storage.objects as restrictive for insert to authenticated
  with check (not private.checked_post_file(bucket_id, name));


-- =============================================================================
-- 4. "I posted it"
-- =============================================================================

-- p_link: null leaves the link as it is, '' takes it away. Said twice, it changes nothing but the link.
create or replace function public.mark_post_posted(p_post_id uuid, p_link text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_post public.social_posts;
  v_link text := nullif(btrim(coalesce(p_link, '')), '');
begin
  if v_link is not null and (v_link !~* '^https?://[^[:space:]]+$' or char_length(v_link) > 1000) then
    raise exception 'That is not a link' using errcode = 'invalid_parameter_value', hint = 'bad_link';
  end if;
  select p.* into v_post
    from public.social_posts p
   where p.id = p_post_id and p.business_id = any (private.business_ids())
     for update;
  if not found then
    raise exception 'Post not found' using errcode = 'no_data_found', hint = 'post_gone';
  end if;

  if v_post.status = 'published' then
    if not v_post.posted_by_hand then
      raise exception 'This post was published by the app already' using errcode = 'check_violation', hint = 'already_published';
    end if;
    if p_link is not null then
      update public.social_posts p set posted_link = v_link where p.id = v_post.id;
    end if;
    return;
  end if;
  -- One set to go out by itself would go out a second time: it is taken off the schedule first.
  if v_post.status not in ('draft', 'failed') then
    raise exception 'This post is set to be published by the app' using errcode = 'check_violation', hint = 'post_scheduled';
  end if;
  if v_post.photos_withdrawn_at is not null
     or (v_post.source_visit_id is not null
         and not exists (select 1 from public.visits v where v.id = v_post.source_visit_id and v.photos_shareable)) then
    raise exception 'The customer has not agreed to share these photos' using errcode = 'check_violation', hint = 'photos_withdrawn';
  end if;
  if not private.post_has_content(v_post) then
    raise exception 'Write the post or add its photo first' using errcode = 'check_violation', hint = 'empty_post';
  end if;
  if v_post.approval is distinct from 'approved'
     and not (v_post.business_id = any (private.managed_business_ids()))
     and exists (select 1 from public.business_settings s where s.business_id = v_post.business_id and s.post_approval) then
    raise exception 'A manager has to approve this post first' using errcode = 'check_violation', hint = 'approval_needed';
  end if;

  update public.social_posts p
     set status = 'published', published_at = now(), posted_by_hand = true, posted_link = v_link
   where p.id = v_post.id;
end;
$$;

comment on function public.mark_post_posted(uuid, text) is
  'Somebody shared the post themselves: it is published, flagged posted_by_hand. Any member (with approval on, staff only for approved posts).';

create or replace function public.unmark_post_posted(p_post_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_post public.social_posts;
begin
  select p.* into v_post
    from public.social_posts p
   where p.id = p_post_id and p.business_id = any (private.business_ids())
     for update;
  if not found then
    raise exception 'Post not found' using errcode = 'no_data_found', hint = 'post_gone';
  end if;
  if not v_post.posted_by_hand then
    if v_post.status = 'published' then
      raise exception 'This post was published by the app' using errcode = 'check_violation', hint = 'already_published';
    end if;
    return;
  end if;
  if v_post.photos_withdrawn_at is not null then
    raise exception 'The customer has not agreed to share these photos' using errcode = 'check_violation', hint = 'photos_withdrawn';
  end if;
  -- One the app had published in part, before the rest failed, is a failed post again.
  update public.social_posts p
     set status = case
                    when coalesce(p.fb_post_id, p.ig_media_id, p.tiktok_post_id, p.linkedin_post_id, p.website_post_id) is null
                    then 'draft'::public.social_post_status
                    else 'failed'::public.social_post_status
                  end,
         published_at = null, posted_by_hand = false, posted_link = null
   where p.id = v_post.id;
end;
$$;

comment on function public.unmark_post_posted(uuid) is
  'Takes back "I posted it": the post is a draft again. Any member.';


-- =============================================================================
-- 5. The Today screen
-- =============================================================================

-- A draft with a day, that may still be shared: not one of a customer who withdrew their photos, not one offering a unit sold since.
create or replace function private.post_to_share(p_post public.social_posts)
returns boolean
language sql
stable
set search_path = ''
as $$
  select p_post.status = 'draft'
     and p_post.scheduled_for is not null
     and p_post.photos_withdrawn_at is null
     and (p_post.source_visit_id is null
          or exists (select 1 from public.visits v where v.id = p_post.source_visit_id and v.photos_shareable))
     and (p_post.source_unit_id is null
          or not exists (select 1 from public.product_units u where u.id = p_post.source_unit_id and u.sold_at is not null));
$$;

-- today: planned for today; earlier: planned in the two weeks before and never posted, the latest first;
-- waiting: waiting for a manager, the longest first (nothing while approval is off).
create or replace function public.post_today()
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  v_business uuid := private.current_business_id();
  v_tz       text;
  v_approval boolean;
  v_mid      timestamptz;
  v_to       timestamptz;
  v_today    date;
  r          jsonb;
begin
  select coalesce(s.timezone, 'UTC'), s.post_approval into v_tz, v_approval
    from public.business_settings s
   where s.business_id = v_business;
  if not found then
    raise exception 'No business' using errcode = 'insufficient_privilege';
  end if;
  v_today := (now() at time zone v_tz)::date;
  v_mid := v_today::timestamp at time zone v_tz;
  v_to := (v_today + 1)::timestamp at time zone v_tz;

  with rows as (
    select p.*,
           case
             when private.post_to_share(p) and p.scheduled_for >= v_mid and p.scheduled_for < v_to then 'today'
             when private.post_to_share(p) and p.scheduled_for >= (v_today - 14)::timestamp at time zone v_tz and p.scheduled_for < v_mid then 'earlier'
           end as due
      from public.social_posts p
     where p.business_id = v_business
       and p.status in ('draft', 'failed')
  ),
  listed as (
    select x.due as list, x.id,
           row_number() over (partition by x.due order by case when x.due = 'today' then x.scheduled_for end asc, case when x.due = 'earlier' then x.scheduled_for end desc, x.id) as place
      from rows x
     where x.due is not null
    union all
    select 'waiting', x.id, row_number() over (order by x.updated_at, x.id)
      from rows x
     where v_approval and x.approval = 'waiting'
  )
  select jsonb_build_object(
           'approval', v_approval,
           'today', coalesce(jsonb_agg(item order by place) filter (where list = 'today' and place <= 20), '[]'::jsonb),
           'today_total', count(*) filter (where list = 'today'),
           'earlier', coalesce(jsonb_agg(item order by place) filter (where list = 'earlier' and place <= 10), '[]'::jsonb),
           'earlier_total', count(*) filter (where list = 'earlier'),
           'waiting', coalesce(jsonb_agg(item order by place) filter (where list = 'waiting' and place <= 10), '[]'::jsonb),
           'waiting_total', count(*) filter (where list = 'waiting')
         )
    into r
    from (
      select l.list, l.place,
             jsonb_build_object(
               'id', x.id, 'caption', x.caption, 'captions', x.captions, 'blog_title', x.blog_title, 'media', to_jsonb(x.media_urls),
               'platforms', to_jsonb(x.platforms), 'at', x.scheduled_for, 'approval', x.approval, 'approval_note', x.approval_note
             ) as item
        from listed l
        join rows x on x.id = l.id
    ) q;
  return r;
end;
$$;

comment on function public.post_today() is
  'The Today screen''s posts of the current business: planned for today, planned and missed, and waiting for a manager.';


-- =============================================================================
-- 6. The morning email: as in 20261216120000, and what there is to post.
-- =============================================================================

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
  v_approval  boolean;
begin
  if not private.is_service_role() then
    raise exception 'Not allowed' using errcode = 'insufficient_privilege';
  end if;
  -- (as the Overview's alert: Meta ended it with a reason, Meta has a message, or its access ends within a week)
  select coalesce(s.timezone, 'UTC'),
         (s.whatsapp_disconnected_at is not null and nullif(btrim(coalesce(s.whatsapp_disconnect_reason, '')), '') is not null)
           or nullif(btrim(coalesce(s.whatsapp_notice, '')), '') is not null
           or (s.whatsapp_phone_number_id is not null and s.whatsapp_access_ends_at is not null and s.whatsapp_access_ends_at < now() + interval '7 days'),
         s.post_approval
    into v_tz, v_whatsapp, v_approval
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
    -- (drafts planned for today, to share; drafts planned in the week before that nobody posted; posts waiting for a manager)
    'posts_today', (select count(*) from public.social_posts p where p.business_id = p_business_id and private.post_to_share(p) and p.scheduled_for >= v_mid and p.scheduled_for < v_to),
    'posts_missed', (select count(*) from public.social_posts p where p.business_id = p_business_id and private.post_to_share(p) and p.scheduled_for >= (v_today - 7)::timestamp at time zone v_tz and p.scheduled_for < v_mid),
    'posts_to_approve', (select count(*) from public.social_posts p where p.business_id = p_business_id and v_approval and p.approval = 'waiting' and p.status in ('draft', 'failed')),
    'rewards_waiting', (select count(*) from public.reward_grants g where g.business_id = p_business_id and g.status = 'pending'),
    'low_stock', (select count(*) from public.catalog_items i
                   where i.business_id = p_business_id and i.item_type = 'product' and i.is_active and i.archived_at is null
                     and i.stock_quantity is not null and i.stock_quantity <= i.low_stock_threshold),
    'whatsapp_problem', coalesce(v_whatsapp, false)
  );
end;
$$;


-- =============================================================================
-- 7. Privileges
-- =============================================================================

revoke all on function
  private.social_post_approval(),
  private.comment_reply_approval(),
  private.post_has_content(public.social_posts),
  private.checked_post_file(text, text),
  private.post_to_share(public.social_posts)
from public, anon;
grant execute on function private.post_to_share(public.social_posts) to authenticated, service_role;
grant execute on function private.checked_post_file(text, text) to authenticated; -- (the two storage policies ask it)

revoke all on function
  public.set_post_approval(boolean),
  public.ask_post_approval(uuid),
  public.decide_post_approval(uuid, boolean, timestamptz, text),
  public.mark_post_posted(uuid, text),
  public.unmark_post_posted(uuid),
  public.post_today()
from public, anon, service_role;

grant execute on function
  public.set_post_approval(boolean),
  public.ask_post_approval(uuid),
  public.decide_post_approval(uuid, boolean, timestamptz, text),
  public.mark_post_posted(uuid, text),
  public.unmark_post_posted(uuid),
  public.post_today()
to authenticated; -- members: each function checks the business and, where it matters, the role
