-- =============================================================================
-- Optional per-business LinkedIn Client ID & Client Secret
-- Allows a business to connect LinkedIn using its own LinkedIn Developer app
-- credentials, falling back to platform_settings when not provided.
-- =============================================================================

alter table public.business_settings
  add column linkedin_client_id              text,
  add column linkedin_client_secret_vault_id  uuid,
  add constraint business_settings_linkedin_client_id_valid check (
    linkedin_client_id is null
    or (linkedin_client_id = btrim(linkedin_client_id) and char_length(linkedin_client_id) between 4 and 128)
  );

create or replace function public.save_business_linkedin_app(
  p_business_id    uuid,
  p_client_id      text,
  p_client_secret  text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_old_secret  uuid;
  v_new_secret  uuid;
begin
  if not private.is_service_role() then
    raise exception 'LinkedIn app credentials are saved by the server'
      using errcode = 'insufficient_privilege';
  end if;

  select s.linkedin_client_secret_vault_id
    into v_old_secret
    from public.business_settings s
   where s.business_id = p_business_id
     for update;
  if not found then
    raise exception 'business % does not exist', p_business_id using errcode = 'foreign_key_violation';
  end if;

  if p_client_secret is not null and btrim(p_client_secret) <> '' then
    v_new_secret := private.put_secret(
      'business:' || p_business_id || ':linkedin_client_secret',
      btrim(p_client_secret),
      'Business-level LinkedIn Client Secret'
    );
  end if;

  update public.business_settings s
     set linkedin_client_id              = nullif(btrim(p_client_id), ''),
         linkedin_client_secret_vault_id = coalesce(v_new_secret, s.linkedin_client_secret_vault_id)
   where s.business_id = p_business_id;

  if v_old_secret is not null and v_new_secret is not null and v_old_secret <> v_new_secret then
    perform private.forget_secret(v_old_secret);
  end if;
end;
$$;

create or replace function public.get_business_linkedin_app(p_business_id uuid)
returns table (
  linkedin_client_id      text,
  linkedin_client_secret  text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not private.is_service_role() then
    raise exception 'LinkedIn app credentials can only be read with the service role'
      using errcode = 'insufficient_privilege';
  end if;

  return query
    select s.linkedin_client_id,
           (select d.decrypted_secret from vault.decrypted_secrets d where d.id = s.linkedin_client_secret_vault_id)
      from public.business_settings s
     where s.business_id = p_business_id;
end;
$$;

-- Update worker credential reader to prefer per-business LinkedIn Client ID / Secret when set.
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
           coalesce(nullif(s.tiktok_client_key, ''), p.tiktok_client_key),
           coalesce(
             (select d.decrypted_secret from vault.decrypted_secrets d where d.id = s.tiktok_client_secret_vault_id),
             (select d.decrypted_secret from vault.decrypted_secrets d where d.id = p.tiktok_client_secret_vault_id)
           ),
           s.tiktok_open_id,
           s.tiktok_username,
           s.tiktok_privacy_level,
           (select d.decrypted_secret from vault.decrypted_secrets d where d.id = s.tiktok_token_vault_id),
           (select d.decrypted_secret from vault.decrypted_secrets d where d.id = s.tiktok_refresh_token_vault_id),
           s.tiktok_access_ends_at,
           coalesce(nullif(s.linkedin_client_id, ''), p.linkedin_client_id),
           coalesce(
             (select d.decrypted_secret from vault.decrypted_secrets d where d.id = s.linkedin_client_secret_vault_id),
             (select d.decrypted_secret from vault.decrypted_secrets d where d.id = p.linkedin_client_secret_vault_id)
           ),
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
  public.save_business_linkedin_app(uuid, text, text),
  public.get_business_linkedin_app(uuid),
  public.get_business_channel_credentials(uuid)
from public, anon, authenticated, service_role;

grant execute on function
  public.save_business_linkedin_app(uuid, text, text),
  public.get_business_linkedin_app(uuid),
  public.get_business_channel_credentials(uuid)
to service_role;

