-- "My space": what a signed-in customer sees of their own history with a business: visits, what is booked, their
-- loyalty card and any offers, what is left of their packages. Never amounts of money, the team's notes, photos,
-- the passport or who served them: the link that signs them in can be forwarded, and these are theirs to see in
-- the shop, not on a phone anyone may pick up.

-- For the server only, after it has checked the customer's session (customer_session_get): the contact comes
-- from that session, never from anything the customer typed. Null when the customer is not this business's, or
-- the business is not active or has sign-in off.
create or replace function public.customer_home(p_business_id uuid, p_contact_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_settings public.business_settings;
  v_today    date;
  v_state    record;
begin
  if not exists (select 1 from public.contacts c where c.id = p_contact_id and c.business_id = p_business_id) then
    return null;
  end if;
  select s.* into v_settings
    from public.business_settings s
    join public.businesses b on b.id = s.business_id
   where s.business_id = p_business_id and b.status = 'active' and s.customer_app_enabled;
  if not found then
    return null;
  end if;
  v_today := (now() at time zone v_settings.timezone)::date;
  select * into v_state
    from private.loyalty_state(p_contact_id, coalesce(v_settings.loyalty_started_at, 'infinity'::timestamptz), v_today);

  return jsonb_build_object(
    'timezone', v_settings.timezone,
    'visits', jsonb_build_object(
      'total', (select count(*) from public.visits v where v.contact_id = p_contact_id and v.status = 'completed'),
      -- The latest five completed visits: when, and the services (not the products, not the prices).
      'recent', coalesce((
        select jsonb_agg(jsonb_build_object('at', r.completed_at, 'services', r.services) order by r.completed_at desc, r.id)
          from (
            select v.id, v.completed_at,
                   coalesce((select jsonb_agg(i.item_name order by i.created_at, i.id)
                               from public.visit_items i where i.visit_id = v.id and i.item_type = 'service'), '[]'::jsonb) as services
              from public.visits v
             where v.contact_id = p_contact_id and v.status = 'completed' and v.completed_at is not null
             order by v.completed_at desc, v.id
             limit 5
          ) r
      ), '[]'::jsonb)
    ),
    -- Booked and still to come (not cancelled, not past).
    'upcoming', coalesce((
      select jsonb_agg(jsonb_build_object('start_time', a.start_time, 'service', a.service_name, 'confirmed', a.status = 'confirmed') order by a.start_time, a.id)
        from (
          select * from public.appointments ap
           where ap.contact_id = p_contact_id and ap.status in ('pending', 'confirmed') and ap.start_time >= now()
           order by ap.start_time, ap.id
           limit 3
        ) a
    ), '[]'::jsonb),
    -- The card: visits counted toward the next reward (none while a reward waits), and the reward waiting.
    'loyalty', case when v_settings.loyalty_enabled then jsonb_build_object(
      'every', v_settings.loyalty_every,
      'visits', v_state.visits,
      'reward', case when v_state.reward_id is not null then jsonb_build_object(
        'code', v_state.reward_code, 'valid_until', v_state.reward_valid_until, 'discount_percent', v_state.reward_percent) end
    ) end,
    -- Other offers they were sent and have not used (a win-back discount).
    'offers', coalesce((
      select jsonb_agg(jsonb_build_object('code', o.code, 'discount_percent', o.discount_percent, 'for', o.service_or_category, 'valid_until', o.valid_until) order by o.valid_until, o.id)
        from public.winback_offers o
       where o.contact_id = p_contact_id and o.kind is distinct from 'loyalty' and o.status = 'issued' and o.valid_until >= v_today and o.valid_from <= v_today
    ), '[]'::jsonb),
    -- Packages with uses left, soonest to end first.
    'packages', coalesce((
      select jsonb_agg(jsonb_build_object('name', p.name, 'uses_left', p.uses_left, 'uses_total', p.uses_total, 'expires_on', p.expires_on) order by p.expires_on, p.id)
        from (
          select cp.id, cp.name, cp.uses_total, cp.expires_on, cp.uses_total - private.package_uses(cp.id) as uses_left
            from public.customer_packages cp
           where cp.contact_id = p_contact_id and cp.cancelled_at is null and cp.expires_on >= v_today
             and private.package_uses(cp.id) < cp.uses_total
        ) p
    ), '[]'::jsonb)
  );
end;
$$;

comment on function public.customer_home(uuid, uuid) is
  'A signed-in customer''s own visits, bookings, card, offers and packages (no amounts, notes, photos or staff). Service role only, after the session is checked.';

revoke all on function public.customer_home(uuid, uuid) from public, anon, authenticated;
grant execute on function public.customer_home(uuid, uuid) to service_role;
