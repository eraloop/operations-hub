\set ON_ERROR_STOP on
-- A business's look (migration 20261213100000). Run after 14_release.sql (t.as_user, t.as_service, t.hint_of;
-- business A: owner 0c, staff 0b; B: owner 0f; platform admin 0e).
set timezone = 'UTC';

\echo '== L0 privileges: read, and change through save_branding only'
do $$
begin
  assert has_function_privilege('authenticated', 'public.save_branding(uuid, text, text, text, boolean)', 'execute')
     and has_function_privilege('service_role', 'public.save_branding(uuid, text, text, text, boolean)', 'execute')
     and not has_function_privilege('anon', 'public.save_branding(uuid, text, text, text, boolean)', 'execute');
  assert has_table_privilege('authenticated', 'public.business_branding', 'select')
     and not has_table_privilege('authenticated', 'public.business_branding', 'insert')
     and not has_table_privilege('authenticated', 'public.business_branding', 'update')
     and not has_table_privilege('authenticated', 'public.business_branding', 'delete')
     and not has_table_privilege('anon', 'public.business_branding', 'select');
end $$;

\echo '== L1 the owner sets the colours (lower case, trimmed); a staff member, another business''s owner and nobody else cannot'
begin;
set local role authenticated;
do $$
begin
  perform t.as_user('0c', t.a());
  assert public.save_branding(t.a(), ' #1A5F7A ', '#F2B705', null, false) is null;
  assert (select primary_color = '#1a5f7a' and accent_color = '#f2b705' and assets_version is null
            from public.business_branding where business_id = t.a());

  perform t.as_user('0b', t.a());
  assert t.hint_of(format('select public.save_branding(%L, %L, null, null, false)', t.a(), '#000000')) like '42501:%', 'staff cannot';
  perform t.as_user('0f', t.b());
  assert t.hint_of(format('select public.save_branding(%L, %L, null, null, false)', t.a(), '#000000')) like '42501:%', 'another owner cannot';
  perform t.as_user('0c', t.a());
  assert (select primary_color from public.business_branding where business_id = t.a()) = '#1a5f7a', 'nothing changed';
end $$;
set local role anon;
do $$
begin
  assert t.hint_of(format('select public.save_branding(%L, %L, null, null, false)', t.a(), '#000000')) like '42501:%', 'anon cannot';
end $$;
rollback;

\echo '== L2 a colour or a folder that is not valid is refused'
begin;
do $$
begin
  perform t.as_service();
  assert t.hint_of(format('select public.save_branding(%L, %L, null, null, false)', t.a(), 'red')) like '23514:%';
  assert t.hint_of(format('select public.save_branding(%L, %L, null, null, false)', t.a(), '#12345')) like '23514:%';
  assert t.hint_of(format('select public.save_branding(%L, null, %L, null, false)', t.a(), '#12345g')) like '23514:%';
  assert t.hint_of(format('select public.save_branding(%L, null, null, %L, true)', t.a(), '../x')) like '23514:%';
  assert t.hint_of(format('select public.save_branding(%L, null, null, %L, true)', t.a(), 'short')) like '23514:%';
  assert t.hint_of(format('select public.save_branding(%L, %L, null, null, false)', gen_random_uuid(), '#000000')) like 'P0002:%', 'no such business';
  assert not exists (select 1 from public.business_branding where business_id = t.a());
end $$;
rollback;

\echo '== L3 files: a new folder returns the one it replaces; keeping leaves it; taking the logo away; nothing left, no row'
begin;
do $$
declare r text;
begin
  perform t.as_service();
  -- A folder is taken into use only when its files are there.
  assert t.hint_of(format('select public.save_branding(%L, null, null, %L, true)', t.a(), 'abc12345')) like '23514:%', 'no files yet';
  insert into storage.objects (bucket_id, name) values ('branding', t.a() || '/abc12345/logo.png'), ('branding', t.a() || '/def67890/logo.png');
  assert public.save_branding(t.a(), '#1a5f7a', null, 'abc12345', true) is null;
  assert public.save_branding(t.a(), '#0b3d91', null, null, false) is null, 'colour only: the files stay and nothing is replaced';
  assert (select assets_version from public.business_branding where business_id = t.a()) = 'abc12345';
  assert public.save_branding(t.a(), '#0b3d91', null, 'def67890', true) = 'abc12345';
  assert public.save_branding(t.a(), '#0b3d91', null, 'def67890', true) is null, 'the same folder again replaces nothing';
  assert public.save_branding(t.a(), '#0b3d91', null, null, true) = 'def67890', 'logo taken away';
  assert (select assets_version is null and primary_color = '#0b3d91' from public.business_branding where business_id = t.a());
  assert public.save_branding(t.a(), null, '  ', null, true) is null;
  assert not exists (select 1 from public.business_branding where business_id = t.a()), 'nothing set: no row';
end $$;
rollback;

\echo '== L4 who sees what: the team its own look, the platform''s admins every look, nobody else'
begin;
do $$
begin
  perform t.as_service();
  perform public.save_branding(t.a(), '#1a5f7a', null, null, false);
  perform public.save_branding(t.b(), '#7a1a3c', null, null, false);
end $$;
set local role authenticated;
do $$
begin
  perform t.as_user('0b', t.a());
  assert (select array_agg(business_id) from public.business_branding) = array[t.a()], 'staff see their own business only';
  perform t.as_user('0f', t.b());
  assert (select array_agg(business_id) from public.business_branding) = array[t.b()];
  perform t.as_user('0e');
  assert (select count(*) from public.business_branding) = 2, 'platform admins see all';
  perform t.as_user('0e');
  assert public.save_branding(t.b(), '#222222', null, null, false) is null, 'and change any';
end $$;
set local role anon;
do $$
begin
  assert t.hint_of('select count(*) from public.business_branding') like '42501:%', 'anon reads nothing';
end $$;
rollback;

\echo '== L5 the files: only the owner of that business and platform admins write into its folder'
begin;
set local role authenticated;
do $$
begin
  perform t.as_user('0c', t.a());
  insert into storage.objects (bucket_id, name) values ('branding', t.a() || '/abc12345/logo.png');
  assert t.hint_of(format('insert into storage.objects (bucket_id, name) values (%L, %L)', 'branding', t.b() || '/abc12345/logo.png')) like '42501:%', 'not another business''s folder';
  assert t.hint_of(format('insert into storage.objects (bucket_id, name) values (%L, %L)', 'branding', 'abc12345/logo.png')) like '42501:%', 'not outside a business folder';

  perform t.as_user('0b', t.a());
  assert t.hint_of(format('insert into storage.objects (bucket_id, name) values (%L, %L)', 'branding', t.a() || '/abc12345/icon-192.png')) like '42501:%', 'staff cannot';
  assert not exists (select 1 from storage.objects where bucket_id = 'branding'), 'staff do not even see them';
  delete from storage.objects where bucket_id = 'branding';
  perform t.as_user('0c', t.a());
  assert exists (select 1 from storage.objects where bucket_id = 'branding' and name like t.a() || '/%'), 'and cannot delete them';

  perform t.as_user('0e');
  insert into storage.objects (bucket_id, name) values ('branding', t.b() || '/abc12345/logo.png');
  perform t.as_user('0c', t.a());
  delete from storage.objects where bucket_id = 'branding' and name like t.a() || '/%';
  assert not exists (select 1 from storage.objects where bucket_id = 'branding' and name like t.a() || '/%'), 'the owner removes the files of their folder';
end $$;
rollback;

\echo '== L6 the bucket is public, one small PNG at a time; deleting a client deletes these files too; the look goes with the business'
begin;
do $$
declare v_found int;
begin
  assert (select public and file_size_limit = 1048576 and allowed_mime_types = array['image/png'] from storage.buckets where id = 'branding');
  perform t.as_service();
  insert into storage.objects (bucket_id, name) values ('branding', t.b() || '/abc12345/logo.png'), ('social-media', t.b() || '/x.png'), ('whatsapp-media', t.b() || '/y.jpg');
  perform public.save_branding(t.b(), '#7a1a3c', null, 'abc12345', true);
  assert (select count(*) from public.business_files(t.b())) = 3 and exists (select 1 from public.business_files(t.b()) where bucket_id = 'branding') and exists (select 1 from public.business_files(t.b()) where bucket_id = 'whatsapp-media');
  delete from public.businesses where id = t.b();
  assert not exists (select 1 from public.business_branding where business_id = t.b());
end $$;
rollback;

\echo '== L7 more doors: no business, one the request does not name, a folder without files, suspended, being deleted, dot steps, other people''s files'
begin;
set local role authenticated;
do $$
begin
  perform t.as_user('0c', t.a());
  assert t.hint_of('select public.save_branding(null, ''#000000'', null, null, false)') like '42501:%', 'no business';
  assert t.hint_of(format('select public.save_branding(%L, null, null, %L, true)', t.a(), 'nofiles99')) like '23514:%', 'a folder with no files';
  assert t.hint_of(format('insert into storage.objects (bucket_id, name) values (%L, %L)', 'branding', t.a() || '/abc12345/../x.png')) like '42501:%', 'no dot steps';
  assert t.hint_of(format('insert into storage.objects (bucket_id, name) values (%L, %L)', 'branding', t.a() || '/./x.png')) like '42501:%', 'no dot steps';
  insert into storage.objects (bucket_id, name) values ('branding', t.a() || '/abc12345/logo.png');
  -- This owner owns A and L; the request names L, so A is not theirs to change now.
  perform t.as_user('0c', t.ll());
  assert t.hint_of(format('select public.save_branding(%L, %L, null, null, false)', t.a(), '#000000')) like '42501:%', 'a business the request does not name';
  perform t.as_user('0f', t.b());
  update storage.objects set name = t.b() || '/abc12345/logo.png' where bucket_id = 'branding' and name like t.a() || '/%';
  delete from storage.objects where bucket_id = 'branding' and name like t.a() || '/%';
  perform t.as_user('0c', t.a());
  assert exists (select 1 from storage.objects where bucket_id = 'branding' and name = t.a() || '/abc12345/logo.png'), 'another owner can neither rename nor delete it';
end $$;
rollback;

begin;
update public.businesses set status = 'suspended' where id = t.a();
update public.businesses set status = 'deleting' where id = t.b();
set local role authenticated;
do $$
begin
  perform t.as_user('0c', t.a());
  assert t.hint_of(format('select public.save_branding(%L, %L, null, null, false)', t.a(), '#000000')) like '42501:%', 'a suspended business''s owner';
  perform t.as_user('0e');
  assert public.save_branding(t.a(), '#000000', null, null, false) is null, 'a platform admin still can';
  assert t.hint_of(format('select public.save_branding(%L, %L, null, null, false)', t.b(), '#000000')) like 'P0002:%', 'nobody, for a business that is being deleted';
end $$;
rollback;

\echo 'branding: all passed'
