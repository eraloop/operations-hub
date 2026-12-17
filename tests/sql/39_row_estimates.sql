\set ON_ERROR_STOP on
-- Row estimates tell nothing of other businesses (migration 20261216190000). Run after 38_expenses_and_profit.sql (the helpers of 35_owes.sql: its
-- business O with owner 0c; business B with owner 0f). Every block that writes runs in a transaction that is rolled back.
set timezone = 'UTC';

-- How many rows the planner says a signed-in person's filter will match: what the data API answers to `Prefer: count=planned`.
create or replace function t.est(p_who text, p_business uuid, p_table text, p_where text) returns numeric language plpgsql as $$
declare v_plan json;
begin
  set local role authenticated;
  perform t.as_user(p_who, p_business);
  execute format('explain (format json) select 1 from public.%I where %s', p_table, p_where) into v_plan;
  reset role;
  perform t.as_service();
  return (v_plan -> 0 -> 'Plan' ->> 'Plan Rows')::numeric;
end $$;
grant execute on all functions in schema t to public;

\echo '== R0 every column a signed-in person can filter on is closed (a new one needs `set statistics 0` in the migration that adds it)'
do $$
declare v_open text;
begin
  select string_agg(format('  alter table public.%I alter column %I set statistics 0;', c.relname, x.attname), e'\n' order by c.relname, x.attname)
    into v_open
    from private.columns_that_tell() x
    join pg_class c on c.oid = x.relid
   where x.keeps;
  if v_open is not null then
    raise exception e'These columns would let one business read another''s values from row estimates. Add to the migration that creates them:\n%', v_open;
  end if;
end $$;

\echo '== R1 what is closed, and what is left alone on purpose'
do $$
declare col text;
begin
  foreach col in array array[
    'contacts.full_name', 'contacts.first_name', 'contacts.phone_e164', 'contacts.email', 'contacts.birth_date', 'contacts.notes',
    'owed_entries.note', 'owed_entries.amount', 'owed_entries.reference', 'visits.amount_paid', 'customer_packages.price_paid',
    'day_closes.opening_cash', 'day_close_lines.takings', 'expenses.note', 'product_costs.amount', 'quotes.total', 'quotes.key',
    'audit_log.actor_email', 'audit_log.label', 'business_settings.business_name', 'appointment_deposits.id', 'checkout_payments.id', 'checkout_payments.amount',
    'wanted_requests.terms', 'business_settings.service_names', 'contacts.tags'
  ] loop
    assert exists (
      select 1 from private.columns_that_tell() x
       where x.relid = ('public.' || split_part(col, '.', 1))::regclass and x.attname = split_part(col, '.', 2) and not x.keeps), col || ' is closed';
  end loop;
  foreach col in array array['visits.id', 'visits.business_id', 'visits.contact_id', 'visits.created_at', 'owed_entries.kind', 'contacts.marketing_opt_in'] loop
    assert not exists (
      select 1 from private.columns_that_tell() x
       where x.relid = ('public.' || split_part(col, '.', 1))::regclass and x.attname = split_part(col, '.', 2)), col || ' is left alone';
  end loop;
  assert not has_function_privilege('authenticated', 'private.columns_that_tell()', 'execute')
     and not has_function_privilege('anon', 'private.columns_that_tell()', 'execute');
end $$;

\echo '== R2 a customer''s first name is still made from their name'
begin;
do $$
declare c uuid;
begin
  perform t.as_service();
  c := t.newcomer('  Brigitte Ngo Bassa ', '+237699500009', t.ow());
  assert (select first_name from public.contacts where id = c) = 'Brigitte';
  update public.contacts set full_name = 'Paul Biloa' where id = c;
  assert (select first_name from public.contacts where id = c) = 'Paul';
  update public.contacts set full_name = null, whatsapp_profile_name = 'P' where id = c;
  assert (select first_name from public.contacts where id = c) is null;
end $$;
rollback;

\echo '== R3 the owner of another business learns nothing about a debt''s note, its amount, a customer''s name or what was asked for, however the question is put'
begin;
do $$
declare c uuid; g int;
begin
  perform t.as_service();
  c := t.newcomer('Zacharie Tientcheu', '+237699500002', t.ow());
  for g in 1..300 loop
    insert into public.owed_entries (business_id, contact_id, kind, amount, note) values (t.ow(), c, 'owed', 1000 + g, chr(97 + g % 11) || translate(md5(g::text), '0123456789', 'ghijklmnop'));
  end loop;
  for g in 1..700 loop
    insert into public.owed_entries (business_id, contact_id, kind, amount, note) values (t.ow(), c, 'owed', 137500, 'mariewillpayonfriday');
  end loop;
  for g in 1..400 loop
    insert into public.contacts (business_id, full_name, phone_e164) values (t.ow(), case when g <= 300 then 'Zacharie Tientcheu' else 'Client ' || g end, '+2376991' || lpad(g::text, 5, '0'));
  end loop;
  for g in 1..400 loop
    insert into public.wanted_requests (business_id, contact_id, terms, source, expires_on, status, ended_at)
    values (t.ow(), c, case when g <= 100 then array['rolex', 'daytona'] else array['w' || g] end, 'staff', current_date + 30, 'found', now());
  end loop;
end $$;
analyze public.owed_entries;
analyze public.contacts;
analyze public.wanted_requests;
do $$
declare
  v_seen integer;
begin
  set local role authenticated;
  perform t.as_user('0f', t.b());
  select count(*) into v_seen from public.owed_entries where note = 'mariewillpayonfriday';
  assert v_seen = 0, 'they can read none of those rows';
  reset role;
  perform t.as_service();

  assert t.est('0f', t.b(), 'owed_entries', $q$note = 'mariewillpayonfriday'$q$) = t.est('0f', t.b(), 'owed_entries', $q$note = 'nobodyeverwrotethisss'$q$), 'a note that is there and one that is not look the same';
  assert t.est('0f', t.b(), 'owed_entries', $q$note < 'm'$q$) = t.est('0f', t.b(), 'owed_entries', $q$note < 'zzzz'$q$), 'and nothing is learned from where it falls in the alphabet';
  assert t.est('0f', t.b(), 'owed_entries', 'amount = 137500') = t.est('0f', t.b(), 'owed_entries', 'amount = 424242'), 'an amount that is owed and one that is not look the same';
  assert t.est('0f', t.b(), 'owed_entries', 'amount > 100000') = t.est('0f', t.b(), 'owed_entries', 'amount > 99000000'), 'and nothing is learned from a range';
  assert t.est('0f', t.b(), 'contacts', $q$full_name = 'Zacharie Tientcheu'$q$) = t.est('0f', t.b(), 'contacts', $q$full_name = 'Nobody By This Name'$q$), 'nor whether somebody is another business''s customer';
  assert t.est('0f', t.b(), 'contacts', $q$first_name = 'Zacharie'$q$) = t.est('0f', t.b(), 'contacts', $q$first_name = 'Nobodyatall'$q$), 'nor by their first name';
  assert t.est('0f', t.b(), 'wanted_requests', $q$terms @> array['rolex']$q$) = t.est('0f', t.b(), 'wanted_requests', $q$terms @> array['ferrari']$q$), 'nor whether a word is in what their customers asked for';
  assert t.est('0f', t.b(), 'wanted_requests', $q$terms && array['daytona']$q$) = t.est('0f', t.b(), 'wanted_requests', $q$terms && array['bugatti']$q$), 'asked the other way';
end $$;

-- The same questions with statistics kept, so that a pass above is known to mean something.
alter table public.owed_entries alter column note set statistics 100;
analyze public.owed_entries;
do $$
begin
  assert t.est('0f', t.b(), 'owed_entries', $q$note = 'mariewillpayonfriday'$q$) > 2 * t.est('0f', t.b(), 'owed_entries', $q$note = 'nobodyeverwrotethisss'$q$), 'with statistics, the estimate gives the note away: this is what is being closed';
end $$;
rollback;

\echo '39_row_estimates: all passed'
