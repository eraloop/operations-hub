-- =============================================================================
-- Instagram API with Instagram Login (no Facebook Page required)
-- Keeps existing Facebook Login (Page + linked IG) intact and adds an optional
-- Instagram-only OAuth path talking directly to graph.instagram.com.
-- =============================================================================

alter table public.platform_settings
  add column instagram_app_id               text,
  add column instagram_app_secret_vault_id  uuid,
  add constraint platform_settings_instagram_app_id_valid check (
    instagram_app_id is null
    or (instagram_app_id = btrim(instagram_app_id) and char_length(instagram_app_id) between 4 and 64)
  );

grant update (instagram_app_id) on table public.platform_settings to authenticated;

create or replace function public.set_channel_app_secret(p_kind text, p_value text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_secret_id uuid;
begin
  if not (private.is_platform_admin() or private.is_service_role()) then
    raise exception 'Only a platform admin can change OAuth app credentials'
      using errcode = 'insufficient_privilege';
  end if;
  if p_kind is null or p_kind not in ('tiktok_client_secret', 'linkedin_client_secret', 'instagram_app_secret') then
    raise exception 'Unknown channel secret kind: %', coalesce(p_kind, 'null')
      using errcode = 'invalid_parameter_value';
  end if;

  v_secret_id := private.put_secret(
    'platform:' || p_kind,
    p_value,
    'OAuth app secret managed by public.set_channel_app_secret()'
  );

  update public.platform_settings p
     set tiktok_client_secret_vault_id   = case when p_kind = 'tiktok_client_secret'   then v_secret_id else p.tiktok_client_secret_vault_id end,
         linkedin_client_secret_vault_id = case when p_kind = 'linkedin_client_secret' then v_secret_id else p.linkedin_client_secret_vault_id end,
         instagram_app_secret_vault_id   = case when p_kind = 'instagram_app_secret'   then v_secret_id else p.instagram_app_secret_vault_id end
   where p.id = 1;
end;
$$;

drop function if exists public.get_channel_app_credentials();
create or replace function public.get_channel_app_credentials()
returns table (
  tiktok_client_key           text,
  tiktok_client_secret        text,
  tiktok_domain_verification  text,
  linkedin_client_id          text,
  linkedin_client_secret      text,
  instagram_app_id            text,
  instagram_app_secret        text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not private.is_service_role() then
    raise exception 'OAuth app credentials can only be read with the service role'
      using errcode = 'insufficient_privilege';
  end if;

  return query
    select p.tiktok_client_key,
           (select d.decrypted_secret from vault.decrypted_secrets d where d.id = p.tiktok_client_secret_vault_id),
           p.tiktok_domain_verification,
           p.linkedin_client_id,
           (select d.decrypted_secret from vault.decrypted_secrets d where d.id = p.linkedin_client_secret_vault_id),
           p.instagram_app_id,
           (select d.decrypted_secret from vault.decrypted_secrets d where d.id = p.instagram_app_secret_vault_id)
      from public.platform_settings p
     where p.id = 1;
end;
$$;


-- =============================================================================
-- Per-business Instagram Login credentials
-- =============================================================================

alter table public.business_settings
  add column instagram_token_vault_id  uuid,
  add column instagram_access_ends_at  timestamptz,
  add column instagram_username        text,
  add column instagram_notice          text,
  add constraint business_settings_instagram_username_valid check (
    instagram_username is null or char_length(instagram_username) <= 80
  ),
  add constraint business_settings_instagram_notice_valid check (
    instagram_notice is null or char_length(instagram_notice) <= 500
  );

alter table public.business_settings
  alter column instagram_username set statistics 0,
  alter column instagram_notice set statistics 0;

create or replace function public.save_instagram_connection(
  p_business_id     uuid,
  p_instagram_id    text,
  p_username        text        default null,
  p_access_token    text        default null,
  p_access_ends_at  timestamptz default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_old_token  uuid;
  v_new_token  uuid;
begin
  if not private.is_service_role() then
    raise exception 'Instagram connections are saved by the server'
      using errcode = 'insufficient_privilege';
  end if;

  select s.instagram_token_vault_id
    into v_old_token
    from public.business_settings s
   where s.business_id = p_business_id
     for update;
  if not found then
    raise exception 'business % does not exist', p_business_id using errcode = 'foreign_key_violation';
  end if;

  if p_access_token is not null and btrim(p_access_token) <> '' then
    v_new_token := private.put_secret(
      'business:' || p_business_id || ':instagram_token',
      p_access_token,
      'Instagram User access token'
    );
  end if;

  update public.business_settings s
     set instagram_business_account_id = nullif(btrim(p_instagram_id), ''),
         instagram_username            = coalesce(nullif(btrim(p_username), ''), s.instagram_username),
         instagram_token_vault_id      = coalesce(v_new_token, s.instagram_token_vault_id),
         instagram_access_ends_at      = coalesce(p_access_ends_at, s.instagram_access_ends_at),
         instagram_notice              = null
   where s.business_id = p_business_id;

  if v_old_token is not null and v_new_token is not null and v_old_token <> v_new_token then
    perform private.forget_secret(v_old_token);
  end if;
end;
$$;

create or replace function public.disconnect_instagram(p_business_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_settings  public.business_settings;
begin
  if not private.is_service_role() then
    raise exception 'Instagram is disconnected by the server'
      using errcode = 'insufficient_privilege';
  end if;

  select * into v_settings
    from public.business_settings s
   where s.business_id = p_business_id
     for update;
  if not found then
    return;
  end if;

  update public.business_settings s
     set instagram_token_vault_id      = null,
         instagram_access_ends_at      = null,
         instagram_username            = null,
         instagram_notice              = null,
         instagram_business_account_id = case
           when s.facebook_page_id is null and s.social_token_vault_id is null then null
           else s.instagram_business_account_id
         end
   where s.business_id = p_business_id;

  perform private.forget_secret(v_settings.instagram_token_vault_id);
end;
$$;

-- Preserve standalone Instagram Login connection if the business disconnects Facebook.
create or replace function public.disconnect_social(
  p_business_id  uuid,
  p_reason       text default null,
  p_happened_at  timestamptz default now()
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_settings  public.business_settings;
begin
  if not private.is_service_role() then
    raise exception 'Facebook and Instagram are disconnected by the server' using errcode = 'insufficient_privilege';
  end if;
  select * into v_settings from public.business_settings s where s.business_id = p_business_id for update;
  if not found or (v_settings.social_token_vault_id is null and v_settings.facebook_page_id is null and (v_settings.instagram_business_account_id is null or v_settings.instagram_token_vault_id is not null)) then
    return false;
  end if;
  if v_settings.social_connected_at > p_happened_at then
    return false;
  end if;

  update public.business_settings s
     set facebook_page_id              = null,
         instagram_business_account_id = case
           when v_settings.instagram_token_vault_id is not null then v_settings.instagram_business_account_id
           else null
         end,
         social_pages                  = '[]',
         social_connected_at           = null,
         social_connected_via          = null,
         social_access_ends_at         = null,
         social_portfolio_id           = null,
         social_notice                 = null,
         social_disconnected_at        = p_happened_at,
         social_disconnect_reason      = p_reason,
         social_token_vault_id         = null,
         token_status                  = 'unknown',
         token_expires_at              = null,
         token_scopes                  = '{}',
         health_checked_at             = null,
         health_check_result           = null
   where s.business_id = p_business_id;
  perform private.forget_secret(v_settings.social_token_vault_id);
  return true;
end;
$$;

drop function if exists public.get_business_credentials(uuid);
create or replace function public.get_business_credentials(p_business_id uuid)
returns table (
  meta_app_id                    text,
  meta_app_secret                text,
  whatsapp_token                 text,
  whatsapp_pin                   text,
  social_token                   text,
  instagram_token                text,
  whatsapp_business_account_id   text,
  whatsapp_phone_number_id       text,
  facebook_page_id               text,
  instagram_business_account_id  text,
  is_active                      boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not private.is_service_role() then
    raise exception 'Meta credentials can only be read with the service role'
      using errcode = 'insufficient_privilege';
  end if;

  return query
    select p.meta_app_id,
           (select d.decrypted_secret from vault.decrypted_secrets d where d.id = p.meta_app_secret_vault_id),
           (select d.decrypted_secret from vault.decrypted_secrets d where d.id = s.whatsapp_token_vault_id),
           (select d.decrypted_secret from vault.decrypted_secrets d where d.id = s.whatsapp_pin_vault_id),
           (select d.decrypted_secret from vault.decrypted_secrets d where d.id = s.social_token_vault_id),
           (select d.decrypted_secret from vault.decrypted_secrets d where d.id = s.instagram_token_vault_id),
           s.whatsapp_business_account_id,
           s.whatsapp_phone_number_id,
           s.facebook_page_id,
           s.instagram_business_account_id,
           b.status = 'active'
      from public.business_settings s
      join public.businesses b on b.id = s.business_id
      cross join public.platform_settings p
     where s.business_id = p_business_id
       and p.id = 1;
end;
$$;

drop function if exists public.get_business_channel_credentials(uuid);
create or replace function public.get_business_channel_credentials(p_business_id uuid)
returns table (
  business_name              text,
  site_url                   text,
  tiktok_client_key          text,
  tiktok_client_secret       text,
  tiktok_open_id             text,
  tiktok_username            text,
  tiktok_privacy_level       text,
  tiktok_token               text,
  tiktok_refresh_token       text,
  tiktok_access_ends_at      timestamptz,
  linkedin_client_id         text,
  linkedin_client_secret     text,
  linkedin_author_urn        text,
  linkedin_token             text,
  linkedin_refresh_token     text,
  linkedin_access_ends_at    timestamptz,
  website_provider           text,
  website_url                text,
  website_username           text,
  website_default_status     text,
  website_secret             text,
  instagram_app_id           text,
  instagram_app_secret       text,
  instagram_account_id       text,
  instagram_username         text,
  instagram_token            text,
  instagram_access_ends_at   timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not private.is_service_role() then
    raise exception 'Channel credentials can only be read with the service role'
      using errcode = 'insufficient_privilege';
  end if;

  return query
    select coalesce(s.business_name, b.name),
           (select d.decrypted_secret from vault.decrypted_secrets d where d.name = 'site_url' limit 1),
           p.tiktok_client_key,
           (select d.decrypted_secret from vault.decrypted_secrets d where d.id = p.tiktok_client_secret_vault_id),
           s.tiktok_open_id,
           s.tiktok_username,
           s.tiktok_privacy_level,
           (select d.decrypted_secret from vault.decrypted_secrets d where d.id = s.tiktok_token_vault_id),
           (select d.decrypted_secret from vault.decrypted_secrets d where d.id = s.tiktok_refresh_token_vault_id),
           s.tiktok_access_ends_at,
           p.linkedin_client_id,
           (select d.decrypted_secret from vault.decrypted_secrets d where d.id = p.linkedin_client_secret_vault_id),
           s.linkedin_author_urn,
           (select d.decrypted_secret from vault.decrypted_secrets d where d.id = s.linkedin_token_vault_id),
           (select d.decrypted_secret from vault.decrypted_secrets d where d.id = s.linkedin_refresh_token_vault_id),
           s.linkedin_access_ends_at,
           s.website_provider,
           s.website_url,
           s.website_username,
           s.website_default_status,
           (select d.decrypted_secret from vault.decrypted_secrets d where d.id = s.website_secret_vault_id),
           p.instagram_app_id,
           (select d.decrypted_secret from vault.decrypted_secrets d where d.id = p.instagram_app_secret_vault_id),
           s.instagram_business_account_id,
           s.instagram_username,
           (select d.decrypted_secret from vault.decrypted_secrets d where d.id = s.instagram_token_vault_id),
           s.instagram_access_ends_at
      from public.business_settings s
      join public.businesses b on b.id = s.business_id
      cross join public.platform_settings p
     where s.business_id = p_business_id
       and p.id = 1;
end;
$$;

revoke all on function
  public.get_channel_app_credentials(),
  public.save_instagram_connection(uuid, text, text, text, timestamptz),
  public.disconnect_instagram(uuid),
  public.disconnect_social(uuid, text, timestamptz),
  public.get_business_credentials(uuid),
  public.get_business_channel_credentials(uuid)
from public, anon, authenticated, service_role;

grant execute on function
  public.get_channel_app_credentials(),
  public.save_instagram_connection(uuid, text, text, text, timestamptz),
  public.disconnect_instagram(uuid),
  public.disconnect_social(uuid, text, timestamptz),
  public.get_business_credentials(uuid),
  public.get_business_channel_credentials(uuid)
to service_role;

