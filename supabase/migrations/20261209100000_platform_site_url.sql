-- =============================================================================
-- Allow platform admins to read/update the Vault `site_url` secret from /platform
-- so TikTok PULL_FROM_URL photo proxying, blog CTAs, and cron reminders always
-- use the live HTTPS deployment URL.
-- =============================================================================

create or replace function public.get_platform_site_url()
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not (private.is_platform_admin() or private.is_service_role()) then
    raise exception 'Only a platform admin can read the site URL'
      using errcode = 'insufficient_privilege';
  end if;

  return (select d.decrypted_secret from vault.decrypted_secrets d where d.name = 'site_url' limit 1);
end;
$$;

create or replace function public.set_platform_site_url(p_site_url text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_clean text := rtrim(btrim(coalesce(p_site_url, '')), '/');
begin
  if not (private.is_platform_admin() or private.is_service_role()) then
    raise exception 'Only a platform admin can update the site URL'
      using errcode = 'insufficient_privilege';
  end if;
  if v_clean !~ '^https?://[^[:space:]]+$' or char_length(v_clean) > 500 then
    raise exception 'Enter a valid URL starting with https://'
      using errcode = 'invalid_parameter_value';
  end if;

  perform private.put_secret('site_url', v_clean, 'Live app base URL');
end;
$$;

revoke all on function
  public.get_platform_site_url(),
  public.set_platform_site_url(text)
from public, anon, authenticated, service_role;

grant execute on function
  public.get_platform_site_url(),
  public.set_platform_site_url(text)
to authenticated, service_role;

