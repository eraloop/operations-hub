-- =============================================================================
-- Legal pages, data deletion and the platform's clients for Meta
-- =============================================================================
-- Meta asks the platform for its own privacy policy, terms that its client
-- businesses accept, a way for anyone to have their data deleted, and the list
-- of its clients. The legal pages are public and read with the service role.
-- =============================================================================


-- =============================================================================
-- 1. The operator's details on the legal pages
-- =============================================================================

create or replace function private.note_legal_change()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (new.operator_name, new.operator_address, new.contact_email, new.dpo_email)
     is distinct from (old.operator_name, old.operator_address, old.contact_email, old.dpo_email) then
    new.legal_updated_at := now();
  end if;
  return new;
end;
$$;

create trigger note_legal_change
  before update on public.platform_settings
  for each row execute function private.note_legal_change();


-- =============================================================================
-- 2. A client accepts the platform's terms, through its owner
-- =============================================================================

-- A login that is deleted is forgotten here too (on delete set null).
create index business_settings_terms_accepted_by_idx on public.business_settings (terms_accepted_by) where terms_accepted_by is not null;

create or replace function public.accept_terms(p_business_id uuid, p_version text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not (private.is_service_role() or p_business_id = any ((select private.owned_business_ids())::uuid[])) then
    raise exception 'Only the business owner can accept the terms' using errcode = 'insufficient_privilege';
  end if;
  if p_version is null or p_version !~ '^\d{4}-\d{2}-\d{2}$' or p_version::date > current_date then
    raise exception 'unknown version of the terms: %', coalesce(p_version, 'none') using errcode = 'invalid_parameter_value';
  end if;
  perform 1 from public.businesses b where b.id = p_business_id and b.status = 'active' for share;
  if not found then
    raise exception 'This business does not exist any more' using errcode = 'no_data_found';
  end if;

  update public.business_settings s
     set terms_version        = p_version,
         terms_accepted_at    = now(),
         -- The service role accepts for the platform's own business (the setup).
         terms_accepted_by    = auth.uid(),
         -- Kept should the login be deleted one day: who accepted is part of the agreement.
         terms_accepted_email = (select u.email::text from auth.users u where u.id = auth.uid())
   where s.business_id = p_business_id;
end;
$$;

comment on function public.accept_terms(uuid, text) is
  'Records that the business accepted this version of the platform''s Terms of Service, by its signed-in owner. Owner or service role.';


-- =============================================================================
-- 3. Data deletion requests that come from Meta
-- =============================================================================
-- What a person asked of Meta and when. No personal data: the app keeps nothing
-- linked to a Facebook account, so the request is complete when it arrives.

create table public.data_deletion_requests (
  id                 uuid primary key default gen_random_uuid(),
  confirmation_code  text not null,
  -- HMAC of who and when (with the app secret): the same request sent again gets the same code.
  request_hash       text,
  source             text not null default 'meta',
  received_at        timestamptz not null default now(),
  completed_at       timestamptz,

  constraint data_deletion_requests_code_key unique (confirmation_code),
  constraint data_deletion_requests_request_key unique (request_hash),
  constraint data_deletion_requests_hash_valid check (request_hash ~ '^[0-9a-f]{64}$'),
  constraint data_deletion_requests_code_valid check (confirmation_code ~ '^[A-Z0-9]{12,32}$'),
  constraint data_deletion_requests_source_valid check (source in ('meta'))
);

comment on table public.data_deletion_requests is
  'Deletion requests Meta forwarded (Data Deletion Request Callback), by confirmation code. Service role only.';

alter table public.data_deletion_requests enable row level security;
create policy "Only the server handles deletion requests"
  on public.data_deletion_requests for all to authenticated
  using (false)
  with check (false);
revoke all on table public.data_deletion_requests from public, anon, authenticated;
grant all on table public.data_deletion_requests to service_role;


-- =============================================================================
-- 4. The files of deleted conversations
-- =============================================================================
-- A customer who is deleted takes their conversation with them, and the photos
-- and documents in it. The app removes them at once; what it could not is
-- removed by the worker (job file_removals), attempt after attempt.

create table public.file_removals (
  id               bigint generated always as identity primary key,
  business_id      uuid not null references public.businesses (id) on delete cascade,
  -- A folder of the private bucket: <business>/<inbound|outbound>/<conversation>
  prefix           text not null,
  attempts         integer not null default 0,
  last_error       text,
  next_attempt_at  timestamptz not null default now(),
  created_at       timestamptz not null default now(),

  constraint file_removals_prefix_valid check (
    prefix ~ '^[0-9a-f-]{36}/(inbound|outbound)/[0-9a-f-]{36}$' and starts_with(prefix, business_id::text || '/')
  )
);

create trigger keep_business before update of business_id on public.file_removals
  for each row when (new.business_id is distinct from old.business_id) execute function private.keep_business();

create index file_removals_due_idx on public.file_removals (next_attempt_at);
create index file_removals_business_id_idx on public.file_removals (business_id);

comment on table public.file_removals is
  'Folders of deleted conversations whose files the worker removes from storage. Service role only.';

alter table public.file_removals enable row level security;
create policy "Only the server removes files"
  on public.file_removals for all to authenticated
  using (false)
  with check (false);
revoke all on table public.file_removals from public, anon, authenticated;
grant all on table public.file_removals to service_role;

create or replace function private.queue_conversation_files()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- Not while the whole business goes: its files are removed with it.
  if exists (select 1 from public.businesses b where b.id = old.business_id and b.status <> 'deleting') then
    insert into public.file_removals (business_id, prefix)
    values (old.business_id, old.business_id::text || '/inbound/' || old.id::text),
           (old.business_id, old.business_id::text || '/outbound/' || old.id::text);
  end if;
  return null;
end;
$$;

create trigger queue_conversation_files
  after delete on public.conversations
  for each row execute function private.queue_conversation_files();

-- What is due, leased for 10 minutes: a run that dies leaves it for a later one.
create or replace function public.claim_file_removals(p_limit integer)
returns setof public.file_removals
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not private.is_service_role() then
    raise exception 'files are removed by the server' using errcode = 'insufficient_privilege';
  end if;
  return query
    update public.file_removals f
       set attempts = f.attempts + 1,
           next_attempt_at = now() + interval '10 minutes'
     where f.id in (
       select r.id from public.file_removals r
        where r.next_attempt_at <= now()
        order by r.next_attempt_at, r.id
        limit greatest(p_limit, 0)
        for update skip locked
     )
    returning f.*;
end;
$$;

-- Done: forgotten. Failed: tried again later, ever less often (at most once a day).
create or replace function public.finish_file_removal(p_id bigint, p_error text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not private.is_service_role() then
    raise exception 'files are removed by the server' using errcode = 'insufficient_privilege';
  end if;
  if p_error is null then
    delete from public.file_removals f where f.id = p_id;
  else
    update public.file_removals f
       set last_error = left(p_error, 500),
           next_attempt_at = now() + least(interval '1 minute' * power(2, least(f.attempts, 11)), interval '1 day')
     where f.id = p_id;
  end if;
end;
$$;

select cron.schedule('hub-remove-files', '*/5 * * * *', $job$ select private.invoke_worker('file_removals') $job$);


-- =============================================================================
-- 5. The platform's clients, as Meta asks for them
-- =============================================================================

create or replace function public.clients_for_meta()
returns table (
  id                             uuid,
  name                           text,
  status                         public.business_status,
  client_since                   timestamptz,
  owners                         text[],
  whatsapp_business_account_id   text,
  whatsapp_phone_number_id       text,
  whatsapp_display_phone_number  text,
  facebook_page_id               text,
  instagram_business_account_id  text,
  meta_business_portfolio_id     text,
  privacy_policy_url             text,
  terms_version                  text,
  terms_accepted_at              timestamptz,
  terms_accepted_email           text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not private.is_platform_admin() then
    raise exception 'only a platform admin can list the clients' using errcode = 'insufficient_privilege';
  end if;

  return query
    select b.id, b.name, b.status, b.created_at,
           (select coalesce(array_agg(u.email::text order by lower(u.email::text)), '{}')
              from public.business_members m
              join auth.users u on u.id = m.user_id
             where m.business_id = b.id and m.role = 'owner'),
           s.whatsapp_business_account_id, s.whatsapp_phone_number_id, s.whatsapp_display_phone_number,
           s.facebook_page_id, s.instagram_business_account_id, s.social_portfolio_id,
           s.privacy_policy_url, s.terms_version, s.terms_accepted_at, s.terms_accepted_email
      from public.businesses b
      join public.business_settings s on s.business_id = b.id
     where b.status <> 'deleting'
     order by lower(b.name), b.id;
end;
$$;

comment on function public.clients_for_meta() is
  'The client businesses with their contacts and Meta accounts, for the list Meta may ask a Tech Provider for. Platform admins only.';


-- =============================================================================
-- 6. Privileges
-- =============================================================================

revoke all on function private.note_legal_change(), private.queue_conversation_files() from public;
revoke all on function public.claim_file_removals(integer), public.finish_file_removal(bigint, text) from public, anon, authenticated;
grant execute on function public.claim_file_removals(integer), public.finish_file_removal(bigint, text) to service_role;
revoke all on function public.accept_terms(uuid, text), public.clients_for_meta() from public, anon;
grant execute on function public.accept_terms(uuid, text), public.clients_for_meta() to authenticated, service_role;
