-- A record of who changed what (the owner reads it under Activity). Written by the database itself, whatever the screen or the API, whenever a
-- signed-in member of the team adds, changes or removes something that matters: the catalog and its prices, the reward rules, events, the
-- business's settings, the team, a customer's name or consent, a cancelled or discounted visit, a moved or cancelled appointment.
--
-- What is not recorded: what the system, a customer or the AI does (they are not signed in as a person: nothing here is theirs), the
-- ordinary running of the business (a visit completed, a stock count falling at the till), and the content of private fields (a customer's
-- phone number or email: only that it changed). Rows are kept 180 days, and never changed or removed by anyone through the app.

create table public.audit_log (
  id          bigint generated always as identity primary key,
  -- (no foreign key: removing a business must never be blocked by its record; the sweep takes the record of a business that is gone)
  business_id uuid not null,
  at          timestamptz not null default now(),
  -- Which request it came from: one price list added is a hundred rows and one thing done (the feed shows them as one).
  batch       bigint not null default txid_current(),
  -- Who: the person's id, and the email they had then (they may be removed from the team, or from the platform, later).
  actor_id    uuid not null,
  actor_email text,
  -- What: the table, the row, its name as it was, and what was done.
  entity      text not null,
  entity_id   uuid,
  label       text,
  action      text not null,
  -- {column: [before, after]} for the columns watched (long values cut short; private ones say only that they changed).
  changes     jsonb not null default '{}',

  constraint audit_log_action_valid check (action in ('added', 'changed', 'removed')),
  constraint audit_log_label_valid check (label is null or char_length(label) <= 120)
);

create index audit_log_business_idx on public.audit_log (business_id, at desc, id desc);
create index audit_log_actor_idx on public.audit_log (business_id, actor_id, at desc);

comment on table public.audit_log is 'Who changed what, written by triggers. Owners read their own business''s; nobody writes it by hand. Kept 180 days.';

alter table public.audit_log enable row level security;
create policy "Owners read the activity of their business"
  on public.audit_log for select to authenticated
  using (business_id = any ((select private.owned_business_ids())::uuid[]));
revoke all on table public.audit_log from public, anon, authenticated;
grant select on table public.audit_log to authenticated;
grant all on table public.audit_log to service_role;

-- A value for the record: long text is cut, a big structure says only that it is one.
create or replace function private.audit_short(p_value jsonb)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select case
    when p_value is null then 'null'::jsonb
    when jsonb_typeof(p_value) = 'string' then to_jsonb(left(p_value #>> '{}', 200))
    when jsonb_typeof(p_value) in ('object', 'array') and length(p_value::text) > 1500 then to_jsonb('(a long value)'::text)
    else p_value
  end;
$$;

-- The name of a catalog heading or item, for the record to say "Braids" and not an id.
create or replace function private.audit_name(p_id uuid)
returns text
language sql
stable
set search_path = ''
as $$
  select coalesce((select i.name from public.catalog_items i where i.id = p_id), (select c.name from public.catalog_categories c where c.id = p_id))
$$;

-- The trigger of every watched table. Arguments: the column that names the row (its label; '' for a visit or an appointment, which take the
-- customer's name), then the watched columns; a column written with a leading "!" is private (only that it changed is kept). A change by nobody
-- signed in (the system, a customer, the AI: no person) is not recorded.
create or replace function private.audit_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor    uuid := auth.uid();
  v_old      jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) end;
  v_new      jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) end;
  v_row      jsonb := coalesce(v_new, v_old);
  v_changes  jsonb := '{}';
  v_business uuid;
  v_col      text;
  v_name     text;
  v_private  boolean;
  v_a        jsonb;
  v_b        jsonb;
  v_label    text;
  i          integer;
begin
  if v_actor is null then
    return null;
  end if;
  v_business := nullif(v_row ->> 'business_id', '')::uuid;
  if v_business is null then
    return null;
  end if;
  -- A client being deleted (or already gone) is being erased: nothing of it is written down, least of all its customers' names.
  if not exists (select 1 from public.businesses b where b.id = v_business and b.status <> 'deleting') then
    return null;
  end if;
  if tg_op = 'DELETE' and tg_table_name = 'business_members'
     and not exists (select 1 from auth.users u where u.id = nullif(v_row ->> 'user_id', '')::uuid) then
    return null;
  end if;
  -- What a change brings about by itself (a customer removed takes their visits with them; an appointment cancelled cancels its visit) is part of
  -- that one change, not another: only what a person did directly is recorded. (This trigger is one level; anything inside another trigger is deeper.)
  if pg_trigger_depth() > 1 then
    return null;
  end if;
  -- (a cascade of foreign keys does not count as a level, so the customer's own visits and appointments are looked for by name)
  if tg_op = 'DELETE' and tg_table_name in ('visits', 'appointments')
     and not exists (select 1 from public.contacts c where c.id = nullif(v_row ->> 'contact_id', '')::uuid) then
    return null;
  end if;
  for i in 1 .. coalesce(tg_nargs, 0) - 1 loop
    v_col := tg_argv[i];
    v_private := left(v_col, 1) = '!';
    v_name := case when v_private then substr(v_col, 2) else v_col end;
    v_a := coalesce(v_old -> v_name, 'null'::jsonb);
    v_b := coalesce(v_new -> v_name, 'null'::jsonb);
    -- (a visit's status is news only when it is cancelled, or comes back from being completed or cancelled: not the ordinary run of a visit)
    if tg_op = 'UPDATE' and tg_table_name = 'visits' and v_name = 'status'
       and not (v_b = '"cancelled"'::jsonb or v_a in ('"cancelled"'::jsonb, '"completed"'::jsonb)) then
      continue;
    end if;
    if (tg_op = 'UPDATE' and v_a = v_b) or (tg_op = 'INSERT' and v_b = 'null'::jsonb) or (tg_op = 'DELETE' and v_a = 'null'::jsonb) then
      continue;
    end if;
    -- (a heading or an item is shown by its name)
    if v_name in ('category_id', 'catalog_item_id', 'target_category_id', 'target_item_id', 'reward_item_id') then
      v_a := coalesce(to_jsonb(private.audit_name(nullif(v_a #>> '{}', '')::uuid)), v_a);
      v_b := coalesce(to_jsonb(private.audit_name(nullif(v_b #>> '{}', '')::uuid)), v_b);
    end if;
    v_changes := v_changes || jsonb_build_object(
      v_name,
      case when v_private then jsonb_build_array('(private)', '(private)') else jsonb_build_array(private.audit_short(v_a), private.audit_short(v_b)) end
    );
  end loop;
  if tg_op = 'UPDATE' and v_changes = '{}'::jsonb then
    return null;
  end if;
  -- The row's name as it was: its own column; for a team member, their email; for a visit or an appointment, the customer.
  v_label := case when tg_argv[0] <> '' then nullif(btrim(v_row ->> tg_argv[0]), '') end;
  if tg_table_name = 'business_members' then
    select u.email::text into v_label from auth.users u where u.id = nullif(v_row ->> 'user_id', '')::uuid;
  elsif tg_table_name = 'reward_rules' then
    -- (a rule has no name: it is known by what it gives)
    v_label := case v_row ->> 'reward_kind'
      when 'percent' then (v_row ->> 'reward_percent') || '% off'
      when 'amount' then (v_row ->> 'reward_amount') || ' off'
      when 'free_item' then 'A free ' || coalesce(private.audit_name(nullif(v_row ->> 'reward_item_id', '')::uuid), 'item')
      else nullif(btrim(v_row ->> 'reward_text'), '')
    end;
  elsif tg_table_name = 'contacts' then
    v_label := coalesce(v_label, nullif(btrim(v_row ->> 'whatsapp_profile_name'), ''));
  elsif v_label is null and v_row ? 'contact_id' then
    select coalesce(nullif(btrim(c.full_name), ''), c.whatsapp_profile_name) into v_label from public.contacts c where c.id = nullif(v_row ->> 'contact_id', '')::uuid;
  end if;
  insert into public.audit_log (business_id, actor_id, actor_email, entity, entity_id, label, action, changes)
  values (
    v_business, v_actor, (select u.email::text from auth.users u where u.id = v_actor), tg_table_name,
    -- (a team member has no id of their own: the person is the row)
    nullif(coalesce(v_row ->> 'id', case when tg_table_name = 'business_members' then v_row ->> 'user_id' end), '')::uuid,
    left(v_label, 120), case tg_op when 'INSERT' then 'added' when 'UPDATE' then 'changed' else 'removed' end, v_changes
  );
  return null;
end;
$$;

-- What is watched.
create trigger audit after insert or update or delete on public.catalog_items for each row
  execute function private.audit_change('name', 'name', 'item_type', 'category_id', 'price_amount', 'price_display', 'is_active', 'archived_at', 'duration_mins', 'deposit_amount');
create trigger audit after insert or update or delete on public.catalog_categories for each row
  execute function private.audit_change('name', 'name', 'kind', 'is_active');
create trigger audit after insert or update or delete on public.packages for each row
  execute function private.audit_change('name', 'name', 'catalog_item_id', 'category_id', 'price_amount', 'uses', 'valid_days', 'is_active');
create trigger audit after insert or update or delete on public.reward_rules for each row
  execute function private.audit_change(
    '', 'audience', 'kind', 'target_category_id', 'target_item_id', 'needed', 'min_spend', 'window_kind', 'window_months', 'calendar_period', 'reward_kind',
    'reward_percent', 'reward_amount', 'reward_item_id', 'reward_text', 'reward_valid_days', 'active'
  );
create trigger audit after insert or update or delete on public.events for each row
  execute function private.audit_change('title', 'title', 'kind', 'location', 'starts_at', 'ends_at', 'capacity', 'status');
create trigger audit after insert or update or delete on public.business_settings for each row
  execute function private.audit_change(
    'business_name', 'business_name', 'timezone', 'default_phone_region', 'customer_language', 'business_hours', 'opt_out_keywords', 'privacy_policy_url',
    'welcome_flow_enabled', 'welcome_message', 'booking_enabled', 'booking_auto_confirm', 'booking_lead_minutes', 'booking_horizon_days', 'booking_capacity',
    'web_booking_enabled', 'booking_deposit_instructions', 'checkin_enabled', 'assistant_enabled', 'assistant_name', 'assistant_instructions',
    'assistant_pause_hours', 'assistant_can_book', 'deposits_online', 'deposit_pay_minutes', 'deposit_release', 'waitlist_enabled', 'waitlist_offer_minutes',
    'wanted_enabled', 'community_enabled', 'community_name', 'customer_app_enabled', 'daily_summary_enabled', 'business_kind', 'loyalty_enabled', 'loyalty_every',
    'loyalty_discount_percent', 'loyalty_valid_days', 'google_review_url', 'checkin_headline', 'booking_keywords'
  );
create trigger audit after insert or update or delete on public.business_members for each row
  execute function private.audit_change('user_id', 'role');
-- A customer: the name, consent and being a reseller are recorded with their values; the phone number and the email only as "changed".
create trigger audit after insert or update or delete on public.contacts for each row
  execute function private.audit_change('full_name', 'full_name', '!phone_e164', '!email', 'is_reseller', 'marketing_opt_in');
-- A visit cancelled, brought back, discounted, or whose payment is corrected after it was completed, or removed; an appointment cancelled, missed,
-- brought back, moved, or removed (not the ordinary running of the business: checking in, completing a visit, confirming an appointment). The row is
-- named by its customer.
create trigger audit_update after update on public.visits for each row
  when (
    (new.status = 'cancelled' and old.status is distinct from new.status)
    or (old.status in ('cancelled', 'completed') and new.status is distinct from old.status)
    or new.discount_amount is distinct from old.discount_amount
    or (old.status = 'completed' and (new.amount_paid is distinct from old.amount_paid or new.payment_method is distinct from old.payment_method))
  )
  execute function private.audit_change('', 'status', 'discount_amount', 'amount_paid', 'payment_method');
create trigger audit_delete after delete on public.visits for each row
  execute function private.audit_change('', 'status', 'discount_amount', 'amount_paid', 'payment_method');
create trigger audit_update after update on public.appointments for each row
  when ((new.status in ('cancelled', 'no_show') and old.status is distinct from new.status) or (old.status in ('cancelled', 'no_show') and new.status is distinct from old.status) or new.start_time is distinct from old.start_time)
  execute function private.audit_change('', 'service_name', 'status', 'start_time');
create trigger audit_delete after delete on public.appointments for each row
  execute function private.audit_change('', 'service_name', 'status', 'start_time');

-- Money given or refused by a person: a reward waiting for approval that is approved, or one declined or taken back (a reward that goes back by itself
-- when a visit is cancelled is not: that is part of the cancel); a review or a unit taken out.
create trigger audit_update after update on public.reward_grants for each row
  when ((old.status = 'pending' and new.status = 'available') or (new.taken_back and not old.taken_back))
  execute function private.audit_change('', 'status', 'taken_back', 'withdrawn_reason');
create trigger audit_delete after delete on public.reviews for each row
  execute function private.audit_change('', 'rating');
create trigger audit_delete after delete on public.product_units for each row
  execute function private.audit_change('serial', 'serial', 'grade', 'price_amount');

-- Who the owner can look for.
create or replace function public.audit_people()
returns table (actor_id uuid, actor_email text, changes bigint, last_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select a.actor_id, (array_agg(a.actor_email order by a.at desc))[1], count(*), max(a.at)
    from public.audit_log a
   where a.business_id = private.current_business_id() and a.business_id = any (private.owned_business_ids())
   group by a.actor_id
   order by max(a.at) desc
$$;

-- What the owner reads: newest first, rows of one request, one person and one kind of thing together ("added 24 items"), a page at a time.
-- p_before: the last_id of the last line of the page before; p_entities: the tables to show (all when null).
create or replace function public.audit_feed(p_actor uuid default null, p_entities text[] default null, p_before bigint default null, p_limit integer default 50)
returns table (last_id bigint, at timestamptz, actor_id uuid, actor_email text, entity text, action text, how_many bigint, entity_id uuid, labels text[], changes jsonb)
language sql
stable
security definer
set search_path = ''
as $$
  select max(a.id), max(a.at), a.actor_id, (array_agg(a.actor_email order by a.id desc))[1], a.entity, a.action, count(*),
         case when count(*) = 1 then (array_agg(a.entity_id))[1] end,
         (array_agg(a.label order by a.id))[1:5],
         case when count(*) = 1 then (array_agg(a.changes))[1] end
    from public.audit_log a
   where a.business_id = private.current_business_id() and a.business_id = any (private.owned_business_ids())
     and (p_actor is null or a.actor_id = p_actor)
     and (p_entities is null or a.entity = any (p_entities))
   group by a.batch, a.actor_id, a.entity, a.action
  having p_before is null or max(a.id) < p_before
   order by max(a.id) desc
   limit least(greatest(coalesce(p_limit, 50), 1), 200)
$$;

-- The record is kept 180 days; what belongs to a business that is gone goes too.
create or replace function private.sweep_audit()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_old integer;
  v_gone integer;
begin
  delete from public.audit_log where at < now() - interval '180 days';
  get diagnostics v_old = row_count;
  delete from public.audit_log a where not exists (select 1 from public.businesses b where b.id = a.business_id);
  get diagnostics v_gone = row_count;
  return v_old + v_gone;
end;
$$;

revoke all on function private.audit_change(), private.audit_short(jsonb), private.audit_name(uuid), private.sweep_audit(), public.audit_people(), public.audit_feed(uuid, text[], bigint, integer) from public, anon, authenticated;
grant execute on function public.audit_people(), public.audit_feed(uuid, text[], bigint, integer) to authenticated, service_role;

select cron.schedule('hub-sweep-audit', '37 3 * * *', $job$ select private.sweep_audit() $job$);
