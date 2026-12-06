-- =============================================================================
-- WhatsApp webhook ingestion (PROJECT_SPEC.md, Step 2)
-- =============================================================================
-- 1. WhatsApp usernames. Since April 2026 every messages webhook carries a
--    business-scoped user ID (BSUID, e.g. US.13491208655302741918). Users who
--    adopt a username can message the business without their phone number
--    being shared: messages[].from and contacts[].wa_id are then omitted, and
--    replies go to the BSUID ("recipient" instead of "to" in the send API).
--    phone_e164 therefore becomes optional when a BSUID is known. When a phone
--    number is present it is still strictly E.164.
--
-- 2. Service-role RPCs used by app/api/webhooks/meta, which has matched the
--    event's phone number to a business (p_business_id). Each call is a single
--    transaction, so concurrent webhooks for a brand-new number cannot create
--    duplicate contacts or conversations, and Meta's redeliveries are no-ops.
--    The same person can be a customer of several businesses: one contact each.
-- =============================================================================


-- =============================================================================
-- 1. Contact identity
-- =============================================================================

alter table public.contacts
  add column whatsapp_user_id  text,
  add column whatsapp_username text,
  alter column phone_e164 drop not null,
  add constraint contacts_whatsapp_user_id_key unique (business_id, whatsapp_user_id),
  add constraint contacts_has_whatsapp_identity check (phone_e164 is not null or whatsapp_user_id is not null);

-- As for the other personal columns (see the first migration).
alter table public.contacts
  alter column whatsapp_user_id set statistics 0,
  alter column whatsapp_username set statistics 0;

comment on column public.contacts.phone_e164 is
  'E.164 number (+<country code><number>). Normalise before writing. Null only for WhatsApp users known solely by their business-scoped user ID.';
comment on column public.contacts.whatsapp_user_id is
  'Business-scoped user ID (BSUID) from Meta, e.g. US.13491208655302741918. Reply with "recipient" set to it when no phone number is known.';
comment on column public.contacts.whatsapp_username is
  'WhatsApp username, when the user has adopted one. Display only.';


-- =============================================================================
-- 2. Internal helpers
-- =============================================================================

-- '+<digits>' when p_wa_id is a phone-based WhatsApp ID, otherwise null.
create or replace function private.whatsapp_phone(p_wa_id text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case when p_wa_id ~ '^[1-9][0-9]{6,14}$' then '+' || p_wa_id end;
$$;

-- BSUID first (it survives username changes), then WhatsApp ID, then phone
-- number (e.g. a contact imported from CSV before they ever wrote in).
create or replace function private.find_whatsapp_contact(p_business_id uuid, p_user_id text, p_wa_id text)
returns uuid
language sql
stable
set search_path = ''
as $$
  select coalesce(
    (select c.id from public.contacts c where c.business_id = p_business_id and c.whatsapp_user_id = p_user_id),
    (select c.id from public.contacts c where c.business_id = p_business_id and c.wa_id = p_wa_id),
    (select c.id from public.contacts c where c.business_id = p_business_id and c.phone_e164 = private.whatsapp_phone(p_wa_id))
  );
$$;


-- =============================================================================
-- 3. Inbound message
-- =============================================================================
-- Resolves (or creates, tagged "New Lead") the contact, ensures the
-- conversation and stores the message. Identifiers learned later (a BSUID for a
-- CSV contact, a phone number for a username-only contact) are filled in, but
-- never taken from another contact.
create or replace function public.ingest_whatsapp_message(
  p_business_id    uuid,
  p_wamid          text,
  p_type           public.message_type,
  p_message_at     timestamptz,
  p_wa_id          text default null,
  p_user_id        text default null,
  p_profile_name   text default null,
  p_username       text default null,
  p_content        text default null,
  p_payload        jsonb default '{}'::jsonb,
  p_context_wamid  text default null
)
returns table (
  message_id       uuid,
  conversation_id  uuid,
  contact_id       uuid,
  contact_created  boolean,
  message_created  boolean
)
language plpgsql
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_phone            text := private.whatsapp_phone(p_wa_id);
  v_contact_id       uuid;
  v_conversation_id  uuid;
  v_message_id       uuid;
  v_contact_created  boolean := false;
begin
  if v_phone is null and p_user_id is null then
    raise exception 'message % has no usable sender id (wa_id: %)', p_wamid, coalesce(p_wa_id, 'none')
      using errcode = 'invalid_parameter_value';
  end if;

  -- 1. Contact
  v_contact_id := private.find_whatsapp_contact(p_business_id, p_user_id, p_wa_id);

  if v_contact_id is null then
    insert into public.contacts (business_id, phone_e164, wa_id, whatsapp_user_id, whatsapp_profile_name, whatsapp_username, tags)
    values (p_business_id, v_phone, p_wa_id, p_user_id, p_profile_name, p_username, array['New Lead'])
    on conflict do nothing
    returning id into v_contact_id;

    v_contact_created := v_contact_id is not null;
    if not v_contact_created then
      -- A concurrent webhook created the contact first.
      v_contact_id := private.find_whatsapp_contact(p_business_id, p_user_id, p_wa_id);
    end if;
  else
    update public.contacts c
       set whatsapp_user_id = case
             when c.whatsapp_user_id is null and p_user_id is not null
              and not exists (select 1 from public.contacts o where o.business_id = p_business_id and o.whatsapp_user_id = p_user_id)
             then p_user_id else c.whatsapp_user_id end,
           wa_id = case
             when c.wa_id is null and p_wa_id is not null
              and not exists (select 1 from public.contacts o where o.business_id = p_business_id and o.wa_id = p_wa_id)
             then p_wa_id else c.wa_id end,
           phone_e164 = case
             when c.phone_e164 is null and v_phone is not null
              and not exists (select 1 from public.contacts o where o.business_id = p_business_id and o.phone_e164 = v_phone)
             then v_phone else c.phone_e164 end,
           whatsapp_profile_name = coalesce(p_profile_name, c.whatsapp_profile_name),
           whatsapp_username     = coalesce(p_username, c.whatsapp_username)
     where c.id = v_contact_id
       and (   (c.whatsapp_user_id is null and p_user_id is not null)
            or (c.wa_id is null and p_wa_id is not null)
            or (c.phone_e164 is null and v_phone is not null)
            or c.whatsapp_profile_name is distinct from coalesce(p_profile_name, c.whatsapp_profile_name)
            or c.whatsapp_username is distinct from coalesce(p_username, c.whatsapp_username));
  end if;

  if v_contact_id is null then
    raise exception 'could not resolve the contact for message %', p_wamid;
  end if;

  -- 2. Conversation (one thread per contact)
  insert into public.conversations (contact_id) values (v_contact_id)
  on conflict on constraint conversations_contact_id_key do nothing
  returning id into v_conversation_id;

  if v_conversation_id is null then
    select c.id into v_conversation_id from public.conversations c where c.contact_id = v_contact_id;
  end if;

  -- 3. Message. Redelivered webhooks hit the wamid constraint and change nothing.
  insert into public.messages (
    conversation_id, wamid, direction, type, content, payload, status, context_wamid, message_at
  )
  values (
    v_conversation_id, p_wamid, 'inbound', p_type, p_content, coalesce(p_payload, '{}'::jsonb),
    'received', p_context_wamid, coalesce(p_message_at, now())
  )
  on conflict on constraint messages_wamid_key do nothing
  returning id into v_message_id;

  if v_message_id is null then
    select m.id, m.conversation_id into v_message_id, v_conversation_id
      from public.messages m
     where m.business_id = p_business_id
       and m.wamid = p_wamid;
    return query select v_message_id, v_conversation_id, v_contact_id, v_contact_created, false;
  else
    return query select v_message_id, v_conversation_id, v_contact_id, v_contact_created, true;
  end if;
end;
$$;

comment on function public.ingest_whatsapp_message(uuid, text, public.message_type, timestamptz, text, text, text, text, text, jsonb, text) is
  'Webhook: store an inbound WhatsApp message, creating the contact ("New Lead") and conversation if needed. Idempotent per wamid. Service role only.';


-- =============================================================================
-- 4. Delivery status
-- =============================================================================
-- Returns the message id, or null when the wamid is unknown (e.g. the status
-- raced ahead of the code that records the send). The status trigger keeps the
-- lifecycle monotonic, so out-of-order and repeated statuses are harmless.
create or replace function public.apply_whatsapp_status(
  p_business_id        uuid,
  p_wamid              text,
  p_status             public.message_status,
  p_status_at          timestamptz,
  p_error_code         integer default null,
  p_error_message      text default null,
  p_recipient_user_id  text default null
)
returns uuid
language plpgsql
set search_path = ''
as $$
declare
  v_message_id       uuid;
  v_conversation_id  uuid;
begin
  if p_status not in ('sent', 'delivered', 'read', 'failed') then
    raise exception 'unsupported delivery status %', p_status using errcode = 'invalid_parameter_value';
  end if;

  update public.messages m
     set status        = p_status,
         sent_at       = case when p_status = 'sent'      then p_status_at else m.sent_at end,
         delivered_at  = case when p_status = 'delivered' then p_status_at else m.delivered_at end,
         read_at       = case when p_status = 'read'      then p_status_at else m.read_at end,
         failed_at     = case when p_status = 'failed'    then p_status_at else m.failed_at end,
         error_code    = case when p_status = 'failed'    then p_error_code else m.error_code end,
         error_message = case when p_status = 'failed'    then p_error_message else m.error_message end
   where m.business_id = p_business_id
     and m.wamid = p_wamid
     and m.direction = 'outbound'
  returning m.id, m.conversation_id into v_message_id, v_conversation_id;

  -- Status webhooks always carry the recipient's BSUID: remember it, so the
  -- contact stays reachable if they later hide their number behind a username.
  if v_message_id is not null and p_recipient_user_id is not null then
    update public.contacts c
       set whatsapp_user_id = p_recipient_user_id
      from public.conversations cv
     where cv.id = v_conversation_id
       and c.id = cv.contact_id
       and c.whatsapp_user_id is null
       and not exists (select 1 from public.contacts o where o.business_id = p_business_id and o.whatsapp_user_id = p_recipient_user_id);
  end if;

  return v_message_id;
end;
$$;

comment on function public.apply_whatsapp_status(uuid, text, public.message_status, timestamptz, integer, text, text) is
  'Webhook: apply a sent/delivered/read/failed status to an outbound message. Returns null for unknown wamids. Service role only.';


-- =============================================================================
-- 5. Identity change (system messages user_changed_number / user_changed_user_id)
-- =============================================================================
-- Moves the contact to its new BSUID / number so history stays on one record.
-- Returns the contact id, or null when the previous identity is unknown.
create or replace function public.apply_whatsapp_identity_change(
  p_business_id       uuid,
  p_previous_user_id  text default null,
  p_user_id           text default null,
  p_wa_id             text default null,
  p_previous_wa_id    text default null
)
returns uuid
language plpgsql
set search_path = ''
as $$
declare
  v_contact_id  uuid := private.find_whatsapp_contact(p_business_id, p_previous_user_id, p_previous_wa_id);
  v_phone       text := private.whatsapp_phone(p_wa_id);
begin
  if v_contact_id is null then
    return null;
  end if;

  update public.contacts c
     set whatsapp_user_id = case
           when p_user_id is not null
            and not exists (select 1 from public.contacts o where o.business_id = p_business_id and o.whatsapp_user_id = p_user_id and o.id <> c.id)
           then p_user_id else c.whatsapp_user_id end,
         wa_id = case
           when p_wa_id is not null
            and not exists (select 1 from public.contacts o where o.business_id = p_business_id and o.wa_id = p_wa_id and o.id <> c.id)
           then p_wa_id else c.wa_id end,
         phone_e164 = case
           when v_phone is not null
            and not exists (select 1 from public.contacts o where o.business_id = p_business_id and o.phone_e164 = v_phone and o.id <> c.id)
           then v_phone else c.phone_e164 end
   where c.id = v_contact_id;

  return v_contact_id;
end;
$$;

comment on function public.apply_whatsapp_identity_change(uuid, text, text, text, text) is
  'Webhook: move a contact to its new BSUID and/or phone number after a user_changed_number or user_changed_user_id system message. Service role only.';


-- =============================================================================
-- 6. Privileges: service role only
-- =============================================================================

revoke all on function private.whatsapp_phone(text), private.find_whatsapp_contact(uuid, text, text) from public;
grant execute on function private.whatsapp_phone(text), private.find_whatsapp_contact(uuid, text, text) to service_role;

revoke all on function
  public.ingest_whatsapp_message(uuid, text, public.message_type, timestamptz, text, text, text, text, text, jsonb, text),
  public.apply_whatsapp_status(uuid, text, public.message_status, timestamptz, integer, text, text),
  public.apply_whatsapp_identity_change(uuid, text, text, text, text)
from public, anon, authenticated;

grant execute on function
  public.ingest_whatsapp_message(uuid, text, public.message_type, timestamptz, text, text, text, text, text, jsonb, text),
  public.apply_whatsapp_status(uuid, text, public.message_status, timestamptz, integer, text, text),
  public.apply_whatsapp_identity_change(uuid, text, text, text, text)
to service_role;
