\set ON_ERROR_STOP on
-- The customer app's address (migration 20261213110000). Run after 15_branding.sql (t.as_user, t.as_service, t.hint_of;
-- business A: owner 0c, staff 0b; B: owner 0f; platform admin 0e).
set timezone = 'UTC';

\echo '== P0 every business has a key of its own; it is public data of the team, changed by nobody'
do $$
begin
  assert (select count(*) = count(distinct app_key) and bool_and(app_key ~ '^[0-9a-f]{16}$') from public.business_settings), 'every business has its own 16-character key';
  assert not has_column_privilege('authenticated', 'public.business_settings', 'app_key', 'update')
     and not has_column_privilege('anon', 'public.business_settings', 'app_key', 'select');
  assert has_function_privilege('service_role', 'public.public_app(text)', 'execute')
     and not has_function_privilege('authenticated', 'public.public_app(text)', 'execute')
     and not has_function_privilege('anon', 'public.public_app(text)', 'execute');
end $$;

\echo '== P1 the key never changes, not even for the one who owns the table'
begin;
do $$
declare v_key text := (select app_key from public.business_settings where business_id = t.a());
begin
  assert t.hint_of(format('update public.business_settings set app_key = %L where business_id = %L', 'ffffffffffffffff', t.a())) like '23514:%';
  assert (select app_key from public.business_settings where business_id = t.a()) = v_key;
  update public.business_settings set timezone = 'UTC' where business_id = t.a();
  assert (select app_key from public.business_settings where business_id = t.a()) = v_key, 'other changes leave it alone';
end $$;
rollback;

\echo '== P2 a new business gets a key too'
begin;
do $$
declare v uuid := gen_random_uuid();
begin
  insert into public.businesses (id, name) values (v, 'Salon New');
  assert (select app_key ~ '^[0-9a-f]{16}$' from public.business_settings where business_id = v);
end $$;
rollback;

\echo '== P3 the app''s page finds an active business by its key (any case, spaces), and nothing else'
begin;
do $$
declare
  v_key text := (select app_key from public.business_settings where business_id = t.a());
  r jsonb;
begin
  perform t.as_service();
  update public.business_settings set business_name = 'Salon A Display', customer_language = 'fr', web_booking_enabled = false,
         whatsapp_phone_number_id = null where business_id = t.a();
  r := public.public_app(upper('  ' || v_key || ' '));
  assert r ->> 'business_id' = t.a()::text and r ->> 'business_name' = 'Salon A Display' and r ->> 'customer_language' = 'fr', r::text;
  assert r -> 'booking_slug' = 'null'::jsonb and r -> 'whatsapp_number' = 'null'::jsonb, 'nothing to book or chat on yet: nothing shown';

  update public.business_settings set web_booking_enabled = true, whatsapp_phone_number_id = '123', whatsapp_display_phone_number = '+237 6 70 00 00 01'
   where business_id = t.a();
  r := public.public_app(v_key);
  assert r ->> 'booking_slug' = (select checkin_slug from public.business_settings where business_id = t.a())
     and r ->> 'whatsapp_number' = '+237 6 70 00 00 01', r::text;

  update public.business_settings set business_name = null where business_id = t.a();
  assert public.public_app(v_key) ->> 'business_name' = (select name from public.businesses where id = t.a()), 'without a name of its own: the business''s name';

  assert public.public_app('') is null and public.public_app(null) is null and public.public_app('nope') is null;
  update public.businesses set status = 'suspended' where id = t.a();
  assert public.public_app(v_key) is null, 'a suspended business has no app';
end $$;
rollback;

\echo 'customer app: all passed'
