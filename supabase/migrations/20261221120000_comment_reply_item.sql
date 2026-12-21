-- =============================================================================
-- The item a post sells, in the reply to its comments
--
--   A post's replies to comments can name one item of the catalog. The reply
--   then says its name and its price as the catalog has them today (a price
--   changed in the catalog is the price people are told), shows its first
--   photo where Meta allows a card (Messenger), says when it is out of stock,
--   and the WhatsApp message they can send names the item.
--
--   An item archived, switched off or removed is left out: the reply goes as
--   before, with the message only.
-- =============================================================================

alter table public.comment_reply_rules
  add column catalog_item_id uuid,
  add constraint comment_reply_rules_item_fkey foreign key (business_id, catalog_item_id)
    references public.catalog_items (business_id, id) on delete set null (catalog_item_id);

alter table public.comment_reply_rules alter column catalog_item_id set statistics 0;

create index comment_reply_rules_item_idx on public.comment_reply_rules (catalog_item_id) where catalog_item_id is not null;

comment on column public.comment_reply_rules.catalog_item_id is
  'The item the post sells: its name, price, first photo and stock go into the reply, as the catalog has them when it goes.';

grant insert (catalog_item_id), update (catalog_item_id) on table public.comment_reply_rules to authenticated;

-- As in 20261216150000_post_kit.sql, the item counted as part of what is said: while posts are checked first, the owner or
-- a manager chooses it.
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
     and (new.keywords, new.message, new.whatsapp_button, new.public_reply, new.catalog_item_id)
         is not distinct from (old.keywords, old.message, old.whatsapp_button, old.public_reply, old.catalog_item_id)
     and (new.enabled = old.enabled or not new.enabled) then
    return new;
  end if;
  raise exception 'The owner or a manager writes what is said in reply to comments'
    using errcode = 'check_violation', hint = 'approval_needed';
end;
$$;

-- As in 20261209210000_content_studio.sql, with the item (when it is still for sale). Its return changes: dropped first.
drop function public.claim_comment_replies(integer, bigint[]);

create function public.claim_comment_replies(p_limit integer default 20, p_ids bigint[] default null)
returns table (
  id                  bigint,
  business_id         uuid,
  post_id             uuid,
  platform            text,
  comment_id          text,
  parent_comment_id   text,
  commenter_name      text,
  attempts            smallint,
  message             text,
  whatsapp_button     boolean,
  public_reply        text,
  caption             text,
  page_id             text,
  whatsapp_number     text,
  language            text,
  item_name           text,
  item_price_amount   integer,
  item_price_display  text,
  item_image          text,
  item_in_stock       boolean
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
         s.facebook_page_id, s.whatsapp_display_phone_number, s.customer_language,
         ci.name,
         ci.price_amount,
         ci.price_display::text,
         nullif(btrim(ci.image_urls[1]), ''),
         case when ci.id is null then null else (ci.item_type = 'service' or ci.in_stock) end
    from claimed c
    join public.comment_reply_rules rr on rr.post_id = c.post_id
    join public.social_posts sp on sp.id = c.post_id
    join public.business_settings s on s.business_id = c.business_id
    left join public.catalog_items ci
           on ci.business_id = rr.business_id
          and ci.id = rr.catalog_item_id
          and ci.is_active
          and ci.archived_at is null;
end;
$$;

comment on function public.claim_comment_replies(integer, bigint[]) is
  'Server and worker: replies to send now, with the post''s message, its item (name, price, first photo, stock) and the business''s Page and WhatsApp number. Service role only.';

revoke all on function public.claim_comment_replies(integer, bigint[]) from public, anon, authenticated;
grant execute on function public.claim_comment_replies(integer, bigint[]) to service_role;
