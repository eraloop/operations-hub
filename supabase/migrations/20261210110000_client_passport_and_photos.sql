-- =============================================================================
-- Client passport and before/after photos (step 9b, the beauty pilot)
--
--   1. contacts.care_notes: allergies and sensitivities, for the team only
--      (never sent to the AI assistant, the content studio or Meta), and
--      contacts.preferred_member_id: who usually serves them.
--   2. visit_photos: before and after photos of a visit, kept private in the
--      whatsapp-media bucket under <business>/clients/<contact>/<uuid>.jpg
--      (with a small <uuid>.thumb.jpg for lists) and shown through signed
--      links; at most 12 per visit.
--   3. visits.photos_shareable: the customer agreed that the visit's photos
--      may be used in the business's posts, recorded with who noted it and
--      when (it covers the photos taken by then). The app then makes a draft
--      post from them, copying them to the public bucket under
--      <business>/social/visits/<visit>/; nothing is published without the team.
--   4. When the customer withdraws, or the visit goes with the customer:
--      drafts made from the photos are deleted, published posts are flagged
--      for the team to take down, and the copies are removed.
--   5. A deleted customer's photos are removed from storage, like the files of
--      a deleted conversation (file_removals). Members no longer delete visits
--      by hand (the app never did): a visit goes with its customer.
-- =============================================================================


-- =============================================================================
-- 1. The client passport
-- =============================================================================

alter table public.contacts
  add column care_notes           text,
  add column preferred_member_id  uuid,
  add constraint contacts_care_notes_valid check (care_notes is null or (btrim(care_notes) <> '' and char_length(care_notes) <= 1000)),
  add constraint contacts_preferred_member_fkey foreign key (business_id, preferred_member_id)
    references public.business_members (business_id, user_id) on delete set null (preferred_member_id);

comment on column public.contacts.care_notes is
  'Allergies, sensitivities and similar notes for the team serving the customer. Never sent to the AI assistant, the content studio or Meta.';
comment on column public.contacts.preferred_member_id is
  'The team member who usually serves this customer.';

grant insert (care_notes, preferred_member_id), update (care_notes, preferred_member_id) on table public.contacts to authenticated;
alter table public.contacts alter column care_notes set statistics 0;


-- =============================================================================
-- 2. Before and after photos
-- =============================================================================

alter table public.visits
  add column photos_shareable     boolean not null default false,
  -- Who noted the customer's agreement, and when: it covers the photos taken by then.
  add column photos_shareable_at  timestamptz,
  add column photos_shareable_by  uuid references auth.users (id) on delete set null;

comment on column public.visits.photos_shareable is
  'The customer agreed that this visit''s photos (those taken by photos_shareable_at) may be used in the business''s posts.';

grant update (photos_shareable) on table public.visits to authenticated;

-- Agreed (or agreed again, to newer photos): noted now, by this member. Withdrawn: cleared.
create or replace function private.visit_photo_consent()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.photos_shareable then
    new.photos_shareable_at := now();
    new.photos_shareable_by := auth.uid();
  else
    new.photos_shareable_at := null;
    new.photos_shareable_by := null;
  end if;
  return new;
end;
$$;

create trigger visit_photo_consent
  before update of photos_shareable on public.visits
  for each row execute function private.visit_photo_consent();

create table public.visit_photos (
  id           uuid primary key default gen_random_uuid(),
  business_id  uuid not null default private.current_business_id() references public.businesses (id) on delete cascade,
  visit_id     uuid not null,
  -- The visit's customer (set from the visit): their folder holds the file.
  contact_id   uuid not null,
  kind         text not null,
  path         text not null,
  created_by   uuid default auth.uid() references auth.users (id) on delete set null,
  created_at   timestamptz not null default now(),

  constraint visit_photos_business_id_id_key unique (business_id, id),
  constraint visit_photos_path_key unique (path),
  constraint visit_photos_visit_fkey foreign key (business_id, visit_id)
    references public.visits (business_id, id) on delete cascade,
  constraint visit_photos_contact_fkey foreign key (business_id, contact_id)
    references public.contacts (business_id, id) on delete cascade,
  constraint visit_photos_kind_valid check (kind in ('before', 'after')),
  constraint visit_photos_path_valid check (
    path ~ '^[0-9a-f-]{36}/clients/[0-9a-f-]{36}/[0-9a-f-]{36}\.jpg$'
    and starts_with(path, business_id::text || '/clients/' || contact_id::text || '/')
  )
);

create index visit_photos_visit_idx on public.visit_photos (visit_id, created_at);
create index visit_photos_contact_idx on public.visit_photos (contact_id, created_at desc);

comment on table public.visit_photos is
  'Before and after photos of a visit, in the private whatsapp-media bucket (<business>/clients/<contact>/<uuid>.jpg, and <uuid>.thumb.jpg).';

-- The visit decides the business and the customer; a visit holds 12 photos at
-- most (one photo added at a time per visit, so two devices cannot pass it).
create or replace function private.visit_photos_from_visit()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_visit record;
begin
  select v.business_id, v.contact_id into v_visit from public.visits v where v.id = new.visit_id;
  if not found then
    raise exception 'Visit not found' using errcode = 'foreign_key_violation';
  end if;
  new.business_id := private.business_of_parent(new.business_id, v_visit.business_id, 'visit');
  new.contact_id := v_visit.contact_id;
  perform pg_advisory_xact_lock(hashtextextended('visit_photos:' || new.visit_id::text, 0));
  if (select count(*) from public.visit_photos p where p.visit_id = new.visit_id) >= 12 then
    raise exception 'A visit keeps 12 photos at most' using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

create trigger visit_photos_from_visit
  before insert on public.visit_photos
  for each row execute function private.visit_photos_from_visit();

alter table public.visit_photos enable row level security;
create policy "Members manage their visits' photos"
  on public.visit_photos for all to authenticated
  using (business_id = any ((select private.business_ids())::uuid[]))
  with check (business_id = any ((select private.business_ids())::uuid[]));

revoke all on table public.visit_photos from public, anon, authenticated;
grant select, insert (visit_id, kind, path), delete on table public.visit_photos to authenticated;
grant all on table public.visit_photos to service_role;

-- For the team serving customers now: each one's last completed visit (its
-- services) and latest after photo. Members, through Row-Level Security.
create or replace function public.client_last_visits(p_contact_ids uuid[])
returns table (contact_id uuid, completed_at timestamptz, services text, photo_path text)
language sql
stable
set search_path = ''
as $$
  select c.id, lv.completed_at, lv.services, lp.path
    from unnest(p_contact_ids[1:100]) as c(id)
    left join lateral (
      select v.completed_at,
             (select string_agg(distinct vi.item_name, ', ')
                from public.visit_items vi
               where vi.visit_id = v.id and vi.item_type = 'service') as services
        from public.visits v
       where v.contact_id = c.id
         and v.status = 'completed'
         and v.completed_at is not null
       order by v.completed_at desc
       limit 1
    ) lv on true
    left join lateral (
      select p.path
        from public.visit_photos p
       where p.contact_id = c.id
         and p.kind = 'after'
       order by p.created_at desc
       limit 1
    ) lp on true
   where lv.completed_at is not null or lp.path is not null;
$$;

comment on function public.client_last_visits(uuid[]) is
  'Each customer''s last completed visit and latest after photo (at most 100 customers), for the team serving them.';

-- Photos added on one device appear on the others (members only, by Row-Level Security).
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime' and not puballtables)
     and not exists (
       select 1 from pg_publication_tables
        where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'visit_photos'
     ) then
    alter publication supabase_realtime add table public.visit_photos;
  end if;
end;
$$;


-- =============================================================================
-- 3. Posts made from a visit's photos
-- =============================================================================

alter table public.social_posts
  -- The visit whose photos (copied under <business>/social/visits/<visit>/) the post was made from.
  add column source_visit_id      uuid,
  -- The customer withdrew their agreement after the post was published: the team takes it down.
  add column photos_withdrawn_at  timestamptz,
  add constraint social_posts_source_visit_fkey foreign key (business_id, source_visit_id)
    references public.visits (business_id, id) on delete set null (source_visit_id);

create index social_posts_source_visit_idx on public.social_posts (source_visit_id) where source_visit_id is not null;

comment on column public.social_posts.source_visit_id is
  'The visit whose photos the post was made from, with the customer''s agreement (visits.photos_shareable).';
comment on column public.social_posts.photos_withdrawn_at is
  'When the customer withdrew their agreement to the photos of a post already out: the team takes it down.';

grant insert (source_visit_id) on table public.social_posts to authenticated;

-- A post from a visit's photos needs the customer's agreement when it is made
-- and when it is scheduled or published; once withdrawn, never again.
create or replace function private.social_post_photo_consent()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (tg_op = 'INSERT' or new.status is distinct from old.status)
     and new.status in ('draft', 'scheduled', 'publishing')
     and (new.photos_withdrawn_at is not null
          or (new.source_visit_id is not null
              and not exists (
                select 1 from public.visits v where v.id = new.source_visit_id and v.photos_shareable
              ))) then
    raise exception 'The customer has not agreed to share these photos' using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

create trigger social_post_photo_consent
  before insert or update of status on public.social_posts
  for each row execute function private.social_post_photo_consent();

-- The customer withdrew their agreement, or the visit goes: posts not yet out
-- are deleted, the others flagged for the team, and the copies removed (by the
-- app at once, by the worker in any case).
create or replace function private.withdraw_visit_photos(p_business_id uuid, p_visit_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.social_posts p
   where p.business_id = p_business_id
     and p.source_visit_id = p_visit_id
     and p.status in ('draft', 'scheduled')
     and p.published_at is null
     and p.fb_post_id is null and p.ig_media_id is null and p.tiktok_post_id is null and p.tiktok_publish_id is null
     and p.linkedin_post_id is null and p.website_post_id is null;
  update public.social_posts p
     set photos_withdrawn_at = now()
   where p.business_id = p_business_id
     and p.source_visit_id = p_visit_id
     and p.photos_withdrawn_at is null;
  insert into public.file_removals (business_id, prefix)
  values (p_business_id, p_business_id::text || '/social/visits/' || p_visit_id::text);
end;
$$;

create or replace function private.on_visit_photos_withdrawn()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.withdraw_visit_photos(new.business_id, new.id);
  return null;
end;
$$;

create trigger withdraw_visit_photos
  after update of photos_shareable on public.visits
  for each row
  when (old.photos_shareable and not new.photos_shareable)
  execute function private.on_visit_photos_withdrawn();

-- A visit goes (with its customer): as if withdrawn. Not while the whole
-- business goes: its posts and files go with it.
create or replace function private.on_visit_deleted_photos()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (old.photos_shareable or exists (select 1 from public.social_posts p where p.source_visit_id = old.id))
     and exists (select 1 from public.businesses b where b.id = old.business_id and b.status <> 'deleting') then
    perform private.withdraw_visit_photos(old.business_id, old.id);
  end if;
  return old;
end;
$$;

create trigger withdraw_deleted_visit_photos
  before delete on public.visits
  for each row execute function private.on_visit_deleted_photos();

-- The app never deleted visits; members cannot either: a visit goes with its customer.
revoke delete on table public.visits from authenticated;


-- =============================================================================
-- 4. A deleted customer's photos go too
-- =============================================================================

alter table public.file_removals
  drop constraint file_removals_prefix_valid,
  add constraint file_removals_prefix_valid check (
    prefix ~ '^[0-9a-f-]{36}/((inbound|outbound|clients)/[0-9a-f-]{36}|social/visits/[0-9a-f-]{36})$'
    and starts_with(prefix, business_id::text || '/')
  );

comment on table public.file_removals is
  'Folders the worker removes from storage: of deleted conversations and customers (private bucket), and copies of a visit''s photos made for posts (public bucket). Service role only.';

create or replace function private.queue_client_files()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- Not while the whole business goes: its files are removed with it.
  if exists (select 1 from public.businesses b where b.id = old.business_id and b.status <> 'deleting') then
    insert into public.file_removals (business_id, prefix)
    values (old.business_id, old.business_id::text || '/clients/' || old.id::text);
  end if;
  return null;
end;
$$;

create trigger queue_client_files
  after delete on public.contacts
  for each row execute function private.queue_client_files();


-- =============================================================================
-- 5. Privileges
-- =============================================================================

revoke all on function
  private.visit_photo_consent(),
  private.visit_photos_from_visit(),
  private.social_post_photo_consent(),
  private.withdraw_visit_photos(uuid, uuid),
  private.on_visit_photos_withdrawn(),
  private.on_visit_deleted_photos(),
  private.queue_client_files()
from public;
grant execute on function
  private.visit_photo_consent(),
  private.visit_photos_from_visit(),
  private.social_post_photo_consent()
to authenticated, service_role;

revoke all on function public.client_last_visits(uuid[]) from public, anon, service_role;
grant execute on function public.client_last_visits(uuid[]) to authenticated;
