-- =============================================================================
-- Clients and teams
-- =============================================================================
-- Behind the platform admin's Clients pages and every business's Team page.
-- People's email addresses are in auth.users and nobody writes memberships
-- directly, so these are SECURITY DEFINER functions that check the caller:
-- a platform admin, or a member (an owner, to change something) of the business.
-- =============================================================================


-- =============================================================================
-- 1. The platform's clients
-- =============================================================================

create or replace function public.platform_clients(p_business_id uuid default null)
returns table (
  id               uuid,
  name             text,
  status           public.business_status,
  created_at       timestamptz,
  people           bigint,
  owners           text[],
  whatsapp_number  text,
  has_whatsapp     boolean,
  has_facebook     boolean,
  has_instagram    boolean,
  token_status     public.meta_token_status,
  needs_attention  boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not private.is_platform_admin() then
    raise exception 'only a platform admin can see the clients' using errcode = 'insufficient_privilege';
  end if;

  return query
    select b.id, b.name, b.status, b.created_at,
           (select count(*) from public.business_members m where m.business_id = b.id),
           (select coalesce(array_agg(u.email::text order by lower(u.email::text)), '{}')
              from public.business_members m
              join auth.users u on u.id = m.user_id
             where m.business_id = b.id and m.role = 'owner'),
           s.whatsapp_display_phone_number,
           s.whatsapp_phone_number_id is not null,
           s.facebook_page_id is not null,
           s.instagram_business_account_id is not null,
           s.token_status,
           -- Meta ended a connection or says something about it, access is gone, a set-up
           -- step failed, or the Page posts go to is still to be chosen.
           s.whatsapp_disconnect_reason is not null
             or s.whatsapp_notice is not null
             or s.token_status in ('expired', 'invalid')
             or exists (select 1 from jsonb_each(s.whatsapp_setup) as step where jsonb_typeof(step.value) = 'object')
             or s.social_disconnect_reason is not null
             or s.social_notice is not null
             or (s.social_token_vault_id is not null and s.facebook_page_id is null and s.instagram_business_account_id is null
                 and jsonb_array_length(s.social_pages) > 0)
      from public.businesses b
      join public.business_settings s on s.business_id = b.id
     where p_business_id is null or b.id = p_business_id
     order by lower(b.name), b.id;
end;
$$;

comment on function public.platform_clients(uuid) is
  'The client businesses (or one), with what they are connected with and their owners. Platform admins only.';

-- Suspending locks members out and stops sending; nothing is lost.
create or replace function public.set_business_status(p_business_id uuid, p_status public.business_status)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_status  public.business_status;
begin
  if not private.is_platform_admin() then
    raise exception 'only a platform admin can suspend a client' using errcode = 'insufficient_privilege';
  end if;
  if p_status not in ('active', 'suspended') then
    raise exception 'a client is active or suspended' using errcode = 'invalid_parameter_value';
  end if;

  select b.status into v_status from public.businesses b where b.id = p_business_id for update;
  if not found then
    raise exception 'This client does not exist' using errcode = 'no_data_found';
  end if;
  if v_status = 'deleting' then
    raise exception 'This client is being deleted' using errcode = 'check_violation';
  end if;
  update public.businesses b set status = p_status where b.id = p_business_id;
end;
$$;

comment on function public.set_business_status(uuid, public.business_status) is
  'Suspends a client or lets it go on. Platform admins only.';

-- Deleting a client, in steps the server repeats until each is done (there may be
-- more than one request can delete): begin_, its files, clear_, its people's
-- logins, delete_. Only a suspended client, confirmed with its name.
-- Returns the WhatsApp account it disconnects, for Meta to stop sending about it.
create or replace function public.begin_business_deletion(p_business_id uuid, p_name text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_business    public.businesses;
  v_account_id  text;
begin
  if not private.is_platform_admin() then
    raise exception 'only a platform admin can delete a client' using errcode = 'insufficient_privilege';
  end if;

  select * into v_business from public.businesses b where b.id = p_business_id for update;
  if not found then
    raise exception 'This client does not exist' using errcode = 'no_data_found';
  end if;
  if v_business.status = 'active' then
    raise exception 'Suspend the client before you delete it' using errcode = 'check_violation';
  end if;
  if regexp_replace(btrim(coalesce(p_name, '')), '\s+', ' ', 'g') <> regexp_replace(v_business.name, '\s+', ' ', 'g') then
    raise exception 'That is not the name of this client' using errcode = 'invalid_parameter_value';
  end if;

  update public.businesses b set status = 'deleting' where b.id = p_business_id;
  -- Nothing comes in any more, and its accounts can be connected with another client.
  select s.whatsapp_business_account_id into v_account_id from public.business_settings s where s.business_id = p_business_id for update;
  update public.business_settings s
     set whatsapp_phone_number_id = null, whatsapp_business_account_id = null,
         facebook_page_id = null, instagram_business_account_id = null
   where s.business_id = p_business_id;
  return v_account_id;
end;
$$;

comment on function public.begin_business_deletion(uuid, text) is
  'First step of deleting a suspended client: there is no way back. Platform admins only.';

-- True once nothing there can be a lot of is left.
create or replace function public.clear_business(p_business_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
set statement_timeout = '55s' -- PostgREST applies it to the call
as $$
declare
  v_deadline  timestamptz := clock_timestamp() + interval '20 seconds';
  v_table     text;
  v_count     integer;
begin
  if not private.is_platform_admin() then
    raise exception 'only a platform admin can delete a client' using errcode = 'insufficient_privilege';
  end if;
  if not exists (select 1 from public.businesses b where b.id = p_business_id and b.status = 'deleting') then
    raise exception 'This client is not being deleted' using errcode = 'check_violation';
  end if;

  -- What refers to other rows first.
  foreach v_table in array array[
    'campaign_recipients', 'reviews', 'messages', 'appointments', 'conversations', 'contacts', 'social_posts',
    'campaigns', 'automation_routines', 'availability_rules', 'blocked_dates'
  ] loop
    loop
      execute format('delete from public.%1$I where id in (select id from public.%1$I where business_id = $1 limit 2000)', v_table)
        using p_business_id;
      get diagnostics v_count = row_count;
      exit when v_count = 0;
      if clock_timestamp() > v_deadline then
        return false;
      end if;
    end loop;
  end loop;
  return true;
end;
$$;

comment on function public.clear_business(uuid) is
  'Deletes a portion of a client''s rows; true once only small tables are left. Platform admins only.';

create or replace function public.delete_business(p_business_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
set statement_timeout = '55s'
as $$
begin
  if not private.is_platform_admin() then
    raise exception 'only a platform admin can delete a client' using errcode = 'insufficient_privilege';
  end if;
  delete from public.businesses b where b.id = p_business_id and b.status = 'deleting';
  if not found then
    raise exception 'This client is not being deleted' using errcode = 'check_violation';
  end if;
end;
$$;

comment on function public.delete_business(uuid) is
  'Last step of deleting a client: the business with everything that still belongs to it. Platform admins only.';

-- A portion of the files a business has stored.
create or replace function public.business_files(p_business_id uuid, p_limit integer default 500)
returns table (bucket_id text, name text)
language sql
stable
security definer
set search_path = ''
as $$
  select o.bucket_id::text, o.name::text
    from storage.objects o
   where o.bucket_id in ('social-media', 'whatsapp-media')
     and o.name like p_business_id::text || '/%'
   limit p_limit;
$$;

comment on function public.business_files(uuid, integer) is
  'Files of a business that is being deleted. Service role only.';

-- The logins of its people who work nowhere else go with it. Returns the
-- addresses of those that cannot be deleted.
create or replace function public.delete_business_logins(p_business_id uuid)
returns text[]
language plpgsql
security definer
set search_path = ''
set statement_timeout = '55s'
as $$
declare
  v_user_id  uuid;
  v_kept     text[] := '{}';
begin
  if not private.is_platform_admin() then
    raise exception 'only a platform admin can delete a client' using errcode = 'insufficient_privilege';
  end if;
  if not exists (select 1 from public.businesses b where b.id = p_business_id and b.status = 'deleting') then
    raise exception 'This client is not being deleted' using errcode = 'check_violation';
  end if;

  for v_user_id in select m.user_id from public.business_members m where m.business_id = p_business_id order by m.user_id loop
    begin
      -- A new membership needs the login too: nobody adds them elsewhere meanwhile.
      perform 1 from auth.users u where u.id = v_user_id for update;
      continue when exists (select 1 from public.business_members o where o.user_id = v_user_id and o.business_id <> p_business_id)
                 or exists (select 1 from public.platform_admins a where a.user_id = v_user_id);
      delete from auth.users u where u.id = v_user_id;
    exception when others then
      -- Not a reason to keep the client: they have no access to anything any more.
      v_kept := v_kept || (select u.email::text from auth.users u where u.id = v_user_id);
    end;
  end loop;
  return v_kept;
end;
$$;

comment on function public.delete_business_logins(uuid) is
  'Deletes the logins of a client''s people who belong to no other and do not run the platform. Platform admins only.';


-- =============================================================================
-- 2. Teams
-- =============================================================================

-- `joined`: they have been here since they were added.
create or replace function public.team_members(p_business_id uuid default private.current_business_id())
returns table (user_id uuid, email text, role public.member_role, joined boolean, added_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not (p_business_id = any (private.business_ids()) or private.is_platform_admin()) then
    raise exception 'only members can see the team' using errcode = 'insufficient_privilege';
  end if;

  return query
    select m.user_id, u.email::text, m.role, m.joined_at is not null, m.created_at
      from public.business_members m
      join auth.users u on u.id = m.user_id
     where m.business_id = p_business_id
     order by m.role, lower(u.email::text);
end;
$$;

comment on function public.team_members(uuid) is
  'The people of a business. Members of it and platform admins.';

create or replace function private.check_may_change_team(p_business_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not coalesce(p_business_id = any (private.owned_business_ids()) or private.is_platform_admin(), false) then
    raise exception 'Only an owner can change the team' using errcode = 'insufficient_privilege';
  end if;
end;
$$;

-- Raises unless the caller may change this team. One change at a time, so that
-- two owners cannot both remove each other; checked again once it is the
-- caller's turn. Returns the business's status.
create or replace function private.lock_team(p_business_id uuid)
returns public.business_status
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_status  public.business_status;
begin
  perform private.check_may_change_team(p_business_id);
  select b.status into v_status from public.businesses b where b.id = p_business_id for update;
  perform private.check_may_change_team(p_business_id);
  return v_status;
end;
$$;

-- Raises when nobody else owns the business. Someone who was added and has not
-- come yet counts only in place of another who has not.
create or replace function private.check_other_owner(p_business_id uuid, p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (
    select 1
      from public.business_members m
      join public.business_members leaving on leaving.business_id = m.business_id and leaving.user_id = p_user_id
     where m.business_id = p_business_id
       and m.role = 'owner'
       and m.user_id <> p_user_id
       and (m.joined_at is not null or leaving.joined_at is null)
  ) then
    raise exception 'A business needs at least one owner who has signed in. Make someone else an owner first.' using errcode = 'check_violation';
  end if;
end;
$$;

-- People who were added and have not come yet can be added again, as something else.
create or replace function public.add_member(p_business_id uuid, p_user_id uuid, p_role public.member_role)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_member  public.business_members;
begin
  if private.lock_team(p_business_id) = 'deleting' then
    raise exception 'This client is being deleted' using errcode = 'check_violation';
  end if;
  select * into v_member from public.business_members m where m.business_id = p_business_id and m.user_id = p_user_id;
  if not found then
    insert into public.business_members (business_id, user_id, role) values (p_business_id, p_user_id, p_role);
    return;
  end if;
  if v_member.joined_at is not null then
    raise exception 'They are on the team already' using errcode = 'unique_violation';
  end if;
  if v_member.role = 'owner' and p_role <> 'owner' then
    perform private.check_other_owner(p_business_id, p_user_id);
  end if;
  update public.business_members m set role = p_role where m.business_id = p_business_id and m.user_id = p_user_id;
end;
$$;

comment on function public.add_member(uuid, uuid, public.member_role) is
  'Puts someone with a login on a team. The owners of the business and platform admins.';

create or replace function public.join_business(p_business_id uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.business_members m
     set joined_at = now()
   where m.business_id = p_business_id
     and m.business_id = any (private.business_ids())
     and m.user_id = auth.uid()
     and m.joined_at is null;
$$;

comment on function public.join_business(uuid) is
  'Notes that the caller has come to a business they were added to.';

create or replace function public.set_member_role(p_business_id uuid, p_user_id uuid, p_role public.member_role)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_role  public.member_role;
begin
  perform private.lock_team(p_business_id);
  select m.role into v_role from public.business_members m where m.business_id = p_business_id and m.user_id = p_user_id;
  if not found then
    raise exception 'This person is not on the team' using errcode = 'no_data_found';
  end if;
  if v_role = 'owner' and p_role <> 'owner' then
    perform private.check_other_owner(p_business_id, p_user_id);
  end if;
  update public.business_members m set role = p_role where m.business_id = p_business_id and m.user_id = p_user_id;
end;
$$;

comment on function public.set_member_role(uuid, uuid, public.member_role) is
  'Changes what someone may do in a business. Its owners and platform admins.';

create or replace function public.remove_member(p_business_id uuid, p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_role  public.member_role;
begin
  perform private.lock_team(p_business_id);
  select m.role into v_role from public.business_members m where m.business_id = p_business_id and m.user_id = p_user_id;
  if not found then
    raise exception 'This person is not on the team' using errcode = 'no_data_found';
  end if;
  if v_role = 'owner' then
    perform private.check_other_owner(p_business_id, p_user_id);
  end if;
  delete from public.business_members m where m.business_id = p_business_id and m.user_id = p_user_id;
end;
$$;

comment on function public.remove_member(uuid, uuid) is
  'Takes someone off a team, at once. The owners of the business and platform admins.';

-- For invitations: who has a login with this address.
create or replace function public.login_for_email(p_email text)
returns table (user_id uuid, confirmed boolean)
language sql
stable
security definer
set search_path = ''
as $$
  select u.id, u.email_confirmed_at is not null
    from auth.users u
   where lower(u.email::text) = lower(btrim(p_email));
$$;

comment on function public.login_for_email(text) is
  'The login with this email address, if there is one. Service role only.';


-- =============================================================================
-- 3. Privileges
-- =============================================================================

revoke all on function
  private.check_may_change_team(uuid),
  private.lock_team(uuid),
  private.check_other_owner(uuid, uuid)
from public;

revoke all on function
  public.platform_clients(uuid),
  public.set_business_status(uuid, public.business_status),
  public.begin_business_deletion(uuid, text),
  public.clear_business(uuid),
  public.delete_business_logins(uuid),
  public.delete_business(uuid),
  public.team_members(uuid),
  public.add_member(uuid, uuid, public.member_role),
  public.join_business(uuid),
  public.set_member_role(uuid, uuid, public.member_role),
  public.remove_member(uuid, uuid)
from public, anon, service_role;
grant execute on function
  public.platform_clients(uuid),
  public.set_business_status(uuid, public.business_status),
  public.begin_business_deletion(uuid, text),
  public.clear_business(uuid),
  public.delete_business_logins(uuid),
  public.delete_business(uuid),
  public.team_members(uuid),
  public.add_member(uuid, uuid, public.member_role),
  public.join_business(uuid),
  public.set_member_role(uuid, uuid, public.member_role),
  public.remove_member(uuid, uuid)
to authenticated;

revoke all on function
  public.business_files(uuid, integer),
  public.login_for_email(text)
from public, anon, authenticated;
grant execute on function
  public.business_files(uuid, integer),
  public.login_for_email(text)
to service_role;
