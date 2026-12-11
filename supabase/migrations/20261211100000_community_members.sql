-- =============================================================================
-- Step 11a: the WhatsApp community, its members.
--
-- A business keeps a community: people who asked to get its news and offers on
-- WhatsApp. They send JOIN (or REJOINDRE) to the business's number (a link or a
-- QR code fills that in for them); the app asks them, naming the business,
-- whether they want its news and offers here, and their tap on "Yes, join" is
-- their agreement: kept with their membership (when, what they tapped) and
-- their marketing consent goes on. The team may add a customer who already
-- agreed to marketing messages. They leave
-- with STOP (any opt-out keyword), a stop of marketing messages in WhatsApp, or
-- when their marketing consent goes off for any reason; the team may also
-- remove them. No group or channel is made at WhatsApp (Meta has none for a
-- community of this size): updates go to each member, one by one (step 11b).
-- =============================================================================


-- =============================================================================
-- 1. The owner's settings
-- =============================================================================

alter table public.business_settings
  add column community_enabled boolean not null default false,
  add column community_name text,
  add column community_welcome text,
  add constraint business_settings_community_name_valid
    check (community_name is null or (community_name = btrim(community_name) and char_length(community_name) between 1 and 60)),
  add constraint business_settings_community_welcome_valid
    check (community_welcome is null or (btrim(community_welcome) <> '' and char_length(community_welcome) <= 500));

comment on column public.business_settings.community_enabled is
  'The WhatsApp community: customers join by sending JOIN and get the business''s updates one by one. The owner''s switch, off by default.';
comment on column public.business_settings.community_name is
  'What the community is called in its messages (null: the business name).';
comment on column public.business_settings.community_welcome is
  'The owner''s own words added to the welcome a new member gets.';

grant update (community_enabled, community_name, community_welcome) on table public.business_settings to authenticated;


-- =============================================================================
-- 2. Members
-- =============================================================================

create table public.community_members (
  business_id      uuid not null default private.current_business_id() references public.businesses (id) on delete cascade,
  contact_id       uuid not null,
  --   member; left.
  status           text not null default 'member',
  joined_at        timestamptz not null default now(),
  --   whatsapp (they sent the join word: their agreement); staff (the team, for a customer who had agreed to
  --   marketing messages already).
  joined_via       text not null,
  joined_by        uuid references auth.users (id) on delete set null,
  -- Their tap on "Yes, join" (their agreement): the message while it is kept, and what stays when it is not.
  join_message_id  uuid,
  join_wamid       text,
  join_text        text,
  join_confirmed_at timestamptz,
  left_at          timestamptz,
  --   stop (their marketing consent went off: STOP, a stop in WhatsApp, the team); staff (the team removed them).
  left_via         text,
  updated_at       timestamptz not null default now(),

  primary key (business_id, contact_id),
  constraint community_members_contact_fkey foreign key (business_id, contact_id)
    references public.contacts (business_id, id) on delete cascade,
  constraint community_members_message_fkey foreign key (business_id, join_message_id)
    references public.messages (business_id, id) on delete set null (join_message_id),
  constraint community_members_status_valid check (status in ('member', 'left')),
  constraint community_members_joined_via_valid check (joined_via in ('whatsapp', 'staff')),
  constraint community_members_left_valid
    check ((status = 'left') = (left_at is not null) and (left_at is null) = (left_via is null)),
  constraint community_members_left_via_valid check (left_via is null or left_via in ('stop', 'staff')),
  constraint community_members_proof_valid
    check (joined_via <> 'whatsapp' or (join_wamid is not null and join_confirmed_at is not null)),
  constraint community_members_join_text_valid check (join_text is null or char_length(join_text) <= 60)
);

create index community_members_member_idx on public.community_members (business_id, joined_at desc) where status = 'member';
create index community_members_left_idx on public.community_members (business_id, left_at desc) where status = 'left';
create index community_members_message_idx on public.community_members (business_id, join_message_id) where join_message_id is not null;
create index community_members_contact_idx on public.community_members (contact_id);

comment on table public.community_members is
  'Who belongs to the business''s WhatsApp community (and who left). Written through join_community / leave_community and the consent trigger.';

create trigger set_updated_at before update on public.community_members for each row execute function private.set_updated_at();

alter table public.community_members enable row level security;
create policy "Members see their community"
  on public.community_members for select to authenticated
  using (business_id = any ((select private.business_ids())::uuid[]));

revoke all on table public.community_members from public, anon, authenticated;
grant select on table public.community_members to authenticated;
grant all on table public.community_members to service_role;

-- Open screens see who joins and leaves.
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime' and not puballtables)
     and not exists (
       select 1 from pg_publication_tables
        where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'community_members'
     ) then
    alter publication supabase_realtime add table public.community_members;
  end if;
end;
$$;


-- =============================================================================
-- 3. Joining and leaving
-- =============================================================================

-- Joins: on WhatsApp (the server, with their tap on "Yes, join" under the question that names the business: an
-- inbound reply of theirs, not deleted; kept as their agreement with its time and words; their marketing consent
-- goes on), or by the team (a customer who agreed to marketing messages already). True when they were not a
-- member. Refused (hint): community_off; no_consent (the team, consent off); not_a_join (not their "Yes, join"
-- tap); stopped_since (they refused marketing messages, stopped them in WhatsApp or left after that tap: a tap
-- handled late never overrides a later STOP).
create or replace function public.join_community(p_contact_id uuid, p_message_id uuid default null)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_contact    public.contacts;
  v_via        text;
  v_status     text;
  v_left       timestamptz;
  v_wamid      text;
  v_text       text;
  v_tapped_at  timestamptz;
begin
  select ct.* into v_contact from public.contacts ct where ct.id = p_contact_id;
  if not found then
    raise exception 'Customer not found' using errcode = 'no_data_found';
  end if;
  if p_message_id is not null then
    if not private.is_service_role() then
      raise exception 'Only the server joins by message' using errcode = 'insufficient_privilege';
    end if;
    v_via := 'whatsapp';
  elsif private.is_service_role() or v_contact.business_id = any (private.business_ids()) then
    v_via := 'staff';
  else
    raise exception 'Customer not found' using errcode = 'no_data_found';
  end if;

  if not coalesce((select s.community_enabled from public.business_settings s where s.business_id = v_contact.business_id), false) then
    raise exception 'The community is off' using errcode = 'check_violation', hint = 'community_off';
  end if;

  -- Then the customer, locked: what changes their consent (STOP, a stop in WhatsApp, the team) takes turns with
  -- joining; read again as it is now.
  select ct.* into v_contact from public.contacts ct where ct.id = p_contact_id for update;
  if not found then
    raise exception 'Customer not found' using errcode = 'no_data_found';
  end if;

  select m.status, m.left_at into v_status, v_left
    from public.community_members m
   where m.business_id = v_contact.business_id and m.contact_id = p_contact_id
     for update;

  if v_via = 'whatsapp' then
    select m.wamid, left(m.payload #>> '{interactive,button_reply,title}', 60), m.message_at
      into v_wamid, v_text, v_tapped_at
      from public.messages m
      join public.conversations c on c.id = m.conversation_id
     where m.id = p_message_id and m.business_id = v_contact.business_id and c.contact_id = p_contact_id
       and m.direction = 'inbound' and m.deleted_at is null and m.wamid is not null
       and m.payload #>> '{interactive,button_reply,id}' like 'join:y%';
    if not found then
      raise exception 'Not their "Yes, join" tap' using errcode = 'check_violation', hint = 'not_a_join';
    end if;
    if (not v_contact.marketing_opt_in and v_contact.marketing_opt_in_changed_at > v_tapped_at)
       or v_contact.marketing_stopped_at > v_tapped_at
       or v_left > v_tapped_at then
      raise exception 'They stopped since' using errcode = 'check_violation', hint = 'stopped_since';
    end if;
    -- They asked for it themselves: their agreement to marketing messages.
    update public.contacts ct set marketing_opt_in = true where ct.id = p_contact_id and not ct.marketing_opt_in;
  elsif not v_contact.marketing_opt_in then
    raise exception 'They have not agreed to marketing messages' using errcode = 'check_violation', hint = 'no_consent';
  end if;

  if v_status = 'member' then
    return false;
  end if;
  insert into public.community_members (business_id, contact_id, joined_via, joined_by, join_message_id, join_wamid, join_text, join_confirmed_at)
  values (v_contact.business_id, p_contact_id, v_via, case when v_via = 'staff' then auth.uid() end,
          p_message_id, v_wamid, v_text, v_tapped_at)
  on conflict (business_id, contact_id) do update
     set status = 'member', joined_at = now(), joined_via = excluded.joined_via, joined_by = excluded.joined_by,
         join_message_id = excluded.join_message_id, join_wamid = excluded.join_wamid, join_text = excluded.join_text,
         join_confirmed_at = excluded.join_confirmed_at, left_at = null, left_via = null;
  return true;
end;
$$;

-- The team removes a member (their marketing consent stays as it is). True when they were a member.
create or replace function public.leave_community(p_contact_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_business uuid;
begin
  select ct.business_id into v_business from public.contacts ct where ct.id = p_contact_id;
  if not found or not (private.is_service_role() or v_business = any (private.business_ids())) then
    raise exception 'Customer not found' using errcode = 'no_data_found';
  end if;
  -- The customer locked (as joining).
  perform 1 from public.contacts ct where ct.id = p_contact_id for update;
  update public.community_members m
     set status = 'left', left_at = now(), left_via = 'staff'
   where m.business_id = v_business and m.contact_id = p_contact_id and m.status = 'member';
  return found;
end;
$$;

-- Their marketing consent goes off (STOP or another opt-out keyword, a stop in WhatsApp or error 131050, the
-- team, the assistant's "no more offers"): they leave the community.
create or replace function private.community_leave_on_stop()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.community_members m
     set status = 'left', left_at = now(), left_via = 'stop'
   where m.business_id = new.business_id and m.contact_id = new.id and m.status = 'member';
  return null;
end;
$$;

create trigger contacts_community_stop
  after update of marketing_opt_in, marketing_stopped_at on public.contacts
  for each row
  when ((old.marketing_opt_in and not new.marketing_opt_in)
        or (old.marketing_stopped_at is null and new.marketing_stopped_at is not null))
  execute function private.community_leave_on_stop();


-- =============================================================================
-- 4. Privileges
-- =============================================================================

revoke all on function
  private.community_leave_on_stop(),
  public.join_community(uuid, uuid),
  public.leave_community(uuid)
from public, anon, authenticated;

-- Members add (as the team) and remove; joining by message is the server's (checked inside).
grant execute on function
  public.join_community(uuid, uuid),
  public.leave_community(uuid)
to authenticated, service_role;
