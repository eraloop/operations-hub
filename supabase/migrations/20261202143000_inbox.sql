-- =============================================================================
-- WhatsApp inbox (PROJECT_SPEC.md, Module C, Step 4.2)
-- =============================================================================
-- Functions behind the 2-pane inbox. inbox_conversations, ensure_conversation
-- and inbox_unread_total are SECURITY INVOKER, so Row-Level Security decides
-- what they see. mark_conversation_read is SECURITY DEFINER because staff have
-- no UPDATE privilege on messages; it checks that the thread is one of the
-- caller's business itself and only flips inbound messages from 'received' to
-- 'read'.
-- =============================================================================


-- =============================================================================
-- 1. Conversation list
-- =============================================================================

-- Threads sort by their last message; a thread opened from a contact page
-- (no messages yet) sorts by when it was opened.
create index conversations_sort_idx
  on public.conversations (business_id, (coalesce(last_message_at, created_at)) desc, id desc);

-- "%text%" for ILIKE/LIKE, with the user's %, _ and \ matched literally.
create or replace function private.contains_pattern(p_text text)
returns text
language sql
immutable
set search_path = ''
as $$
  select '%' || replace(replace(replace(p_text, '\', '\\'), '%', '\%'), '_', '\_') || '%';
$$;

create or replace function public.inbox_conversations(
  p_view            text        default 'active',
  p_search          text        default null,
  p_tag             text        default null,
  p_conversation_id uuid        default null,
  p_before_at       timestamptz default null,
  p_before_id       uuid        default null,
  p_limit           integer     default 30
)
returns table (
  id                       uuid,
  contact_id               uuid,
  sort_at                  timestamptz,
  last_message_at          timestamptz,
  last_message_preview     text,
  last_message_direction   public.message_direction,
  unread_count             integer,
  is_archived              boolean,
  display_name             text,
  phone_e164               text,
  whatsapp_user_id         text,
  whatsapp_username        text,
  tags                     text[],
  marketing_opt_in         boolean,
  last_customer_message_at timestamptz
)
language sql
stable
set search_path = ''
as $$
  with search as (
    select nullif(btrim(regexp_replace(coalesce(p_search, ''), '\s+', ' ', 'g')), '') as words,
           regexp_replace(coalesce(p_search, ''), '\D', '', 'g')                       as digits
  )
  select c.id,
         c.contact_id,
         coalesce(c.last_message_at, c.created_at),
         c.last_message_at,
         c.last_message_preview,
         c.last_message_direction,
         c.unread_count,
         c.is_archived,
         coalesce(ct.full_name, ct.whatsapp_profile_name, ct.phone_e164, '@' || ct.whatsapp_username, 'Unknown'),
         ct.phone_e164,
         ct.whatsapp_user_id,
         ct.whatsapp_username,
         ct.tags,
         ct.marketing_opt_in,
         ct.last_customer_message_at
    from public.conversations c
    join public.contacts ct on ct.id = c.contact_id
   cross join search s
   where case
           -- One thread by id (Realtime refreshes), whatever the filters.
           when p_conversation_id is not null then c.id = p_conversation_id
           else
             case p_view
               when 'archived' then c.is_archived
               when 'unread'   then c.unread_count > 0 and not c.is_archived
               else not c.is_archived
             end
             and (
               s.words is null
               or ct.full_name             ilike private.contains_pattern(s.words)
               or ct.whatsapp_profile_name ilike private.contains_pattern(s.words)
               or ct.whatsapp_username     ilike private.contains_pattern(s.words)
               or ct.email                 ilike private.contains_pattern(s.words)
               or (length(s.digits) >= 3 and ct.phone_e164 like '%' || s.digits || '%')
             )
             and (p_tag is null or ct.tags @> array[p_tag])
             and (
               p_before_at is null
               or (coalesce(c.last_message_at, c.created_at), c.id)
                  < (p_before_at, coalesce(p_before_id, 'ffffffff-ffff-ffff-ffff-ffffffffffff'::uuid))
             )
         end
   order by coalesce(c.last_message_at, c.created_at) desc, c.id desc
   limit least(greatest(coalesce(p_limit, 30), 1), 100);
$$;

comment on function public.inbox_conversations(text, text, text, uuid, timestamptz, uuid, integer) is
  'Inbox threads with their contact, newest first. p_view: active | unread | archived. Keyset paging with '
  'p_before_at/p_before_id (sort_at and id of the last row shown). p_conversation_id returns that one thread.';


-- =============================================================================
-- 2. Reading, opening and counting threads
-- =============================================================================

create or replace function public.mark_conversation_read(p_conversation_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_wamid text;
begin
  if not exists (
    select 1 from public.conversations c
     where c.id = p_conversation_id
       and c.business_id = any (private.business_ids())
  ) then
    raise exception 'Only members of the business can read its conversations' using errcode = 'insufficient_privilege';
  end if;

  update public.conversations
     set unread_count = 0
   where id = p_conversation_id
     and unread_count > 0;

  with marked as (
    update public.messages m
       set status = 'read'
     where m.conversation_id = p_conversation_id
       and m.direction = 'inbound'
       and m.status = 'received'
    returning m.wamid, m.message_at
  )
  select marked.wamid into v_wamid
    from marked
   where marked.wamid is not null
   order by marked.message_at desc
   limit 1;

  return v_wamid;
end;
$$;

comment on function public.mark_conversation_read(uuid) is
  'Clears the unread counter and marks inbound messages read. Returns the newest wamid that was unread '
  '(send it to Meta as the read receipt), or null when nothing was unread.';

create or replace function public.ensure_conversation(p_contact_id uuid)
returns uuid
language plpgsql
set search_path = ''
as $$
declare
  v_id uuid;
begin
  insert into public.conversations (contact_id) -- its business comes from the contact
  values (p_contact_id)
  on conflict on constraint conversations_contact_id_key do nothing
  returning id into v_id;

  if v_id is null then
    select c.id into v_id from public.conversations c where c.contact_id = p_contact_id;
  end if;
  return v_id;
end;
$$;

comment on function public.ensure_conversation(uuid) is
  'The contact''s conversation, created when it does not exist yet (e.g. "Message" on a contact page).';

create or replace function public.inbox_unread_total()
returns bigint
language sql
stable
set search_path = ''
as $$
  select coalesce(sum(c.unread_count), 0)::bigint
    from public.conversations c
   where not c.is_archived;
$$;

comment on function public.inbox_unread_total() is 'Unread inbound messages across threads that are not archived.';


-- =============================================================================
-- 3. Privileges
-- =============================================================================

-- For members: which rows they see is up to Row-Level Security, which the
-- service role bypasses, so these would mix every business's rows for it.
revoke all on function
  private.contains_pattern(text),
  public.inbox_conversations(text, text, text, uuid, timestamptz, uuid, integer),
  public.mark_conversation_read(uuid),
  public.ensure_conversation(uuid),
  public.inbox_unread_total()
from public, anon, service_role;

grant execute on function private.contains_pattern(text) to authenticated;

grant execute on function
  public.inbox_conversations(text, text, text, uuid, timestamptz, uuid, integer),
  public.mark_conversation_read(uuid),
  public.ensure_conversation(uuid),
  public.inbox_unread_total()
to authenticated;
grant execute on function public.ensure_conversation(uuid) to service_role; -- of one contact
