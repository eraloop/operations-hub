\set ON_ERROR_STOP on
-- Customers signing in to their business's app (migration 20261214090000). Run after 16_customer_app.sql
-- (t.as_user, t.as_service, t.hint_of; business A: owner 0c, staff 0b, customers Ada …0001 and Bo …0002; B: owner 0f,
-- customer Cy).
set timezone = 'UTC';

create or replace function t.h(p text) returns bytea language sql immutable as $$ select sha256(convert_to(p, 'UTF8')) $$;
create or replace function t.ada() returns uuid language sql immutable as $$ select 'c1000000-0000-4000-8000-000000000001'::uuid $$;
create or replace function t.bo() returns uuid language sql immutable as $$ select 'c1000000-0000-4000-8000-000000000002'::uuid $$;
create or replace function t.cy() returns uuid language sql immutable as $$ select 'c2000000-0000-4000-8000-000000000001'::uuid $$;
grant execute on all functions in schema t to public;
update public.contacts set full_name = 'Ada Lovelace' where id = t.ada();

\echo '== S0 privileges: the server makes the secrets; the team sees status, never a hash'
do $$
begin
  assert has_function_privilege('service_role', 'public.issue_customer_link(uuid, uuid, bytea, bytea, text, uuid)', 'execute')
     and has_function_privilege('service_role', 'public.issue_session_code(uuid, bytea, bytea)', 'execute')
     and has_function_privilege('service_role', 'public.redeem_customer_link(uuid, bytea, bytea, bytea, bytea)', 'execute')
     and has_function_privilege('service_role', 'public.customer_session_get(uuid, bytea)', 'execute')
     and has_function_privilege('service_role', 'public.customer_sign_out(uuid, bytea)', 'execute');
  assert not has_function_privilege('authenticated', 'public.issue_customer_link(uuid, uuid, bytea, bytea, text, uuid)', 'execute')
     and not has_function_privilege('authenticated', 'public.issue_session_code(uuid, bytea, bytea)', 'execute')
     and not has_function_privilege('authenticated', 'public.redeem_customer_link(uuid, bytea, bytea, bytea, bytea)', 'execute')
     and not has_function_privilege('authenticated', 'public.customer_session_get(uuid, bytea)', 'execute')
     and not has_function_privilege('anon', 'public.redeem_customer_link(uuid, bytea, bytea, bytea, bytea)', 'execute')
     and not has_function_privilege('anon', 'public.revoke_customer_access(uuid)', 'execute');
  assert has_function_privilege('authenticated', 'public.revoke_customer_access(uuid)', 'execute');
  assert not has_function_privilege('authenticated', 'private.sweep_customer_access()', 'execute');
  assert has_column_privilege('authenticated', 'public.customer_sessions', 'last_seen_at', 'select')
     and not has_column_privilege('authenticated', 'public.customer_sessions', 'token_hash', 'select')
     and not has_column_privilege('authenticated', 'public.customer_links', 'token_hash', 'select')
     and not has_column_privilege('authenticated', 'public.customer_links', 'code_hash', 'select')
     and not has_table_privilege('authenticated', 'public.customer_links', 'insert')
     and not has_table_privilege('authenticated', 'public.customer_sessions', 'update')
     and not has_table_privilege('anon', 'public.customer_sessions', 'select')
     and not has_table_privilege('authenticated', 'private.customer_sign_in_failures', 'select');
  assert has_column_privilege('authenticated', 'public.business_settings', 'customer_app_enabled', 'update')
     and not (select customer_app_enabled from public.business_settings where business_id = t.a()), 'off until the owner turns it on';
end $$;

\echo '== S1 off: no link is made, none is honoured, no session is; only the owner turns it on'
begin;
do $$
begin
  perform t.as_service();
  assert t.hint_of(format('select public.issue_customer_link(%L, %L, t.h(%L), t.h(%L), %L, null)', t.a(), t.ada(), 'tok', 'code', 'staff')) = '23514:app_off';
  assert public.redeem_customer_link(t.a(), t.h('tok'), null, t.h('s1'), null) = '{"ok": false, "reason": "off"}'::jsonb;
  assert public.customer_session_get(t.a(), t.h('s1')) is null;
end $$;
set local role authenticated;
do $$
declare n int;
begin
  perform t.as_user('0b', t.a());
  update public.business_settings set customer_app_enabled = true where business_id = t.a();
  get diagnostics n = row_count;
  assert n = 0, 'staff cannot turn it on';
  perform t.as_user('0f', t.b());
  update public.business_settings set customer_app_enabled = true where business_id = t.a();
  get diagnostics n = row_count;
  assert n = 0, 'another business''s owner cannot';
  perform t.as_user('0c', t.a());
  update public.business_settings set customer_app_enabled = true where business_id = t.a();
  get diagnostics n = row_count;
  assert n = 1, 'the owner can';
end $$;
rollback;

\echo '== S2 a link works once: by its secret, or by the typed code of one made for the shop; then a session; sign out ends it'
begin;
update public.business_settings set customer_app_enabled = true where business_id = t.a();
do $$
declare r jsonb; v_expires timestamptz; v_session jsonb;
begin
  perform t.as_service();
  v_expires := public.issue_customer_link(t.a(), t.ada(), t.h('tok1'), t.h('CODE1'), 'staff', t.u('0c'));
  assert v_expires between now() + interval '6 days 23 hours' and now() + interval '7 days 1 hour', 'a link lasts 7 days';
  assert (select created_via = 'staff' and created_by = t.u('0c') and consumed_at is null and code_expires_at between now() + interval '23 hours' and now() + interval '24 hours 1 minute'
            from public.customer_links where token_hash = t.h('tok1')), 'its code lasts a day';

  r := public.redeem_customer_link(t.a(), t.h('tok1'), null, t.h('sess1'), t.h('ip1'));
  assert (r ->> 'ok')::boolean and r ->> 'contact_id' = t.ada()::text, r::text;
  assert (r ->> 'expires_at')::timestamptz between now() + interval '89 days 23 hours' and now() + interval '90 days 1 hour';
  assert (select consumed_at is not null from public.customer_links where token_hash = t.h('tok1')), 'used up';
  assert public.redeem_customer_link(t.a(), t.h('tok1'), null, t.h('sess2'), t.h('ip1')) = '{"ok": false, "reason": "invalid"}'::jsonb, 'not twice';
  assert public.redeem_customer_link(t.a(), null, t.h('CODE1'), t.h('sess2'), t.h('ip1')) = '{"ok": false, "reason": "invalid"}'::jsonb, 'nor by its code after';
  assert not exists (select 1 from public.customer_sessions where token_hash = t.h('sess2'));

  v_session := public.customer_session_get(t.a(), t.h('sess1'));
  assert v_session ->> 'contact_id' = t.ada()::text and v_session ->> 'first_name' = 'Ada' and v_session ->> 'name' = 'Ada Lovelace', v_session::text;
  assert public.customer_session_get(t.a(), t.h('another')) is null;
  assert public.customer_session_get(t.b(), t.h('sess1')) is null, 'only in its own business';

  -- by the typed code of a link made for the shop
  perform public.issue_customer_link(t.a(), t.bo(), t.h('tok2'), t.h('CODE2'), 'staff', null);
  r := public.redeem_customer_link(t.a(), null, t.h('CODE2'), t.h('sess3'), null);
  assert (r ->> 'ok')::boolean and r ->> 'contact_id' = t.bo()::text, r::text;
  assert public.customer_session_get(t.a(), t.h('sess3')) ->> 'first_name' = 'Bo';
  update public.contacts set full_name = null where id = t.bo();
  assert public.customer_session_get(t.a(), t.h('sess3')) -> 'first_name' = 'null'::jsonb and public.customer_session_get(t.a(), t.h('sess3')) -> 'name' = 'null'::jsonb, 'a customer without a name: none shown';

  -- a link sent on WhatsApp has no code at all
  perform public.issue_customer_link(t.a(), t.bo(), t.h('tok3'), null, 'whatsapp', null);
  assert (select code_hash is null and code_expires_at is null from public.customer_links where token_hash = t.h('tok3'));
  assert (public.redeem_customer_link(t.a(), t.h('tok3'), null, t.h('sess4'), null) ->> 'ok')::boolean;

  assert t.hint_of(format('select public.redeem_customer_link(%L, t.h(%L), t.h(%L), t.h(%L), null)', t.a(), 'x', 'y', 'z')) like '22023:%', 'a link or a code, not both';
  assert t.hint_of(format('select public.redeem_customer_link(%L, null, null, t.h(%L), null)', t.a(), 'z')) like '22023:%', 'and not neither';

  perform public.customer_sign_out(t.a(), t.h('sess1'));
  assert public.customer_session_get(t.a(), t.h('sess1')) is null, 'signed out';
  assert public.customer_session_get(t.a(), t.h('sess3')) is not null, 'the other phone stays';
end $$;
rollback;

\echo '== S3 a new link ends the unused older ones; five an hour; what is kept is checked'
begin;
update public.business_settings set customer_app_enabled = true where business_id = t.a();
do $$
begin
  perform t.as_service();
  perform public.issue_customer_link(t.a(), t.ada(), t.h('a1'), null, 'staff', null);
  perform public.redeem_customer_link(t.a(), t.h('a1'), null, t.h('sa1'), null);
  perform public.issue_customer_link(t.a(), t.ada(), t.h('a2'), null, 'whatsapp', null);
  perform public.issue_customer_link(t.a(), t.ada(), t.h('a3'), null, 'whatsapp', null);
  assert (select revoked_at is not null from public.customer_links where token_hash = t.h('a2')), 'the older unused link stopped';
  assert (select revoked_at is null and consumed_at is not null from public.customer_links where token_hash = t.h('a1')), 'a used one is history, not revoked';
  assert public.customer_session_get(t.a(), t.h('sa1')) is not null, 'and its phone stays signed in';
  assert public.redeem_customer_link(t.a(), t.h('a2'), null, t.h('sa2'), null) = '{"ok": false, "reason": "invalid"}'::jsonb;
  perform public.issue_customer_link(t.a(), t.ada(), t.h('a4'), null, 'whatsapp', null);
  perform public.issue_customer_link(t.a(), t.ada(), t.h('a5'), null, 'whatsapp', null);
  assert t.hint_of(format('select public.issue_customer_link(%L, %L, t.h(%L), null, %L, null)', t.a(), t.ada(), 'a6', 'whatsapp')) = '23514:slow_down', 'five in an hour';
  perform public.issue_customer_link(t.a(), t.bo(), t.h('b1'), null, 'whatsapp', null);
  assert t.hint_of(format('select public.issue_customer_link(%L, %L, t.h(%L), null, %L, null)', t.a(), t.cy(), 'c1', 'staff')) like 'P0002:%', 'not a customer of this business';
  assert t.hint_of(format('select public.issue_customer_link(%L, %L, %L::bytea, null, %L, null)', t.a(), t.bo(), '\x0102', 'staff')) like '23514:%', 'a hash is 32 bytes';
  assert t.hint_of(format('select public.issue_customer_link(%L, %L, null, t.h(%L), %L, null)', t.a(), t.bo(), 'B2', 'staff')) like '22023:%', 'a link needs its secret';
  assert t.hint_of(format('select public.issue_customer_link(%L, %L, t.h(%L), null, %L, null)', t.a(), t.bo(), 'b3', 'sms')) like '23514:%', 'a known way only';
end $$;
rollback;

\echo '== S4 time: a link lasts 7 days, its code 24 hours, a session 90 days from its last use; a revoked or suspended thing is dead; off ends everything for good'
begin;
update public.business_settings set customer_app_enabled = true where business_id = t.a();
do $$
begin
  perform t.as_service();
  perform public.issue_customer_link(t.a(), t.ada(), t.h('e1'), t.h('E1'), 'staff', null);
  update public.customer_links set expires_at = now() - interval '1 second', code_expires_at = now() - interval '1 second' where token_hash = t.h('e1');
  assert public.redeem_customer_link(t.a(), t.h('e1'), null, t.h('se1'), null) = '{"ok": false, "reason": "invalid"}'::jsonb, 'a link past its 7 days';

  perform public.issue_customer_link(t.a(), t.ada(), t.h('e1b'), t.h('E1B'), 'staff', null);
  update public.customer_links set code_expires_at = now() - interval '1 second' where token_hash = t.h('e1b');
  assert public.redeem_customer_link(t.a(), null, t.h('E1B'), t.h('se1b'), t.h('ip-e')) = '{"ok": false, "reason": "invalid"}'::jsonb, 'its code past a day';
  assert (public.redeem_customer_link(t.a(), t.h('e1b'), null, t.h('se1b'), null) ->> 'ok')::boolean, 'but the link still works';

  perform public.issue_customer_link(t.a(), t.ada(), t.h('e2'), null, 'staff', null);
  perform public.redeem_customer_link(t.a(), t.h('e2'), null, t.h('se2'), null);
  update public.customer_sessions set last_seen_at = now() - interval '2 days', expires_at = now() + interval '10 days' where token_hash = t.h('se2');
  assert public.customer_session_get(t.a(), t.h('se2')) is not null;
  assert (select expires_at > now() + interval '89 days' from public.customer_sessions where token_hash = t.h('se2')), 'used again: 90 days from now';
  update public.customer_sessions set expires_at = now() - interval '1 second' where token_hash = t.h('se2');
  assert public.customer_session_get(t.a(), t.h('se2')) is null, 'a session past its time';

  perform public.issue_customer_link(t.a(), t.bo(), t.h('e3'), null, 'staff', null);
  perform public.redeem_customer_link(t.a(), t.h('e3'), null, t.h('se3'), null);
  assert public.customer_session_get(t.a(), t.h('se3')) is not null;
  update public.businesses set status = 'suspended' where id = t.a();
  assert public.customer_session_get(t.a(), t.h('se3')) is null, 'a suspended business: nobody is in';
  update public.businesses set status = 'active' where id = t.a();
  assert public.customer_session_get(t.a(), t.h('se3')) is not null, 'and back when it is active again';

  -- Turned off: every phone and every unused link ends, and turning it on again brings none of them back.
  perform public.issue_customer_link(t.a(), t.ada(), t.h('e4'), t.h('E4'), 'staff', null);
  update public.business_settings set customer_app_enabled = false where business_id = t.a();
  assert public.customer_session_get(t.a(), t.h('se3')) is null, 'sign-in turned off: nobody is in';
  update public.business_settings set customer_app_enabled = true where business_id = t.a();
  assert public.customer_session_get(t.a(), t.h('se3')) is null, 'and on again: they must sign in again';
  assert public.redeem_customer_link(t.a(), t.h('e4'), null, t.h('se4'), null) = '{"ok": false, "reason": "invalid"}'::jsonb, 'the unused link too';
  assert not exists (select 1 from public.customer_sessions where business_id = t.a() and revoked_at is null);
  update public.business_settings set customer_app_enabled = true where business_id = t.a();
  perform public.issue_customer_link(t.a(), t.ada(), t.h('e5'), null, 'staff', null);
  update public.business_settings set timezone = 'UTC' where business_id = t.a();
  assert (public.redeem_customer_link(t.a(), t.h('e5'), null, t.h('se5'), null) ->> 'ok')::boolean, 'other changes to the settings end nothing';
end $$;
rollback;

\echo '== S5 a link is for its own business only'
begin;
update public.business_settings set customer_app_enabled = true where business_id in (t.a(), t.b());
do $$
begin
  perform t.as_service();
  perform public.issue_customer_link(t.a(), t.ada(), t.h('f1'), t.h('F1'), 'staff', null);
  assert public.redeem_customer_link(t.b(), t.h('f1'), null, t.h('sf1'), null) = '{"ok": false, "reason": "invalid"}'::jsonb, 'by link, at another business';
  assert public.redeem_customer_link(t.b(), null, t.h('F1'), t.h('sf1'), null) = '{"ok": false, "reason": "invalid"}'::jsonb, 'by code, at another business';
  assert (select consumed_at is null from public.customer_links where token_hash = t.h('f1')), 'still unused';
  assert (public.redeem_customer_link(t.a(), t.h('f1'), null, t.h('sf1'), null) ->> 'ok')::boolean;
end $$;
rollback;

\echo '== S6 guessing a typed code: ten wrong tries from one place in 15 minutes stop it, sixty for a business; a link is never counted, and still works'
begin;
update public.business_settings set customer_app_enabled = true where business_id = t.a();
do $$
declare i int;
begin
  perform t.as_service();
  perform public.issue_customer_link(t.a(), t.ada(), t.h('g1'), t.h('G1'), 'staff', null);
  for i in 1..10 loop
    assert public.redeem_customer_link(t.a(), null, t.h('wrong' || i), t.h('sg'), t.h('ip-bad')) = '{"ok": false, "reason": "invalid"}'::jsonb, 'try ' || i;
  end loop;
  assert public.redeem_customer_link(t.a(), null, t.h('G1'), t.h('sg'), t.h('ip-bad')) = '{"ok": false, "reason": "too_many"}'::jsonb, 'the right code from that place is refused too';
  assert not exists (select 1 from public.customer_sessions where token_hash = t.h('sg'));
  assert (public.redeem_customer_link(t.a(), null, t.h('G1'), t.h('sg'), t.h('ip-good')) ->> 'ok')::boolean, 'another place is fine';

  -- The link's secret is never limited: nobody can guess it, and a business is not locked out by wrong ones.
  perform public.issue_customer_link(t.a(), t.bo(), t.h('g2'), null, 'whatsapp', null);
  for i in 1..30 loop
    assert public.redeem_customer_link(t.a(), t.h('nope' || i), null, t.h('sg2'), t.h('ip-bad')) = '{"ok": false, "reason": "invalid"}'::jsonb, 'a wrong link ' || i;
  end loop;
  assert (select count(*) from private.customer_sign_in_failures where ip_hash = t.h('ip-bad')) = 10, 'wrong links are not counted';
  assert (public.redeem_customer_link(t.a(), t.h('g2'), null, t.h('sg2'), t.h('ip-bad')) ->> 'ok')::boolean, 'the right link works even from a place that is blocked for codes';

  -- Those tries older than 15 minutes no longer count.
  update private.customer_sign_in_failures set at = now() - interval '16 minutes' where ip_hash = t.h('ip-bad');
  perform public.issue_customer_link(t.a(), t.ada(), t.h('g3'), t.h('G3'), 'staff', null);
  assert (public.redeem_customer_link(t.a(), null, t.h('G3'), t.h('sg3'), t.h('ip-bad')) ->> 'ok')::boolean, 'after the quarter of an hour';

  -- Many places, one business.
  delete from private.customer_sign_in_failures;
  insert into private.customer_sign_in_failures (business_id, ip_hash) select t.a(), t.h('ip' || n) from generate_series(1, 60) n;
  perform public.issue_customer_link(t.a(), t.bo(), t.h('g4'), t.h('G4'), 'staff', null);
  assert public.redeem_customer_link(t.a(), null, t.h('G4'), t.h('sg4'), t.h('new-ip')) = '{"ok": false, "reason": "too_many"}'::jsonb, 'sixty wrong tries at one business';
  assert (public.redeem_customer_link(t.a(), t.h('g4'), null, t.h('sg4'), t.h('new-ip')) ->> 'ok')::boolean, 'but its links still work';

  -- A missing address counts as one place.
  delete from private.customer_sign_in_failures;
  for i in 1..10 loop perform public.redeem_customer_link(t.a(), null, t.h('w' || i), t.h('sx'), null); end loop;
  assert public.redeem_customer_link(t.a(), null, t.h('G3'), t.h('sg3'), null) = '{"ok": false, "reason": "too_many"}'::jsonb;
end $$;
rollback;

\echo '== S7 ending access: the team of that business (or the server), for unused links and every phone'
begin;
update public.business_settings set customer_app_enabled = true where business_id = t.a();
do $$
begin
  perform t.as_service();
  perform public.issue_customer_link(t.a(), t.ada(), t.h('h1'), null, 'staff', null);
  perform public.redeem_customer_link(t.a(), t.h('h1'), null, t.h('sh1'), null);
  perform public.issue_customer_link(t.a(), t.ada(), t.h('h2'), null, 'staff', null);
  perform public.redeem_customer_link(t.a(), t.h('h2'), null, t.h('sh2'), null);
  perform public.issue_customer_link(t.a(), t.ada(), t.h('h3'), null, 'staff', null);
  perform public.issue_customer_link(t.a(), t.bo(), t.h('h4'), null, 'staff', null);
end $$;
set local role authenticated;
do $$
begin
  perform t.as_user('0f', t.b());
  assert t.hint_of(format('select public.revoke_customer_access(%L)', t.ada())) like '42501:%', 'not another business''s team';
  perform t.as_user('0c', t.ll());
  assert t.hint_of(format('select public.revoke_customer_access(%L)', t.ada())) like '42501:%', 'the same person, in another of their businesses, named by the request';
  perform t.as_user('0b', t.a());
  assert public.revoke_customer_access(t.ada()) = 2, 'two phones signed out (staff may)';
  assert t.hint_of(format('select public.revoke_customer_access(%L)', gen_random_uuid())) like 'P0002:%';
end $$;
reset role;
do $$
begin
  perform t.as_service();
  assert public.customer_session_get(t.a(), t.h('sh1')) is null and public.customer_session_get(t.a(), t.h('sh2')) is null;
  assert public.redeem_customer_link(t.a(), t.h('h3'), null, t.h('sh3'), null) = '{"ok": false, "reason": "invalid"}'::jsonb, 'the unused link too';
  assert (public.redeem_customer_link(t.a(), t.h('h4'), null, t.h('sh4'), null) ->> 'ok')::boolean, 'another customer''s is untouched';
  assert public.revoke_customer_access(t.bo()) = 1, 'the server may too';
end $$;
rollback;

\echo '== S8 the team sees status and nothing secret; another business''s team sees nothing'
begin;
update public.business_settings set customer_app_enabled = true where business_id = t.a();
do $$
begin
  perform t.as_service();
  perform public.issue_customer_link(t.a(), t.ada(), t.h('i1'), t.h('I1'), 'staff', null);
  perform public.redeem_customer_link(t.a(), t.h('i1'), null, t.h('si1'), null);
  perform public.issue_customer_link(t.a(), t.bo(), t.h('i2'), null, 'whatsapp', null);
end $$;
set local role authenticated;
do $$
begin
  perform t.as_user('0b', t.a());
  assert (select count(*) from public.customer_sessions) = 1 and (select count(*) from public.customer_links) = 2;
  assert (select count(*) from public.customer_links where consumed_at is null and revoked_at is null) = 1;
  assert t.hint_of('select token_hash from public.customer_sessions') like '42501:%', 'no hash';
  assert t.hint_of('select code_hash from public.customer_links') like '42501:%', 'no code';
  assert t.hint_of('select * from public.customer_links') like '42501:%', 'no star either';
  assert t.hint_of('select * from private.customer_sign_in_failures') like '42501:%';
  perform t.as_user('0f', t.b());
  assert (select count(*) from public.customer_sessions) = 0 and (select count(*) from public.customer_links) = 0;
end $$;
rollback;

\echo '== S9 a customer who is deleted takes their links and phones with them; a business is public by its flag'
begin;
update public.business_settings set customer_app_enabled = true where business_id = t.a();
do $$
begin
  perform t.as_service();
  perform public.issue_customer_link(t.a(), t.ada(), t.h('j1'), t.h('J1'), 'staff', null);
  perform public.redeem_customer_link(t.a(), t.h('j1'), null, t.h('sj1'), null);
  perform public.issue_customer_link(t.a(), t.ada(), t.h('j2'), t.h('J2'), 'staff', null);
  assert public.public_app((select app_key from public.business_settings where business_id = t.a())) -> 'sign_in' = 'true'::jsonb;
  update public.business_settings set customer_app_enabled = false where business_id = t.a();
  assert public.public_app((select app_key from public.business_settings where business_id = t.a())) -> 'sign_in' = 'false'::jsonb;
  update public.business_settings set customer_app_enabled = true where business_id = t.a();
  delete from public.contacts where id = t.ada();
  assert not exists (select 1 from public.customer_links where contact_id = t.ada()) and not exists (select 1 from public.customer_sessions where contact_id = t.ada());
end $$;
rollback;

\echo '== S10 a code for the app on the home screen: made from a signed-in phone, 10 minutes, once; ten an hour'
begin;
update public.business_settings set customer_app_enabled = true where business_id = t.a();
do $$
declare r jsonb; v timestamptz; i int;
begin
  perform t.as_service();
  perform public.issue_customer_link(t.a(), t.ada(), t.h('k1'), null, 'whatsapp', null);
  perform public.redeem_customer_link(t.a(), t.h('k1'), null, t.h('sk1'), null);
  -- Someone who is not signed in cannot make one.
  assert t.hint_of(format('select public.issue_session_code(%L, t.h(%L), t.h(%L))', t.a(), 'nobody', 'K0')) = '42501:no_session';
  assert t.hint_of(format('select public.issue_session_code(%L, t.h(%L), t.h(%L))', t.b(), 'sk1', 'K0')) = '42501:no_session', 'not at another business';

  -- A WhatsApp link still unused is not touched by it (and the other way round).
  perform public.issue_customer_link(t.a(), t.ada(), t.h('k2'), null, 'whatsapp', null);
  v := public.issue_session_code(t.a(), t.h('sk1'), t.h('K1'));
  assert v between now() + interval '9 minutes' and now() + interval '10 minutes 1 second';
  assert (select revoked_at is null from public.customer_links where token_hash = t.h('k2')), 'a link sent earlier stays';
  perform public.issue_customer_link(t.a(), t.ada(), t.h('k3'), null, 'whatsapp', null);
  assert (select revoked_at is null from public.customer_links where code_hash = t.h('K1')), 'and a new link leaves the app code alone';

  -- The app on the home screen types it: a session of its own, for the same customer; once.
  r := public.redeem_customer_link(t.a(), null, t.h('K1'), t.h('sk-app'), t.h('ip-app'));
  assert (r ->> 'ok')::boolean and r ->> 'contact_id' = t.ada()::text, r::text;
  assert public.customer_session_get(t.a(), t.h('sk-app')) ->> 'first_name' = 'Ada';
  assert public.redeem_customer_link(t.a(), null, t.h('K1'), t.h('sk-app2'), t.h('ip-app')) = '{"ok": false, "reason": "invalid"}'::jsonb, 'once';
  assert (select created_via = 'app' and token_hash is null and created_by is null from public.customer_links where code_hash = t.h('K1'));

  -- A new one replaces the old one that was not used; ten an hour.
  perform public.issue_session_code(t.a(), t.h('sk1'), t.h('K2'));
  perform public.issue_session_code(t.a(), t.h('sk1'), t.h('K3'));
  assert (select revoked_at is not null from public.customer_links where code_hash = t.h('K2')), 'the older unused code stopped';
  for i in 4..10 loop perform public.issue_session_code(t.a(), t.h('sk1'), t.h('K' || i)); end loop;
  assert t.hint_of(format('select public.issue_session_code(%L, t.h(%L), t.h(%L))', t.a(), 'sk1', 'K11')) = '23514:slow_down';

  -- Past its 10 minutes: dead.
  update public.customer_links set code_expires_at = now() - interval '1 second', revoked_at = null where code_hash = t.h('K10');
  assert public.redeem_customer_link(t.a(), null, t.h('K10'), t.h('sk-late'), t.h('ip-late')) = '{"ok": false, "reason": "invalid"}'::jsonb, 'past 10 minutes';

  -- Signed out: no more codes from that phone.
  perform public.customer_sign_out(t.a(), t.h('sk1'));
  assert t.hint_of(format('select public.issue_session_code(%L, t.h(%L), t.h(%L))', t.a(), 'sk1', 'K12')) = '42501:no_session';
end $$;
rollback;

\echo '== S11 a number that is replaced ends the access of the one who held the old one; learning a number does not'
begin;
update public.business_settings set customer_app_enabled = true where business_id = t.a();
do $$
declare v_old text;
begin
  perform t.as_service();
  select phone_e164 into v_old from public.contacts where id = t.ada();
  perform public.issue_customer_link(t.a(), t.ada(), t.h('m1'), null, 'staff', null);
  perform public.redeem_customer_link(t.a(), t.h('m1'), null, t.h('sm1'), null);
  perform public.issue_customer_link(t.a(), t.ada(), t.h('m2'), null, 'staff', null);

  update public.contacts set marketing_opt_in = marketing_opt_in, notes = 'a note' where id = t.ada();
  update public.contacts set phone_e164 = v_old where id = t.ada();
  assert public.customer_session_get(t.a(), t.h('sm1')) is not null, 'other changes, or the same number again, end nothing';

  update public.contacts set phone_e164 = '+237670009999' where id = t.ada();
  assert public.customer_session_get(t.a(), t.h('sm1')) is null, 'a new number: the phone is out';
  assert public.redeem_customer_link(t.a(), t.h('m2'), null, t.h('sm2'), null) = '{"ok": false, "reason": "invalid"}'::jsonb, 'and the unused link';

  -- A customer with no number yet learns one: nothing ends.
  update public.contacts set whatsapp_user_id = 'bsuid-bo', phone_e164 = null, wa_id = null where id = t.bo();
  perform public.issue_customer_link(t.a(), t.bo(), t.h('m3'), null, 'staff', null);
  perform public.redeem_customer_link(t.a(), t.h('m3'), null, t.h('sm3'), null);
  update public.contacts set phone_e164 = '+237670008888' where id = t.bo();
  assert public.customer_session_get(t.a(), t.h('sm3')) is not null, 'a number first learnt';
end $$;
rollback;

\echo '== S12 old rows are swept (also while a business has it off): wrong tries after a day, links after 90 days, sessions 30 days after they ended'
begin;
update public.business_settings set customer_app_enabled = true where business_id = t.a();
do $$
begin
  perform t.as_service();
  perform public.issue_customer_link(t.a(), t.ada(), t.h('n1'), null, 'staff', null);
  perform public.redeem_customer_link(t.a(), t.h('n1'), null, t.h('sn1'), null);
  perform public.issue_customer_link(t.a(), t.bo(), t.h('n2'), null, 'staff', null);
  perform public.redeem_customer_link(t.a(), t.h('n2'), null, t.h('sn2'), null);
  insert into private.customer_sign_in_failures (business_id, ip_hash, at) values (t.a(), t.h('old'), now() - interval '2 days'), (t.a(), t.h('recent'), now() - interval '2 hours');
  update public.customer_links set created_at = now() - interval '100 days' where token_hash = t.h('n1');
  update public.customer_sessions set revoked_at = now() - interval '31 days' where token_hash = t.h('sn1');
  update public.customer_sessions set expires_at = now() - interval '31 days' where token_hash = t.h('sn2');
  update public.business_settings set customer_app_enabled = false where business_id = t.a();
  perform public.redeem_customer_link(t.a(), t.h('x'), null, t.h('sx'), null);
  assert not exists (select 1 from private.customer_sign_in_failures where ip_hash = t.h('old')) and exists (select 1 from private.customer_sign_in_failures where ip_hash = t.h('recent'));
  assert not exists (select 1 from public.customer_links where token_hash = t.h('n1')), 'a link older than 90 days';
  assert exists (select 1 from public.customer_links where token_hash = t.h('n2'));
  assert not exists (select 1 from public.customer_sessions where token_hash in (t.h('sn1'), t.h('sn2'))), 'sessions 30 days after they ended';
end $$;
rollback;

\echo 'customer sign-in: all passed'
