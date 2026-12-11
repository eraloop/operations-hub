-- =============================================================================
-- Step 11b: the WhatsApp community, its updates.
--
-- The team writes an update once (a text, a photo if they like). It goes to
-- every member, one by one, as a campaign to the built-in group "community"
-- with the standard marketing template hub_community_update (the update in the
-- middle of its text); the same words and photo can go out as a post on the
-- business's social pages at the same time; and the admin shares it into their
-- own WhatsApp group with one tap (the app opens WhatsApp; nothing is posted to
-- groups by the API). An update keeps what was written and which campaign and
-- post carried it.
-- =============================================================================


-- =============================================================================
-- 1. Community members as a built-in group (campaigns, automations, counts)
-- =============================================================================

-- As in 20261209220100_customer_intelligence.sql, with 'community'.
create or replace function private.is_group_key(p_key text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select p_key in ('vip', 'regular', 'new', 'due', 'at_risk', 'lost', 'never', 'community');
$$;

-- As in 20261209220100_customer_intelligence.sql, plus 'community': a member of the business's WhatsApp
-- community (marketing consent is checked where messages go, as for every group). Security definer: the
-- membership is read by its key, not through the members' row-level security once per contact (callers
-- already hold the contact row, which their own security gave them).
create or replace function private.builtin_groups(p_contact public.contacts, p_insight public.customer_insights)
returns text[]
language sql
stable
security definer
set search_path = ''
as $$
  select array_remove(array[
    case when p_insight.value_tier = 'vip' then 'vip' end,
    case when p_insight.visits_12m >= 3 and p_insight.risk_level in ('booked', 'on_track', 'due') then 'regular' end,
    case when p_insight.first_visit_at > now() - interval '30 days' then 'new' end,
    case when p_insight.risk_level = 'due' then 'due' end,
    case when p_insight.risk_level = 'at_risk' then 'at_risk' end,
    case when p_insight.risk_level = 'lost' then 'lost' end,
    case when p_contact.total_visits_count = 0 then 'never' end,
    case when exists (
      select 1 from public.community_members m
       where m.business_id = p_contact.business_id and m.contact_id = p_contact.id and m.status = 'member'
    ) then 'community' end
  ], null);
$$;


-- =============================================================================
-- 2. STOP always stops
-- =============================================================================

-- The community's messages say "Reply STOP to leave": STOP works whatever opt-out words the owner keeps.
-- As in 20261202101153_operations_hub_schema.sql, plus STOP.
create or replace function private.messages_opt_out_keywords()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_text text;
begin
  -- Compare ignoring case, accents, surrounding whitespace and punctuation ("Stop!" = STOP, "Arrêt" = ARRET).
  v_text := private.fold_keyword(new.content);
  if v_text = '' then
    return null;
  end if;

  if v_text = 'STOP' or exists (
    select 1
      from public.business_settings s
     cross join lateral unnest(s.opt_out_keywords) as k(keyword)
     where s.business_id = new.business_id
       and private.fold_keyword(k.keyword) = v_text
  ) then
    update public.contacts ct
       set marketing_opt_in = false
      from public.conversations c
     where c.id = new.conversation_id
       and ct.id = c.contact_id
       and ct.marketing_opt_in;
  end if;

  return null;
end;
$$;

-- As in 20261210180000_wanted_list.sql, plus STOP.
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
  if v_text = '' or not (v_text = 'STOP' or exists (
    select 1
      from public.business_settings s
     cross join lateral unnest(s.opt_out_keywords) as k(keyword)
     where s.business_id = new.business_id
       and private.fold_keyword(k.keyword) = v_text
  )) then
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


-- =============================================================================
-- 3. Updates
-- =============================================================================

create table public.community_updates (
  id              uuid primary key default gen_random_uuid(),
  business_id     uuid not null default private.current_business_id() references public.businesses (id) on delete cascade,
  -- What was written (members read it as one paragraph inside the template).
  body            text not null,
  photo_url       text,
  -- What carried it: the campaign to the members, the post on the social pages (either may be absent).
  campaign_id     uuid,
  social_post_id  uuid,
  created_by      uuid default auth.uid() references auth.users (id) on delete set null,
  created_at      timestamptz not null default now(),

  constraint community_updates_business_id_id_key unique (business_id, id),
  constraint community_updates_campaign_fkey foreign key (business_id, campaign_id)
    references public.campaigns (business_id, id) on delete set null (campaign_id),
  constraint community_updates_post_fkey foreign key (business_id, social_post_id)
    references public.social_posts (business_id, id) on delete set null (social_post_id),
  constraint community_updates_body_valid check (body = btrim(body) and char_length(body) between 1 and 700),
  constraint community_updates_photo_valid check (photo_url is null or (photo_url ~ '^https://' and char_length(photo_url) <= 2048))
);

create index community_updates_business_idx on public.community_updates (business_id, created_at desc);
create index community_updates_campaign_idx on public.community_updates (campaign_id) where campaign_id is not null;
create index community_updates_post_idx on public.community_updates (social_post_id) where social_post_id is not null;

comment on table public.community_updates is
  'Updates written for the WhatsApp community: the text and photo, and the campaign (to the members) and social post that carried them.';

alter table public.community_updates enable row level security;
create policy "Members see their community updates"
  on public.community_updates for select to authenticated
  using (business_id = any ((select private.business_ids())::uuid[]));
create policy "Members write their community updates"
  on public.community_updates for insert to authenticated
  with check (business_id = any ((select private.business_ids())::uuid[]) and created_by = auth.uid());
create policy "Members delete their community updates"
  on public.community_updates for delete to authenticated
  using (business_id = any ((select private.business_ids())::uuid[]));

revoke all on table public.community_updates from public, anon, authenticated;
grant select, delete on table public.community_updates to authenticated;
grant insert (body, photo_url, campaign_id, social_post_id) on table public.community_updates to authenticated;
grant all on table public.community_updates to service_role;

-- Open screens see a new update.
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime' and not puballtables)
     and not exists (
       select 1 from pg_publication_tables
        where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'community_updates'
     ) then
    alter publication supabase_realtime add table public.community_updates;
  end if;
end;
$$;


-- =============================================================================
-- 4. The update template goes to community members only
-- =============================================================================

-- hub_community_update says "as a member of our WhatsApp community": a campaign with it goes to the group
-- 'community' alone (no tags, no other group), whoever made it (a duplicate too); never an automation or an
-- appointment message.
create or replace function private.community_template_only_for_members()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.template_id is null
     or not exists (select 1 from public.whatsapp_templates t where t.id = new.template_id and t.name = 'hub_community_update') then
    return new;
  end if;
  -- (Campaigns' own columns are read only for a campaign: the other tables have none.)
  if tg_table_name = 'campaigns' then
    if new.target_group = 'community' and new.target_group_id is null and cardinality(new.target_tags) = 0 then
      return new;
    end if;
  end if;
  raise exception 'The community message goes to community members only (send updates from Campaigns → Community)'
    using errcode = 'check_violation', hint = 'community_template';
end;
$$;

create trigger campaigns_community_template
  before insert or update of template_id, target_group, target_group_id, target_tags on public.campaigns
  for each row execute function private.community_template_only_for_members();
create trigger automation_routines_community_template
  before insert or update of template_id on public.automation_routines
  for each row execute function private.community_template_only_for_members();
create trigger appointment_messages_community_template
  before insert or update of template_id on public.appointment_messages
  for each row execute function private.community_template_only_for_members();

revoke all on function private.community_template_only_for_members() from public, anon, authenticated;
