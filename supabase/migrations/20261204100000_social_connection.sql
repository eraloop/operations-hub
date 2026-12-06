-- =============================================================================
-- Connecting Facebook and Instagram
-- =============================================================================
-- A business connects its own Facebook Page, and the Instagram account linked
-- to it, in Meta's login window (or a platform admin by hand). The server asks
-- Meta what was shared, then calls these functions with the service role. The
-- access may reach several Pages: its owner then chooses the one posts go to.
-- =============================================================================


-- =============================================================================
-- 1. The connection
-- =============================================================================

-- One Page of a list as the server read it from Meta, or null.
create or replace function private.social_page(p_pages jsonb, p_page_id text)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select page
    from jsonb_array_elements(case when jsonb_typeof(p_pages) = 'array' then p_pages else '[]'::jsonb end) as page
   where page ->> 'id' = p_page_id
   limit 1;
$$;

-- `p_pages`: what the access reaches, [{"id", "name", "instagram": {"id", "username"} | null}].
-- `p_page_id`: one of them, or null until the owner chooses. `p_token`: null keeps
-- the access token the business has, and what is known of it.
create or replace function public.save_social_connection(
  p_business_id     uuid,
  p_via             text,
  p_page_id         text default null,
  p_instagram_id    text default null,
  p_pages           jsonb default '[]'::jsonb,
  p_token           text default null,
  p_access_ends_at  timestamptz default null,
  p_portfolio_id    text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not private.is_service_role() then
    raise exception 'Facebook and Instagram are connected by the server' using errcode = 'insufficient_privilege';
  end if;
  if jsonb_typeof(p_pages) is distinct from 'array' then
    raise exception 'the Pages are a list' using errcode = 'invalid_parameter_value';
  end if;
  if p_page_id is not null and private.social_page(p_pages, p_page_id) is null then
    raise exception 'Page % is not one of those shared', p_page_id using errcode = 'invalid_parameter_value';
  end if;
  if p_via = 'login' and p_token is null then
    raise exception 'a connection in Meta''s window comes with an access token' using errcode = 'invalid_parameter_value';
  end if;
  -- The lock: not while the business is being deleted or, by its owner, suspended.
  perform 1 from public.businesses b
    where b.id = p_business_id and (b.status = 'active' or (b.status = 'suspended' and p_via = 'manual'))
    for share;
  if not found then
    raise exception 'This business does not exist any more' using errcode = 'no_data_found';
  end if;
  perform 1 from public.business_settings s where s.business_id = p_business_id for update;

  if p_token is not null then
    perform public.set_business_secret(p_business_id, 'social_token', p_token);
  end if;
  update public.business_settings s
     set facebook_page_id              = p_page_id,
         instagram_business_account_id = p_instagram_id,
         social_pages                  = p_pages,
         social_connected_at           = now(),
         social_connected_via          = p_via,
         social_access_ends_at         = case when p_token is null then s.social_access_ends_at else p_access_ends_at end,
         social_portfolio_id           = case when p_token is null then s.social_portfolio_id else p_portfolio_id end,
         social_notice                 = null,
         social_disconnected_at        = null,
         social_disconnect_reason      = null
   where s.business_id = p_business_id;
end;
$$;

comment on function public.save_social_connection(uuid, text, text, text, jsonb, text, timestamptz, text) is
  'Connects a business with its Facebook Page and Instagram account. A Page or account in use elsewhere fails with SQLSTATE 23505. Service role only.';

-- One of the Pages the access reaches, with the Instagram account linked to it.
create or replace function public.choose_social_page(p_business_id uuid, p_page_id text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_settings  public.business_settings;
  v_page      jsonb;
begin
  if not private.is_service_role() then
    raise exception 'the Page is chosen by the server' using errcode = 'insufficient_privilege';
  end if;
  perform 1 from public.businesses b where b.id = p_business_id and b.status <> 'deleting' for share;
  if not found then
    raise exception 'This business does not exist any more' using errcode = 'no_data_found';
  end if;
  select * into v_settings from public.business_settings s where s.business_id = p_business_id for update;
  if v_settings.social_token_vault_id is null then
    raise exception 'Facebook and Instagram are not connected any more' using errcode = 'no_data_found';
  end if;
  v_page := private.social_page(v_settings.social_pages, p_page_id);
  if v_page is null then
    raise exception 'This Page was not shared with the app' using errcode = 'invalid_parameter_value';
  end if;

  update public.business_settings s
     set facebook_page_id              = p_page_id,
         instagram_business_account_id = v_page -> 'instagram' ->> 'id',
         social_notice                 = null
   where s.business_id = p_business_id;
end;
$$;

comment on function public.choose_social_page(uuid, text) is
  'Chooses the Page posts go to among those the access reaches. Service role only.';

-- By its owner, or because Meta says so (`p_reason`). What Meta tells may be about
-- an earlier connection: then nothing happens. Posts stay.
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
  if not found or (v_settings.social_token_vault_id is null and v_settings.facebook_page_id is null and v_settings.instagram_business_account_id is null) then
    return false;
  end if;
  if v_settings.social_connected_at > p_happened_at then
    return false;
  end if;

  update public.business_settings s
     set facebook_page_id              = null,
         instagram_business_account_id = null,
         social_pages                  = '[]',
         social_connected_at           = null,
         social_connected_via          = null,
         social_access_ends_at         = null,
         social_portfolio_id           = null,
         social_notice                 = null,
         social_disconnected_at        = p_happened_at,
         social_disconnect_reason      = p_reason,
         social_token_vault_id         = null,
         token_status        = 'unknown',
         token_expires_at    = null,
         token_scopes        = '{}',
         health_checked_at   = null,
         health_check_result = null
   where s.business_id = p_business_id;
  perform private.forget_secret(v_settings.social_token_vault_id);
  return true;
end;
$$;

comment on function public.disconnect_social(uuid, text, timestamptz) is
  'Forgets a business''s Facebook Page, Instagram account and their access token. False when there was nothing (any more) to disconnect. Service role only.';


-- =============================================================================
-- 2. Privileges: service role only
-- =============================================================================

revoke all on function private.social_page(jsonb, text) from public;

revoke all on function
  public.save_social_connection(uuid, text, text, text, jsonb, text, timestamptz, text),
  public.choose_social_page(uuid, text),
  public.disconnect_social(uuid, text, timestamptz)
from public, anon, authenticated;
grant execute on function
  public.save_social_connection(uuid, text, text, text, jsonb, text, timestamptz, text),
  public.choose_social_page(uuid, text),
  public.disconnect_social(uuid, text, timestamptz)
to service_role;
