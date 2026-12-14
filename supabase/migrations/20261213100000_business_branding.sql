-- Each business's own look: the colours and logo its customers see on its public pages (and, later, in its app).
--
-- The files (a logo, and square icons made from it) live in the public `branding` bucket under
-- <business id>/<version>/…, a new folder for each change so that nothing stale is shown. Only the owner of a
-- business and the platform's admins write; everyone can read the files, as the pages show them to everyone.

create table public.business_branding (
  business_id     uuid primary key references public.businesses (id) on delete cascade,
  -- #rrggbb, lower case. Empty: the platform's own colours.
  primary_color   text,
  accent_color    text,
  -- The folder of the current files; empty: no logo.
  assets_version  text,
  updated_at      timestamptz not null default now(),

  constraint business_branding_primary_valid check (primary_color is null or primary_color ~ '^#[0-9a-f]{6}$'),
  constraint business_branding_accent_valid check (accent_color is null or accent_color ~ '^#[0-9a-f]{6}$'),
  constraint business_branding_version_valid check (assets_version is null or assets_version ~ '^[a-z0-9]{8,32}$')
);

comment on table public.business_branding is
  'The colours and logo of a business, shown to its customers. Written through save_branding only; public data.';
comment on column public.business_branding.primary_color is
  'The main colour (buttons, links), #rrggbb. The pages adjust its shade so that text stays readable.';
comment on column public.business_branding.accent_color is
  'The highlight colour, #rrggbb.';
comment on column public.business_branding.assets_version is
  'Folder of the current logo and icons in the branding bucket: <business id>/<version>/logo.png, icon-192.png, icon-512.png.';

create trigger set_updated_at before update on public.business_branding for each row execute function private.set_updated_at();

alter table public.business_branding enable row level security;
create policy "Members and the platform's admins see the look"
  on public.business_branding for select to authenticated
  using (business_id = any ((select private.business_ids())::uuid[]) or (select private.is_platform_admin()));

revoke all on table public.business_branding from public, anon, authenticated;
grant select on table public.business_branding to authenticated;
grant all on table public.business_branding to service_role;

-- Changes the look of a business: its owner, or a platform admin. Returns the folder of the files it replaces
-- (null when there were none), so that the caller can delete them. With nothing left set, the row goes.
create or replace function public.save_branding(
  p_business_id     uuid,
  p_primary_color   text,
  p_accent_color    text,
  p_assets_version  text,
  -- false: keep the files as they are (p_assets_version is ignored); true: use this folder, or none when null.
  p_change_assets   boolean
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_primary  text := nullif(lower(btrim(coalesce(p_primary_color, ''))), '');
  v_accent   text := nullif(lower(btrim(coalesce(p_accent_color, ''))), '');
  v_old      public.business_branding;
  v_version  text;
begin
  -- Explicit about "not known" (a null id compares as null, which would let it through).
  if p_business_id is null
     or not coalesce(p_business_id = any (private.owned_business_ids()) or private.is_platform_admin() or private.is_service_role(), false) then
    raise exception 'Only the owner can change how the business looks' using errcode = 'insufficient_privilege';
  end if;
  if not exists (select 1 from public.businesses b where b.id = p_business_id and b.status <> 'deleting') then
    raise exception 'This business does not exist' using errcode = 'no_data_found';
  end if;

  select * into v_old from public.business_branding where business_id = p_business_id for update;
  v_version := case when p_change_assets then nullif(btrim(coalesce(p_assets_version, '')), '') else v_old.assets_version end;
  -- A folder is only taken into use when its files are there: the pages would show a broken picture otherwise.
  if p_change_assets and v_version is not null and v_version is distinct from v_old.assets_version and not exists (
    select 1 from storage.objects o
     where o.bucket_id = 'branding' and o.name = p_business_id::text || '/' || v_version || '/logo.png'
  ) then
    raise exception 'The logo files are not there' using errcode = 'check_violation';
  end if;

  if v_primary is null and v_accent is null and v_version is null then
    delete from public.business_branding where business_id = p_business_id;
  else
    insert into public.business_branding (business_id, primary_color, accent_color, assets_version)
    values (p_business_id, v_primary, v_accent, v_version)
    on conflict (business_id) do update
      set primary_color = excluded.primary_color, accent_color = excluded.accent_color, assets_version = excluded.assets_version;
  end if;
  return case when v_old.assets_version is distinct from v_version then v_old.assets_version end;
end;
$$;

comment on function public.save_branding(uuid, text, text, text, boolean) is
  'Sets the colours and logo of a business. Its owner, a platform admin or the service role. Returns the replaced files'' folder.';

revoke all on function public.save_branding(uuid, text, text, text, boolean) from public, anon, authenticated;
grant execute on function public.save_branding(uuid, text, text, text, boolean) to authenticated, service_role;

-- The files. Public: the pages, and later the installed app, show them to everyone.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('branding', 'branding', true, 1048576, array['image/png'])
on conflict (id) do nothing;

create policy "Owners and the platform's admins manage a business's look files"
  on storage.objects for all to authenticated
  using (
    bucket_id = 'branding'
    and ((storage.foldername(name))[1] = any ((select private.owned_business_ids())::text[]) or (select private.is_platform_admin()))
  )
  with check (
    bucket_id = 'branding'
    and ((storage.foldername(name))[1] = any ((select private.owned_business_ids())::text[]) or (select private.is_platform_admin()))
    -- Names are plain: no "." or ".." steps that a backup or a path join could read as somewhere else.
    and name !~ '(^|/)\.{1,2}(/|$)'
  );

-- Deleting a client deletes its files, these too.
create or replace function public.business_files(p_business_id uuid, p_limit integer default 500)
returns table (bucket_id text, name text)
language sql
stable
security definer
set search_path = ''
as $$
  select o.bucket_id::text, o.name::text
    from storage.objects o
   where o.bucket_id in ('social-media', 'whatsapp-media', 'branding')
     and o.name like p_business_id::text || '/%'
   limit p_limit;
$$;
