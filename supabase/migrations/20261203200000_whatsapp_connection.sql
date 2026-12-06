-- =============================================================================
-- Connecting WhatsApp
-- =============================================================================
-- A business connects its own number, in Meta's sign-up window (or a platform
-- admin by hand). The server checks with Meta what was connected, then calls
-- these functions with the service role. A number may stay in use in the
-- WhatsApp Business app on a phone; what is written there shows up here too.
-- =============================================================================


-- =============================================================================
-- 1. The connection
-- =============================================================================

-- What of a set-up goes over to the next connection: the choice made when a
-- business connected for the first time, until its templates are in use.
create or replace function private.unfinished_first_setup(p_setup jsonb)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select case
    when p_setup ? 'automations' and p_setup ->> 'templates' is distinct from 'done'
      then jsonb_build_object('automations', p_setup -> 'automations', 'used', coalesce(p_setup -> 'used', '[]'::jsonb))
    else '{}'::jsonb
  end;
$$;

-- `p_token`: null keeps the access token the business has. `p_automations`: whether
-- the automations start by themselves. Asked when a business connects for the first
-- time; later it keeps what it has.
create or replace function public.save_whatsapp_connection(
  p_business_id           uuid,
  p_account_id            text,
  p_phone_number_id       text,
  p_display_phone_number  text,
  p_via                   text,
  p_on_business_app       boolean default false,
  p_token                 text default null,
  p_access_ends_at        timestamptz default null,
  p_automations           boolean default false
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_before  public.business_settings;
begin
  if not private.is_service_role() then
    raise exception 'WhatsApp is connected by the server' using errcode = 'insufficient_privilege';
  end if;
  -- The lock: not while the business is being deleted or, by its owner, suspended.
  perform 1 from public.businesses b
    where b.id = p_business_id and (b.status = 'active' or (b.status = 'suspended' and p_via = 'manual'))
    for share;
  if not found then
    raise exception 'This business does not exist any more' using errcode = 'no_data_found';
  end if;
  select * into v_before from public.business_settings s where s.business_id = p_business_id for update;

  if p_token is not null then
    perform public.set_business_secret(p_business_id, 'whatsapp_token', p_token);
  end if;
  -- Another account has other templates. Those it has too come back with the next sync.
  update public.whatsapp_templates t
     set status = 'deleted'
   where t.business_id = p_business_id
     and t.status <> 'deleted'
     and v_before.whatsapp_business_account_id is distinct from p_account_id;
  update public.business_settings s
     set whatsapp_business_account_id  = p_account_id,
         whatsapp_phone_number_id      = p_phone_number_id,
         whatsapp_display_phone_number = p_display_phone_number,
         whatsapp_connected_at         = now(),
         whatsapp_connected_via        = p_via,
         whatsapp_on_business_app      = p_on_business_app,
         whatsapp_access_ends_at       = case when p_token is null then s.whatsapp_access_ends_at else p_access_ends_at end,
         whatsapp_setup                = case
           when v_before.whatsapp_connected_at is null and v_before.whatsapp_disconnected_at is null
             then jsonb_build_object('automations', p_automations)
           else private.unfinished_first_setup(v_before.whatsapp_setup)
         end,
         whatsapp_notice               = null,
         whatsapp_disconnected_at      = null,
         whatsapp_disconnect_reason    = null
   where s.business_id = p_business_id;
end;
$$;

comment on function public.save_whatsapp_connection(uuid, text, text, text, text, boolean, text, timestamptz, boolean) is
  'Connects a business with a WhatsApp number. A number, Page or account in use elsewhere fails with SQLSTATE 23505. Service role only.';

-- Null forgets it. Only while the business is connected with that number.
create or replace function public.save_whatsapp_pin(p_business_id uuid, p_phone_number_id text, p_pin text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_settings  public.business_settings;
begin
  if not private.is_service_role() then
    raise exception 'the PIN is stored by the server' using errcode = 'insufficient_privilege';
  end if;
  select * into v_settings from public.business_settings s
   where s.business_id = p_business_id and s.whatsapp_phone_number_id = p_phone_number_id
     for update;
  if not found then
    raise exception 'This number is not connected any more' using errcode = 'no_data_found';
  end if;

  if p_pin is null then
    update public.business_settings s set whatsapp_pin_vault_id = null where s.business_id = p_business_id;
    perform private.forget_secret(v_settings.whatsapp_pin_vault_id);
  else
    update public.business_settings s
       set whatsapp_pin_vault_id = private.put_secret(
             format('business:%s:whatsapp_pin', p_business_id), p_pin, 'Two-step verification PIN of the WhatsApp number')
     where s.business_id = p_business_id;
  end if;
end;
$$;

comment on function public.save_whatsapp_pin(uuid, text, text) is
  'Stores the PIN a WhatsApp number is registered with in Supabase Vault. Service role only.';

-- By its owner, or because Meta says so (`p_reason`). What Meta tells may be about
-- an earlier connection: then nothing happens. Chats, contacts and templates stay.
create or replace function public.disconnect_whatsapp(
  p_business_id  uuid,
  p_reason       text default null,
  p_happened_at  timestamptz default now()
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_settings  public.business_settings;
begin
  if not private.is_service_role() then
    raise exception 'WhatsApp is disconnected by the server' using errcode = 'insufficient_privilege';
  end if;
  select * into v_settings from public.business_settings s where s.business_id = p_business_id for update;
  if not found or (v_settings.whatsapp_phone_number_id is null and v_settings.whatsapp_token_vault_id is null) then
    return false;
  end if;
  if v_settings.whatsapp_connected_at > p_happened_at then
    return false;
  end if;

  update public.business_settings s
     set whatsapp_business_account_id  = null,
         whatsapp_phone_number_id      = null,
         whatsapp_display_phone_number = null,
         whatsapp_connected_at         = null,
         whatsapp_connected_via        = null,
         whatsapp_access_ends_at       = null,
         whatsapp_on_business_app      = false,
         whatsapp_setup                = private.unfinished_first_setup(s.whatsapp_setup),
         whatsapp_notice               = null,
         whatsapp_disconnected_at      = p_happened_at,
         whatsapp_disconnect_reason    = p_reason,
         whatsapp_token_vault_id       = null,
         whatsapp_pin_vault_id         = null,
         token_status        = 'unknown',
         token_expires_at    = null,
         token_scopes        = '{}',
         health_checked_at   = null,
         health_check_result = null
   where s.business_id = p_business_id;
  perform private.forget_secret(v_settings.whatsapp_token_vault_id);
  perform private.forget_secret(v_settings.whatsapp_pin_vault_id);
  return true;
end;
$$;

comment on function public.disconnect_whatsapp(uuid, text, timestamptz) is
  'Forgets a business''s WhatsApp number, access token and PIN. False when there was nothing (any more) to disconnect. Service role only.';


-- =============================================================================
-- 2. A number that is also used on a phone
-- =============================================================================

alter table public.messages
  add column from_business_app  boolean not null default false,
  add column edited_at          timestamptz,
  add column deleted_at         timestamptz;

comment on column public.messages.from_business_app is
  'Written in the WhatsApp Business app on the business''s phone, not here.';
comment on column public.messages.edited_at is
  'When its sender last changed it in WhatsApp.';
comment on column public.messages.deleted_at is
  'When its sender deleted it for everyone in WhatsApp: its text and file are gone here too.';

-- What the business wrote on its phone. Like ingest_whatsapp_message, but the
-- business is the sender: nobody becomes a lead, and the thread is read.
create or replace function public.ingest_whatsapp_echo(
  p_business_id    uuid,
  p_wamid          text,
  p_type           public.message_type,
  p_message_at     timestamptz,
  p_wa_id          text default null,
  p_user_id        text default null,
  p_content        text default null,
  p_payload        jsonb default '{}'::jsonb,
  p_context_wamid  text default null
)
returns table (
  message_id       uuid,
  conversation_id  uuid,
  contact_id       uuid,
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
begin
  if v_phone is null and p_user_id is null then
    raise exception 'message % has no usable recipient id (wa_id: %)', p_wamid, coalesce(p_wa_id, 'none')
      using errcode = 'invalid_parameter_value';
  end if;

  v_contact_id := private.find_whatsapp_contact(p_business_id, p_user_id, p_wa_id);
  if v_contact_id is null then
    insert into public.contacts (business_id, phone_e164, wa_id, whatsapp_user_id)
    values (p_business_id, v_phone, p_wa_id, p_user_id)
    on conflict do nothing
    returning id into v_contact_id;
    if v_contact_id is null then
      -- A concurrent webhook created the contact first.
      v_contact_id := private.find_whatsapp_contact(p_business_id, p_user_id, p_wa_id);
    end if;
  elsif p_user_id is not null then
    update public.contacts c
       set whatsapp_user_id = p_user_id
     where c.id = v_contact_id
       and c.whatsapp_user_id is null
       and not exists (select 1 from public.contacts o where o.business_id = p_business_id and o.whatsapp_user_id = p_user_id);
  end if;
  if v_contact_id is null then
    raise exception 'could not resolve the contact for message %', p_wamid;
  end if;

  insert into public.conversations (contact_id) values (v_contact_id)
  on conflict on constraint conversations_contact_id_key do nothing
  returning id into v_conversation_id;
  if v_conversation_id is null then
    select c.id into v_conversation_id from public.conversations c where c.contact_id = v_contact_id;
  end if;

  insert into public.messages (
    conversation_id, wamid, direction, type, content, payload, status, context_wamid, message_at, from_business_app
  )
  values (
    v_conversation_id, p_wamid, 'outbound', p_type, p_content, coalesce(p_payload, '{}'::jsonb),
    'sent', p_context_wamid, coalesce(p_message_at, now()), true
  )
  on conflict on constraint messages_wamid_key do nothing
  returning id into v_message_id;

  if v_message_id is null then
    select m.id, m.conversation_id into v_message_id, v_conversation_id
      from public.messages m
     where m.business_id = p_business_id and m.wamid = p_wamid;
    return query select v_message_id, v_conversation_id, v_contact_id, false;
    return;
  end if;

  -- Whoever answers on the phone has read what came before.
  update public.conversations c
     set unread_count = 0
   where c.id = v_conversation_id
     and c.unread_count > 0
     and not exists (
       select 1 from public.messages m
        where m.conversation_id = c.id and m.direction = 'inbound' and m.message_at > coalesce(p_message_at, now())
     );
  return query select v_message_id, v_conversation_id, v_contact_id, true;
end;
$$;

comment on function public.ingest_whatsapp_echo(uuid, text, public.message_type, timestamptz, text, text, text, jsonb, text) is
  'Webhook: store a message the business sent from the WhatsApp Business app. Idempotent per wamid. Service role only.';

-- A message changed or deleted for everyone by its sender: the customer
-- (`inbound`) or, on the phone, the business (`outbound`). No row: there is no
-- such message. `media_url`: the file that goes with a deleted one.
create or replace function public.change_whatsapp_message(
  p_business_id  uuid,
  p_wamid        text,
  p_direction    public.message_direction,
  p_change       text,
  p_changed_at   timestamptz,
  p_content      text default null
)
returns table (
  message_id  uuid,
  changed     boolean,
  media_url   text
)
language plpgsql
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_message  public.messages;
begin
  if p_change not in ('edit', 'revoke') then
    raise exception 'unknown change %', p_change using errcode = 'invalid_parameter_value';
  end if;
  select * into v_message from public.messages m
   where m.business_id = p_business_id and m.wamid = p_wamid and m.direction = p_direction
     for update;
  if not found then
    return;
  end if;
  -- Deleted stays deleted; of two changes the later one counts.
  if v_message.deleted_at is not null or (p_change = 'edit' and v_message.edited_at >= p_changed_at) then
    return query select v_message.id, false, null::text;
    return;
  end if;

  if p_change = 'edit' then
    update public.messages m
       set content = coalesce(p_content, m.content), edited_at = p_changed_at
     where m.id = v_message.id;
  else
    update public.messages m
       set content = null, payload = '{}', media_url = null, deleted_at = p_changed_at
     where m.id = v_message.id;
  end if;
  update public.conversations c
     set last_message_preview = case when p_change = 'edit' then left(coalesce(nullif(btrim(p_content), ''), c.last_message_preview), 280)
                                     else 'This message was deleted' end
   where c.id = v_message.conversation_id
     and c.last_message_at = v_message.message_at
     and c.last_message_direction = v_message.direction;
  return query select v_message.id, true, case when p_change = 'revoke' then v_message.media_url end;
end;
$$;

comment on function public.change_whatsapp_message(uuid, text, public.message_direction, text, timestamptz, text) is
  'Webhook: a message its sender edited or deleted in WhatsApp. No row when there is no such message. Service role only.';


-- =============================================================================
-- 3. The set-up's progress, and the standard templates in another language
-- =============================================================================

-- One step of a set-up done (or failed), as long as the business is connected with
-- this number and account. Other steps, and what other set-ups noted meanwhile,
-- stay: `used` (the templates put to use the first time) only grows. False when the
-- connection changed.
create or replace function public.note_whatsapp_setup(
  p_business_id      uuid,
  p_account_id       text,
  p_phone_number_id  text,
  p_step             text,
  p_state            jsonb,
  p_used             text[] default '{}'
)
returns boolean
language plpgsql
set search_path = ''
as $$
begin
  if p_step is null or p_step not in ('subscribe', 'register', 'sync', 'templates') then
    raise exception 'unknown set-up step %', p_step using errcode = '22023';
  end if;
  if p_state is null or not (p_state = '"done"'::jsonb or jsonb_typeof(p_state) = 'object') then
    raise exception 'a step is done or has an error' using errcode = '22023';
  end if;
  update public.business_settings s
     set whatsapp_setup = s.whatsapp_setup
           || jsonb_build_object(p_step, p_state)
           || case
                when s.whatsapp_setup ? 'used' or cardinality(coalesce(p_used, '{}')) > 0 then
                  jsonb_build_object('used', (
                    select coalesce(jsonb_agg(u.name order by u.name), '[]'::jsonb)
                      from (select jsonb_array_elements_text(coalesce(s.whatsapp_setup -> 'used', '[]'::jsonb))
                             union
                            select unnest(coalesce(p_used, '{}'))) u(name)))
                else '{}'::jsonb
              end
   where s.business_id = p_business_id
     and s.whatsapp_business_account_id = p_account_id
     and s.whatsapp_phone_number_id = p_phone_number_id;
  return found;
end;
$$;

comment on function public.note_whatsapp_setup(uuid, text, text, text, jsonb, text[]) is
  'Notes the outcome of one WhatsApp set-up step, keeping the others. False when the business is no longer connected with that number. Service role only.';

-- Once Meta has approved a standard template in the language a business now writes
-- to its customers in, it takes over from the same template in an earlier language
-- wherever the app uses that (automations, appointment messages), with the values
-- of the new language (p_mappings: name -> mapping). Only after a change of language
-- (business_settings.templates_to_switch), and once for each template: what the
-- owner chooses afterwards stays. Nothing happens when the language changed again
-- meanwhile. Returns how many uses moved.
create or replace function public.adopt_standard_templates(p_business_id uuid, p_language text, p_mappings jsonb)
returns integer
language plpgsql
set search_path = ''
as $$
declare
  v_pending   text[];
  v_name      text;
  v_ready     uuid;
  v_count     integer;
  v_moved     integer := 0;
  v_done      text[] := '{}';
begin
  if jsonb_typeof(p_mappings) is distinct from 'object' then
    raise exception 'p_mappings is an object of mappings by template name' using errcode = '22023';
  end if;
  -- The row stays locked until the end: a change of language waits for this, and
  -- one that came first leaves nothing to do here.
  select s.templates_to_switch into v_pending
    from public.business_settings s
   where s.business_id = p_business_id
     and s.customer_language = p_language
     for update;
  if not found or cardinality(v_pending) = 0 then
    return 0;
  end if;
  if '*' = any (v_pending) then
    v_pending := array(select jsonb_object_keys(p_mappings));
  end if;

  foreach v_name in array v_pending loop
    if not p_mappings ? v_name or jsonb_typeof(p_mappings -> v_name) is distinct from 'object' then
      v_done := v_done || v_name; -- not a standard template
      continue;
    end if;
    select t.id into v_ready
      from public.whatsapp_templates t
     where t.business_id = p_business_id
       and t.name = v_name
       and t.language = p_language
       and t.status = 'approved'
     order by t.updated_at desc
     limit 1;
    continue when v_ready is null; -- not approved yet: it switches later

    update public.automation_routines r
       set template_id = v_ready, variable_mapping = p_mappings -> v_name
     where r.business_id = p_business_id
       and r.template_id in (select t.id from public.whatsapp_templates t
                              where t.business_id = p_business_id and t.name = v_name and t.language <> p_language);
    get diagnostics v_count = row_count;
    v_moved := v_moved + v_count;
    update public.appointment_messages m
       set template_id = v_ready, variable_mapping = p_mappings -> v_name
     where m.business_id = p_business_id
       and m.template_id in (select t.id from public.whatsapp_templates t
                              where t.business_id = p_business_id and t.name = v_name and t.language <> p_language);
    get diagnostics v_count = row_count;
    v_moved := v_moved + v_count;
    v_done := v_done || v_name;
  end loop;

  update public.business_settings s
     set templates_to_switch = array(select unnest(v_pending) except select unnest(v_done))
   where s.business_id = p_business_id;
  return v_moved;
end;
$$;

comment on function public.adopt_standard_templates(uuid, text, jsonb) is
  'After a change of customer language: moves the uses of each standard template to its version in the new language once Meta approved it, once. Service role only.';


-- =============================================================================
-- 4. Privileges: service role only
-- =============================================================================

revoke all on function private.forget_secret(uuid), private.unfinished_first_setup(jsonb) from public;

revoke all on function
  public.save_whatsapp_connection(uuid, text, text, text, text, boolean, text, timestamptz, boolean),
  public.save_whatsapp_pin(uuid, text, text),
  public.disconnect_whatsapp(uuid, text, timestamptz),
  public.ingest_whatsapp_echo(uuid, text, public.message_type, timestamptz, text, text, text, jsonb, text),
  public.change_whatsapp_message(uuid, text, public.message_direction, text, timestamptz, text),
  public.note_whatsapp_setup(uuid, text, text, text, jsonb, text[]),
  public.adopt_standard_templates(uuid, text, jsonb)
from public, anon, authenticated;
grant execute on function
  public.save_whatsapp_connection(uuid, text, text, text, text, boolean, text, timestamptz, boolean),
  public.save_whatsapp_pin(uuid, text, text),
  public.disconnect_whatsapp(uuid, text, timestamptz),
  public.ingest_whatsapp_echo(uuid, text, public.message_type, timestamptz, text, text, text, jsonb, text),
  public.change_whatsapp_message(uuid, text, public.message_direction, text, timestamptz, text),
  public.note_whatsapp_setup(uuid, text, text, text, jsonb, text[]),
  public.adopt_standard_templates(uuid, text, jsonb)
to service_role;
