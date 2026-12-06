-- =============================================================================
-- Marketing messages stopped inside WhatsApp
-- =============================================================================
-- Besides texting an opt-out keyword, customers can stop a business's marketing
-- messages in WhatsApp itself. Meta then delivers none, and says so twice: in a
-- user_preferences webhook (stop, later perhaps resume), and as error 131050 on
-- a marketing message sent anyway. Either switches the contact's consent off.
-- A resume gives back the consent a stop took away, never one the customer had
-- not given.
-- =============================================================================


-- =============================================================================
-- 1. Contacts
-- =============================================================================

alter table public.contacts add column marketing_stopped_at timestamptz;

comment on column public.contacts.marketing_stopped_at is
  'Set while a consent is off because the customer stopped marketing messages in WhatsApp. Cleared as soon as they agree again.';
comment on column public.contacts.marketing_opt_in is
  'Required for marketing sends. Defaults to false (explicit consent); cleared automatically by opt-out keywords and by a stop inside WhatsApp.';

-- As in the first migration, plus the last step for marketing_stopped_at.
create or replace function private.contacts_normalize()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.full_name := nullif(btrim(new.full_name), '');
  new.email     := nullif(lower(btrim(new.email)), '');
  new.tags      := coalesce(
    (select array_agg(distinct btrim(tag) order by btrim(tag))
       from unnest(new.tags) as tag
      where btrim(tag) <> ''),
    '{}'::text[]
  );

  if tg_op = 'INSERT' then
    if new.marketing_opt_in then
      new.marketing_opt_in_changed_at := coalesce(new.marketing_opt_in_changed_at, now());
    end if;
  elsif new.marketing_opt_in is distinct from old.marketing_opt_in then
    new.marketing_opt_in_changed_at := now();
  end if;

  if new.marketing_opt_in then
    new.marketing_stopped_at := null;
  end if;

  return new;
end;
$$;


-- =============================================================================
-- 2. Stop and resume
-- =============================================================================

-- Ignored when the consent was given after the stop (an old event delivered late).
create or replace function private.stop_marketing(p_contact_id uuid, p_stopped_at timestamptz)
returns void
language sql
set search_path = ''
as $$
  update public.contacts c
     set marketing_opt_in     = false,
         marketing_stopped_at = p_stopped_at
   where c.id = p_contact_id
     and c.marketing_opt_in
     and (c.marketing_opt_in_changed_at is null or c.marketing_opt_in_changed_at <= p_stopped_at);
$$;

-- Returns the contact id, or null when the customer is not a contact.
create or replace function public.apply_whatsapp_marketing_preference(
  p_business_id uuid,
  p_preference  text,
  p_changed_at  timestamptz,
  p_user_id     text default null,
  p_wa_id       text default null
)
returns uuid
language plpgsql
set search_path = ''
as $$
declare
  v_contact_id  uuid := private.find_whatsapp_contact(p_business_id, p_user_id, p_wa_id);
begin
  if p_preference is null or p_preference not in ('stop', 'resume') then
    raise exception 'unsupported marketing preference %', p_preference using errcode = 'invalid_parameter_value';
  end if;
  if v_contact_id is null then
    return null;
  end if;

  if p_preference = 'stop' then
    perform private.stop_marketing(v_contact_id, p_changed_at);
  else
    update public.contacts c
       set marketing_opt_in = true
     where c.id = v_contact_id
       and c.marketing_stopped_at <= p_changed_at;
  end if;

  return v_contact_id;
end;
$$;

comment on function public.apply_whatsapp_marketing_preference(uuid, text, timestamptz, text, text) is
  'Webhook: a customer stopped or resumed marketing messages in WhatsApp (user_preferences). Service role only.';

-- Error 131050, whichever way it arrives: in a status webhook or as the answer to a send.
create or replace function private.messages_marketing_stopped()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and old.error_code is not distinct from new.error_code then
    return null; -- the same status again
  end if;

  perform private.stop_marketing(c.contact_id, coalesce(new.failed_at, now()))
     from public.conversations c
    where c.id = new.conversation_id;
  return null;
end;
$$;

create trigger messages_marketing_stopped
  after insert or update of error_code on public.messages
  for each row
  when (new.direction = 'outbound' and new.error_code = 131050)
  execute function private.messages_marketing_stopped();


-- =============================================================================
-- 3. Privileges: service role only
-- =============================================================================

revoke all on function
  private.stop_marketing(uuid, timestamptz),
  private.messages_marketing_stopped()
from public;
grant execute on function private.stop_marketing(uuid, timestamptz) to service_role;

revoke all on function public.apply_whatsapp_marketing_preference(uuid, text, timestamptz, text, text)
from public, anon, authenticated;
grant execute on function public.apply_whatsapp_marketing_preference(uuid, text, timestamptz, text, text)
to service_role;
