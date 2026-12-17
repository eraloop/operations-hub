-- The "Today" screen: who to win back. A customer who has visited and not come for 60 days, who has not stopped messages (STOP), has no
-- appointment coming, and has not been written to in the last 30 days. The team marks someone as written to (one tap), so the same
-- people do not come back every morning.

create table public.winback_nudges (
  contact_id  uuid primary key,
  business_id uuid not null,
  nudged_at   timestamptz not null default now(),
  nudged_by   uuid references auth.users (id) on delete set null,

  constraint winback_nudges_contact_fkey foreign key (business_id, contact_id)
    references public.contacts (business_id, id) on delete cascade
);

create index winback_nudges_business_idx on public.winback_nudges (business_id, nudged_at desc);

comment on table public.winback_nudges is 'When the team last wrote to a lapsed customer from the Today screen. Written through mark_winback only.';

alter table public.winback_nudges enable row level security;
create policy "Members see who was written to"
  on public.winback_nudges for select to authenticated
  using (business_id = any ((select private.business_ids())::uuid[]));
revoke all on table public.winback_nudges from public, anon, authenticated;
grant select on table public.winback_nudges to authenticated;
grant all on table public.winback_nudges to service_role;

-- The customers to win back (the business's team): at most p_limit (1 to 50), the most loyal first (most visits, then the most recent), and
-- how many there are in all. Not: resellers (partners, not customers), anyone who opted out of marketing (they said STOP, or the team
-- turned it off), anyone in the shop now or with a booking coming, anyone written to in the last 30 days (from here, or by a campaign, an
-- automation or a reply). {"total": n, "people": [{contact_id, name, phone, last_visit_at, visits}]}.
create or replace function public.winback_candidates(p_limit integer default 8)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_business uuid := private.current_business_id();
begin
  if v_business is null or not (v_business = any (private.business_ids())) then
    raise exception 'No business' using errcode = 'insufficient_privilege';
  end if;
  return (
    select jsonb_build_object(
             'total', count(*),
             'people', coalesce(jsonb_agg(jsonb_build_object(
                         'contact_id', x.id, 'name', x.name, 'phone', x.phone_e164, 'last_visit_at', x.last_visit_at, 'visits', x.total_visits_count
                       ) order by x.total_visits_count desc, x.last_visit_at desc, x.id) filter (where x.rank <= greatest(1, least(coalesce(p_limit, 8), 50))), '[]'::jsonb)
           )
      from (
        select c.id, c.phone_e164, c.last_visit_at, c.total_visits_count,
               coalesce(nullif(btrim(c.full_name), ''), c.whatsapp_profile_name, c.phone_e164) as name,
               row_number() over (order by c.total_visits_count desc, c.last_visit_at desc, c.id) as rank
          from public.contacts c
         where c.business_id = v_business
           and c.total_visits_count >= 1
           and c.last_visit_at <= now() - interval '60 days'
           and c.phone_e164 is not null
           and not c.is_reseller
           and c.marketing_stopped_at is null
           and not (not c.marketing_opt_in and c.marketing_opt_in_changed_at is not null)
           and not exists (select 1 from public.winback_nudges n where n.contact_id = c.id and n.nudged_at > now() - interval '30 days')
           and not exists (select 1 from public.appointments a where a.contact_id = c.id
                            and (a.status in ('checked_in', 'in_progress') or (a.status in ('pending', 'confirmed') and a.start_time > now())))
           and not exists (select 1 from public.visits v where v.contact_id = c.id and v.status in ('checked_in', 'in_progress'))
           and not exists (select 1 from public.messages m join public.conversations cv on cv.id = m.conversation_id
                            where cv.contact_id = c.id and m.direction = 'outbound' and m.message_at > now() - interval '30 days')
      ) x
  );
end;
$$;

-- The team wrote to a customer (or chose to leave them): they do not come up again for 30 days. Returns true. Raises: no_data_found (not
-- their customer).
create or replace function public.mark_winback(p_contact_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_business uuid;
begin
  select c.business_id into v_business from public.contacts c where c.id = p_contact_id;
  if v_business is null or not (v_business = any (private.business_ids())) then
    raise exception 'This customer does not exist' using errcode = 'no_data_found';
  end if;
  insert into public.winback_nudges (contact_id, business_id, nudged_by)
  values (p_contact_id, v_business, auth.uid())
  on conflict (contact_id) do update set nudged_at = now(), nudged_by = auth.uid();
  return true;
end;
$$;

revoke all on function public.winback_candidates(integer), public.mark_winback(uuid) from public, anon, authenticated;
grant execute on function public.winback_candidates(integer), public.mark_winback(uuid) to authenticated, service_role;
