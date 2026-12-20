-- Money brought back (founder/focus.md, gap e): which messages brought customers back, and what those visits came to.
--
-- A message that asks a customer to come again ("a nudge"):
--   - a campaign's message (a community update is a campaign too) that reached them;
--   - an automation's message that went out, except a booking's reminder and the request for a review (the visit was booked already, or
--     has just happened);
--   - a birthday or "due to come back" message the team sent by hand from the Today screen;
--   - a Win back message the team opened (winback_nudges keeps the latest one per customer).
-- A completed visit is credited to the latest nudge the customer had in the 14 days before it, unless the visit was booked before that
-- nudge (then the nudge did not bring it): one visit, one nudge, never counted twice. What a visit came to is what was paid, else its
-- lines less the discount and what a prepaid package covered (as Analytics counts it).

create or replace function public.brought_back_report(p_since timestamptz)
returns table (
  source_kind  text,
  source_id    uuid,
  label        text,
  sent         integer,
  customers    integer,
  visits       integer,
  revenue      bigint
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_business uuid := private.current_business_id();
  v_money    boolean;
begin
  if v_business is null or not (v_business = any (private.business_ids())) then
    raise exception 'No business' using errcode = 'insufficient_privilege';
  end if;
  if p_since is null then
    raise exception 'Say since when' using errcode = 'invalid_parameter_value';
  end if;
  -- The money is for the owner and managers; the team sees the counts.
  v_money := v_business = any (private.managed_business_ids());

  return query
  with nudges as (
    select r.contact_id, r.sent_at as at, 'campaign'::text as kind, c.id as source_id, c.name as label
      from public.campaign_recipients r
      join public.campaigns c on c.id = r.campaign_id and c.business_id = r.business_id
     where r.business_id = v_business
       and r.contact_id is not null
       and r.sent_at is not null
       and r.status in ('sent', 'delivered', 'read')
       and r.sent_at >= p_since - interval '14 days'
    union all
    select cv.contact_id, m.created_at, 'automation', ar.id, ar.name
      from public.messages m
      join public.conversations cv on cv.business_id = m.business_id and cv.id = m.conversation_id
      join public.automation_routines ar on ar.business_id = m.business_id and ar.id = m.automation_routine_id
     where m.business_id = v_business
       and m.direction = 'outbound'
       and m.status in ('sent', 'delivered', 'read')
       and ar.type not in ('appointment_reminder', 'review_request')
       and m.created_at >= p_since - interval '14 days'
    union all
    select d.contact_id, d.done_at, 'today', null::uuid, d.kind
      from public.send_list_done d
     where d.business_id = v_business
       and d.outcome = 'sent'
       and d.kind in ('birthday', 'due')
       and d.done_at >= p_since - interval '14 days'
    union all
    select n.contact_id, n.sent_at, 'winback', null::uuid, 'winback'
      from public.winback_nudges n
     where n.business_id = v_business
       and n.sent_at >= p_since - interval '14 days'
  ),
  came as (
    select v.id, v.contact_id, v.completed_at, v.appointment_id,
           coalesce(
             v.amount_paid::bigint,
             greatest(coalesce(it.total, 0) - coalesce(v.package_amount, 0) - coalesce(v.discount_amount, 0), 0)
           ) as amount
      from public.visits v
      cross join lateral (
        select sum(vi.unit_price::bigint * vi.quantity) filter (where vi.unit_price is not null) as total
          from public.visit_items vi
         where vi.business_id = v.business_id and vi.visit_id = v.id
      ) it
     where v.business_id = v_business
       and v.status = 'completed'
       and v.completed_at >= p_since
  ),
  credited as (
    -- Each visit to the latest nudge before it, within 14 days, that came before it was booked.
    select distinct on (c.id) c.id as visit_id, c.contact_id, c.amount, n.kind, n.source_id, n.label, n.at
      from came c
      join nudges n on n.contact_id = c.contact_id and n.at < c.completed_at and n.at >= c.completed_at - interval '14 days'
     where not exists (
       select 1 from public.appointments a
        where a.business_id = v_business and a.id = c.appointment_id and a.created_at < n.at
     )
     order by c.id, n.at desc
  ),
  sources as (
    select n.kind, n.source_id, n.label, count(*)::integer as sent
      from nudges n
     where n.at >= p_since
     group by n.kind, n.source_id, n.label
  ),
  results as (
    select cr.kind, cr.source_id, cr.label,
           count(distinct cr.contact_id)::integer as customers,
           count(*)::integer as visits,
           sum(cr.amount)::bigint as revenue
      from credited cr
     where cr.at >= p_since
     group by cr.kind, cr.source_id, cr.label
  )
  select s.kind, s.source_id, s.label, s.sent,
         coalesce(r.customers, 0), coalesce(r.visits, 0),
         case when v_money then coalesce(r.revenue, 0) end
    from sources s
    left join results r on r.kind = s.kind and r.source_id is not distinct from s.source_id and r.label = s.label
   order by coalesce(r.revenue, 0) desc, coalesce(r.customers, 0) desc, s.sent desc, s.label
   limit 30;
end;
$$;

revoke all on function public.brought_back_report(timestamptz) from public, anon;
grant execute on function public.brought_back_report(timestamptz) to authenticated;
