-- =============================================================================
-- TikTok, LinkedIn and client Website / Blog publishing
-- =============================================================================
--   1. platform_settings: TikTok & LinkedIn OAuth app IDs and Vault secrets.
--   2. business_settings: per-business TikTok, LinkedIn (profile or company
--      Page) and Website/Blog (WordPress, Ghost or signed Webhook) connections,
--      with all tokens and secrets stored encrypted in Supabase Vault.
--   3. social_posts: blog article fields (title, slug, excerpt, body) and
--      publish state / async polling cursors for TikTok, LinkedIn and Website,
--      extending social_posts_guard and claim_social_posts.
-- =============================================================================


-- =============================================================================
-- 1. Platform-level OAuth app credentials (TikTok & LinkedIn)
-- =============================================================================

alter table public.platform_settings
  add column tiktok_client_key             text,
  add column tiktok_domain_verification    text,
  add column tiktok_client_secret_vault_id uuid,
  add column linkedin_client_id            text,
  add column linkedin_client_secret_vault_id uuid,
  add constraint platform_settings_tiktok_key_valid check (
    tiktok_client_key is null or (tiktok_client_key = btrim(tiktok_client_key) and char_length(tiktok_client_key) between 4 and 128)
  ),
  add constraint platform_settings_tiktok_verify_valid check (
    tiktok_domain_verification is null or char_length(btrim(tiktok_domain_verification)) between 1 and 500
  ),
  add constraint platform_settings_linkedin_id_valid check (
    linkedin_client_id is null or (linkedin_client_id = btrim(linkedin_client_id) and char_length(linkedin_client_id) between 4 and 128)
  );

grant update (tiktok_client_key, tiktok_domain_verification, linkedin_client_id)
  on table public.platform_settings to authenticated;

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
  if p_kind is null or p_kind not in ('tiktok_client_secret', 'linkedin_client_secret') then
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
         linkedin_client_secret_vault_id = case when p_kind = 'linkedin_client_secret' then v_secret_id else p.linkedin_client_secret_vault_id end
   where p.id = 1;
end;
$$;

comment on function public.set_channel_app_secret(text, text) is
  'Stores the platform''s TikTok or LinkedIn client secret in Supabase Vault. Platform admin or service role.';

create or replace function public.get_channel_app_credentials()
returns table (
  tiktok_client_key           text,
  tiktok_client_secret        text,
  tiktok_domain_verification  text,
  linkedin_client_id          text,
  linkedin_client_secret      text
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
           (select d.decrypted_secret from vault.decrypted_secrets d where d.id = p.linkedin_client_secret_vault_id)
      from public.platform_settings p
     where p.id = 1;
end;
$$;


-- =============================================================================
-- 2. Per-business TikTok, LinkedIn & Website connections
-- =============================================================================

alter table public.business_settings
  -- TikTok
  add column tiktok_open_id                text,
  add column tiktok_username               text,
  add column tiktok_display_name           text,
  add column tiktok_privacy_level          text not null default 'PUBLIC_TO_EVERYONE',
  add column tiktok_connected_at           timestamptz,
  add column tiktok_access_ends_at         timestamptz,
  add column tiktok_refresh_ends_at        timestamptz,
  add column tiktok_token_vault_id         uuid,
  add column tiktok_refresh_token_vault_id uuid,
  add column tiktok_notice                 text,

  -- LinkedIn (personal profile or organization Page)
  add column linkedin_author_urn             text,
  add column linkedin_author_name            text,
  add column linkedin_targets                jsonb not null default '[]'::jsonb,
  add column linkedin_connected_at           timestamptz,
  add column linkedin_access_ends_at         timestamptz,
  add column linkedin_token_vault_id         uuid,
  add column linkedin_refresh_token_vault_id uuid,
  add column linkedin_notice                 text,

  -- Client-owned Website / Blog (WordPress, Ghost or signed Webhook)
  add column website_provider                text,
  add column website_name                    text,
  add column website_url                     text,
  add column website_username                text,
  add column website_default_status          text not null default 'publish',
  add column website_connected_at            timestamptz,
  add column website_secret_vault_id         uuid,
  add column website_notice                  text,

  add constraint business_settings_tiktok_privacy_valid check (
    tiktok_privacy_level in ('PUBLIC_TO_EVERYONE', 'MUTUAL_FOLLOW_FRIENDS', 'FOLLOWER_OF_CREATOR', 'SELF_ONLY')
  ),
  add constraint business_settings_linkedin_urn_valid check (
    linkedin_author_urn is null or linkedin_author_urn ~ '^urn:li:(person|organization):[A-Za-z0-9_-]+$'
  ),
  add constraint business_settings_linkedin_targets_array check (jsonb_typeof(linkedin_targets) = 'array'),
  add constraint business_settings_website_provider_valid check (
    website_provider is null or website_provider in ('wordpress', 'ghost', 'webhook')
  ),
  add constraint business_settings_website_url_valid check (
    website_url is null or (website_url ~ '^https?://[^[:space:]]+$' and char_length(website_url) <= 500)
  ),
  add constraint business_settings_website_status_valid check (
    website_default_status in ('publish', 'draft')
  );

grant update (tiktok_privacy_level, tiktok_notice, linkedin_notice, website_notice)
  on table public.business_settings to authenticated;

-- Ensure deleted businesses wipe all channel secrets from Vault too.
create or replace function private.delete_business_secrets()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.forget_secret(old.whatsapp_token_vault_id);
  perform private.forget_secret(old.whatsapp_pin_vault_id);
  perform private.forget_secret(old.social_token_vault_id);
  perform private.forget_secret(old.tiktok_token_vault_id);
  perform private.forget_secret(old.tiktok_refresh_token_vault_id);
  perform private.forget_secret(old.linkedin_token_vault_id);
  perform private.forget_secret(old.linkedin_refresh_token_vault_id);
  perform private.forget_secret(old.website_secret_vault_id);
  return null;
end;
$$;

create or replace function public.save_tiktok_connection(
  p_business_id       uuid,
  p_open_id           text,
  p_username          text,
  p_display_name      text,
  p_privacy_level     text,
  p_access_token      text,
  p_refresh_token     text default null,
  p_access_ends_at    timestamptz default null,
  p_refresh_ends_at   timestamptz default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_token_id   uuid;
  v_refresh_id uuid;
  v_prev       public.business_settings;
begin
  if not private.is_service_role() then
    raise exception 'TikTok connections are saved by the server' using errcode = 'insufficient_privilege';
  end if;
  select * into v_prev from public.business_settings s where s.business_id = p_business_id for update;
  if not found then
    raise exception 'Business not found' using errcode = 'no_data_found';
  end if;

  v_token_id := private.put_secret(
    format('business:%s:tiktok_token', p_business_id),
    p_access_token,
    'TikTok access token'
  );
  if p_refresh_token is not null and btrim(p_refresh_token) <> '' then
    v_refresh_id := private.put_secret(
      format('business:%s:tiktok_refresh_token', p_business_id),
      p_refresh_token,
      'TikTok refresh token'
    );
  else
    v_refresh_id := v_prev.tiktok_refresh_token_vault_id;
  end if;

  update public.business_settings s
     set tiktok_open_id                = coalesce(nullif(btrim(p_open_id), ''), s.tiktok_open_id),
         tiktok_username               = coalesce(nullif(btrim(p_username), ''), s.tiktok_username),
         tiktok_display_name           = coalesce(nullif(btrim(p_display_name), ''), s.tiktok_display_name),
         tiktok_privacy_level          = coalesce(nullif(btrim(p_privacy_level), ''), s.tiktok_privacy_level, 'PUBLIC_TO_EVERYONE'),
         tiktok_connected_at           = coalesce(s.tiktok_connected_at, now()),
         tiktok_access_ends_at         = p_access_ends_at,
         tiktok_refresh_ends_at        = coalesce(p_refresh_ends_at, s.tiktok_refresh_ends_at),
         tiktok_token_vault_id         = v_token_id,
         tiktok_refresh_token_vault_id = v_refresh_id,
         tiktok_notice                 = null
   where s.business_id = p_business_id;
end;
$$;

create or replace function public.disconnect_tiktok(p_business_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_prev public.business_settings;
begin
  if not private.is_service_role() then
    raise exception 'TikTok is disconnected by the server' using errcode = 'insufficient_privilege';
  end if;
  select * into v_prev from public.business_settings s where s.business_id = p_business_id for update;
  if not found or (v_prev.tiktok_token_vault_id is null and v_prev.tiktok_open_id is null) then
    return false;
  end if;

  update public.business_settings s
     set tiktok_open_id                = null,
         tiktok_username               = null,
         tiktok_display_name           = null,
         tiktok_connected_at           = null,
         tiktok_access_ends_at         = null,
         tiktok_refresh_ends_at        = null,
         tiktok_token_vault_id         = null,
         tiktok_refresh_token_vault_id = null,
         tiktok_notice                 = null
   where s.business_id = p_business_id;

  perform private.forget_secret(v_prev.tiktok_token_vault_id);
  perform private.forget_secret(v_prev.tiktok_refresh_token_vault_id);
  return true;
end;
$$;

create or replace function public.save_linkedin_connection(
  p_business_id     uuid,
  p_author_urn      text,
  p_author_name     text,
  p_targets         jsonb default null,
  p_access_token    text default null,
  p_refresh_token   text default null,
  p_access_ends_at  timestamptz default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_token_id   uuid;
  v_refresh_id uuid;
  v_prev       public.business_settings;
begin
  if not private.is_service_role() then
    raise exception 'LinkedIn connections are saved by the server' using errcode = 'insufficient_privilege';
  end if;
  select * into v_prev from public.business_settings s where s.business_id = p_business_id for update;
  if not found then
    raise exception 'Business not found' using errcode = 'no_data_found';
  end if;

  if p_access_token is not null and btrim(p_access_token) <> '' then
    v_token_id := private.put_secret(
      format('business:%s:linkedin_token', p_business_id),
      p_access_token,
      'LinkedIn access token'
    );
  else
    v_token_id := v_prev.linkedin_token_vault_id;
  end if;
  if v_token_id is null then
    raise exception 'LinkedIn access token is required' using errcode = 'invalid_parameter_value';
  end if;
  if p_refresh_token is not null and btrim(p_refresh_token) <> '' then
    v_refresh_id := private.put_secret(
      format('business:%s:linkedin_refresh_token', p_business_id),
      p_refresh_token,
      'LinkedIn refresh token'
    );
  else
    v_refresh_id := v_prev.linkedin_refresh_token_vault_id;
  end if;

  update public.business_settings s
     set linkedin_author_urn             = p_author_urn,
         linkedin_author_name            = nullif(btrim(p_author_name), ''),
         linkedin_targets                = coalesce(p_targets, s.linkedin_targets, '[]'::jsonb),
         linkedin_connected_at           = coalesce(s.linkedin_connected_at, now()),
         linkedin_access_ends_at         = p_access_ends_at,
         linkedin_token_vault_id         = v_token_id,
         linkedin_refresh_token_vault_id = v_refresh_id,
         linkedin_notice                 = null
   where s.business_id = p_business_id;
end;
$$;

create or replace function public.choose_linkedin_target(p_business_id uuid, p_author_urn text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_settings public.business_settings;
  v_target   jsonb;
begin
  if not private.is_service_role() then
    raise exception 'LinkedIn target is chosen by the server' using errcode = 'insufficient_privilege';
  end if;
  select * into v_settings from public.business_settings s where s.business_id = p_business_id for update;
  if not found or v_settings.linkedin_token_vault_id is null then
    raise exception 'LinkedIn is not connected' using errcode = 'no_data_found';
  end if;

  select item into v_target
    from jsonb_array_elements(v_settings.linkedin_targets) as item
   where item ->> 'urn' = p_author_urn
   limit 1;
  if v_target is null then
    raise exception 'That LinkedIn profile or Page is not in the connected list' using errcode = 'invalid_parameter_value';
  end if;

  update public.business_settings s
     set linkedin_author_urn  = p_author_urn,
         linkedin_author_name = v_target ->> 'name',
         linkedin_notice      = null
   where s.business_id = p_business_id;
end;
$$;

create or replace function public.disconnect_linkedin(p_business_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_prev public.business_settings;
begin
  if not private.is_service_role() then
    raise exception 'LinkedIn is disconnected by the server' using errcode = 'insufficient_privilege';
  end if;
  select * into v_prev from public.business_settings s where s.business_id = p_business_id for update;
  if not found or (v_prev.linkedin_token_vault_id is null and v_prev.linkedin_author_urn is null) then
    return false;
  end if;

  update public.business_settings s
     set linkedin_author_urn             = null,
         linkedin_author_name            = null,
         linkedin_targets                = '[]'::jsonb,
         linkedin_connected_at           = null,
         linkedin_access_ends_at         = null,
         linkedin_token_vault_id         = null,
         linkedin_refresh_token_vault_id = null,
         linkedin_notice                 = null
   where s.business_id = p_business_id;

  perform private.forget_secret(v_prev.linkedin_token_vault_id);
  perform private.forget_secret(v_prev.linkedin_refresh_token_vault_id);
  return true;
end;
$$;

create or replace function public.save_website_connection(
  p_business_id     uuid,
  p_provider        text,
  p_name            text,
  p_url             text,
  p_username        text default null,
  p_secret          text default null,
  p_default_status  text default 'publish'
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_prev      public.business_settings;
  v_secret_id uuid;
begin
  if not private.is_service_role() then
    raise exception 'Website connections are saved by the server' using errcode = 'insufficient_privilege';
  end if;
  select * into v_prev from public.business_settings s where s.business_id = p_business_id for update;
  if not found then
    raise exception 'Business not found' using errcode = 'no_data_found';
  end if;

  if p_secret is not null and btrim(p_secret) <> '' then
    v_secret_id := private.put_secret(
      format('business:%s:website_secret', p_business_id),
      p_secret,
      'Website / CMS publishing credential'
    );
  else
    v_secret_id := v_prev.website_secret_vault_id;
  end if;

  if v_secret_id is null then
    raise exception 'Enter the API key, Application Password or webhook secret' using errcode = 'invalid_parameter_value';
  end if;

  update public.business_settings s
     set website_provider        = p_provider,
         website_name            = nullif(btrim(p_name), ''),
         website_url             = btrim(p_url),
         website_username        = nullif(btrim(p_username), ''),
         website_default_status  = coalesce(nullif(btrim(p_default_status), ''), 'publish'),
         website_connected_at    = coalesce(s.website_connected_at, now()),
         website_secret_vault_id = v_secret_id,
         website_notice          = null
   where s.business_id = p_business_id;
end;
$$;

create or replace function public.disconnect_website(p_business_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_prev public.business_settings;
begin
  if not private.is_service_role() then
    raise exception 'Website is disconnected by the server' using errcode = 'insufficient_privilege';
  end if;
  select * into v_prev from public.business_settings s where s.business_id = p_business_id for update;
  if not found or (v_prev.website_provider is null and v_prev.website_secret_vault_id is null) then
    return false;
  end if;

  update public.business_settings s
     set website_provider        = null,
         website_name            = null,
         website_url             = null,
         website_username        = null,
         website_connected_at    = null,
         website_secret_vault_id = null,
         website_notice          = null
   where s.business_id = p_business_id;

  perform private.forget_secret(v_prev.website_secret_vault_id);
  return true;
end;
$$;

create or replace function public.get_business_channel_credentials(p_business_id uuid)
returns table (
  business_name           text,
  site_url                text,
  tiktok_client_key       text,
  tiktok_client_secret    text,
  tiktok_open_id          text,
  tiktok_username         text,
  tiktok_privacy_level    text,
  tiktok_token            text,
  tiktok_refresh_token    text,
  tiktok_access_ends_at   timestamptz,
  linkedin_client_id      text,
  linkedin_client_secret  text,
  linkedin_author_urn     text,
  linkedin_token          text,
  linkedin_refresh_token  text,
  linkedin_access_ends_at timestamptz,
  website_provider        text,
  website_url             text,
  website_username        text,
  website_default_status  text,
  website_secret          text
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
           (select d.decrypted_secret from vault.decrypted_secrets d where d.id = s.website_secret_vault_id)
      from public.business_settings s
      join public.businesses b on b.id = s.business_id
     cross join public.platform_settings p
     where s.business_id = p_business_id
       and p.id = 1;
end;
$$;


-- =============================================================================
-- 3. social_posts: blog fields, channel IDs, guard & worker claim
-- =============================================================================

alter table public.social_posts
  add column blog_title         text,
  add column blog_slug          text,
  add column blog_excerpt       text,
  add column blog_body          text,
  add column tiktok_publish_id  text,
  add column tiktok_post_id     text,
  add column linkedin_video_urn text,
  add column linkedin_post_id   text,
  add column website_post_id    text,
  add column website_post_url   text,
  add constraint social_posts_blog_title_valid check (blog_title is null or char_length(blog_title) <= 240),
  add constraint social_posts_blog_slug_valid check (blog_slug is null or char_length(blog_slug) <= 200),
  add constraint social_posts_blog_excerpt_valid check (blog_excerpt is null or char_length(blog_excerpt) <= 600),
  add constraint social_posts_blog_body_valid check (blog_body is null or char_length(blog_body) <= 100000),
  add constraint social_posts_website_url_valid check (
    website_post_url is null or (website_post_url ~ '^https?://[^[:space:]]+$' and char_length(website_post_url) <= 1000)
  );

grant insert (blog_title, blog_slug, blog_excerpt, blog_body),
      update (blog_title, blog_slug, blog_excerpt, blog_body, tiktok_publish_id, linkedin_video_urn)
on table public.social_posts to authenticated;

alter table public.social_posts
  alter column blog_title set statistics 0,
  alter column blog_slug set statistics 0,
  alter column blog_excerpt set statistics 0,
  alter column blog_body set statistics 0,
  alter column tiktok_post_id set statistics 0,
  alter column linkedin_post_id set statistics 0,
  alter column website_post_id set statistics 0,
  alter column website_post_url set statistics 0;

create or replace function private.social_posts_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_staff boolean := current_user = 'authenticated';
begin
  if tg_op = 'DELETE' then
    if v_staff and old.status = 'publishing' then
      raise exception 'This post is being published right now; wait until it has finished'
        using errcode = 'check_violation';
    end if;
    return old;
  end if;

  if tg_op = 'INSERT' then
    if v_staff and (
         new.status not in ('draft', 'scheduled')
         or new.fb_post_id is not null or new.ig_container_id is not null or new.ig_media_id is not null
         or new.tiktok_publish_id is not null or new.tiktok_post_id is not null
         or new.linkedin_video_urn is not null or new.linkedin_post_id is not null
         or new.website_post_id is not null or new.website_post_url is not null
         or new.published_at is not null or new.attempts <> 0 or new.last_attempt_at is not null
       ) then
      raise exception 'New posts start as drafts or scheduled posts' using errcode = 'check_violation';
    end if;
    return new;
  end if;

  -- UPDATE
  if old.status = 'published'
     and (
       new.status, new.platforms, new.caption, new.media_urls, new.scheduled_for,
       new.blog_title, new.blog_slug, new.blog_excerpt, new.blog_body,
       new.fb_post_id, new.ig_media_id, new.tiktok_post_id, new.linkedin_post_id,
       new.website_post_id, new.website_post_url, new.published_at
     ) is distinct from (
       old.status, old.platforms, old.caption, old.media_urls, old.scheduled_for,
       old.blog_title, old.blog_slug, old.blog_excerpt, old.blog_body,
       old.fb_post_id, old.ig_media_id, old.tiktok_post_id, old.linkedin_post_id,
       old.website_post_id, old.website_post_url, old.published_at
     ) then
    raise exception 'This post is published and can no longer change; duplicate it to post it again'
      using errcode = 'check_violation';
  end if;

  if v_staff then
    if old.status = 'publishing' then
      raise exception 'This post is being published right now and cannot change' using errcode = 'check_violation';
    end if;
    if new.status not in ('draft', 'scheduled') then
      raise exception 'Only the publishing worker marks posts as publishing, published or failed'
        using errcode = 'check_violation';
    end if;
    if (
      new.fb_post_id, new.ig_media_id, new.tiktok_post_id, new.linkedin_post_id,
      new.website_post_id, new.website_post_url, new.published_at
    ) is distinct from (
      old.fb_post_id, old.ig_media_id, old.tiktok_post_id, old.linkedin_post_id,
      old.website_post_id, old.website_post_url, old.published_at
    )
       or (new.ig_container_id is not null and new.ig_container_id is distinct from old.ig_container_id)
       or (new.tiktok_publish_id is not null and new.tiktok_publish_id is distinct from old.tiktok_publish_id)
       or (new.linkedin_video_urn is not null and new.linkedin_video_urn is distinct from old.linkedin_video_urn) then
      raise exception 'What platforms returned is recorded by the worker' using errcode = 'check_violation';
    end if;
    if (new.attempts <> old.attempts and new.attempts <> 0)
       or (new.last_attempt_at is not null and new.last_attempt_at is distinct from old.last_attempt_at) then
      raise exception 'Publish attempts are counted by the worker' using errcode = 'check_violation';
    end if;
  end if;

  return new;
end;
$$;

create or replace function private.social_post_is_due(p_post public.social_posts)
returns boolean
language sql
stable
set search_path = ''
as $$
  select (p_post.status = 'scheduled'
          and p_post.scheduled_for <= now()
          and (p_post.last_attempt_at is null
               or p_post.last_attempt_at < now() - make_interval(mins => (2 ^ least(p_post.attempts, 6))::integer)))
      or (p_post.status = 'publishing'
          and (
            (p_post.ig_container_id is not null and p_post.ig_media_id is null)
            or (p_post.tiktok_publish_id is not null and p_post.tiktok_post_id is null)
            or (p_post.linkedin_video_urn is not null and p_post.linkedin_post_id is null)
          )
          and p_post.last_attempt_at < now() - interval '30 seconds');
$$;

create or replace function public.claim_social_posts(p_limit integer default 5)
returns setof public.social_posts
language plpgsql
set search_path = ''
as $$
begin
  update public.social_posts p
     set status = 'failed',
         error_log = concat_ws(E'\n', p.error_log,
           'Publishing was interrupted. Check connected platforms before retrying.')
   where p.status = 'publishing'
     and p.ig_container_id is null
     and p.tiktok_publish_id is null
     and p.linkedin_video_urn is null
     and p.last_attempt_at < now() - interval '10 minutes';

  return query
  with due as (
    select p.id, row_number() over (partition by p.business_id order by p.scheduled_for, p.id) as turn
      from public.social_posts p
      join public.businesses b on b.id = p.business_id
     where b.status = 'active'
       and p.status in ('scheduled', 'publishing')
       and private.social_post_is_due(p)
  ),
  picked as (
    select p.id
      from public.social_posts p
      join due d on d.id = p.id
     where private.social_post_is_due(p)
     order by d.turn, p.scheduled_for, p.id
     limit p_limit
     for update of p skip locked
  ),
  claimed as (
    update public.social_posts p
       set status          = 'publishing',
           attempts        = p.attempts + case when p.status = 'scheduled' then 1 else 0 end,
           last_attempt_at = now()
      from picked
     where p.id = picked.id
    returning p.*
  )
  select * from claimed;
end;
$$;


-- =============================================================================
-- 4. Privileges
-- =============================================================================

revoke all on function
  public.set_channel_app_secret(text, text),
  public.get_channel_app_credentials(),
  public.save_tiktok_connection(uuid, text, text, text, text, text, text, timestamptz, timestamptz),
  public.disconnect_tiktok(uuid),
  public.save_linkedin_connection(uuid, text, text, jsonb, text, text, timestamptz),
  public.choose_linkedin_target(uuid, text),
  public.disconnect_linkedin(uuid),
  public.save_website_connection(uuid, text, text, text, text, text, text),
  public.disconnect_website(uuid),
  public.get_business_channel_credentials(uuid)
from public, anon, authenticated, service_role;

grant execute on function public.set_channel_app_secret(text, text) to authenticated, service_role;

grant execute on function
  public.get_channel_app_credentials(),
  public.save_tiktok_connection(uuid, text, text, text, text, text, text, timestamptz, timestamptz),
  public.disconnect_tiktok(uuid),
  public.save_linkedin_connection(uuid, text, text, jsonb, text, text, timestamptz),
  public.choose_linkedin_target(uuid, text),
  public.disconnect_linkedin(uuid),
  public.save_website_connection(uuid, text, text, text, text, text, text),
  public.disconnect_website(uuid),
  public.get_business_channel_credentials(uuid)
to service_role;

