-- The customer app: each business's own installable app on its customers' phones, at /c/<app key>.
--
-- The app key is how the app is addressed: fixed length, never changes (unlike the editable check-in address), so
-- that a link or an installed icon keeps working for good. It is public, like the check-in address; it is not a
-- secret and opens nothing private.

alter table public.business_settings
  add column app_key text not null default left(replace(gen_random_uuid()::text, '-', ''), 16);

alter table public.business_settings
  add constraint business_settings_app_key_key unique (app_key),
  add constraint business_settings_app_key_valid check (app_key ~ '^[0-9a-f]{16}$');

comment on column public.business_settings.app_key is
  'Address of the business''s customer app (/c/<app_key>). Set once, never changed; nobody can update it (no column privilege).';

-- Keeps it that way: not even a mistaken update changes it.
create or replace function private.keep_app_key()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.app_key is distinct from old.app_key then
    raise exception 'The app key of a business never changes' using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

create trigger keep_app_key before update of app_key on public.business_settings
  for each row execute function private.keep_app_key();

-- What the app's pages and its manifest show about a business (service role only). Null when there is no such
-- business or it is not active.
create or replace function public.public_app(p_key text)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  v_settings public.business_settings;
  v_name     text;
begin
  select s.* into v_settings
    from public.business_settings s
    join public.businesses b on b.id = s.business_id
   where s.app_key = lower(btrim(coalesce(p_key, '')))
     and b.status = 'active';
  if not found then
    return null;
  end if;
  select b.name into v_name from public.businesses b where b.id = v_settings.business_id;

  return jsonb_build_object(
    'business_id',       v_settings.business_id,
    'business_name',     coalesce(nullif(btrim(v_settings.business_name), ''), v_name),
    'customer_language', v_settings.customer_language,
    'booking_slug',      case when v_settings.web_booking_enabled then v_settings.checkin_slug end,
    'whatsapp_number',   case when v_settings.whatsapp_phone_number_id is not null then v_settings.whatsapp_display_phone_number end
  );
end;
$$;

comment on function public.public_app(text) is
  'The business behind a customer app address, for its pages and manifest. Service role only.';

revoke all on function public.public_app(text) from public, anon, authenticated;
revoke all on function private.keep_app_key() from public, anon, authenticated;
grant execute on function public.public_app(text) to service_role;
