\set ON_ERROR_STOP on
-- The kind of business (migration 20261214210000). Run after 28_daily_summary.sql (t.as_user, t.as_service, t.hint_of, t.team; business A: owner 0c,
-- staff 0b; B: owner 0f). Every block runs in a transaction that is rolled back.
set timezone = 'UTC';

\echo '== K0 the owner chooses; nothing else about it is anyone''s'
begin;
do $$
begin
  perform t.as_service();
  assert has_column_privilege('authenticated', 'public.business_settings', 'business_kind', 'update') and not has_column_privilege('anon', 'public.business_settings', 'business_kind', 'update');
  assert (select business_kind is null from public.business_settings where business_id = t.a()), 'not chosen: everything is shown';
  assert t.team('0c', t.a(), format('update public.business_settings set business_kind = %L where business_id = %L', 'beauty', t.a())) = 'no error';
  assert (select business_kind = 'beauty' from public.business_settings where business_id = t.a());
  assert t.hint_of(format('update public.business_settings set business_kind = %L where business_id = %L', 'salon', t.a())) like '23514:%', 'beauty, shop or both';
  perform t.team('0b', t.a(), format('update public.business_settings set business_kind = %L where business_id = %L', 'shop', t.a()));
  assert (select business_kind = 'beauty' from public.business_settings where business_id = t.a()), 'staff do not choose';
  perform t.team('0f', t.b(), format('update public.business_settings set business_kind = %L where business_id = %L', 'shop', t.a()));
  assert (select business_kind = 'beauty' from public.business_settings where business_id = t.a()), 'nor another business''s owner';
  assert t.team('0c', t.a(), format('update public.business_settings set business_kind = null where business_id = %L', t.a())) = 'no error', 'the owner may take the choice back';
end $$;
rollback;

\echo '== K1 the menu asks about resellers on every page: an index for it'
do $$
begin
  assert exists (select 1 from pg_indexes where schemaname = 'public' and tablename = 'contacts' and indexname = 'contacts_resellers_idx'), 'the question is cheap';
end $$;

\echo 'business kind: all passed'
