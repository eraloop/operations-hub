-- What the WhatsApp messages cost, next to what they brought back (founder/competitors.md, idea 3).
--
-- Meta charges per delivered message, by category and by the recipient's country. Its status webhooks say, for each message, whether it
-- was charged and in which category (`pricing`: billable, category, type); this keeps that on the message. Where Meta did not say (a
-- message older than this, or a status that never came), the estimate falls back on what the message was: a template in its category,
-- anything else a service message, of which the first 1,000 a month are free.
--
-- The price is Meta's own rate card for Cameroon ("Rest of Africa", USD, effective 2026-10-01, the same on the card for 2027-01-01):
-- marketing 0.0225, utility 0.004, authentication 0.004, service 0.004, at 612.81 XAF to the dollar (the euro peg, 655.957, over the
-- ECB's 1.0704 USD of 18 December 2026). An estimate: the exact amount is on Meta's bill, in the currency the business pays it in, and
-- a number abroad costs more. Messages sent from the business's own phone (the Today screen, the WhatsApp Business app) cost nothing.

alter table public.messages
  add column billable          boolean,
  add column pricing_category  text,
  add column pricing_type      text,
  add constraint messages_pricing_category_length check (pricing_category is null or char_length(pricing_category) <= 40),
  add constraint messages_pricing_type_length check (pricing_type is null or char_length(pricing_type) <= 40);

alter table public.messages alter column billable set statistics 0;
alter table public.messages alter column pricing_category set statistics 0;
alter table public.messages alter column pricing_type set statistics 0;

comment on column public.messages.billable is 'Meta''s status webhook: whether this message was charged (null: Meta did not say).';
comment on column public.messages.pricing_category is 'Meta''s status webhook: the category it was charged in (marketing, utility, authentication, service…).';
comment on column public.messages.pricing_type is 'Meta''s status webhook: regular, free_customer_service, free_entry_point…';

-- The delivery status, now with what Meta says it charged. (Dropped and made again: Postgres keeps a function with more arguments as a
-- second one beside the first.)
drop function public.apply_whatsapp_status(uuid, text, public.message_status, timestamptz, integer, text, text);

create function public.apply_whatsapp_status(
  p_business_id        uuid,
  p_wamid              text,
  p_status             public.message_status,
  p_status_at          timestamptz,
  p_error_code         integer default null,
  p_error_message      text default null,
  p_recipient_user_id  text default null,
  p_billable           boolean default null,
  p_pricing_category   text default null,
  p_pricing_type       text default null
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
     set status           = p_status,
         sent_at          = case when p_status = 'sent'      then p_status_at else m.sent_at end,
         delivered_at     = case when p_status = 'delivered' then p_status_at else m.delivered_at end,
         read_at          = case when p_status = 'read'      then p_status_at else m.read_at end,
         failed_at        = case when p_status = 'failed'    then p_status_at else m.failed_at end,
         error_code       = case when p_status = 'failed'    then p_error_code else m.error_code end,
         error_message    = case when p_status = 'failed'    then p_error_message else m.error_message end,
         -- (every status after the first repeats the pricing; a status without it leaves what is known)
         billable         = coalesce(p_billable, m.billable),
         pricing_category = coalesce(left(nullif(lower(btrim(p_pricing_category)), ''), 40), m.pricing_category),
         pricing_type     = coalesce(left(nullif(lower(btrim(p_pricing_type)), ''), 40), m.pricing_type)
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

comment on function public.apply_whatsapp_status(uuid, text, public.message_status, timestamptz, integer, text, text, boolean, text, text) is
  'Webhook: apply a sent/delivered/read/failed status (and what Meta charged) to an outbound message. Returns null for unknown wamids. Service role only.';

revoke all on function public.apply_whatsapp_status(uuid, text, public.message_status, timestamptz, integer, text, text, boolean, text, text) from public, anon, authenticated;
grant execute on function public.apply_whatsapp_status(uuid, text, public.message_status, timestamptz, integer, text, text, boolean, text, text) to service_role;

-- XAF for one message of a category (Meta's rate card for Cameroon; see the top). An unknown category is priced as marketing, the dearest:
-- better to overstate a cost than to hide one.
create or replace function private.whatsapp_price_xaf(p_category text)
returns numeric
language sql
immutable
set search_path = ''
as $$
  select case lower(coalesce(p_category, ''))
           when 'marketing'                    then 0.0225
           when 'marketing_lite'               then 0.0225
           when 'utility'                      then 0.004
           when 'authentication'               then 0.004
           when 'authentication_international' then 0.004
           when 'service'                      then 0.004
           else 0.0225
         end * 612.81
$$;

comment on function private.whatsapp_price_xaf(text) is
  'XAF per delivered WhatsApp message of a category: Meta''s Cameroon ("Rest of Africa") USD card of 2026-10-01 at 612.81 XAF/USD.';

revoke all on function private.whatsapp_price_xaf(text) from public;

-- What the business's WhatsApp messages cost since a moment: by where they came from (a campaign, an automation, anything else) and by
-- category. For the owner and managers.
create or replace function public.message_cost_report(p_since timestamptz)
returns table (
  source_kind  text,
  source_id    uuid,
  category     text,
  messages     integer,
  paid         integer,
  cost         numeric
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_business uuid := private.current_business_id();
  v_tz       text;
  v_from     timestamptz;
begin
  if v_business is null or not (v_business = any (private.managed_business_ids())) then
    raise exception 'Only the owner and managers see what messages cost' using errcode = 'insufficient_privilege';
  end if;
  if p_since is null then
    raise exception 'Say since when' using errcode = 'invalid_parameter_value';
  end if;
  select s.timezone into v_tz from public.business_settings s where s.business_id = v_business;
  v_tz := coalesce(nullif(v_tz, ''), 'UTC');
  -- The free service messages are counted by month: read from the start of the month the period begins in.
  v_from := date_trunc('month', p_since at time zone v_tz) at time zone v_tz;

  return query
  with delivered as (
    select m.id, m.campaign_id, m.automation_routine_id, m.billable, m.pricing_category,
           coalesce(m.delivered_at, m.created_at) as at,
           case when m.type = 'template' then coalesce(t.category::text, 'marketing') else 'service' end as made_as
      from public.messages m
      left join public.whatsapp_templates t on t.business_id = m.business_id and t.id = m.template_id
     where m.business_id = v_business
       and m.direction = 'outbound'
       and m.status in ('delivered', 'read')            -- Meta charges what was delivered
       and not coalesce(m.from_business_app, false)     -- sent from the phone: free
       and coalesce(m.delivered_at, m.created_at) >= v_from
  ),
  priced as (
    select d.*,
           lower(coalesce(d.pricing_category, d.made_as)) as charged_as,
           case
             when d.billable is not null then d.billable
             -- Meta did not say: a service message is free while it is among the month's first 1,000
             when d.made_as = 'service' then (
               row_number() over (partition by d.made_as = 'service', date_trunc('month', d.at at time zone v_tz) order by d.at, d.id)
             ) > 1000
             else true
           end as charged
      from delivered d
  )
  select case when p.campaign_id is not null then 'campaign'
              when p.automation_routine_id is not null then 'automation'
              else 'other' end,
         coalesce(p.campaign_id, p.automation_routine_id),
         p.charged_as,
         count(*)::integer,
         count(*) filter (where p.charged)::integer,
         coalesce(sum(private.whatsapp_price_xaf(p.charged_as)) filter (where p.charged), 0)
    from priced p
   where p.at >= p_since
   group by 1, 2, 3
   order by 1, 2, 3;
end;
$$;

comment on function public.message_cost_report(timestamptz) is
  'Analytics: what the business''s WhatsApp messages cost since a moment (an estimate at Meta''s Cameroon rates), by source and category. Owner and managers.';

revoke all on function public.message_cost_report(timestamptz) from public, anon;
grant execute on function public.message_cost_report(timestamptz) to authenticated;
