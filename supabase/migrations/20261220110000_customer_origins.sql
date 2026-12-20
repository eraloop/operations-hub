-- Which post or ad brought each customer (founder/focus.md, gap a).
--
-- contacts.acquisition_source already says the channel a customer came through (WhatsApp, the booking page, a walk-in, a ?source= tag).
-- This keeps, for a customer whose first message came from a post or an ad, which one:
--   - a Click-to-WhatsApp ad: Meta adds the ad to the message (its id, headline and address);
--   - a comment reply's WhatsApp button: the message it prepares ends with the post's reference ("(ref I3F9A2C1B)": the platform and the
--     first 8 characters of the post's id).
-- First contact only: someone already a customer who later taps an ad is not "brought" by it. The channel then replaces "whatsapp" in
-- acquisition_source (ad, facebook, instagram), so the channel counts say so too. origin_report gives the owner and managers the posts
-- and ads that brought customers, and what those customers have spent since.

create table public.contact_origins (
  contact_id      uuid primary key,
  business_id     uuid not null references public.businesses (id) on delete cascade,
  channel         text not null,
  social_post_id  uuid,
  ad_id           text,
  ad_headline     text,
  source_url      text,
  recorded_at     timestamptz not null default now(),

  constraint contact_origins_channel_valid check (channel in ('ad', 'facebook', 'instagram')),
  constraint contact_origins_texts_valid check (
    (ad_id is null or char_length(ad_id) between 1 and 100)
    and (ad_headline is null or char_length(ad_headline) between 1 and 200)
    and (source_url is null or char_length(source_url) between 1 and 500)
  ),
  constraint contact_origins_contact_fkey foreign key (business_id, contact_id)
    references public.contacts (business_id, id) on delete cascade,
  constraint contact_origins_post_fkey foreign key (business_id, social_post_id)
    references public.social_posts (business_id, id) on delete set null (social_post_id)
);

create index contact_origins_business_idx on public.contact_origins (business_id, recorded_at desc);
create index contact_origins_post_idx on public.contact_origins (social_post_id) where social_post_id is not null;

comment on table public.contact_origins is
  'The post or ad a customer''s first WhatsApp message came from. Written by record_contact_origin (the webhook) only; members read it.';

alter table public.contact_origins enable row level security;
create policy "Members see where their customers came from"
  on public.contact_origins for select to authenticated
  using (business_id = any ((select private.business_ids())::uuid[]));
revoke all on table public.contact_origins from public, anon, authenticated;
grant select on table public.contact_origins to authenticated;
grant all on table public.contact_origins to service_role;

-- No row estimates of other businesses' values (20261216190000).
alter table public.contact_origins
  alter column channel set statistics 0,
  alter column social_post_id set statistics 0,
  alter column ad_id set statistics 0,
  alter column ad_headline set statistics 0,
  alter column source_url set statistics 0;

-- The webhook, for a customer its message has just created: where they came from. The post is found by its reference among the
-- business's own posts (none found: the channel alone is kept). Once per customer. True when recorded.
create or replace function public.record_contact_origin(
  p_contact_id   uuid,
  p_channel      text,
  p_post_hex     text default null,
  p_ad_id        text default null,
  p_ad_headline  text default null,
  p_source_url   text default null
)
returns boolean
language plpgsql
set search_path = ''
as $$
declare
  v_business uuid;
  v_post     uuid;
  v_recorded boolean;
begin
  if p_channel is null or p_channel not in ('ad', 'facebook', 'instagram') then
    raise exception 'Not a channel' using errcode = 'invalid_parameter_value';
  end if;
  select c.business_id into v_business from public.contacts c where c.id = p_contact_id;
  if v_business is null then
    return false;
  end if;
  if p_post_hex ~ '^[0-9a-f]{8}$' then
    select sp.id into v_post
      from public.social_posts sp
     where sp.business_id = v_business
       and left(replace(sp.id::text, '-', ''), 8) = p_post_hex
     order by sp.created_at desc
     limit 1;
  end if;

  insert into public.contact_origins (contact_id, business_id, channel, social_post_id, ad_id, ad_headline, source_url)
  values (
    p_contact_id, v_business, p_channel, v_post,
    left(nullif(btrim(p_ad_id), ''), 100), left(nullif(btrim(p_ad_headline), ''), 200), left(nullif(btrim(p_source_url), ''), 500)
  )
  on conflict (contact_id) do nothing;
  v_recorded := found;

  if v_recorded then
    update public.contacts
       set acquisition_source = p_channel
     where id = p_contact_id
       and (acquisition_source is null or acquisition_source = 'whatsapp');
  end if;
  return v_recorded;
end;
$$;

revoke all on function public.record_contact_origin(uuid, text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.record_contact_origin(uuid, text, text, text, text, text) to service_role;

-- The posts and ads that brought customers since p_since (null: ever), the most first (the owner or a manager of the business): how
-- many customers, and what they have spent with the business since (the contact's running total). A post that was deleted, or a
-- reference no post matched, is counted under its channel alone.
create or replace function public.origin_report(p_since timestamptz default null)
returns table (
  channel         text,
  social_post_id  uuid,
  post_caption    text,
  ad_id           text,
  ad_headline     text,
  customers       integer,
  spent           bigint
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_business uuid := private.current_business_id();
begin
  if v_business is null or not (v_business = any (private.managed_business_ids())) then
    raise exception 'Only the owner or a manager sees this' using errcode = 'insufficient_privilege';
  end if;
  return query
    select o.channel,
           o.social_post_id,
           left(nullif(btrim(max(sp.caption)), ''), 120),
           o.ad_id,
           max(o.ad_headline),
           count(*)::integer,
           coalesce(sum(c.total_spent_amount), 0)::bigint
      from public.contact_origins o
      join public.contacts c on c.business_id = o.business_id and c.id = o.contact_id
      left join public.social_posts sp on sp.business_id = o.business_id and sp.id = o.social_post_id
     where o.business_id = v_business
       and (p_since is null or o.recorded_at >= p_since)
     group by o.channel, o.social_post_id, o.ad_id
     order by count(*) desc, coalesce(sum(c.total_spent_amount), 0) desc, o.channel, o.ad_id nulls last
     limit 20;
end;
$$;

revoke all on function public.origin_report(timestamptz) from public, anon;
grant execute on function public.origin_report(timestamptz) to authenticated;
