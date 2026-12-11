-- =============================================================================
-- Step 8b: the AI content studio.
--   1. Posts: a caption per platform (Facebook, Instagram, TikTok, LinkedIn) on
--      top of the main one, and a note for the team that is never published
--      (the photo to take, from the weekly plan).
--   2. Plans: AI-written posts a month; what each business used.
--   3. The allowance, taken before Claude writes and given back if it fails.
--   4. What the platform admin and owners see (plan_overview, ai_usage_by_client).
--   5. Replies to comments quote the platform's own text.
-- =============================================================================


-- =============================================================================
-- 1. Posts
-- =============================================================================

-- {"instagram": "...", "tiktok": "..."}: platforms whose text differs from the main caption.
create or replace function private.is_post_captions(p_captions jsonb)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select jsonb_typeof(p_captions) = 'object'
     and not exists (
       select 1 from jsonb_each(p_captions) c
        where c.key not in ('facebook', 'instagram', 'tiktok', 'linkedin')
           or jsonb_typeof(c.value) <> 'string'
           or btrim(c.value #>> '{}') = ''
           or char_length(c.value #>> '{}') > 10000
     );
$$;

alter table public.social_posts
  add column captions  jsonb not null default '{}'::jsonb,
  add column team_note text,
  add constraint social_posts_captions_valid check (private.is_post_captions(captions)),
  add constraint social_posts_team_note_valid check (team_note is null or (btrim(team_note) <> '' and char_length(team_note) <= 1000));

comment on column public.social_posts.captions is
  'Text per platform where it differs from caption: {"facebook"|"instagram"|"tiktok"|"linkedin": text}. The others use caption.';
comment on column public.social_posts.team_note is
  'For the team only, never published: e.g. the photo to take for a post the weekly plan drafted.';

-- Instagram's limit applies to Instagram's own text.
alter table public.social_posts
  drop constraint social_posts_instagram_caption_limit,
  add constraint social_posts_instagram_caption_limit check (
    status = 'draft' or not ('instagram' = any (platforms))
    or char_length(coalesce(captions ->> 'instagram', caption, '')) <= 2200
  );

grant insert (captions, team_note), update (captions, team_note) on table public.social_posts to authenticated;

alter table public.social_posts
  alter column captions set statistics 0,
  alter column team_note set statistics 0;


-- =============================================================================
-- 2. Plans: AI-written posts a month
-- =============================================================================

alter table public.plans
  add column ai_writes integer,
  add constraint plans_ai_writes_valid check (coalesce(ai_writes, 0) between 0 and 10000000);

comment on column public.plans.ai_writes is
  'Posts the AI content studio may write a month (business time zone); null = no limit. "Write with AI" uses one, a weekly plan one per post.';

update public.plans set ai_writes = case code when 'free' then 20 when 'standard' then 150 else 600 end;

grant update (ai_writes) on table public.plans to authenticated;

alter table public.plan_usage
  add column ai_writes integer not null default 0,
  add constraint plan_usage_ai_writes_valid check (ai_writes >= 0);

create or replace function private.ai_writes_used(p_business_id uuid, p_month date)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select u.ai_writes from public.plan_usage u where u.business_id = p_business_id and u.month = p_month), 0);
$$;


-- =============================================================================
-- 3. The allowance: taken before Claude writes, given back when it fails
-- =============================================================================

-- Takes p_writes of the month's AI-written posts, or refuses (HB402, shown as
-- it is) when they are not left. Returns what is left (null: no limit) and the
-- month they were taken from (settle gives back to that month). Service role
-- (after the app checked who asks).
create or replace function public.take_ai_writes(p_business_id uuid, p_writes integer)
returns table (left_count integer, month date)
language plpgsql
security definer
set search_path = ''
as $$
-- "month" in the statements is plan_usage's column (the output column is set by return query only).
#variable_conflict use_column
declare
  v_plan   public.plans;
  v_month  date;
  v_used   integer;
begin
  if not private.is_service_role() then
    raise exception 'Only the server uses the AI allowance' using errcode = 'insufficient_privilege';
  end if;
  if coalesce(p_writes, 0) not between 1 and 20 then
    raise exception 'between 1 and 20 posts at a time' using errcode = 'invalid_parameter_value';
  end if;
  if not exists (select 1 from public.businesses b where b.id = p_business_id and b.status = 'active') then
    raise exception 'business % is not active', p_business_id using errcode = 'insufficient_privilege';
  end if;

  v_plan := private.plan_in_effect(p_business_id);
  v_month := private.business_month(p_business_id, now());
  -- One business at a time: two clicks cannot both take the last ones.
  perform pg_advisory_xact_lock(hashtextextended('ai-writes:' || p_business_id::text, 0));
  v_used := private.ai_writes_used(p_business_id, v_month);
  if v_plan.ai_writes is not null and v_used + p_writes > v_plan.ai_writes then
    raise exception '%', format(
      'Your %s plan includes %s AI-written posts a month%s. Choose a bigger plan in Plan & billing for more.',
      v_plan.name, v_plan.ai_writes,
      case when v_used >= v_plan.ai_writes then ' and they are used up' else format(' and %s are left', v_plan.ai_writes - v_used) end
    ) using errcode = 'HB402';
  end if;

  insert into public.plan_usage as u (business_id, month, ai_writes)
  values (p_business_id, v_month, p_writes)
  on conflict (business_id, month) do update set ai_writes = u.ai_writes + excluded.ai_writes;
  return query select case when v_plan.ai_writes is null then null else v_plan.ai_writes - v_used - p_writes end, v_month;
end;
$$;

comment on function public.take_ai_writes(uuid, integer) is
  'Takes AI-written posts from the month''s allowance (HB402 when not left); returns what is left (null: no limit) and that month. Service role.';

-- After Claude wrote, or failed: gives back to the month they were taken from
-- what was not written, and adds what it cost (to that month too).
create or replace function public.settle_ai_writes(p_business_id uuid, p_month date, p_taken integer, p_written integer, p_cost_usd numeric)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_back integer := greatest(coalesce(p_taken, 0) - greatest(coalesce(p_written, 0), 0), 0);
begin
  if not private.is_service_role() then
    raise exception 'Only the server uses the AI allowance' using errcode = 'insufficient_privilege';
  end if;
  if p_month is null or p_month <> date_trunc('month', p_month)::date then
    raise exception 'the first day of a month' using errcode = 'invalid_parameter_value';
  end if;
  insert into public.plan_usage as u (business_id, month, ai_cost_usd)
  values (p_business_id, p_month, greatest(coalesce(p_cost_usd, 0), 0))
  on conflict (business_id, month)
  do update set ai_writes   = greatest(u.ai_writes - v_back, 0),
                ai_cost_usd = u.ai_cost_usd + excluded.ai_cost_usd;
end;
$$;

comment on function public.settle_ai_writes(uuid, date, integer, integer, numeric) is
  'After the AI wrote (or failed): gives back the posts not written to the month they were taken from, and adds the cost. Service role.';


-- =============================================================================
-- 4. What owners and the platform admin see
-- =============================================================================

-- As in 20261209200000_whatsapp_assistant.sql, plus the AI-written posts.
create or replace function public.plan_overview(p_business_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_plan    public.plans;
  v_bp      public.business_plans;
  v_month   date;
begin
  if not (p_business_id = any (private.business_ids()) or private.is_platform_admin() or private.is_service_role()) then
    raise exception 'Only members of the business can see its plan' using errcode = 'insufficient_privilege';
  end if;
  select * into v_bp from public.business_plans bp where bp.business_id = p_business_id;
  if not found then
    raise exception 'business % does not exist', p_business_id using errcode = 'no_data_found';
  end if;
  v_plan := private.plan_in_effect(p_business_id);
  v_month := private.business_month(p_business_id, now());

  return jsonb_build_object(
    'plan', to_jsonb(v_plan),
    'paid_plan_code', v_bp.plan_code,
    'paid_until', v_bp.paid_until,
    'extra_messages', v_bp.extra_messages,
    'month', v_month,
    'payments_ready', private.payments_ready(),
    'ai_ready', private.ai_ready(),
    'assistant_enabled', coalesce((select s.assistant_enabled from public.business_settings s where s.business_id = p_business_id), false),
    'usage', jsonb_build_object(
      'customers', (select count(*) from public.contacts c where c.business_id = p_business_id),
      'campaign_messages', private.campaign_messages_used(p_business_id, v_month),
      'team_members', (select count(*) from public.business_members m
                        where m.business_id = p_business_id
                          and not exists (select 1 from public.platform_admins a where a.user_id = m.user_id)),
      'posts', private.posts_in_month(p_business_id, v_month),
      'ai_replies', private.ai_replies_used(p_business_id, v_month),
      'ai_writes', private.ai_writes_used(p_business_id, v_month)
    )
  );
end;
$$;

drop function public.ai_usage_by_client(date);

create function public.ai_usage_by_client(p_month date)
returns table (
  business_id uuid, business_name text, plan_name text,
  ai_replies integer, ai_replies_limit integer, ai_writes integer, ai_writes_limit integer, ai_cost_usd numeric
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not (private.is_platform_admin() or private.is_service_role()) then
    raise exception 'Only a platform admin can see what the AI costs' using errcode = 'insufficient_privilege';
  end if;
  return query
    select b.id, b.name, p.name, u.ai_replies, p.ai_replies, u.ai_writes, p.ai_writes, u.ai_cost_usd
      from public.plan_usage u
      join public.businesses b on b.id = u.business_id
     cross join lateral private.plan_in_effect(b.id) p
     where u.month = date_trunc('month', p_month)::date
       and (u.ai_replies > 0 or u.ai_writes > 0 or u.ai_cost_usd > 0)
     order by u.ai_cost_usd desc, b.name;
end;
$$;

comment on function public.ai_usage_by_client(date) is
  'Per client, in a month: the assistant''s answers, the AI-written posts, and what the AI cost. Platform admins.';

revoke all on function private.is_post_captions(jsonb), private.ai_writes_used(uuid, date) from public;
-- The table check runs it for whoever writes a post.
grant execute on function private.is_post_captions(jsonb) to authenticated, service_role;

revoke all on function
  public.take_ai_writes(uuid, integer), public.settle_ai_writes(uuid, date, integer, integer, numeric), public.ai_usage_by_client(date)
from public, anon, authenticated, service_role;
grant execute on function public.take_ai_writes(uuid, integer), public.settle_ai_writes(uuid, date, integer, integer, numeric) to service_role;
grant execute on function public.ai_usage_by_client(date) to authenticated, service_role;


-- =============================================================================
-- 5. Replies to comments: the start of the platform's own text
-- =============================================================================

-- As in 20261204233000_comment_replies.sql, with the caption of the comment's
-- platform (its own text, else the main caption) for the WhatsApp message.
create or replace function public.claim_comment_replies(p_limit integer default 20, p_ids bigint[] default null)
returns table (
  id                 bigint,
  business_id        uuid,
  post_id            uuid,
  platform           text,
  comment_id         text,
  parent_comment_id  text,
  commenter_name     text,
  attempts         smallint,
  message          text,
  whatsapp_button  boolean,
  public_reply     text,
  caption          text,
  page_id          text,
  whatsapp_number  text,
  language         text
)
language plpgsql
set search_path = ''
as $$
#variable_conflict use_column
begin
  update public.comment_replies r
     set status = 'failed', error = 'Too late: Meta allows a private reply within 7 days of the comment.'
   where r.status in ('pending', 'sending')
     and r.commented_at < now() - interval '7 days';
  -- The post stopped answering comments (switched off, or its words removed): not sent.
  update public.comment_replies r
     set status = 'failed', error = 'Replies to comments were switched off for this post before it went.'
   where r.status in ('pending', 'sending')
     and not exists (select 1 from public.comment_reply_rules rr where rr.post_id = r.post_id and rr.enabled);

  return query
  with picked as (
    select r.id
      from public.comment_replies r
      join public.businesses b on b.id = r.business_id
     where r.status in ('pending', 'sending')
       and r.next_attempt_at <= now()
       and b.status = 'active'
       and (p_ids is null or r.id = any (p_ids))
     order by r.id
     limit p_limit
     for update of r skip locked
  ),
  claimed as (
    update public.comment_replies r
       set status = 'sending', attempts = r.attempts + 1, next_attempt_at = now() + interval '10 minutes'
      from picked p
     where r.id = p.id
    returning r.*
  )
  select c.id, c.business_id, c.post_id, c.platform, c.comment_id, c.parent_comment_id, c.commenter_name, c.attempts,
         rr.message, rr.whatsapp_button, rr.public_reply,
         coalesce(nullif(btrim(sp.captions ->> c.platform), ''), sp.caption),
         s.facebook_page_id, s.whatsapp_display_phone_number, s.customer_language
    from claimed c
    join public.comment_reply_rules rr on rr.post_id = c.post_id
    join public.social_posts sp on sp.id = c.post_id
    join public.business_settings s on s.business_id = c.business_id;
end;
$$;
