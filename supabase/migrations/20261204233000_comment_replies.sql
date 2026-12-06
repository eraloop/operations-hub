-- =============================================================================
-- Replies to comments on posts
-- =============================================================================
-- While writing a post, the team can choose words ("how much", "price",
-- "combien"…) and a message. Anyone who comments one of those words on the post
-- gets the message privately (Messenger for Facebook, Instagram messages for
-- Instagram), once, through Meta's private replies, which allow one message per
-- comment within 7 days of it. A public answer under the comment ("We've sent you
-- a message") can go with it. The words match whatever the case, accents and
-- punctuation, anywhere in the comment, as whole words. The business's own
-- comments are left alone, and someone who already got the message for a post
-- does not get it again.
--
-- The webhook (Page field "feed", Instagram field "comments") records the
-- comments that match; the server sends at once, and the worker (job
-- comment_replies) retries what could not go yet. What was sent is kept 90 days.
-- =============================================================================


-- =============================================================================
-- 1. What a post answers
-- =============================================================================

-- For the foreign keys below: a rule or a reply belongs to the post's business.
alter table public.social_posts add constraint social_posts_business_id_id_key unique (business_id, id);

-- Security definer: the table's check runs it for whoever writes, and fold_keyword is not theirs to call.
create or replace function private.valid_reply_keywords(p_keywords text[])
returns boolean
language sql
immutable
security definer
set search_path = ''
as $$
  select cardinality(p_keywords) between 1 and 20
     and not exists (
       select 1
         from unnest(p_keywords) k
        where k is null or k <> btrim(k) or char_length(k) not between 1 and 50 or k ~ '[[:cntrl:]]'
           or private.fold_keyword(k) = ''
     );
$$;

create table public.comment_reply_rules (
  post_id          uuid primary key,
  business_id      uuid not null default private.current_business_id() references public.businesses (id) on delete cascade,
  enabled          boolean not null default true,
  keywords         text[] not null,
  -- 640 characters: what a Messenger message with a button can hold.
  message          text not null,
  -- A "Chat on WhatsApp" button (a link on Instagram) with the business's number.
  whatsapp_button  boolean not null default true,
  -- Said under the comment; null: nothing public.
  public_reply     text,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),

  constraint comment_reply_rules_post_fkey foreign key (business_id, post_id)
    references public.social_posts (business_id, id) on delete cascade,
  constraint comment_reply_rules_keywords_valid check (private.valid_reply_keywords(keywords)),
  constraint comment_reply_rules_message_valid check (btrim(message) <> '' and char_length(message) <= 640),
  constraint comment_reply_rules_public_reply_valid check (
    public_reply is null or (btrim(public_reply) <> '' and char_length(public_reply) <= 300)
  )
);

create index comment_reply_rules_business_id_idx on public.comment_reply_rules (business_id);

create trigger set_updated_at before update on public.comment_reply_rules
  for each row execute function private.set_updated_at();
create trigger keep_business before update of business_id on public.comment_reply_rules
  for each row when (new.business_id is distinct from old.business_id) execute function private.keep_business();

comment on table public.comment_reply_rules is
  'The words that make a post''s commenters get a private message, and the message. Members manage them, before or after publishing.';


-- =============================================================================
-- 2. What was sent to whom
-- =============================================================================

create table public.comment_replies (
  id                   bigint generated always as identity primary key,
  business_id          uuid not null references public.businesses (id) on delete cascade,
  post_id              uuid not null,
  platform             text not null,
  comment_id           text not null,
  -- The comment it answers, when it is itself an answer (Instagram's public answers go under that one).
  parent_comment_id    text,
  -- As Meta names them to the business: a Page-scoped or Instagram-scoped ID.
  commenter_id         text not null,
  commenter_name       text,
  comment_text         text,
  keyword              text not null,
  status               text not null default 'pending',
  public_reply_status  text,
  error                text,
  attempts             smallint not null default 0,
  next_attempt_at      timestamptz not null default now(),
  commented_at         timestamptz not null,
  created_at           timestamptz not null default now(),
  sent_at              timestamptz,

  constraint comment_replies_post_fkey foreign key (business_id, post_id)
    references public.social_posts (business_id, id) on delete cascade,
  constraint comment_replies_comment_key unique (platform, comment_id),
  constraint comment_replies_platform_valid check (platform in ('facebook', 'instagram')),
  constraint comment_replies_status_valid check (status in ('pending', 'sending', 'sent', 'failed')),
  constraint comment_replies_public_valid check (public_reply_status is null or public_reply_status in ('sent', 'failed')),
  constraint comment_replies_sent_valid check ((status = 'sent') = (sent_at is not null))
);

-- Once per person and post (a reply that failed does not count).
create unique index comment_replies_once_per_person on public.comment_replies (post_id, platform, commenter_id)
  where status <> 'failed';
create index comment_replies_post_idx on public.comment_replies (post_id, created_at desc);
create index comment_replies_business_id_idx on public.comment_replies (business_id);
create index comment_replies_due_idx on public.comment_replies (next_attempt_at) where status in ('pending', 'sending');
create index comment_replies_created_at_idx on public.comment_replies (created_at);

create trigger keep_business before update of business_id on public.comment_replies
  for each row when (new.business_id is distinct from old.business_id) execute function private.keep_business();

alter table public.comment_replies
  alter column commenter_id set statistics 0,
  alter column commenter_name set statistics 0,
  alter column comment_text set statistics 0,
  alter column comment_id set statistics 0,
  alter column parent_comment_id set statistics 0,
  alter column keyword set statistics 0;
alter table public.comment_reply_rules
  alter column keywords set statistics 0,
  alter column message set statistics 0,
  alter column public_reply set statistics 0;

comment on table public.comment_replies is
  'Private replies to comments that matched a post''s words, and how they went. Members read them; kept 90 days.';


-- =============================================================================
-- 3. The webhook: a comment arrives
-- =============================================================================

-- Records a comment that asks for the post's message. outcome: queued (reply_id
-- is the reply to send), or why not: no_business, own, no_post, no_rule,
-- no_match, too_old, duplicate.
create or replace function public.record_comment(
  p_platform        text,
  p_account_id      text,
  p_post_ref        text,
  p_comment_id      text,
  p_commenter_id    text,
  p_commenter_name  text,
  p_text            text,
  p_commented_at    timestamptz,
  p_parent_id       text default null
)
returns table (reply_id bigint, outcome text)
language plpgsql
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_business  uuid;
  v_post      uuid;
  v_rule      public.comment_reply_rules;
  v_text      text := ' ' || private.fold_keyword(p_text) || ' ';
  v_keyword   text;
  v_id        bigint;
begin
  if p_platform not in ('facebook', 'instagram') or coalesce(p_comment_id, '') = '' or coalesce(p_commenter_id, '') = '' then
    raise exception 'not a comment' using errcode = 'invalid_parameter_value';
  end if;

  select s.business_id into v_business
    from public.business_settings s
    join public.businesses b on b.id = s.business_id
   where b.status = 'active'
     and ((p_platform = 'facebook' and s.facebook_page_id = p_account_id)
          or (p_platform = 'instagram' and s.instagram_business_account_id = p_account_id));
  if v_business is null then
    return query select null::bigint, 'no_business';
    return;
  end if;
  if p_commenter_id = p_account_id then
    return query select null::bigint, 'own';
    return;
  end if;

  -- A Facebook video is known by its video ID, its post by "<page>_<post>".
  select p.id into v_post
    from public.social_posts p
   where p.business_id = v_business
     and case p_platform
           when 'facebook' then p.fb_post_id in (p_post_ref, split_part(p_post_ref, '_', 2))
           else p.ig_media_id = p_post_ref
         end
   limit 1;
  if v_post is null then
    return query select null::bigint, 'no_post';
    return;
  end if;

  select * into v_rule from public.comment_reply_rules r where r.post_id = v_post and r.enabled;
  if not found then
    return query select null::bigint, 'no_rule';
    return;
  end if;

  select k into v_keyword
    from unnest(v_rule.keywords) with ordinality as w(k, n)
   where position(' ' || private.fold_keyword(k) || ' ' in v_text) > 0
   order by n
   limit 1;
  if v_keyword is null then
    return query select null::bigint, 'no_match';
    return;
  end if;
  if p_commented_at < now() - interval '7 days' then
    return query select null::bigint, 'too_old';
    return;
  end if;

  insert into public.comment_replies (business_id, post_id, platform, comment_id, parent_comment_id, commenter_id, commenter_name, comment_text, keyword, commented_at)
  values (v_business, v_post, p_platform, p_comment_id, nullif(btrim(p_parent_id), ''), p_commenter_id, left(nullif(btrim(p_commenter_name), ''), 200),
          left(p_text, 300), v_keyword, least(coalesce(p_commented_at, now()), now()))
  on conflict do nothing
  returning id into v_id;
  return query select v_id, case when v_id is null then 'duplicate' else 'queued' end;
end;
$$;

comment on function public.record_comment(text, text, text, text, text, text, text, timestamptz, text) is
  'Webhook: records a comment on a post whose words it contains, to answer privately. Service role only.';


-- =============================================================================
-- 4. Sending (the server at once, the worker afterwards)
-- =============================================================================

-- Hands out replies to send: the given ones, or every one that is due. Old ones
-- are given up (Meta: 7 days), stuck ones come back after 10 minutes.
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
         rr.message, rr.whatsapp_button, rr.public_reply, sp.caption,
         s.facebook_page_id, s.whatsapp_display_phone_number, s.customer_language
    from claimed c
    join public.comment_reply_rules rr on rr.post_id = c.post_id
    join public.social_posts sp on sp.id = c.post_id
    join public.business_settings s on s.business_id = c.business_id;
end;
$$;

comment on function public.claim_comment_replies(integer, bigint[]) is
  'Server and worker: replies to send now, with the post''s message and the business''s Page and WhatsApp number. Service role only.';

-- How a send went. Retryable trouble waits 1, 5, 15, then 60 minutes (5 attempts).
create or replace function public.finish_comment_reply(
  p_id             bigint,
  p_sent           boolean,
  p_error          text default null,
  p_retry          boolean default false,
  p_public_status  text default null
)
returns void
language plpgsql
set search_path = ''
as $$
begin
  update public.comment_replies r
     set status              = case
                                 when p_sent then 'sent'
                                 when p_retry and r.attempts < 5 then 'pending'
                                 else 'failed'
                               end,
         sent_at             = case when p_sent then now() end,
         error               = case when p_sent then null else left(p_error, 500) end,
         public_reply_status = coalesce(p_public_status, r.public_reply_status),
         next_attempt_at     = now() + make_interval(mins => (array[1, 5, 15, 60, 60])[least(greatest(r.attempts, 1), 5)])
   where r.id = p_id
     and r.status = 'sending';
end;
$$;

comment on function public.finish_comment_reply(bigint, boolean, text, boolean, text) is
  'Server and worker: what came of sending a private reply (and the public answer). Service role only.';

-- Only when there is something to send (or a send to pick up again).
select cron.schedule('hub-comment-replies', '* * * * *', $job$
  select private.invoke_worker('comment_replies')
   where exists (select 1 from public.comment_replies r join public.businesses b on b.id = r.business_id
                  where r.status in ('pending', 'sending') and r.next_attempt_at <= now() and b.status = 'active')
$job$);
select cron.schedule('hub-forget-comment-replies', '23 3 * * *',
  $job$ delete from public.comment_replies where created_at < now() - interval '90 days' $job$);


-- =============================================================================
-- 5. Row level security and privileges
-- =============================================================================

alter table public.comment_reply_rules enable row level security;
create policy "Members manage comment replies"
  on public.comment_reply_rules for all to authenticated
  using (business_id = any ((select private.business_ids())::uuid[]))
  with check (business_id = any ((select private.business_ids())::uuid[]));
revoke all on table public.comment_reply_rules from public, anon, authenticated;
grant select, delete on table public.comment_reply_rules to authenticated;
grant insert (post_id, enabled, keywords, message, whatsapp_button, public_reply),
      update (enabled, keywords, message, whatsapp_button, public_reply)
   on table public.comment_reply_rules to authenticated;
grant all on table public.comment_reply_rules to service_role;

alter table public.comment_replies enable row level security;
create policy "Members read the replies to comments"
  on public.comment_replies for select to authenticated
  using (business_id = any ((select private.business_ids())::uuid[]));
revoke all on table public.comment_replies from public, anon, authenticated;
grant select on table public.comment_replies to authenticated;
grant all on table public.comment_replies to service_role;

revoke all on function private.valid_reply_keywords(text[]) from public;
grant execute on function private.valid_reply_keywords(text[]) to authenticated, service_role; -- the table's check

revoke all on function
  public.record_comment(text, text, text, text, text, text, text, timestamptz, text),
  public.claim_comment_replies(integer, bigint[]),
  public.finish_comment_reply(bigint, boolean, text, boolean, text)
from public, anon, authenticated;
grant execute on function
  public.record_comment(text, text, text, text, text, text, text, timestamptz, text),
  public.claim_comment_replies(integer, bigint[]),
  public.finish_comment_reply(bigint, boolean, text, boolean, text)
to service_role;
