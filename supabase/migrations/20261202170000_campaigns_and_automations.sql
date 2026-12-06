-- =============================================================================
-- Campaigns & automations (PROJECT_SPEC.md, Module D, Step 4.3)
-- =============================================================================
-- Functions behind the campaign builder, campaign reports and routine list,
-- plus a guard that keeps a campaign's lifecycle consistent whoever writes it
-- (staff through RLS, or the worker). campaign_audience,
-- campaign_recipient_list and automation_routine_stats are SECURITY INVOKER:
-- RLS decides what they see. cancel_campaign is SECURITY DEFINER because staff
-- may read but not write campaign_recipients; it checks that the campaign is one
-- of the caller's business.
-- =============================================================================


-- =============================================================================
-- 1. Campaign lifecycle
-- =============================================================================
--   draft <-> scheduled -> sending -> completed        (sending: the worker)
--   draft | scheduled | sending -> cancelled            (staff, with cancel_campaign)
--   scheduled | sending -> failed                       (the worker)
-- Once a campaign starts sending, its template, values, audience and schedule
-- are fixed: the report must describe what was actually sent. Finished
-- campaigns (completed, cancelled, failed) never change status again;
-- duplicate them to send again.

create or replace function private.campaigns_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  -- Members plan campaigns; the rest of their life is the worker's, or cancel_campaign's.
  if current_user = 'authenticated'
     and new.status not in ('draft', 'scheduled')
     and (tg_op = 'INSERT' or new.status is distinct from old.status) then
    raise exception 'Campaigns are drafts or scheduled until the app sends them' using errcode = 'check_violation';
  end if;
  if tg_op = 'INSERT' then
    return new;
  end if;

  if new.status is distinct from old.status then
    if old.status in ('completed', 'cancelled', 'failed') then
      raise exception 'This campaign is % and cannot change any more; duplicate it to send again', old.status
        using errcode = 'check_violation';
    end if;
    if new.status = 'sending' and old.status <> 'scheduled' then
      raise exception 'Only a scheduled campaign can start sending' using errcode = 'check_violation';
    end if;
    if new.status = 'completed' and old.status <> 'sending' then
      raise exception 'Only a sending campaign can be completed' using errcode = 'check_violation';
    end if;
    if new.status in ('draft', 'scheduled') and old.status = 'sending' then
      raise exception 'A campaign that is sending cannot be rescheduled; cancel it instead' using errcode = 'check_violation';
    end if;
  end if;

  if old.status not in ('draft', 'scheduled')
     and (new.template_id, new.variable_mapping, new.target_tags, new.scheduled_for)
         is distinct from (old.template_id, old.variable_mapping, old.target_tags, old.scheduled_for) then
    raise exception 'This campaign has started: its template, values, audience and schedule can no longer change'
      using errcode = 'check_violation';
  end if;

  return new;
end;
$$;

create trigger campaigns_guard
  before insert or update on public.campaigns
  for each row execute function private.campaigns_guard();


-- =============================================================================
-- 2. Builder: who would receive a campaign
-- =============================================================================

-- Same rule as start_due_campaigns(): contacts with at least one of the tags
-- (no tags = every contact), and of those only the ones with marketing consent.
create or replace function public.campaign_audience(p_target_tags text[] default '{}')
returns table (recipients bigint, excluded bigint)
language sql
stable
set search_path = ''
as $$
  select count(*) filter (where ct.marketing_opt_in),
         count(*) filter (where not ct.marketing_opt_in)
    from public.contacts ct
   where cardinality(coalesce(p_target_tags, '{}')) = 0
      or ct.tags && p_target_tags;
$$;

comment on function public.campaign_audience(text[]) is
  'Campaign builder: recipients (opted-in contacts with any of the tags) and contacts excluded for lack of marketing consent.';


-- =============================================================================
-- 3. Cancelling
-- =============================================================================

create or replace function public.cancel_campaign(p_campaign_id uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_status  public.campaign_status;
  v_skipped integer;
begin
  if cardinality(private.business_ids()) = 0 then
    raise exception 'Only members of the business can cancel its campaigns' using errcode = 'insufficient_privilege';
  end if;

  select c.status into v_status
    from public.campaigns c
   where c.id = p_campaign_id
     and c.business_id = any (private.business_ids())
     for update;
  if not found then
    raise exception 'Campaign not found' using errcode = 'no_data_found';
  end if;
  if v_status not in ('draft', 'scheduled', 'sending') then
    raise exception 'This campaign is % and cannot be cancelled', v_status using errcode = 'check_violation';
  end if;

  update public.campaigns c set status = 'cancelled' where c.id = p_campaign_id;

  -- Recipients a running batch already took ('sending') still get their message.
  update public.campaign_recipients r
     set status = 'skipped', error_message = 'Campaign cancelled'
   where r.campaign_id = p_campaign_id
     and r.status = 'pending';
  get diagnostics v_skipped = row_count;
  return v_skipped;
end;
$$;

comment on function public.cancel_campaign(uuid) is
  'Cancels a draft, scheduled or sending campaign; recipients not yet sent to are skipped. Returns how many were skipped.';


-- =============================================================================
-- 4. Reports
-- =============================================================================

create or replace function public.campaign_recipient_list(
  p_campaign_id uuid,
  p_status      public.recipient_status default null,
  p_limit       integer default 50,
  p_offset      integer default 0
)
returns table (
  id            uuid,
  contact_id    uuid,
  display_name  text,
  phone_e164    text,
  status        public.recipient_status,
  error_message text,
  sent_at       timestamptz,
  delivered_at  timestamptz,
  read_at       timestamptz,
  failed_at     timestamptz,
  total         bigint
)
language sql
stable
set search_path = ''
as $$
  select r.id,
         r.contact_id,
         coalesce(ct.full_name, ct.whatsapp_profile_name, ct.phone_e164, '@' || ct.whatsapp_username, 'Deleted contact'),
         ct.phone_e164,
         r.status,
         r.error_message,
         r.sent_at,
         r.delivered_at,
         r.read_at,
         r.failed_at,
         count(*) over ()
    from public.campaign_recipients r
    left join public.contacts ct on ct.id = r.contact_id
   where r.campaign_id = p_campaign_id
     and (p_status is null or r.status = p_status)
   order by r.created_at, r.id
   limit least(greatest(coalesce(p_limit, 50), 1), 200)
  offset greatest(coalesce(p_offset, 0), 0);
$$;

comment on function public.campaign_recipient_list(uuid, public.recipient_status, integer, integer) is
  'Campaign report: one page of recipients with their contact, optionally of one status; total = rows matching.';

create or replace function public.automation_routine_stats(p_days integer default 30)
returns table (routine_id uuid, sent bigint, failed bigint, last_sent_at timestamptz)
language sql
stable
set search_path = ''
as $$
  select m.automation_routine_id,
         count(*) filter (where m.status in ('sent', 'delivered', 'read')),
         count(*) filter (where m.status = 'failed'),
         max(m.sent_at)
    from public.messages m
   where m.automation_routine_id is not null
     and m.created_at > now() - make_interval(days => greatest(coalesce(p_days, 30), 1))
   group by m.automation_routine_id;
$$;

comment on function public.automation_routine_stats(integer) is
  'Automations list: messages each routine sent or failed to send in the last p_days days.';


-- =============================================================================
-- 5. Privileges
-- =============================================================================

-- For members: which rows they see is up to Row-Level Security, which the
-- service role bypasses, so these would mix every business's rows for it.
revoke all on function
  private.campaigns_guard(),
  public.campaign_audience(text[]),
  public.cancel_campaign(uuid),
  public.campaign_recipient_list(uuid, public.recipient_status, integer, integer),
  public.automation_routine_stats(integer)
from public, anon, service_role;

grant execute on function
  public.campaign_audience(text[]),
  public.cancel_campaign(uuid),
  public.campaign_recipient_list(uuid, public.recipient_status, integer, integer),
  public.automation_routine_stats(integer)
to authenticated;
