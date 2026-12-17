\set ON_ERROR_STOP on
-- No-show protection (migration 20261217120000_no_show_protection.sql).
-- Run after 44_stylists.sql (t.as_service, t.a(), t.u()). Every block rolls back.
set timezone = 'UTC';

\echo '== NS1 constraints on business_settings no-show columns'
begin;
do $$
begin
  perform t.as_service();
  -- Valid configuration succeeds.
  update public.business_settings
     set no_show_auto_minutes = 30, no_show_deposit_after = 2, no_show_deposit_amount = 5000
   where business_id = t.a();

  -- Invalid auto minutes (< 15) rejected.
  begin
    update public.business_settings set no_show_auto_minutes = 5 where business_id = t.a();
    assert false, 'auto minutes < 15 must fail';
  exception when check_violation then null;
  end;

  -- deposit_after without deposit_amount rejected.
  begin
    update public.business_settings set no_show_deposit_after = 2, no_show_deposit_amount = null where business_id = t.a();
    assert false, 'deposit_after without deposit_amount must fail';
  exception when check_violation then null;
  end;
end $$;
rollback;

\echo '== NS2 sweep_no_shows marks only confirmed bookings past grace window (within 24h)'
begin;
do $$
declare
  v_contact uuid;
  v_due     uuid;
  v_future  uuid;
  v_checked uuid;
  v_ancient uuid;
  v_marked  integer;
begin
  perform t.as_service();
  update public.business_settings
     set no_show_auto_minutes = 30, booking_capacity = 10
   where business_id = t.a();

  insert into public.contacts (business_id, full_name, phone_e164)
  values (t.a(), 'NoShow Sweep', '+237699990001')
  returning id into v_contact;

  -- Confirmed booking that started 45 min ago: should be marked no_show.
  insert into public.appointments (business_id, contact_id, start_time, end_time, status, source)
  values (t.a(), v_contact, now() - interval '45 minutes', now() + interval '15 minutes', 'confirmed', 'manual')
  returning id into v_due;

  -- Confirmed booking starting in 10 min: must stay confirmed.
  insert into public.appointments (business_id, contact_id, start_time, end_time, status, source)
  values (t.a(), v_contact, now() + interval '10 minutes', now() + interval '40 minutes', 'confirmed', 'manual')
  returning id into v_future;

  -- Checked-in booking that started 45 min ago: must stay checked_in.
  insert into public.appointments (business_id, contact_id, start_time, end_time, status, source)
  values (t.a(), v_contact, now() - interval '45 minutes', now() + interval '15 minutes', 'checked_in', 'manual')
  returning id into v_checked;

  -- Ancient booking from 3 days ago: must NOT be retroactively marked.
  insert into public.appointments (business_id, contact_id, start_time, end_time, status, source)
  values (t.a(), v_contact, now() - interval '3 days', now() - interval '3 days' + interval '30 minutes', 'confirmed', 'manual')
  returning id into v_ancient;

  v_marked := public.sweep_no_shows(100);
  assert v_marked = 1, format('expected 1 marked, got %s', v_marked);
  assert (select status from public.appointments where id = v_due) = 'no_show', 'due booking marked no_show';
  assert (select status from public.appointments where id = v_future) = 'confirmed', 'future booking untouched';
  assert (select status from public.appointments where id = v_checked) = 'checked_in', 'checked_in booking untouched';
  assert (select status from public.appointments where id = v_ancient) = 'confirmed', 'ancient booking untouched';
  assert public.contact_no_show_count(t.a(), v_contact) = 1, 'no-show count is 1';
end $$;
rollback;

\echo '== NS3 submit_public_booking requires deposit after repeat no-shows'
begin;
do $$
declare
  v_slug    text;
  v_contact uuid;
  v_slot    timestamptz;
  v_res     jsonb;
begin
  perform t.as_service();
  update public.business_settings
     set web_booking_enabled = true,
         booking_auto_confirm = true,
         booking_lead_minutes = 0,
         booking_horizon_days = 30,
         booking_capacity = 5,
         no_show_deposit_after = 2,
         no_show_deposit_amount = 5000
   where business_id = t.a()
  returning checkin_slug into v_slug;

  -- Ensure an availability rule exists for tomorrow.
  delete from public.availability_rules where business_id = t.a();
  insert into public.availability_rules (business_id, day_of_week, start_time, end_time, slot_duration_mins, buffer_mins, is_active)
  select t.a(), d, '09:00', '17:00', 30, 0, true from generate_series(0, 6) as d;
  delete from public.blocked_dates where business_id = t.a();
  delete from public.stylists where business_id = t.a();

  insert into public.contacts (business_id, full_name, phone_e164)
  values (t.a(), 'Repeat Miss', '+237699990002')
  returning id into v_contact;

  -- Only 1 no-show so far: below threshold of 2 -> no deposit required.
  insert into public.appointments (business_id, contact_id, start_time, end_time, status, source)
  values (t.a(), v_contact, now() - interval '2 days', now() - interval '2 days' + interval '30 minutes', 'no_show', 'web');

  select s.slot_start into v_slot
    from public.available_slots((now() at time zone 'UTC')::date + 1, 2, null, t.a(), 30, null) s
   limit 1;
  assert v_slot is not null, 'slot available';

  v_res := public.submit_public_booking(v_slug, 'Repeat Miss', '+237699990002', v_slot, null, null, null, false, 'web', null);
  assert (v_res ->> 'deposit_amount') is null, 'below threshold: no deposit';
  assert (v_res ->> 'deposit_reason') is null, 'below threshold: no deposit_reason';

  -- Cancel that booking and add a 2nd no-show -> now reaches threshold of 2.
  update public.appointments set status = 'no_show' where id = (v_res ->> 'appointment_id')::uuid;
  assert public.contact_no_show_count(t.a(), v_contact) = 2, 'now has 2 no-shows';

  select s.slot_start into v_slot
    from public.available_slots((now() at time zone 'UTC')::date + 2, 2, null, t.a(), 30, null) s
   limit 1;
  v_res := public.submit_public_booking(v_slug, 'Repeat Miss', '+237699990002', v_slot, null, null, null, false, 'web', null);
  assert (v_res ->> 'deposit_amount')::integer = 5000, format('expected 5000 deposit, got %s', v_res ->> 'deposit_amount');
  assert (v_res ->> 'deposit_reason') = 'no_show', 'deposit_reason is no_show';
end $$;
rollback;

\echo '== all passed'

