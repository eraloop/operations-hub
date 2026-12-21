\set ON_ERROR_STOP on
-- Giveaways (migration 20261221110000). Run after 54_number_safety.sql (t.as_user, t.as_service, t.u; owner 0c, staff 0b, B's owner 0f).
-- Its own business G (UTC), with a manager 0d. Every block that writes runs in a transaction that is rolled back.
set timezone = 'UTC';

create or replace function t.gv() returns uuid language sql immutable as $$ select 'e7e5c000-0000-4000-8000-0000000000e5'::uuid $$;
create or replace function t.gvx(p text) returns uuid language sql immutable as $$ select ('e7e50000-0000-4000-8000-0000000000' || p)::uuid $$;
-- A giveaway of G, as the server writes it (any state, any time).
create or replace function t.gv_new(p_status text default 'open', p_ends timestamptz default now() + interval '3 days', p_winners integer default 1)
returns uuid language plpgsql as $$
declare v uuid := gen_random_uuid();
begin
  perform t.as_service();
  insert into public.giveaways (id, business_id, title, prize, winners, ends_at, status, drawn_at)
  values (v, t.gv(), 'Christmas draw', 'A free braiding', p_winners, p_ends, p_status, case when p_status = 'drawn' then now() end);
  return v;
end $$;
-- Someone enters from the page (or, with a contact, from the app), as the server.
create or replace function t.gv_enter(p_giveaway uuid, p_name text, p_phone text, p_offers boolean default false, p_contact uuid default null,
  p_ref text default null) returns jsonb language plpgsql as $$
declare r jsonb;
begin
  perform t.as_service();
  set local role service_role;
  r := public.giveaway_enter(t.gv(), p_giveaway, p_name, p_phone, p_contact, p_ref, p_offers, case when p_contact is null then 'page' else 'app' end);
  reset role;
  return r;
end $$;
-- As one of G's team, through the data API.
create or replace function t.gv_as(p_who text, p_sql text) returns void language plpgsql as $$
begin
  set local role authenticated;
  perform t.as_user(p_who, t.gv());
  execute p_sql;
  reset role;
exception when others then
  reset role;
  raise;
end $$;
-- The SQLSTATE and hint of a statement run as one of the team ('ok' when it went through).
create or replace function t.gv_try(p_who text, p_sql text) returns text language plpgsql as $$
declare v_state text; v_hint text;
begin
  perform t.gv_as(p_who, p_sql);
  return 'ok';
exception when others then
  get stacked diagnostics v_state = returned_sqlstate, v_hint = pg_exception_hint;
  return v_state || coalesce('/' || nullif(v_hint, ''), '');
end $$;
grant execute on all functions in schema t to public;

insert into auth.users (id, email) values (t.u('0d'), 'manager-g@test.example') on conflict (id) do nothing;
insert into public.businesses (id, name) values (t.gv(), 'Salon Giveaway');
insert into public.business_members (business_id, user_id, role) values
  (t.gv(), t.u('0c'), 'owner'), (t.gv(), t.u('0b'), 'staff'), (t.gv(), t.u('0d'), 'manager');
update public.business_settings set timezone = 'UTC', business_name = 'Salon Giveaway', default_phone_region = 'CM' where business_id = t.gv();
insert into public.contacts (id, business_id, full_name, phone_e164, marketing_opt_in, marketing_stopped_at) values
  (t.gvx('f1'), t.gv(), 'Ada Known', '+237699550001', false, null),
  (t.gvx('f2'), t.gv(), 'Ben Stopped', '+237699550002', false, now() - interval '1 day'),
  (t.gvx('f3'), t.gv(), 'Cy Referrer', '+237699550003', true, null);
insert into public.referrer_codes (business_id, contact_id, code) values (t.gv(), t.gvx('f3'), 'CYGVE234');

\echo '== G0 privileges: the page''s functions are the server''s; the draw is the managers''; nobody writes entries'
do $$
begin
  assert has_function_privilege('service_role', 'public.giveaway_enter(uuid, uuid, text, text, uuid, text, boolean, text)', 'execute')
     and not has_function_privilege('authenticated', 'public.giveaway_enter(uuid, uuid, text, text, uuid, text, boolean, text)', 'execute')
     and not has_function_privilege('anon', 'public.giveaway_enter(uuid, uuid, text, text, uuid, text, boolean, text)', 'execute');
  assert has_function_privilege('service_role', 'public.public_giveaway(uuid, text, uuid)', 'execute')
     and not has_function_privilege('authenticated', 'public.public_giveaway(uuid, text, uuid)', 'execute')
     and not has_function_privilege('anon', 'public.public_giveaway(uuid, text, uuid)', 'execute');
  assert has_function_privilege('authenticated', 'public.draw_giveaway(uuid)', 'execute')
     and not has_function_privilege('anon', 'public.draw_giveaway(uuid)', 'execute');
  assert not has_table_privilege('authenticated', 'public.giveaway_entries', 'insert')
     and not has_table_privilege('authenticated', 'public.giveaway_entries', 'update')
     and not has_table_privilege('authenticated', 'public.giveaway_entries', 'delete')
     and not has_table_privilege('anon', 'public.giveaways', 'select');
  assert not has_column_privilege('authenticated', 'public.giveaways', 'drawn_at', 'update')
     and not has_column_privilege('authenticated', 'public.giveaways', 'drawn_at', 'insert')
     and not has_column_privilege('authenticated', 'public.giveaways', 'giveaway_key', 'update');
end $$;

\echo '== G1 the team: managers write, staff read; an open giveaway keeps its prize; a finished one does not change; only drafts are deleted'
begin;
do $$
declare g uuid; d uuid;
begin
  -- Staff cannot add one; the manager can, and open it with a closing time to come.
  assert t.gv_try('0b', format($q$insert into public.giveaways (business_id, title, prize, ends_at) values (%L, 'x', 'y', now() + interval '1 day')$q$, t.gv())) = '42501';
  assert t.gv_try('0d', format($q$insert into public.giveaways (business_id, title, prize, ends_at, status) values (%L, 'Draft', 'A cake', now() + interval '1 day', 'draft')$q$, t.gv())) = 'ok';
  assert t.gv_try('0d', format($q$insert into public.giveaways (business_id, title, prize, ends_at, status) values (%L, 'Late', 'A cake', now() - interval '1 minute', 'open')$q$, t.gv())) = '23514/ends_at';
  -- (not as drawn, and never another business's)
  assert t.gv_try('0d', format($q$insert into public.giveaways (business_id, title, prize, ends_at, status) values (%L, 'x', 'y', now() + interval '1 day', 'drawn')$q$, t.gv())) like '42501%';
  assert t.gv_try('0f', format($q$insert into public.giveaways (business_id, title, prize, ends_at) values (%L, 'x', 'y', now() + interval '1 day')$q$, t.gv())) = '42501';
  select id into d from public.giveaways where business_id = t.gv() and title = 'Draft';
  assert (select giveaway_key ~ '^[0-9a-f]{12}$' and status = 'draft' from public.giveaways where id = d);

  -- Open: the title and closing time may change, the prize and the number of winners not; not back to a draft; not drawn by hand.
  assert t.gv_try('0c', format($q$update public.giveaways set status = 'open' where id = %L$q$, d)) = 'ok';
  assert t.gv_try('0c', format($q$update public.giveaways set title = 'Big draw', ends_at = now() + interval '5 days' where id = %L$q$, d)) = 'ok';
  assert t.gv_try('0c', format($q$update public.giveaways set prize = 'Two cakes' where id = %L$q$, d)) = '23514/open_prize';
  assert t.gv_try('0c', format($q$update public.giveaways set winners = 3 where id = %L$q$, d)) = '23514/open_prize';
  assert t.gv_try('0c', format($q$update public.giveaways set status = 'draft' where id = %L$q$, d)) = '23514/status';
  assert t.gv_try('0c', format($q$update public.giveaways set status = 'drawn' where id = %L$q$, d)) = '23514/status';
  assert t.gv_try('0c', format($q$update public.giveaways set ends_at = now() - interval '1 hour' where id = %L$q$, d)) = '23514/ends_at';
  -- Staff cannot change it; nobody deletes an open one.
  perform t.gv_as('0b', format($q$update public.giveaways set title = 'Staff' where id = %L$q$, d));
  assert (select title from public.giveaways where id = d) = 'Big draw', 'staff changed nothing';
  perform t.gv_as('0c', format($q$delete from public.giveaways where id = %L$q$, d));
  assert exists (select 1 from public.giveaways where id = d), 'an open one stays';
  -- Cancelled: nothing changes any more.
  assert t.gv_try('0c', format($q$update public.giveaways set status = 'cancelled' where id = %L$q$, d)) = 'ok';
  assert t.gv_try('0c', format($q$update public.giveaways set title = 'Again' where id = %L$q$, d)) = '23514/finished';
  -- A draft is deleted.
  g := t.gv_new('draft');
  perform t.gv_as('0d', format($q$delete from public.giveaways where id = %L$q$, g));
  assert not exists (select 1 from public.giveaways where id = g);
  -- Staff see them; another business does not.
  perform t.gv_as('0b', 'create temp table if not exists gv_seen as select count(*) as n from public.giveaways');
  assert (select n from gv_seen) = 1;
  drop table gv_seen;
  perform t.gv_as('0f', 'create temp table if not exists gv_seen as select count(*) as n from public.giveaways where business_id = ''e7e5c000-0000-4000-8000-0000000000e5''');
  assert (select n from gv_seen) = 0;
  drop table gv_seen;
end $$;
rollback;

\echo '== G2 entering: once per number; a new person made with the offers they chose; a known one asked; a stop from WhatsApp is kept'
begin;
do $$
declare g uuid; r jsonb; c public.contacts; e public.giveaway_entries;
begin
  g := t.gv_new();
  -- A new person who ticks offers: a customer with consent, from the giveaway.
  r := t.gv_enter(g, '  Dee New ', '+237699550010', true);
  assert (r ->> 'ok')::boolean and not (r ->> 'already')::boolean, r::text;
  select * into c from public.contacts where id = (r ->> 'contact_id')::uuid;
  assert c.full_name = 'Dee New' and c.marketing_opt_in and c.marketing_opt_in_changed_at is not null and c.acquisition_source = 'giveaway'
     and 'Giveaway' = any (c.tags), 'consent from the box';
  select * into e from public.giveaway_entries where contact_id = c.id;
  assert e.offers and e.via = 'page' and e.winner_rank is null;
  -- The same number again: once.
  r := t.gv_enter(g, 'Dee Again', '+237699550010', false);
  assert (r ->> 'already')::boolean and (select count(*) from public.giveaway_entries where giveaway_id = g) = 1;
  assert (select full_name from public.contacts where id = c.id) = 'Dee New', 'the name is not changed by a second entry';

  -- A new person without the box: a customer without consent.
  r := t.gv_enter(g, 'Eve Quiet', '+237699550011', false);
  assert not (select marketing_opt_in from public.contacts where id = (r ->> 'contact_id')::uuid);
  assert not (select offers from public.giveaway_entries where contact_id = (r ->> 'contact_id')::uuid);

  -- A customer already known: found by number, tagged; the box gives consent.
  r := t.gv_enter(g, 'Someone', '+237699550001', true);
  assert (r ->> 'contact_id')::uuid = t.gvx('f1');
  select * into c from public.contacts where id = t.gvx('f1');
  assert c.full_name = 'Ada Known' and c.marketing_opt_in and 'Giveaway' = any (c.tags);

  -- Someone who sent "stop" on WhatsApp: the open page does not turn offers back on (anyone can type a number there)…
  r := t.gv_enter(g, 'Ben', '+237699550002', true);
  select * into c from public.contacts where id = t.gvx('f2');
  assert not c.marketing_opt_in and c.marketing_stopped_at is not null and 'Giveaway' = any (c.tags), 'the stop is kept';
  assert not (select offers from public.giveaway_entries where contact_id = t.gvx('f2')), 'the entry keeps no yes that was not applied';

  -- …nor over a "stop" sent as a word, the team switching offers off, or a no on another form (offers off, after a change).
  insert into public.contacts (id, business_id, full_name, phone_e164, marketing_opt_in) values (t.gvx('f4'), t.gv(), 'Gus Said Stop', '+237699550004', true);
  update public.contacts set marketing_opt_in = false where id = t.gvx('f4');
  assert (select marketing_opt_in_changed_at is not null and marketing_stopped_at is null from public.contacts where id = t.gvx('f4'));
  r := t.gv_enter(g, 'Gus', '+237699550004', true);
  assert (r ->> 'contact_id')::uuid = t.gvx('f4') and not (select marketing_opt_in from public.contacts where id = t.gvx('f4')), 'the no is kept';
  assert not (select offers from public.giveaway_entries where contact_id = t.gvx('f4'));
end $$;
rollback;

begin;
do $$
declare g uuid; r jsonb;
begin
  g := t.gv_new();
  -- …but the customer signed in to the app is them: their tick counts.
  r := t.gv_enter(g, null, null, true, t.gvx('f2'));
  assert (r ->> 'ok')::boolean and (select marketing_opt_in from public.contacts where id = t.gvx('f2'));
  assert (select via from public.giveaway_entries where contact_id = t.gvx('f2')) = 'app';
  -- A contact of another business, or none: refused.
  r := t.gv_enter(g, null, null, false, gen_random_uuid());
  assert r = '{"ok": false, "reason": "unknown_contact"}'::jsonb, r::text;
  -- No name or no real number: refused as a bad request.
  begin
    perform t.gv_enter(g, ' ', '+237699550020');
    assert false, 'no name';
  exception when invalid_parameter_value then null;
  end;
  begin
    perform t.gv_enter(g, 'Fay', '699550020');
    assert false, 'not a full number';
  exception when invalid_parameter_value then null;
  end;
end $$;
rollback;

\echo '== G3 a friend''s link: recorded as brought by the customer (the way giveaway), with no extra entry; known people are not new'
begin;
do $$
declare g uuid; r jsonb; newcomer uuid;
begin
  g := t.gv_new();
  r := t.gv_enter(g, 'Gus Friend', '+237699550030', false, null, 'cygve234');
  newcomer := (r ->> 'contact_id')::uuid;
  assert (select referrer_id = t.gvx('f3') and via = 'giveaway' and kind = 'invite' from public.attributions where invitee_id = newcomer), 'brought by Cy';
  assert (select count(*) from public.giveaway_entries where giveaway_id = g) = 1, 'one entry: the friend''s; none for Cy';
  -- Someone who entered an earlier giveaway is known already.
  r := t.gv_enter(g, 'Hal Earlier', '+237699550031');
  update public.giveaway_entries set created_at = now() - interval '1 day' where contact_id = (r ->> 'contact_id')::uuid;
  perform t.as_service();
  assert public.record_invite(t.gv(), 'CYGVE234', (r ->> 'contact_id')::uuid, 'giveaway') = '{"ok": false, "reason": "not_new"}'::jsonb;
  -- The way is checked.
  begin
    perform public.record_invite(t.gv(), 'CYGVE234', newcomer, 'raffle');
    assert false, 'unknown way';
  exception when invalid_parameter_value then null;
  end;
end $$;
rollback;

\echo '== G4 the page: open, drawn and cancelled ones are shown, drafts not; whether you entered and won; closed, over, busy'
begin;
do $$
declare g uuid; d uuid; k text; p jsonb; r jsonb;
begin
  g := t.gv_new();
  d := t.gv_new('draft');
  select giveaway_key into k from public.giveaways where id = g;
  perform t.as_service();
  set local role service_role;
  p := public.public_giveaway(t.gv(), upper(k));
  reset role;
  assert p ->> 'title' = 'Christmas draw' and p ->> 'prize' = 'A free braiding' and p ->> 'status' = 'open' and (p ->> 'winners')::int = 1
     and p ->> 'business_name' = 'Salon Giveaway' and p ->> 'phone_region' = 'CM' and not (p ->> 'entered')::boolean, p::text;
  assert not p ? 'entries' and not p ? 'contact_id', 'nothing of who entered';
  assert public.public_giveaway(t.gv(), (select giveaway_key from public.giveaways where id = d)) is null, 'a draft is not public';
  assert public.public_giveaway(gen_random_uuid(), k) is null, 'another business';
  perform t.gv_enter(g, null, null, false, t.gvx('f1'));
  assert (public.public_giveaway(t.gv(), k, t.gvx('f1')) ->> 'entered')::boolean;

  -- A draft or a cancelled one takes no entries; nor one whose closing time passed.
  assert t.gv_enter(d, 'Ivy', '+237699550040') = '{"ok": false, "reason": "closed"}'::jsonb;
  update public.giveaways set ends_at = now() - interval '1 minute' where id = g;
  assert t.gv_enter(g, 'Ivy', '+237699550040') = '{"ok": false, "reason": "over"}'::jsonb;
  assert not exists (select 1 from public.contacts where phone_e164 = '+237699550040'), 'no customer made for nothing';

  -- A flood from the page: slowed after 60 in ten minutes (a customer signed in still enters).
  update public.giveaways set ends_at = now() + interval '1 day' where id = g;
  insert into public.contacts (business_id, full_name, phone_e164) select t.gv(), 'Bot ' || i, '+2376995510' || lpad(i::text, 2, '0') from generate_series(1, 60) i;
  insert into public.giveaway_entries (business_id, giveaway_id, contact_id, via)
  select t.gv(), g, c.id, 'page' from public.contacts c where c.business_id = t.gv() and c.full_name like 'Bot %';
  assert t.gv_enter(g, 'Jo', '+237699550050') = '{"ok": false, "reason": "busy"}'::jsonb;
  assert (t.gv_enter(g, null, null, false, t.gvx('f3')) ->> 'ok')::boolean, 'the app is not slowed';

  -- The team's counts: their own business's only.
  perform t.gv_as('0b', format('create temp table gv_counts as select * from public.giveaway_counts(array[%L]::uuid[])', g));
  assert (select entries = 62 and offers = 0 from gv_counts), (select string_agg(entries || '/' || offers, ',') from gv_counts);
  drop table gv_counts;
  perform t.gv_as('0f', format('create temp table gv_counts as select * from public.giveaway_counts(array[%L]::uuid[])', g));
  assert not exists (select 1 from gv_counts), 'another business counts nothing';
  drop table gv_counts;
end $$;
rollback;

\echo '== G5 the draw: after closing, by a manager, at random, as many as there are prizes; once'
begin;
do $$
declare g uuid; small uuid; ranks int[];
begin
  g := t.gv_new('open', now() + interval '1 day', 3);
  insert into public.contacts (business_id, full_name, phone_e164) select t.gv(), 'Entrant ' || i, '+2376995520' || lpad(i::text, 2, '0') from generate_series(1, 10) i;
  insert into public.giveaway_entries (business_id, giveaway_id, contact_id, via)
  select t.gv(), g, c.id, 'page' from public.contacts c where c.business_id = t.gv() and c.full_name like 'Entrant %';

  -- Not before closing; not by staff; not by another business.
  assert t.gv_try('0c', format('select public.draw_giveaway(%L)', g)) = '23514/not_closed';
  update public.giveaways set ends_at = now() - interval '1 minute' where id = g;
  assert t.gv_try('0b', format('select public.draw_giveaway(%L)', g)) = 'P0002';
  assert t.gv_try('0f', format('select public.draw_giveaway(%L)', g)) = 'P0002';

  assert t.gv_try('0d', format('select public.draw_giveaway(%L)', g)) = 'ok';
  select array_agg(winner_rank order by winner_rank) into ranks from public.giveaway_entries where giveaway_id = g and winner_rank is not null;
  assert ranks = array[1, 2, 3], 'three winners, numbered: ' || ranks::text;
  assert (select status = 'drawn' and drawn_at is not null from public.giveaways where id = g);
  -- Once.
  assert t.gv_try('0c', format('select public.draw_giveaway(%L)', g)) = '23514/not_open';

  -- Fewer entries than prizes: everyone wins. None: nobody, still drawn.
  small := t.gv_new('open', now() - interval '1 minute', 5);
  insert into public.giveaway_entries (business_id, giveaway_id, contact_id, via) values (t.gv(), small, t.gvx('f1'), 'page');
  perform t.gv_as('0c', format('create temp table gv_n as select public.draw_giveaway(%L) as n', small));
  assert (select n from gv_n) = 1;
  drop table gv_n;
end $$;
rollback;

\echo '== G5b the draw is random: over many draws every entrant wins sometimes'
begin;
do $$
declare g uuid; i integer; a integer; b integer; c integer;
begin
  for i in 1..200 loop
    g := t.gv_new('open', now() + interval '1 day');
    insert into public.giveaway_entries (business_id, giveaway_id, contact_id, via) values
      (t.gv(), g, t.gvx('f1'), 'page'), (t.gv(), g, t.gvx('f2'), 'page'), (t.gv(), g, t.gvx('f3'), 'page');
    update public.giveaways set ends_at = now() - interval '1 minute' where id = g;
    perform t.gv_as('0c', format('select public.draw_giveaway(%L)', g));
  end loop;
  select count(*) filter (where contact_id = t.gvx('f1')), count(*) filter (where contact_id = t.gvx('f2')), count(*) filter (where contact_id = t.gvx('f3'))
    into a, b, c
    from public.giveaway_entries where business_id = t.gv() and winner_rank = 1;
  assert a + b + c = 200, 'one winner each time';
  assert a between 30 and 110 and b between 30 and 110 and c between 30 and 110, format('each about a third: %s %s %s', a, b, c);
end $$;
rollback;

\echo '== G6 a winner who does not answer is passed over for another; one told keeps the prize'
begin;
do $$
declare g uuid; first uuid; second uuid; third uuid;
begin
  g := t.gv_new('open', now() + interval '1 day');
  insert into public.giveaway_entries (business_id, giveaway_id, contact_id, via) values
    (t.gv(), g, t.gvx('f1'), 'page'), (t.gv(), g, t.gvx('f2'), 'page');
  update public.giveaways set ends_at = now() - interval '1 minute' where id = g;
  perform t.gv_as('0c', format('select public.draw_giveaway(%L)', g));
  select id into first from public.giveaway_entries where giveaway_id = g and winner_rank = 1;

  -- Staff tick that they told them, and take it back; they cannot pass anyone over.
  assert t.gv_try('0b', format('select public.set_giveaway_winner_told(%L, true)', first)) = 'ok';
  assert (select told_at is not null from public.giveaway_entries where id = first);
  assert t.gv_try('0c', format('select public.pass_giveaway_winner(%L)', first)) = '23514/told';
  assert t.gv_try('0b', format('select public.set_giveaway_winner_told(%L, false)', first)) = 'ok';
  assert t.gv_try('0b', format('select public.pass_giveaway_winner(%L)', first)) = 'P0002';

  -- Passed over: the other entrant wins in their place, with the same number.
  assert t.gv_try('0d', format('select public.pass_giveaway_winner(%L)', first)) = 'ok';
  assert (select winner_rank is null and passed_at is not null from public.giveaway_entries where id = first);
  select id into second from public.giveaway_entries where giveaway_id = g and winner_rank = 1;
  assert second is not null and second <> first;
  -- Passed over again: nobody is left (the first is never drawn again).
  perform t.gv_as('0d', format('create temp table gv_next as select public.pass_giveaway_winner(%L) as id', second));
  assert (select id from gv_next) is null;
  drop table gv_next;
  assert not exists (select 1 from public.giveaway_entries where giveaway_id = g and winner_rank is not null);
  -- Only a winner is told, and only by the team of the business.
  assert t.gv_try('0b', format('select public.set_giveaway_winner_told(%L, true)', first)) = 'P0002';
  third := gen_random_uuid();
  assert t.gv_try('0f', format('select public.set_giveaway_winner_told(%L, true)', third)) = 'P0002';
end $$;
rollback;

\echo '== all passed'
