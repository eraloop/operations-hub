-- =============================================================================
-- Meta Business & WhatsApp Operations Hub - core schema (PROJECT_SPEC.md, Step 1)
-- =============================================================================
-- Creates every enum, table, index, trigger, RLS policy, storage bucket,
-- Realtime publication entry and pg_cron job needed by modules A-G:
--
--      businesses, business_members,
--      platform_admins, platform_settings ........ the client businesses and who works in them
--   A  business_settings ......................... Meta connection & its health, per business
--   B  contacts .................................. CRM, segmentation, lead capture
--   C  conversations, messages ................... real-time WhatsApp inbox
--   D  whatsapp_templates, campaigns,
--      campaign_recipients, automation_routines .. templates, broadcasts, special-day routines
--   E  availability_rules, blocked_dates,
--      appointments .............................. booking engine & reminders
--   F  reviews ................................... feedback collection
--   G  social_posts .............................. Facebook / Instagram publishing
--
-- MANY BUSINESSES
-- One project serves many client businesses. Every table carries business_id,
-- and nothing ever crosses businesses:
--   * Row-Level Security shows a signed-in user only the businesses they are a
--     member of (business_members), checked on every request, so removing
--     someone takes effect at once. The app names the business it works in with
--     the x-business-id request header, which narrows this to that one.
--   * Foreign keys include business_id, so a row can only refer to rows of its
--     own business, and business_id never changes.
--   * The service role (webhook, worker, server actions that send) bypasses
--     RLS: its functions take the business or derive it from the row they get.
--
-- ROLES
--   member 'owner'     everything of their business, including its settings
--   member 'staff'     day-to-day operations; settings are read-only
--   platform admin     adds businesses and connects them (platform_admins); sees
--                      a business's data only as a member of it
-- Anyone else sees nothing.
--
-- SECRETS
-- The Meta app's secret and webhook verify token belong to the platform, the
-- access tokens to each business. All are kept in Supabase Vault and read back
-- only by the service role (get_platform_credentials, get_business_credentials).
--
-- BACKGROUND JOBS (pg_cron + pg_net)
-- Every minute pg_cron calls the `process-scheduled-jobs` Edge Function
-- (Step 3) once per queue. Create two Vault secrets per environment and never
-- commit their values:
--
--   select vault.create_secret('https://<project-ref>.supabase.co', 'project_url');
--   select vault.create_secret('<long random string>', 'worker_secret');
--
-- Deploy the function with verify_jwt = false; it must reject any request whose
-- `x-worker-secret` header differs from its WORKER_SECRET env var. Until both
-- secrets exist, every run fails with an explanatory message that shows up in
-- cron.job_run_details.
-- =============================================================================


-- =============================================================================
-- 0. Extensions & schemas
-- =============================================================================

create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;
create extension if not exists supabase_vault with schema vault;
-- For "no overlapping appointments within one business" (uuid equality in a GiST index).
create extension if not exists btree_gist with schema extensions;

-- Internal helpers live outside the API-exposed `public` schema.
create schema if not exists private;
comment on schema private is
  'Operations Hub internals: RLS predicates, trigger functions and job dispatch. Not exposed through the Data API.';
grant usage on schema private to authenticated, service_role;


-- =============================================================================
-- 1. Enums
-- =============================================================================

create type public.business_status as enum ('active', 'suspended', 'deleting');
create type public.member_role     as enum ('owner', 'staff');

create type public.meta_token_status    as enum ('unknown', 'valid', 'invalid', 'expired');
create type public.platform_secret_kind as enum ('app_secret', 'webhook_verify_token');
create type public.business_secret_kind as enum ('whatsapp_token', 'social_token');

create type public.message_direction as enum ('inbound', 'outbound');
create type public.message_type as enum (
  'text', 'image', 'video', 'audio', 'document', 'sticker', 'location', 'contacts',
  'interactive', 'button', 'template', 'reaction', 'order', 'system', 'unsupported'
);
-- outbound: pending -> sent -> delivered -> read (or failed)   inbound: received -> read
create type public.message_status as enum ('pending', 'sent', 'delivered', 'read', 'failed', 'received');

create type public.template_category as enum ('marketing', 'utility', 'authentication');
create type public.template_status as enum (
  'approved', 'pending', 'rejected', 'paused', 'disabled',
  'in_appeal', 'pending_deletion', 'deleted', 'limit_exceeded', 'archived'
);

create type public.campaign_status  as enum ('draft', 'scheduled', 'sending', 'completed', 'cancelled', 'failed');
create type public.recipient_status as enum ('pending', 'sending', 'sent', 'delivered', 'read', 'failed', 'skipped');
create type public.routine_type     as enum ('birthday', 'special_date', 'appointment_reminder', 'review_request');

create type public.appointment_status as enum ('pending', 'confirmed', 'completed', 'cancelled', 'no_show');
create type public.appointment_source as enum ('manual', 'whatsapp');

create type public.review_source as enum ('whatsapp', 'manual');

create type public.social_post_status as enum ('draft', 'scheduled', 'publishing', 'published', 'failed');


-- =============================================================================
-- 2. Helper functions (needed by the table definitions and RLS policies)
-- =============================================================================

create or replace function private.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- The business a request works in: its x-business-id header (PostgREST exposes
-- the headers as a setting). Null without one; a malformed value is a business
-- that does not exist, so it never widens what the caller sees.
create or replace function private.current_business_id()
returns uuid
language sql
stable
set search_path = ''
as $$
  select case
           when h.value is null then null
           when h.value ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then h.value::uuid
           else '00000000-0000-0000-0000-000000000000'::uuid
         end
    from (
      select nullif(nullif(current_setting('request.headers', true), '')::json ->> 'x-business-id', '') as value
    ) h;
$$;
comment on function private.current_business_id() is
  'The business named by the x-business-id request header, or null. Says nothing about whether the caller may use it.';

create or replace function private.is_service_role()
returns boolean
language sql
stable
set search_path = ''
as $$
  select coalesce(auth.jwt() ->> 'role', '') = 'service_role';
$$;
comment on function private.is_service_role() is
  'True for requests made with the service-role key (server code / Edge Functions only).';

-- {"body": {"1": {"source": "contact", "field": "first_name", "fallback": "there"}}} and the like.
create or replace function private.is_variable_mapping(p_mapping jsonb)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select case
    when jsonb_typeof(p_mapping) <> 'object' then false
    else not exists (
      select 1
        from jsonb_each(p_mapping) as part(name, sources)
        left join lateral jsonb_each(case when jsonb_typeof(part.sources) = 'object' then part.sources end) as entry(key, source) on true
       where part.name not in ('header', 'body', 'button')
          or jsonb_typeof(part.sources) <> 'object'
          or (entry.key is not null and not coalesce(
                jsonb_typeof(entry.source) = 'object'
                and case entry.source ->> 'source'
                      when 'static' then jsonb_typeof(entry.source -> 'value') = 'string'
                      when 'contact' then jsonb_typeof(entry.source -> 'field') = 'string'
                                      and coalesce(jsonb_typeof(entry.source -> 'fallback'), 'string') = 'string'
                    end, false))
    )
  end;
$$;

create or replace function private.is_valid_timezone(p_timezone text)
returns boolean
language sql
stable
set search_path = ''
as $$
  select exists (select 1 from pg_catalog.pg_timezone_names where name = p_timezone);
$$;
comment on function private.is_valid_timezone(text) is
  'True when the argument is an IANA time zone name known to the server (e.g. Europe/London).';


-- =============================================================================
-- 3. Tables
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 3.0  Businesses, their members, and the platform
-- -----------------------------------------------------------------------------
create table public.businesses (
  id          uuid primary key default gen_random_uuid(),
  name        text not null,
  status      public.business_status not null default 'active',
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),

  -- shown to the platform's admins, and typed by them to confirm a deletion
  constraint businesses_name_valid check (name = btrim(name) and char_length(name) between 1 and 120 and name !~ '[[:cntrl:]]')
);

comment on table public.businesses is
  'The client businesses. Deleting one deletes everything that belongs to it.';
comment on column public.businesses.status is
  'suspended: members lose access and nothing is sent; data is kept and incoming messages are still stored. deleting: on its way out, for good.';

create table public.business_members (
  business_id  uuid not null references public.businesses (id) on delete cascade,
  user_id      uuid not null references auth.users (id) on delete cascade,
  role         public.member_role not null default 'staff',
  created_at   timestamptz not null default now(),
  joined_at    timestamptz,

  primary key (business_id, user_id)
);

create index business_members_user_id_idx on public.business_members (user_id);

comment on table public.business_members is
  'Who works in which business. Written by the team functions only.';
comment on column public.business_members.joined_at is
  'When they first worked in this business; empty for people who were added and have not come yet.';

create table public.platform_admins (
  user_id     uuid primary key references auth.users (id) on delete cascade,
  created_at  timestamptz not null default now()
);

comment on table public.platform_admins is
  'People who run the platform: they add businesses and connect them to Meta. Written with the service role only.';

create table public.platform_settings (
  id                             smallint primary key default 1,
  meta_app_id                    text,
  -- The app's Facebook Login for Business configurations (not secret): for
  -- connecting WhatsApp, and for connecting a Facebook Page and Instagram account
  whatsapp_signup_config_id      text,
  social_login_config_id         text,
  -- Who runs the platform, as its privacy policy, terms and contact page name it (public)
  operator_name                  text,
  operator_address               text,
  contact_email                  text,
  dpo_email                      text,
  legal_updated_at               timestamptz,
  -- Supabase Vault references, written only by public.set_platform_secret()
  meta_app_secret_vault_id       uuid,
  webhook_verify_token_vault_id  uuid,
  created_at                     timestamptz not null default now(),
  updated_at                     timestamptz not null default now(),

  constraint platform_settings_singleton check (id = 1),
  constraint platform_settings_operator_name_valid check (
    operator_name = btrim(operator_name) and char_length(operator_name) between 1 and 120 and operator_name !~ '[[:cntrl:]]'
  ),
  constraint platform_settings_operator_address_valid check (
    operator_address = btrim(operator_address) and char_length(operator_address) between 1 and 300
    and operator_address !~ '[\x01-\x09\x0b-\x1f\x7f]'
  ),
  constraint platform_settings_contact_email_valid check (contact_email ~* '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' and char_length(contact_email) <= 254),
  constraint platform_settings_dpo_email_valid check (dpo_email ~* '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' and char_length(dpo_email) <= 254)
);

comment on table public.platform_settings is
  'Singleton (id = 1): the Meta app every business connects through.';
comment on column public.platform_settings.operator_address is
  'Postal address of the company that runs the platform; lines separated by line breaks.';
comment on column public.platform_settings.contact_email is
  'Where privacy, deletion, support and security requests go. Published on the legal pages.';
comment on column public.platform_settings.legal_updated_at is
  'When the operator''s details on the legal pages last changed (set by a trigger).';

insert into public.platform_settings (id) values (1);

-- Who the caller is. SECURITY DEFINER: policies on these tables use them too.

-- Businesses the caller may work in now: the one the request names, if they are
-- a member of it; without a name (Realtime has no request headers) all of theirs.
create or replace function private.business_ids()
returns uuid[]
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(array_agg(m.business_id), '{}'::uuid[])
    from public.business_members m
    join public.businesses b on b.id = m.business_id
   where m.user_id = auth.uid()
     and b.status = 'active'
     and (private.current_business_id() is null or m.business_id = private.current_business_id());
$$;
comment on function private.business_ids() is
  'Active businesses the caller is a member of, narrowed to the one the request names.';

-- The same, as owner.
create or replace function private.owned_business_ids()
returns uuid[]
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(array_agg(m.business_id), '{}'::uuid[])
    from public.business_members m
   where m.user_id = auth.uid()
     and m.role = 'owner'
     and m.business_id = any (private.business_ids());
$$;
comment on function private.owned_business_ids() is
  'Active businesses the caller owns, narrowed to the one the request names.';

-- Every membership, whatever the request names (the business switcher).
create or replace function private.member_business_ids()
returns uuid[]
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(array_agg(m.business_id), '{}'::uuid[])
    from public.business_members m
   where m.user_id = auth.uid();
$$;
comment on function private.member_business_ids() is
  'Every business the caller is a member of, also suspended ones.';

create or replace function private.is_platform_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.platform_admins a where a.user_id = auth.uid());
$$;
comment on function private.is_platform_admin() is
  'True when the caller runs the platform.';

-- -----------------------------------------------------------------------------
-- 3.1  business_settings (Module A) - one row per business, created with it
-- -----------------------------------------------------------------------------
create table public.business_settings (
  business_id                    uuid primary key references public.businesses (id) on delete cascade,
  business_name                  text,
  timezone                       text not null default 'UTC',
  default_phone_region           text not null default 'US',
  business_hours                 jsonb not null default '{}'::jsonb,
  service_names                  text[] not null default '{}',
  opt_out_keywords               text[] not null default array['STOP', 'UNSUBSCRIBE', 'STOP PROMOTIONS'],
  customer_language              text not null default 'en',
  templates_to_switch            text[] not null default '{}',
  welcome_flow_enabled           boolean not null default false,
  welcome_message                text,
  welcome_flow_id                text,

  -- Meta identifiers (not secret). Written by the server once it has checked
  -- that the business's own token reaches them: whatsapp_phone_number_id decides
  -- which business incoming messages belong to.
  whatsapp_business_account_id   text,
  whatsapp_phone_number_id       text,
  whatsapp_display_phone_number  text,
  facebook_page_id               text,
  instagram_business_account_id  text,

  -- How WhatsApp is connected, and what came of it. Written by the server.
  whatsapp_connected_at          timestamptz,
  whatsapp_connected_via         text,
  whatsapp_access_ends_at        timestamptz,
  whatsapp_on_business_app       boolean not null default false,
  whatsapp_setup                 jsonb not null default '{}'::jsonb,
  whatsapp_notice                text,
  whatsapp_disconnected_at       timestamptz,
  whatsapp_disconnect_reason     text,

  -- How Facebook and Instagram are connected, and what came of it. Written by the server.
  social_connected_at            timestamptz,
  social_connected_via           text,
  social_access_ends_at          timestamptz,
  social_portfolio_id            text,
  social_pages                   jsonb not null default '[]'::jsonb,
  social_notice                  text,
  social_disconnected_at         timestamptz,
  social_disconnect_reason       text,

  -- The business's own privacy policy for its customers, and the platform's terms it accepted
  privacy_policy_url             text,
  terms_version                  text,
  terms_accepted_at              timestamptz,
  terms_accepted_by              uuid references auth.users (id) on delete set null,
  terms_accepted_email           text,

  -- Supabase Vault references, written only by the functions that store secrets
  whatsapp_token_vault_id        uuid,
  whatsapp_pin_vault_id          uuid,
  social_token_vault_id          uuid,

  -- Connection health, written by the server-side health check
  token_status                   public.meta_token_status not null default 'unknown',
  token_expires_at               timestamptz,
  token_scopes                   text[] not null default '{}',
  health_checked_at              timestamptz,
  health_check_result            jsonb,

  created_at                     timestamptz not null default now(),
  updated_at                     timestamptz not null default now(),

  constraint business_settings_whatsapp_phone_number_id_key unique (whatsapp_phone_number_id),
  constraint business_settings_facebook_page_id_key unique (facebook_page_id),
  constraint business_settings_instagram_business_account_id_key unique (instagram_business_account_id),
  constraint business_settings_business_name_valid check (
    business_name = btrim(business_name) and char_length(business_name) between 1 and 120 and business_name !~ '[[:cntrl:]]'
  ),
  constraint business_settings_whatsapp_connected_via_valid check (whatsapp_connected_via in ('signup', 'manual')),
  constraint business_settings_whatsapp_setup_object check (jsonb_typeof(whatsapp_setup) = 'object'),
  constraint business_settings_social_connected_via_valid check (social_connected_via in ('login', 'manual')),
  constraint business_settings_social_pages_array check (jsonb_typeof(social_pages) = 'array'),
  constraint business_settings_privacy_policy_url_valid check (privacy_policy_url ~ '^https://[^[:space:]]+$' and char_length(privacy_policy_url) <= 500),
  constraint business_settings_terms_accepted check ((terms_version is null) = (terms_accepted_at is null)),
  constraint business_settings_customer_language_valid check (customer_language in ('en', 'fr')),
  constraint business_settings_timezone_valid check (private.is_valid_timezone(timezone)),
  constraint business_settings_phone_region_format check (default_phone_region ~ '^[A-Z]{2}$'),
  constraint business_settings_business_hours_object check (jsonb_typeof(business_hours) = 'object')
);

comment on table public.business_settings is
  'One row per business: profile, Meta asset IDs, Vault references for its access tokens and connection health.';
comment on column public.business_settings.timezone is
  'IANA zone used for availability rules, routine send times and calendar rendering.';
comment on column public.business_settings.default_phone_region is
  'ISO 3166-1 alpha-2 region used to normalise local-format numbers to E.164 (CSV import, manual entry).';
comment on column public.business_settings.business_hours is
  'Public opening hours, e.g. {"mon": [{"open": "09:00", "close": "17:00"}]}. Bookable slots come from availability_rules.';
comment on column public.business_settings.service_names is
  'Services offered in the booking flow; stored on appointments.service_name.';
comment on column public.business_settings.opt_out_keywords is
  'Inbound messages that equal one of these (ignoring case, accents, spacing and punctuation) set contacts.marketing_opt_in = false.';
comment on column public.business_settings.customer_language is
  'Language of what the app writes to customers (en, fr): WhatsApp texts, booking lists, the standard templates, dates in reminders.';
comment on column public.business_settings.templates_to_switch is
  'Standard templates whose uses still move to customer_language once Meta approves them (* = all). Set when the language changes; see adopt_standard_templates.';
comment on column public.business_settings.welcome_flow_id is
  'Optional WhatsApp Flow ID used by the new-lead onboarding flow.';
comment on column public.business_settings.whatsapp_connected_via is
  'signup: by its owner, in Meta''s sign-up window. manual: by a platform admin, with an access token.';
comment on column public.business_settings.whatsapp_access_ends_at is
  'When the WhatsApp access token expires. Null: never.';
comment on column public.business_settings.whatsapp_on_business_app is
  'The number is also used in the WhatsApp Business app on a phone.';
comment on column public.business_settings.whatsapp_setup is
  'What the server has done for the connection, step by step: {"subscribe": "done", "templates": {"error": "…"}}.';
comment on column public.business_settings.whatsapp_notice is
  'What Meta has told about the account (e.g. a restriction). Null when all is well.';
comment on column public.business_settings.social_connected_via is
  'login: by its owner, in Meta''s login window. manual: by a platform admin, with an access token.';
comment on column public.business_settings.social_access_ends_at is
  'When the Facebook and Instagram access token expires. Null: never, or not known.';
comment on column public.business_settings.social_portfolio_id is
  'The business portfolio at Meta that gave the access (login only): Meta names it when the access is removed there.';
comment on column public.business_settings.social_pages is
  'The Pages the access reaches, with the Instagram account linked to each: [{"id", "name", "instagram": {"id", "username"} | null}].';
comment on column public.business_settings.social_notice is
  'What changed at Meta about the Page or Instagram account (e.g. no longer shared). Null when all is well.';
comment on column public.business_settings.privacy_policy_url is
  'The business''s own privacy policy for its customers (WhatsApp''s terms require one).';
comment on column public.business_settings.terms_version is
  'The version of the platform''s Terms of Service the business accepted, through its owner (terms_accepted_by).';
comment on column public.business_settings.whatsapp_token_vault_id is
  'vault.secrets id of the access token for the business''s WhatsApp account. Never store the token itself in this table.';
comment on column public.business_settings.whatsapp_pin_vault_id is
  'vault.secrets id of the number''s two-step verification PIN.';
comment on column public.business_settings.social_token_vault_id is
  'vault.secrets id of the access token for the business''s Facebook Page and Instagram account.';
comment on column public.business_settings.health_check_result is
  'Raw diagnostics from the last /debug_token and /me check (granted permissions, asset reachability).';

-- -----------------------------------------------------------------------------
-- 3.2  contacts (Module B)
-- -----------------------------------------------------------------------------
create table public.contacts (
  id                           uuid primary key default gen_random_uuid(),
  business_id                  uuid not null default private.current_business_id() references public.businesses (id) on delete cascade,
  full_name                    text,
  first_name                   text generated always as (nullif(split_part(btrim(full_name), ' ', 1), '')) stored,
  phone_e164                   text not null,
  wa_id                        text,
  whatsapp_profile_name        text,
  email                        text,
  birth_date                   date,
  special_date                 date,
  special_date_label           text,
  tags                         text[] not null default '{}',
  notes                        text,
  marketing_opt_in             boolean not null default false,
  marketing_opt_in_changed_at  timestamptz,
  last_customer_message_at     timestamptz,
  created_at                   timestamptz not null default now(),
  updated_at                   timestamptz not null default now(),

  constraint contacts_business_id_id_key unique (business_id, id),
  constraint contacts_phone_e164_key unique (business_id, phone_e164),
  constraint contacts_wa_id_key unique (business_id, wa_id),
  constraint contacts_phone_e164_format check (phone_e164 ~ '^\+[1-9][0-9]{6,14}$'),
  constraint contacts_email_format check (email ~* '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$')
);

create index contacts_tags_idx on public.contacts using gin (tags);
create index contacts_birthday_idx on public.contacts
  (business_id, (extract(month from birth_date)), (extract(day from birth_date)))
  where birth_date is not null;
create index contacts_special_date_idx on public.contacts
  (business_id, (extract(month from special_date)), (extract(day from special_date)))
  where special_date is not null;

comment on table public.contacts is
  'CRM directory of each business. Unknown WhatsApp senders are created here automatically as "New Lead".';
comment on column public.contacts.full_name is
  'Nullable so auto-captured leads can exist before the welcome flow collects their name.';
comment on column public.contacts.first_name is
  'Generated from full_name; available to template variable mapping (e.g. {{1}} -> contact.first_name).';
comment on column public.contacts.phone_e164 is
  'E.164 number (+<country code><number>). Normalise before writing; the check constraint rejects anything else.';
comment on column public.contacts.wa_id is
  'WhatsApp ID reported by Meta. Can differ from phone_e164 in some countries; use it for matching inbound messages.';
comment on column public.contacts.tags is
  'Segments such as VIP, New Lead, Regular. Trimmed, de-duplicated and sorted on write.';
comment on column public.contacts.marketing_opt_in is
  'Required for marketing sends. Defaults to false (explicit consent); cleared automatically by opt-out keywords.';
comment on column public.contacts.marketing_opt_in_changed_at is
  'Consent audit timestamp, maintained by trigger.';
comment on column public.contacts.last_customer_message_at is
  'Time of the customer''s latest inbound message. The 24-hour free-form window is open while now() < this + 24 hours.';

-- -----------------------------------------------------------------------------
-- 3.3  conversations (Module C) - one WhatsApp thread per contact
-- -----------------------------------------------------------------------------
create table public.conversations (
  id                      uuid primary key default gen_random_uuid(),
  business_id             uuid not null default private.current_business_id() references public.businesses (id) on delete cascade,
  contact_id              uuid not null,
  last_message_at         timestamptz,
  last_message_preview    text,
  last_message_direction  public.message_direction,
  unread_count            integer not null default 0,
  is_archived             boolean not null default false,
  created_at              timestamptz not null default now(),
  updated_at              timestamptz not null default now(),

  constraint conversations_business_id_id_key unique (business_id, id),
  constraint conversations_contact_id_key unique (business_id, contact_id),
  constraint conversations_contact_id_fkey foreign key (business_id, contact_id)
    references public.contacts (business_id, id) on delete cascade,
  constraint conversations_unread_count_non_negative check (unread_count >= 0)
);

create index conversations_inbox_idx on public.conversations (business_id, is_archived, last_message_at desc nulls last);

comment on table public.conversations is
  'Inbox threads. last_message_*, unread_count and is_archived are maintained by triggers on messages.';

-- -----------------------------------------------------------------------------
-- 3.4  whatsapp_templates (Module D) - cache of templates synced from Meta
-- -----------------------------------------------------------------------------
create table public.whatsapp_templates (
  id                uuid primary key default gen_random_uuid(),
  business_id       uuid not null default private.current_business_id() references public.businesses (id) on delete cascade,
  meta_template_id  text not null,
  name              text not null,
  language          text not null,
  category          public.template_category not null,
  status            public.template_status not null,
  components_json   jsonb not null default '[]'::jsonb,
  variables         jsonb not null default '[]'::jsonb,
  last_synced_at    timestamptz not null default now(),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),

  constraint whatsapp_templates_business_id_id_key unique (business_id, id),
  constraint whatsapp_templates_meta_template_id_key unique (business_id, meta_template_id),
  constraint whatsapp_templates_components_array check (jsonb_typeof(components_json) = 'array'),
  constraint whatsapp_templates_variables_array check (jsonb_typeof(variables) = 'array')
);

create index whatsapp_templates_name_language_idx on public.whatsapp_templates (business_id, name, language);
-- Template webhooks name the template, not the business.
create index whatsapp_templates_meta_template_id_idx on public.whatsapp_templates (meta_template_id);

comment on table public.whatsapp_templates is
  'Read-only mirror of Meta message templates, written by the server-side sync. Templates removed on Meta should be marked status = deleted, not deleted (campaigns and routines reference them).';
comment on column public.whatsapp_templates.components_json is
  'The "components" array exactly as returned by the Graph API.';
comment on column public.whatsapp_templates.variables is
  'Parsed placeholders, e.g. [{"component": "body", "key": "1", "example": "Jane"}].';

-- -----------------------------------------------------------------------------
-- 3.5  campaigns (Module D)
-- -----------------------------------------------------------------------------
create table public.campaigns (
  id                uuid primary key default gen_random_uuid(),
  business_id       uuid not null default private.current_business_id() references public.businesses (id) on delete cascade,
  name              text not null,
  template_id       uuid not null,
  variable_mapping  jsonb not null default '{}'::jsonb,
  target_tags       text[] not null default '{}',
  scheduled_for     timestamptz,
  status            public.campaign_status not null default 'draft',
  started_at        timestamptz,
  completed_at      timestamptz,
  recipients_total  integer not null default 0,
  sent_count        integer not null default 0,
  delivered_count   integer not null default 0,
  read_count        integer not null default 0,
  failed_count      integer not null default 0,
  skipped_count     integer not null default 0,
  last_error        text,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),

  constraint campaigns_business_id_id_key unique (business_id, id),
  constraint campaigns_template_id_fkey foreign key (business_id, template_id)
    references public.whatsapp_templates (business_id, id),
  constraint campaigns_name_not_blank check (btrim(name) <> ''),
  constraint campaigns_variable_mapping_valid check (private.is_variable_mapping(variable_mapping)),
  constraint campaigns_scheduled_requires_time check (status <> 'scheduled' or scheduled_for is not null)
);

create index campaigns_template_id_idx on public.campaigns (template_id);
create index campaigns_due_idx on public.campaigns (scheduled_for) where status = 'scheduled';

comment on table public.campaigns is
  'WhatsApp template broadcasts. Recipients are always restricted to contacts with marketing_opt_in = true.';
comment on column public.campaigns.variable_mapping is
  'Template placeholder -> value source, e.g. {"body": {"1": {"source": "contact", "field": "first_name", "fallback": "there"}}}.';
comment on column public.campaigns.target_tags is
  'Recipients must carry at least one of these tags. Empty array = every opted-in contact.';
comment on column public.campaigns.scheduled_for is
  'When the worker should start sending. Use now() for "send immediately".';
comment on column public.campaigns.sent_count is
  'Delivery metrics (recipients_total .. skipped_count) are rolled up from campaign_recipients by trigger.';

-- -----------------------------------------------------------------------------
-- 3.6  automation_routines (Modules D, E, F)
-- -----------------------------------------------------------------------------
create table public.automation_routines (
  id                uuid primary key default gen_random_uuid(),
  business_id       uuid not null default private.current_business_id() references public.businesses (id) on delete cascade,
  name              text not null,
  type              public.routine_type not null,
  template_id       uuid,
  variable_mapping  jsonb not null default '{}'::jsonb,
  send_time         time,
  offset_hours      integer,
  is_active         boolean not null default false,
  last_run_at       timestamptz,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),

  constraint automation_routines_business_id_id_key unique (business_id, id),
  constraint automation_routines_template_id_fkey foreign key (business_id, template_id)
    references public.whatsapp_templates (business_id, id),
  constraint automation_routines_name_not_blank check (btrim(name) <> ''),
  constraint automation_routines_variable_mapping_valid check (private.is_variable_mapping(variable_mapping)),
  constraint automation_routines_offset_range check (offset_hours between 0 and 720),
  constraint automation_routines_trigger_config check (
    case
      when type in ('birthday', 'special_date') then send_time is not null
      else offset_hours is not null
    end
  ),
  constraint automation_routines_active_requires_template check (not is_active or template_id is not null)
);

create index automation_routines_template_id_idx on public.automation_routines (template_id)
  where template_id is not null;

comment on table public.automation_routines is
  'Recurring automated sends. Per-recipient idempotency is enforced by messages.dedupe_key.';
comment on column public.automation_routines.send_time is
  'birthday / special_date: local time of day (business_settings.timezone) at which matching contacts are messaged.';
comment on column public.automation_routines.offset_hours is
  'appointment_reminder: hours before start_time. review_request: hours after the appointment is completed.';
comment on column public.automation_routines.last_run_at is
  'Last completed run; lets the worker run each daily routine once per day.';

-- -----------------------------------------------------------------------------
-- 3.7  availability_rules (Module E) - recurring weekly bookable windows
-- -----------------------------------------------------------------------------
create table public.availability_rules (
  id                  uuid primary key default gen_random_uuid(),
  business_id         uuid not null default private.current_business_id() references public.businesses (id) on delete cascade,
  day_of_week         smallint not null,
  start_time          time not null,
  end_time            time not null,
  slot_duration_mins  integer not null default 30,
  buffer_mins         integer not null default 0,
  is_active           boolean not null default true,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),

  constraint availability_rules_day_of_week_range check (day_of_week between 0 and 6),
  constraint availability_rules_window check (end_time > start_time),
  constraint availability_rules_slot_duration_range check (slot_duration_mins between 5 and 480),
  constraint availability_rules_buffer_range check (buffer_mins between 0 and 240),
  constraint availability_rules_slot_fits_window check ((end_time - start_time) >= make_interval(mins => slot_duration_mins))
);

create index availability_rules_day_of_week_idx on public.availability_rules (business_id, day_of_week) where is_active;

comment on table public.availability_rules is
  'Bookable windows in business-local time. Several rows per day are allowed (e.g. split shifts around a lunch break).';
comment on column public.availability_rules.day_of_week is
  '0 = Sunday ... 6 = Saturday (same as JavaScript Date.getDay() and extract(dow ...)).';
comment on column public.availability_rules.buffer_mins is
  'Gap left free after each slot.';

-- -----------------------------------------------------------------------------
-- 3.8  blocked_dates (Module E) - holidays / closures, inclusive date ranges
-- -----------------------------------------------------------------------------
create table public.blocked_dates (
  id          uuid primary key default gen_random_uuid(),
  business_id uuid not null default private.current_business_id() references public.businesses (id) on delete cascade,
  start_date  date not null,
  end_date    date not null,
  reason      text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),

  constraint blocked_dates_range check (end_date >= start_date)
);

create index blocked_dates_range_idx on public.blocked_dates (business_id, start_date, end_date);

comment on table public.blocked_dates is
  'Whole days on which no slots are offered. start_date and end_date are both inclusive (business-local dates).';

-- -----------------------------------------------------------------------------
-- 3.9  appointments (Module E)
-- -----------------------------------------------------------------------------
create table public.appointments (
  id             uuid primary key default gen_random_uuid(),
  business_id    uuid not null default private.current_business_id() references public.businesses (id) on delete cascade,
  contact_id     uuid not null,
  service_name   text,
  start_time     timestamptz not null,
  end_time       timestamptz not null,
  status         public.appointment_status not null default 'pending',
  source         public.appointment_source not null default 'manual',
  reminder_sent  boolean not null default false,
  completed_at   timestamptz,
  notes          text,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),

  constraint appointments_business_id_id_key unique (business_id, id),
  constraint appointments_contact_id_fkey foreign key (business_id, contact_id)
    references public.contacts (business_id, id) on delete cascade,
  constraint appointments_time_range check (end_time > start_time),
  constraint appointments_calendar_range check (start_time >= '2000-01-01' and end_time < '2200-01-01'),
  -- One booking at a time per business: pending/confirmed appointments may not overlap.
  -- Also closes the race between two customers booking the same WhatsApp slot.
  constraint appointments_no_overlap exclude using gist (
    business_id with =,
    tstzrange(start_time, end_time, '[)') with &&
  ) where (status in ('pending', 'confirmed'))
);

create index appointments_start_time_idx on public.appointments (business_id, start_time);
create index appointments_contact_id_idx on public.appointments (contact_id);
create index appointments_completed_at_idx on public.appointments (completed_at) where status = 'completed';

comment on table public.appointments is
  'Bookings. Active (pending/confirmed) appointments of a business cannot overlap; conflicting inserts fail with SQLSTATE 23P01.';
comment on column public.appointments.reminder_sent is
  'True once a reminder has gone out for the current start_time; reset automatically when the appointment is rescheduled.';
comment on column public.appointments.completed_at is
  'Set automatically when status becomes completed; anchors review_request routines.';

-- -----------------------------------------------------------------------------
-- 3.10 messages (Module C) - every inbound and outbound WhatsApp message
-- -----------------------------------------------------------------------------
create table public.messages (
  id                     uuid primary key default gen_random_uuid(),
  business_id            uuid not null default private.current_business_id() references public.businesses (id) on delete cascade,
  conversation_id        uuid not null,
  wamid                  text,
  direction              public.message_direction not null,
  type                   public.message_type not null default 'text',
  content                text,
  media_url              text,
  payload                jsonb not null default '{}'::jsonb,
  status                 public.message_status not null,
  error_code             integer,
  error_message          text,
  context_wamid          text,
  template_id            uuid,
  campaign_id            uuid,
  automation_routine_id  uuid,
  appointment_id         uuid,
  dedupe_key             text,
  message_at             timestamptz not null default now(),
  sent_at                timestamptz,
  delivered_at           timestamptz,
  read_at                timestamptz,
  failed_at              timestamptz,
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now(),

  constraint messages_business_id_id_key unique (business_id, id),
  constraint messages_conversation_id_fkey foreign key (business_id, conversation_id)
    references public.conversations (business_id, id) on delete cascade,
  constraint messages_template_id_fkey foreign key (business_id, template_id)
    references public.whatsapp_templates (business_id, id) on delete set null (template_id),
  constraint messages_campaign_id_fkey foreign key (business_id, campaign_id)
    references public.campaigns (business_id, id) on delete set null (campaign_id),
  constraint messages_automation_routine_id_fkey foreign key (business_id, automation_routine_id)
    references public.automation_routines (business_id, id) on delete set null (automation_routine_id),
  constraint messages_appointment_id_fkey foreign key (business_id, appointment_id)
    references public.appointments (business_id, id) on delete set null (appointment_id),
  constraint messages_wamid_key unique (business_id, wamid),
  constraint messages_dedupe_key_key unique (business_id, dedupe_key),
  constraint messages_payload_object check (jsonb_typeof(payload) = 'object'),
  constraint messages_status_matches_direction check (
       (direction = 'inbound'  and status in ('received', 'read'))
    or (direction = 'outbound' and status <> 'received')
  )
);

create index messages_conversation_timeline_idx on public.messages (conversation_id, message_at desc);
create index messages_template_id_idx on public.messages (template_id) where template_id is not null;
create index messages_campaign_id_idx on public.messages (campaign_id) where campaign_id is not null;
create index messages_automation_routine_id_idx on public.messages (automation_routine_id)
  where automation_routine_id is not null;
create index messages_appointment_id_idx on public.messages (appointment_id) where appointment_id is not null;

comment on table public.messages is
  'WhatsApp message log and outbox. Status only moves forward; lifecycle timestamps are maintained by trigger.';
comment on column public.messages.wamid is
  'Meta message ID. Null while an outbound message is still pending.';
comment on column public.messages.content is
  'Human-readable text: body, caption, button title or the rendered template text.';
comment on column public.messages.media_url is
  'Supabase Storage path or URL of the attachment (bucket whatsapp-media).';
comment on column public.messages.payload is
  'Raw Meta message object (webhook payload for inbound, request body for outbound).';
comment on column public.messages.context_wamid is
  'wamid of the message this one replies to (quoted replies, button and list replies).';
comment on column public.messages.dedupe_key is
  'Idempotency key for automated sends, e.g. birthday:<routine_id>:<contact_id>:2026. A duplicate insert is rejected.';
comment on column public.messages.message_at is
  'When the message was sent or received (Meta timestamp for inbound). Thread ordering key.';

-- -----------------------------------------------------------------------------
-- 3.11 campaign_recipients (Module D) - per-recipient delivery ledger
-- -----------------------------------------------------------------------------
create table public.campaign_recipients (
  id             uuid primary key default gen_random_uuid(),
  business_id    uuid not null default private.current_business_id() references public.businesses (id) on delete cascade,
  campaign_id    uuid not null,
  contact_id     uuid,
  message_id     uuid,
  status         public.recipient_status not null default 'pending',
  attempts       smallint not null default 0,
  error_code     integer,
  error_message  text,
  sent_at        timestamptz,
  delivered_at   timestamptz,
  read_at        timestamptz,
  failed_at      timestamptz,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),

  constraint campaign_recipients_campaign_id_fkey foreign key (business_id, campaign_id)
    references public.campaigns (business_id, id) on delete cascade,
  constraint campaign_recipients_contact_id_fkey foreign key (business_id, contact_id)
    references public.contacts (business_id, id) on delete set null (contact_id),
  -- Deferred: deleting a contact cascades to its messages while also nulling
  -- contact_id here; checking message_id at commit lets both cascades settle.
  constraint campaign_recipients_message_id_fkey foreign key (business_id, message_id)
    references public.messages (business_id, id) on delete set null (message_id) deferrable initially deferred,
  constraint campaign_recipients_campaign_contact_key unique (campaign_id, contact_id)
);

create index campaign_recipients_business_id_idx on public.campaign_recipients (business_id);

create index campaign_recipients_campaign_status_idx on public.campaign_recipients (campaign_id, status);
create unique index campaign_recipients_message_id_key on public.campaign_recipients (message_id)
  where message_id is not null;
create index campaign_recipients_contact_id_idx on public.campaign_recipients (contact_id)
  where contact_id is not null;

comment on table public.campaign_recipients is
  'One row per contact targeted by a campaign. Status mirrors the linked message; rows survive contact deletion anonymised.';
comment on column public.campaign_recipients.error_message is
  'Meta error for failed rows, or the reason a row was skipped (e.g. opted out before sending).';

-- -----------------------------------------------------------------------------
-- 3.12 reviews (Module F)
-- -----------------------------------------------------------------------------
create table public.reviews (
  id              uuid primary key default gen_random_uuid(),
  business_id     uuid not null default private.current_business_id() references public.businesses (id) on delete cascade,
  contact_id      uuid not null,
  appointment_id  uuid,
  rating          smallint not null,
  comment         text,
  source          public.review_source not null default 'whatsapp',
  resolved_at     timestamptz,
  resolved        boolean generated always as (resolved_at is not null) stored,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),

  constraint reviews_contact_id_fkey foreign key (business_id, contact_id)
    references public.contacts (business_id, id) on delete cascade,
  constraint reviews_appointment_id_fkey foreign key (business_id, appointment_id)
    references public.appointments (business_id, id) on delete set null (appointment_id),
  constraint reviews_rating_range check (rating between 1 and 5),
  constraint reviews_appointment_id_key unique (business_id, appointment_id)
);

create index reviews_contact_id_idx on public.reviews (contact_id);
create index reviews_created_at_idx on public.reviews (business_id, created_at desc);
create index reviews_unresolved_idx on public.reviews (business_id, rating, created_at desc) where resolved_at is null;

comment on table public.reviews is
  'Customer ratings (1-5) and feedback. At most one review per appointment.';
comment on column public.reviews.resolved is
  'Generated: true when resolved_at is set. Resolve by setting resolved_at = now(); reopen by clearing it.';

-- -----------------------------------------------------------------------------
-- 3.13 social_posts (Module G)
-- -----------------------------------------------------------------------------
create table public.social_posts (
  id               uuid primary key default gen_random_uuid(),
  business_id      uuid not null default private.current_business_id() references public.businesses (id) on delete cascade,
  platforms        text[] not null default '{}',
  caption          text,
  media_urls       text[] not null default '{}',
  scheduled_for    timestamptz,
  status           public.social_post_status not null default 'draft',
  fb_post_id       text,
  ig_container_id  text,
  ig_media_id      text,
  published_at     timestamptz,
  attempts         smallint not null default 0,
  last_attempt_at  timestamptz,
  error_log        text,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),

  constraint social_posts_platforms_valid check (platforms <@ array['facebook', 'instagram']::text[]),
  constraint social_posts_media_limit check (cardinality(media_urls) <= 10),
  -- Drafts may be incomplete; everything past draft must be publishable.
  constraint social_posts_platforms_required check (status = 'draft' or cardinality(platforms) > 0),
  constraint social_posts_has_content check (
    status = 'draft' or cardinality(media_urls) > 0 or btrim(coalesce(caption, '')) <> ''
  ),
  constraint social_posts_instagram_requires_media check (
    status = 'draft' or not ('instagram' = any (platforms)) or cardinality(media_urls) > 0
  ),
  constraint social_posts_instagram_caption_limit check (
    status = 'draft' or not ('instagram' = any (platforms)) or char_length(coalesce(caption, '')) <= 2200
  ),
  constraint social_posts_scheduled_requires_time check (status <> 'scheduled' or scheduled_for is not null)
);

create index social_posts_due_idx on public.social_posts (scheduled_for) where status = 'scheduled';
create index social_posts_scheduled_for_idx on public.social_posts (business_id, scheduled_for);

comment on table public.social_posts is
  'Facebook Page / Instagram Business posts (draft -> scheduled -> publishing -> published | failed).';
comment on column public.social_posts.media_urls is
  'Public URLs in the social-media Storage bucket (Meta fetches them). Up to 10 items (Instagram carousel limit).';
comment on column public.social_posts.ig_container_id is
  'Instagram media container awaiting status FINISHED before /media_publish; lets the worker poll across runs.';
comment on column public.social_posts.attempts is
  'Publish attempts so far; last_attempt_at doubles as the worker''s claim timestamp.';


-- =============================================================================
-- 4. Triggers
-- =============================================================================

-- 4.1 updated_at on every table ------------------------------------------------
create trigger set_updated_at before update on public.businesses          for each row execute function private.set_updated_at();
create trigger set_updated_at before update on public.platform_settings   for each row execute function private.set_updated_at();
create trigger set_updated_at before update on public.business_settings   for each row execute function private.set_updated_at();
create trigger set_updated_at before update on public.contacts            for each row execute function private.set_updated_at();
create trigger set_updated_at before update on public.conversations       for each row execute function private.set_updated_at();
create trigger set_updated_at before update on public.whatsapp_templates  for each row execute function private.set_updated_at();
create trigger set_updated_at before update on public.campaigns           for each row execute function private.set_updated_at();
create trigger set_updated_at before update on public.automation_routines for each row execute function private.set_updated_at();
create trigger set_updated_at before update on public.availability_rules  for each row execute function private.set_updated_at();
create trigger set_updated_at before update on public.blocked_dates       for each row execute function private.set_updated_at();
create trigger set_updated_at before update on public.appointments        for each row execute function private.set_updated_at();
create trigger set_updated_at before update on public.messages            for each row execute function private.set_updated_at();
create trigger set_updated_at before update on public.campaign_recipients for each row execute function private.set_updated_at();
create trigger set_updated_at before update on public.reviews             for each row execute function private.set_updated_at();
create trigger set_updated_at before update on public.social_posts        for each row execute function private.set_updated_at();

-- 4.1b business_id: rows of a customer belong to that customer's business,
-- and no row ever moves to another business ------------------------------------
-- A business_id given with the row must be that one: the caller mixed up two.
create or replace function private.business_of_parent(p_given uuid, p_parent uuid, p_what text)
returns uuid
language plpgsql
immutable
set search_path = ''
as $$
begin
  if p_given is distinct from p_parent and p_given is not null then
    raise exception 'The % belongs to another business', p_what using errcode = 'foreign_key_violation';
  end if;
  return p_parent;
end;
$$;

create or replace function private.set_business_from_contact()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_business_id uuid;
begin
  select c.business_id into v_business_id from public.contacts c where c.id = new.contact_id;
  if found then
    new.business_id := private.business_of_parent(new.business_id, v_business_id, 'contact');
  end if; -- otherwise the foreign key says what is wrong
  return new;
end;
$$;

create or replace function private.set_business_from_conversation()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_business_id uuid;
begin
  select c.business_id into v_business_id from public.conversations c where c.id = new.conversation_id;
  if found then
    new.business_id := private.business_of_parent(new.business_id, v_business_id, 'conversation');
  end if;
  return new;
end;
$$;

create or replace function private.set_business_from_campaign()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_business_id uuid;
begin
  select c.business_id into v_business_id from public.campaigns c where c.id = new.campaign_id;
  if found then
    new.business_id := private.business_of_parent(new.business_id, v_business_id, 'campaign');
  end if;
  return new;
end;
$$;

create trigger set_business before insert on public.conversations       for each row execute function private.set_business_from_contact();
create trigger set_business before insert on public.appointments        for each row execute function private.set_business_from_contact();
create trigger set_business before insert on public.reviews             for each row execute function private.set_business_from_contact();
create trigger set_business before insert on public.messages            for each row execute function private.set_business_from_conversation();
create trigger set_business before insert on public.campaign_recipients for each row execute function private.set_business_from_campaign();

create or replace function private.keep_business()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'A row cannot move to another business' using errcode = 'check_violation';
end;
$$;

do $$
declare
  v_table text;
begin
  foreach v_table in array array[
    'business_settings', 'contacts', 'conversations', 'whatsapp_templates', 'campaigns', 'automation_routines',
    'availability_rules', 'blocked_dates', 'appointments', 'messages', 'campaign_recipients', 'reviews', 'social_posts'
  ] loop
    execute format(
      'create trigger keep_business before update of business_id on public.%I for each row
         when (new.business_id is distinct from old.business_id) execute function private.keep_business()', v_table);
  end loop;
end;
$$;

-- 4.1c businesses: each starts with its settings and the usual routines, all
-- inactive until a template is chosen -------------------------------------------
create or replace function private.seed_business()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.business_settings (business_id, business_name) values (new.id, new.name);

  insert into public.automation_routines (business_id, name, type, send_time, offset_hours) values
    (new.id, 'Birthday greeting',                          'birthday',             '09:00', null),
    (new.id, 'Special date greeting',                      'special_date',         '09:00', null),
    (new.id, 'Appointment reminder - 24 hours before',     'appointment_reminder', null,    24),
    (new.id, 'Appointment reminder - 2 hours before',      'appointment_reminder', null,    2),
    (new.id, 'Review request - 2 hours after appointment', 'review_request',       null,    2);

  return null;
end;
$$;

create trigger seed_business
  after insert on public.businesses
  for each row execute function private.seed_business();

-- The name in the settings is the business's name everywhere.
create or replace function private.sync_business_name()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.businesses b
     set name = new.business_name
   where b.id = new.business_id
     and b.name is distinct from new.business_name;
  return null;
end;
$$;

create trigger sync_business_name
  after update of business_name on public.business_settings
  for each row
  when (btrim(coalesce(new.business_name, '')) <> '' and new.business_name is distinct from old.business_name)
  execute function private.sync_business_name();

-- Another language for customers: the standard templates in use move to it, each
-- once Meta has approved it (public.adopt_standard_templates).
create or replace function private.note_language_change()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.templates_to_switch := array['*'];
  return new;
end;
$$;

create trigger business_settings_language_change
  before update of customer_language on public.business_settings
  for each row
  when (new.customer_language is distinct from old.customer_language)
  execute function private.note_language_change();

create or replace function private.forget_secret(p_id uuid)
returns void
language plpgsql
set search_path = ''
as $$
begin
  if p_id is null then
    return;
  end if;
  begin
    delete from vault.secrets s where s.id = p_id;
  exception when insufficient_privilege then
    perform vault.update_secret(p_id, 'deleted'); -- the row stays, its value is gone
  end;
end;
$$;

-- A deleted business takes its secrets with it.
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
  return null;
end;
$$;

create trigger delete_business_secrets
  after delete on public.business_settings
  for each row execute function private.delete_business_secrets();

-- 4.2 contacts: normalise input and keep a consent timestamp ------------------
create or replace function private.contacts_normalize()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.full_name := nullif(btrim(new.full_name), '');
  new.email     := nullif(lower(btrim(new.email)), '');
  new.tags      := coalesce(
    (select array_agg(distinct btrim(tag) order by btrim(tag))
       from unnest(new.tags) as tag
      where btrim(tag) <> ''),
    '{}'::text[]
  );

  if tg_op = 'INSERT' then
    if new.marketing_opt_in then
      new.marketing_opt_in_changed_at := coalesce(new.marketing_opt_in_changed_at, now());
    end if;
  elsif new.marketing_opt_in is distinct from old.marketing_opt_in then
    new.marketing_opt_in_changed_at := now();
  end if;

  return new;
end;
$$;

create trigger contacts_normalize
  before insert or update on public.contacts
  for each row execute function private.contacts_normalize();

-- 4.3 messages: status only moves forward; lifecycle timestamps ----------------
create or replace function private.messages_status_lifecycle()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_old_rank integer;
  v_new_rank integer;
begin
  if tg_op = 'UPDATE' then
    -- Meta status webhooks can arrive out of order: never move backwards.
    -- 'failed' ranks below 'delivered'/'read' because delivery evidence wins.
    v_old_rank := case old.status when 'sent' then 1 when 'failed' then 2 when 'delivered' then 3 when 'read' then 4 else 0 end;
    v_new_rank := case new.status when 'sent' then 1 when 'failed' then 2 when 'delivered' then 3 when 'read' then 4 else 0 end;
    if v_new_rank < v_old_rank then
      new.status := old.status;
    end if;

    -- Keep the earliest known time of every lifecycle event.
    new.sent_at      := least(old.sent_at, new.sent_at);
    new.delivered_at := least(old.delivered_at, new.delivered_at);
    new.read_at      := least(old.read_at, new.read_at);
    new.failed_at    := least(old.failed_at, new.failed_at);
  end if;

  -- Stamp the current status when the writer did not pass Meta's event time.
  case new.status
    when 'sent'      then new.sent_at      := coalesce(new.sent_at, now());
    when 'delivered' then new.delivered_at := coalesce(new.delivered_at, now());
    when 'read'      then new.read_at      := coalesce(new.read_at, now());
    when 'failed'    then new.failed_at    := coalesce(new.failed_at, now());
    else null;
  end case;

  -- Read implies delivered, delivered implies sent (Meta may skip a status).
  if new.direction = 'outbound' then
    new.delivered_at := coalesce(new.delivered_at, new.read_at);
    new.sent_at      := coalesce(new.sent_at, new.delivered_at);
  end if;

  return new;
end;
$$;

create trigger messages_status_lifecycle
  before insert or update on public.messages
  for each row execute function private.messages_status_lifecycle();

-- 4.4 messages: keep the inbox thread and the 24-hour window anchor current ---
create or replace function private.messages_sync_inbox()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_contact_id uuid;
begin
  -- An older message delivered late must not replace the thread preview.
  update public.conversations c
     set last_message_at        = case when c.last_message_at is null or new.message_at >= c.last_message_at
                                       then new.message_at else c.last_message_at end,
         last_message_preview   = case when c.last_message_at is null or new.message_at >= c.last_message_at
                                       then left(coalesce(nullif(btrim(new.content), ''), '[' || new.type::text || ']'), 280)
                                       else c.last_message_preview end,
         last_message_direction = case when c.last_message_at is null or new.message_at >= c.last_message_at
                                       then new.direction else c.last_message_direction end,
         unread_count           = c.unread_count + (new.direction = 'inbound')::integer,
         is_archived            = c.is_archived and new.direction <> 'inbound'
   where c.id = new.conversation_id
  returning c.contact_id into v_contact_id;

  if new.direction = 'inbound' then
    update public.contacts ct
       set last_customer_message_at = new.message_at
     where ct.id = v_contact_id
       and (ct.last_customer_message_at is null or ct.last_customer_message_at < new.message_at);
  end if;

  return null;
end;
$$;

create trigger messages_sync_inbox
  after insert on public.messages
  for each row execute function private.messages_sync_inbox();

-- 4.5 messages: STOP / UNSUBSCRIBE opt-out (compliance, cannot be bypassed) ---
-- A message or keyword as compared: upper case, without accents, punctuation,
-- symbols or extra spaces ("Arrêt !" = ARRET, "Stop…" = STOP). Unicode
-- compatibility decomposition (NFKD) first: accents come apart from their
-- letters and are dropped, no-break spaces become spaces, so the result does not
-- depend on the database's locale for Latin letters (the same as the app's own
-- matching of booking words).
create or replace function private.fold_keyword(p_text text)
returns text
language sql
immutable
parallel safe
set search_path = ''
as $$
  select upper(btrim(regexp_replace(
           regexp_replace(normalize(coalesce(p_text, ''), NFKD), '[\u0300-\u036f]', '', 'g'),
           '[^[:alnum:]]+', ' ', 'g')));
$$;

create or replace function private.messages_opt_out_keywords()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_text text;
begin
  -- Compare ignoring case, accents, surrounding whitespace and punctuation ("Stop!" = STOP, "Arrêt" = ARRET).
  v_text := private.fold_keyword(new.content);
  if v_text = '' then
    return null;
  end if;

  if exists (
    select 1
      from public.business_settings s
     cross join lateral unnest(s.opt_out_keywords) as k(keyword)
     where s.business_id = new.business_id
       and private.fold_keyword(k.keyword) = v_text
  ) then
    update public.contacts ct
       set marketing_opt_in = false
      from public.conversations c
     where c.id = new.conversation_id
       and ct.id = c.contact_id
       and ct.marketing_opt_in;
  end if;

  return null;
end;
$$;

create trigger messages_opt_out_keywords
  after insert on public.messages
  for each row
  when (new.direction = 'inbound' and new.type in ('text', 'button', 'interactive'))
  execute function private.messages_opt_out_keywords();

-- 4.6 messages -> campaign_recipients: mirror delivery status ------------------
create or replace function private.messages_sync_campaign_recipient()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.campaign_recipients r
     set status        = case when new.status in ('sent', 'delivered', 'read', 'failed')
                              then new.status::text::public.recipient_status
                              else r.status end,
         sent_at       = coalesce(new.sent_at, r.sent_at),
         delivered_at  = coalesce(new.delivered_at, r.delivered_at),
         read_at       = coalesce(new.read_at, r.read_at),
         failed_at     = coalesce(new.failed_at, r.failed_at),
         error_code    = case when new.status = 'failed' then new.error_code else r.error_code end,
         error_message = case when new.status = 'failed' then new.error_message else r.error_message end
   where r.message_id = new.id;

  return null;
end;
$$;

create trigger messages_sync_campaign_recipient
  after update on public.messages
  for each row
  when (
    new.campaign_id is not null
    and (old.status, old.sent_at, old.delivered_at, old.read_at, old.failed_at)
        is distinct from (new.status, new.sent_at, new.delivered_at, new.read_at, new.failed_at)
  )
  execute function private.messages_sync_campaign_recipient();

-- 4.7 campaign_recipients -> campaigns: delivery metrics roll-up ---------------
-- Adds the difference, so the counters are correct no matter in which order
-- statuses arrive. Once per statement: an audience of thousands is added (or
-- cancelled) in one.
create or replace function private.campaign_recipients_counted()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_sign  integer := case tg_op when 'INSERT' then 1 else -1 end;
begin
  update public.campaigns c
     set recipients_total = c.recipients_total + v_sign * d.total,
         sent_count       = c.sent_count + v_sign * d.sent,
         delivered_count  = c.delivered_count + v_sign * d.delivered,
         read_count       = c.read_count + v_sign * d.read,
         failed_count     = c.failed_count + v_sign * d.failed,
         skipped_count    = c.skipped_count + v_sign * d.skipped
    from (
      select r.campaign_id, count(*) as total,
             count(r.sent_at) as sent, count(r.delivered_at) as delivered, count(r.read_at) as read,
             count(*) filter (where r.status = 'failed') as failed,
             count(*) filter (where r.status = 'skipped') as skipped
        from counted r -- the rows added, or removed
       group by r.campaign_id
    ) d
   where c.id = d.campaign_id;
  return null;
end;
$$;

create or replace function private.campaign_recipients_changed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.campaigns c
     set sent_count      = c.sent_count + d.sent,
         delivered_count = c.delivered_count + d.delivered,
         read_count      = c.read_count + d.read,
         failed_count    = c.failed_count + d.failed,
         skipped_count   = c.skipped_count + d.skipped
    from (
      select r.campaign_id,
             sum(r.sign * (r.sent_at is not null)::integer) as sent,
             sum(r.sign * (r.delivered_at is not null)::integer) as delivered,
             sum(r.sign * (r.read_at is not null)::integer) as read,
             sum(r.sign * (r.status = 'failed')::integer) as failed,
             sum(r.sign * (r.status = 'skipped')::integer) as skipped
        from (
          select 1 as sign, n.campaign_id, n.status, n.sent_at, n.delivered_at, n.read_at from changed n
          union all
          select -1, o.campaign_id, o.status, o.sent_at, o.delivered_at, o.read_at from before_change o
        ) r
       group by r.campaign_id
    ) d
   where c.id = d.campaign_id
     and (d.sent, d.delivered, d.read, d.failed, d.skipped) <> (0, 0, 0, 0, 0);
  return null;
end;
$$;

create or replace function private.keep_campaign()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'campaign_recipients.campaign_id cannot be changed';
end;
$$;

create trigger campaign_recipients_added
  after insert on public.campaign_recipients
  referencing new table as counted
  for each statement execute function private.campaign_recipients_counted();
create trigger campaign_recipients_removed
  after delete on public.campaign_recipients
  referencing old table as counted
  for each statement execute function private.campaign_recipients_counted();
create trigger campaign_recipients_changed
  after update on public.campaign_recipients
  referencing new table as changed old table as before_change
  for each statement execute function private.campaign_recipients_changed();
create trigger keep_campaign
  before update of campaign_id on public.campaign_recipients
  for each row when (new.campaign_id is distinct from old.campaign_id)
  execute function private.keep_campaign();

-- 4.8 appointments: completion timestamp and reminder reset on reschedule -----
create or replace function private.appointments_lifecycle()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.status = 'completed' then
    if tg_op = 'INSERT' or old.status is distinct from 'completed' then
      new.completed_at := coalesce(new.completed_at, now());
    end if;
  else
    new.completed_at := null;
  end if;

  if tg_op = 'UPDATE' and new.start_time is distinct from old.start_time then
    new.reminder_sent := false;
  end if;

  return new;
end;
$$;

create trigger appointments_lifecycle
  before insert or update on public.appointments
  for each row execute function private.appointments_lifecycle();


-- =============================================================================
-- 5. Meta credentials in Supabase Vault (Module A)
-- =============================================================================

-- Creates or replaces a named Vault secret.
create or replace function private.put_secret(p_name text, p_value text, p_description text)
returns uuid
language plpgsql
set search_path = ''
as $$
declare
  v_value constant text := btrim(p_value);
  v_secret_id uuid;
begin
  if v_value is null or v_value = '' then
    raise exception 'secret value must not be empty'
      using errcode = 'invalid_parameter_value';
  end if;

  select s.id into v_secret_id from vault.secrets s where s.name = p_name;
  if v_secret_id is null then
    v_secret_id := vault.create_secret(v_value, p_name, p_description);
  else
    perform vault.update_secret(v_secret_id, v_value);
  end if;
  return v_secret_id;
end;
$$;

-- Write path: a platform admin (from a Server Action, with their own session)
-- or the service role stores a secret. Values never come back out this way.
create or replace function public.set_platform_secret(p_kind public.platform_secret_kind, p_value text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_secret_id uuid;
begin
  if not (private.is_platform_admin() or private.is_service_role()) then
    raise exception 'only a platform admin can change the Meta app''s credentials'
      using errcode = 'insufficient_privilege';
  end if;

  v_secret_id := private.put_secret('platform:' || p_kind::text, p_value, 'Meta app credential managed by public.set_platform_secret()');
  update public.platform_settings p
     set meta_app_secret_vault_id      = case when p_kind = 'app_secret' then v_secret_id else p.meta_app_secret_vault_id end,
         webhook_verify_token_vault_id = case when p_kind = 'webhook_verify_token' then v_secret_id else p.webhook_verify_token_vault_id end
   where p.id = 1;
end;
$$;

comment on function public.set_platform_secret(public.platform_secret_kind, text) is
  'Stores a secret of the platform''s Meta app in Supabase Vault (create or rotate). Platform admin or service role.';

create or replace function public.set_business_secret(p_business_id uuid, p_kind public.business_secret_kind, p_value text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_secret_id uuid;
begin
  if not (private.is_platform_admin() or private.is_service_role()) then
    raise exception 'only a platform admin can change a business''s access tokens'
      using errcode = 'insufficient_privilege';
  end if;
  -- The settings first, then the secret: the order of everything that changes both.
  perform 1 from public.business_settings b where b.business_id = p_business_id for update;
  if not found then
    raise exception 'business % does not exist', p_business_id using errcode = 'no_data_found';
  end if;

  v_secret_id := private.put_secret(
    format('business:%s:%s', p_business_id, p_kind), p_value, 'Access token managed by public.set_business_secret()');
  update public.business_settings b
     set whatsapp_token_vault_id = case when p_kind = 'whatsapp_token' then v_secret_id else b.whatsapp_token_vault_id end,
         social_token_vault_id   = case when p_kind = 'social_token' then v_secret_id else b.social_token_vault_id end,
         -- What was known of the previous one: when it ends, which portfolio gave it, what it reached.
         social_access_ends_at   = case when p_kind = 'social_token' then null else b.social_access_ends_at end,
         social_portfolio_id     = case when p_kind = 'social_token' then null else b.social_portfolio_id end,
         social_pages            = case when p_kind = 'social_token' then '[]'::jsonb else b.social_pages end,
         social_connected_via    = case when p_kind = 'social_token' then 'manual' else b.social_connected_via end,
         -- A new access token invalidates the previous health check.
         token_status        = 'unknown',
         token_expires_at    = null,
         token_scopes        = '{}',
         health_checked_at   = null,
         health_check_result = null
   where b.business_id = p_business_id;
end;
$$;

comment on function public.set_business_secret(uuid, public.business_secret_kind, text) is
  'Stores an access token of a business in Supabase Vault (create or rotate). Platform admin or service role.';

-- Read path: service role only (Route Handlers, Server Actions, Edge Functions).
create or replace function public.get_platform_credentials()
returns table (
  meta_app_id           text,
  meta_app_secret       text,
  webhook_verify_token  text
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
           (select d.decrypted_secret from vault.decrypted_secrets d where d.id = p.webhook_verify_token_vault_id)
      from public.platform_settings p
     where p.id = 1;
end;
$$;

comment on function public.get_platform_credentials() is
  'Decrypted credentials of the platform''s Meta app. Service role only - never call from browser code.';

create or replace function public.get_business_credentials(p_business_id uuid)
returns table (
  meta_app_id                    text,
  meta_app_secret                text,
  whatsapp_token                 text,
  whatsapp_pin                   text,
  social_token                   text,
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

comment on function public.get_business_credentials(uuid) is
  'Decrypted access tokens and asset IDs of a business, with the platform''s Meta app. Service role only - never call from browser code.';

-- Adding a business: its settings and routines come with it.
create or replace function public.create_business(
  p_name          text,
  p_owner_id      uuid default null,
  p_timezone      text default null,
  p_phone_region  text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if not (private.is_platform_admin() or private.is_service_role()) then
    raise exception 'only a platform admin can add a business' using errcode = 'insufficient_privilege';
  end if;

  insert into public.businesses (name) values (btrim(p_name)) returning id into v_id;
  update public.business_settings s
     set timezone             = coalesce(p_timezone, s.timezone),
         default_phone_region = coalesce(p_phone_region, s.default_phone_region)
   where s.business_id = v_id;
  if p_owner_id is not null then
    insert into public.business_members (business_id, user_id, role) values (v_id, p_owner_id, 'owner');
  end if;
  return v_id;
end;
$$;

comment on function public.create_business(text, uuid, text, text) is
  'Adds a client business, optionally with its first owner. Platform admin or service role.';

-- Which business a WhatsApp number belongs to (incoming webhooks).
create or replace function public.business_for_phone_number(p_phone_number_id text)
returns table (business_id uuid, is_active boolean)
language sql
stable
set search_path = ''
as $$
  select s.business_id, b.status = 'active'
    from public.business_settings s
    join public.businesses b on b.id = s.business_id
   where s.whatsapp_phone_number_id = p_phone_number_id;
$$;

comment on function public.business_for_phone_number(text) is
  'Webhook: the business a WhatsApp phone number ID belongs to. Service role only.';


-- =============================================================================
-- 6. Row-Level Security & privileges
-- =============================================================================

alter table public.businesses          enable row level security;
alter table public.business_members    enable row level security;
alter table public.platform_admins     enable row level security;
alter table public.platform_settings   enable row level security;
alter table public.business_settings   enable row level security;
alter table public.contacts            enable row level security;
alter table public.conversations       enable row level security;
alter table public.whatsapp_templates  enable row level security;
alter table public.campaigns           enable row level security;
alter table public.automation_routines enable row level security;
alter table public.availability_rules  enable row level security;
alter table public.blocked_dates       enable row level security;
alter table public.appointments        enable row level security;
alter table public.messages            enable row level security;
alter table public.campaign_recipients enable row level security;
alter table public.reviews             enable row level security;
alter table public.social_posts        enable row level security;

-- The service role bypasses RLS. Policy predicates are wrapped in (select ...)
-- so they are evaluated once per statement instead of once per row.

-- businesses and members: what the switcher and the team list need. Written by the server only.
create policy "Members can read their businesses"
  on public.businesses for select to authenticated
  using (id = any ((select private.member_business_ids())::uuid[]));
create policy "Members can read their memberships and team"
  on public.business_members for select to authenticated
  using (
    user_id = (select auth.uid())
    or business_id = any ((select private.business_ids())::uuid[])
  );

-- platform: admins know that they are, and which Meta app is used.
create policy "Platform admins can see that they are"
  on public.platform_admins for select to authenticated
  using (user_id = (select auth.uid()));
create policy "Platform admins can read the platform settings"
  on public.platform_settings for select to authenticated
  using ((select private.is_platform_admin()));
create policy "Platform admins can update the platform settings"
  on public.platform_settings for update to authenticated
  using ((select private.is_platform_admin()))
  with check ((select private.is_platform_admin()));

-- business_settings: everyone on the team reads; only the owner edits.
create policy "Members can read business settings"
  on public.business_settings for select to authenticated
  using (business_id = any ((select private.business_ids())::uuid[]));
create policy "Owners can update business settings"
  on public.business_settings for update to authenticated
  using (business_id = any ((select private.owned_business_ids())::uuid[]))
  with check (business_id = any ((select private.owned_business_ids())::uuid[]));

-- contacts: full CRUD.
create policy "Members can manage contacts"
  on public.contacts for all to authenticated
  using (business_id = any ((select private.business_ids())::uuid[]))
  with check (business_id = any ((select private.business_ids())::uuid[]));

-- conversations: read, start, mark read / archive. Deleted only with their contact.
create policy "Members can read conversations"
  on public.conversations for select to authenticated
  using (business_id = any ((select private.business_ids())::uuid[]));
create policy "Members can start conversations"
  on public.conversations for insert to authenticated
  with check (business_id = any ((select private.business_ids())::uuid[]));
create policy "Members can update conversations"
  on public.conversations for update to authenticated
  using (business_id = any ((select private.business_ids())::uuid[]))
  with check (business_id = any ((select private.business_ids())::uuid[]));

-- messages: read. The server writes them: it sends what staff write in the
-- composer, and records what Meta reports.
create policy "Members can read messages"
  on public.messages for select to authenticated
  using (business_id = any ((select private.business_ids())::uuid[]));

-- whatsapp_templates: read-only mirror maintained by the server-side sync.
create policy "Members can read templates"
  on public.whatsapp_templates for select to authenticated
  using (business_id = any ((select private.business_ids())::uuid[]));

-- campaign_recipients: materialised and updated by the worker only.
create policy "Members can read campaign recipients"
  on public.campaign_recipients for select to authenticated
  using (business_id = any ((select private.business_ids())::uuid[]));

-- Fully staff-managed tables.
create policy "Members can manage campaigns"
  on public.campaigns for all to authenticated
  using (business_id = any ((select private.business_ids())::uuid[]))
  with check (business_id = any ((select private.business_ids())::uuid[]));
create policy "Members can manage automation routines"
  on public.automation_routines for all to authenticated
  using (business_id = any ((select private.business_ids())::uuid[]))
  with check (business_id = any ((select private.business_ids())::uuid[]));
create policy "Members can manage availability rules"
  on public.availability_rules for all to authenticated
  using (business_id = any ((select private.business_ids())::uuid[]))
  with check (business_id = any ((select private.business_ids())::uuid[]));
create policy "Members can manage blocked dates"
  on public.blocked_dates for all to authenticated
  using (business_id = any ((select private.business_ids())::uuid[]))
  with check (business_id = any ((select private.business_ids())::uuid[]));
create policy "Members can manage appointments"
  on public.appointments for all to authenticated
  using (business_id = any ((select private.business_ids())::uuid[]))
  with check (business_id = any ((select private.business_ids())::uuid[]));
create policy "Members can manage reviews"
  on public.reviews for all to authenticated
  using (business_id = any ((select private.business_ids())::uuid[]))
  with check (business_id = any ((select private.business_ids())::uuid[]));
create policy "Members can manage social posts"
  on public.social_posts for all to authenticated
  using (business_id = any ((select private.business_ids())::uuid[]))
  with check (business_id = any ((select private.business_ids())::uuid[]));

-- Table privileges mirror the policies (defence in depth); nothing for anon.
revoke all on table
  public.businesses, public.business_members, public.platform_admins, public.platform_settings,
  public.business_settings, public.contacts, public.conversations, public.whatsapp_templates,
  public.campaigns, public.automation_routines, public.availability_rules, public.blocked_dates,
  public.appointments, public.messages, public.campaign_recipients, public.reviews, public.social_posts
from anon, authenticated;

grant select on table public.businesses, public.business_members, public.platform_admins, public.platform_settings
to authenticated;
grant update (
  meta_app_id, whatsapp_signup_config_id, social_login_config_id, operator_name, operator_address, contact_email, dpo_email
) on table public.platform_settings to authenticated;

-- Members write what the app's forms hold. Counters, timestamps and what Meta
-- reports belong to the server: work done for every business at once relies on
-- them. (Reviews and social posts have rules of their own, see there.)
grant select, delete on table
  public.contacts, public.campaigns, public.automation_routines, public.availability_rules,
  public.blocked_dates, public.appointments, public.reviews, public.social_posts
to authenticated;
grant select on table
  public.conversations, public.messages, public.whatsapp_templates, public.campaign_recipients
to authenticated;
grant insert (full_name, phone_e164, email, birth_date, special_date, special_date_label, tags, notes, marketing_opt_in),
      update (full_name, phone_e164, email, birth_date, special_date, special_date_label, tags, notes, marketing_opt_in)
on table public.contacts to authenticated;
grant insert (contact_id), update (is_archived) on table public.conversations to authenticated;
grant insert (name, template_id, variable_mapping, target_tags, status, scheduled_for),
      update (name, template_id, variable_mapping, target_tags, status, scheduled_for)
on table public.campaigns to authenticated;
grant insert (type, name, template_id, variable_mapping, send_time, offset_hours, is_active),
      update (name, template_id, variable_mapping, send_time, offset_hours, is_active)
on table public.automation_routines to authenticated;
grant insert (day_of_week, start_time, end_time, slot_duration_mins, buffer_mins, is_active),
      update (day_of_week, start_time, end_time, slot_duration_mins, buffer_mins, is_active)
on table public.availability_rules to authenticated;
grant insert (start_date, end_date, reason), update (start_date, end_date, reason) on table public.blocked_dates to authenticated;
grant insert (contact_id, service_name, start_time, end_time, status, source, notes),
      update (service_name, start_time, end_time, status, notes)
on table public.appointments to authenticated;
grant insert, update on table public.reviews to authenticated;
grant insert (platforms, caption, media_urls, scheduled_for, status),
      update (platforms, caption, media_urls, scheduled_for, status, ig_container_id, attempts, last_attempt_at, error_log)
on table public.social_posts to authenticated;

-- business_settings: the business profile only. Meta asset IDs, Vault references
-- and health columns are written by the server (service role).
grant select on table public.business_settings to authenticated;
grant update (
  business_name, timezone, default_phone_region, business_hours, service_names,
  opt_out_keywords, customer_language, welcome_flow_enabled, welcome_message, welcome_flow_id, privacy_policy_url
) on table public.business_settings to authenticated;

grant all on table
  public.businesses, public.business_members, public.platform_admins, public.platform_settings,
  public.business_settings, public.contacts, public.conversations, public.whatsapp_templates,
  public.campaigns, public.automation_routines, public.availability_rules, public.blocked_dates,
  public.appointments, public.messages, public.campaign_recipients, public.reviews, public.social_posts
to service_role;

-- No planner statistics on what belongs to one business alone: a query's
-- estimate (the Data API offers it) is made from every business's rows, and
-- would tell whether a number is a customer elsewhere.
do $$
declare
  v_column record;
begin
  for v_column in
    select * from (values
      ('contacts', array['full_name', 'first_name', 'phone_e164', 'wa_id', 'whatsapp_profile_name', 'email', 'birth_date', 'special_date', 'special_date_label', 'tags', 'notes']),
      ('conversations', array['last_message_preview']),
      ('messages', array['wamid', 'content', 'media_url', 'payload', 'error_message', 'context_wamid', 'dedupe_key']),
      ('campaigns', array['name', 'variable_mapping', 'target_tags']),
      ('appointments', array['service_name', 'notes']),
      ('reviews', array['comment']),
      ('social_posts', array['caption', 'media_urls', 'fb_post_id', 'ig_media_id'])
    ) as t(table_name, columns)
  loop
    execute (
      select format('alter table public.%I %s', v_column.table_name, string_agg(format('alter column %I set statistics 0', c), ', '))
        from unnest(v_column.columns) as c
    );
  end loop;
end;
$$;

-- Functions: Postgres grants EXECUTE to PUBLIC by default, so revoke explicitly.
revoke all on all functions in schema private from public;
grant execute on function
  private.current_business_id(), private.business_ids(), private.owned_business_ids(), private.member_business_ids(),
  private.is_platform_admin(), private.is_service_role(), private.is_valid_timezone(text),
  private.is_variable_mapping(jsonb), private.business_of_parent(uuid, uuid, text)
to authenticated, service_role;
grant execute on function private.fold_keyword(text) to service_role; -- review comments (capture_review_comment)

revoke all on function
  public.set_platform_secret(public.platform_secret_kind, text),
  public.set_business_secret(uuid, public.business_secret_kind, text),
  public.create_business(text, uuid, text, text)
from public, anon;
grant execute on function
  public.set_platform_secret(public.platform_secret_kind, text),
  public.set_business_secret(uuid, public.business_secret_kind, text),
  public.create_business(text, uuid, text, text)
to authenticated, service_role;

revoke all on function
  public.get_platform_credentials(), public.get_business_credentials(uuid), public.business_for_phone_number(text)
from public, anon, authenticated;
grant execute on function
  public.get_platform_credentials(), public.get_business_credentials(uuid), public.business_for_phone_number(text)
to service_role;


-- =============================================================================
-- 7. Storage buckets & policies
-- =============================================================================

-- social-media is public because Meta must fetch the files to publish them.
-- whatsapp-media holds customer attachments: private, served via signed URLs.
-- Every path starts with the business's id: <business id>/outbound/…
insert into storage.buckets (id, name, public, allowed_mime_types)
values
  ('social-media', 'social-media', true, array['image/jpeg', 'image/png', 'video/mp4', 'video/quicktime']),
  ('whatsapp-media', 'whatsapp-media', false, null)
on conflict (id) do nothing;

create policy "Members can manage their business's files"
  on storage.objects for all to authenticated
  using (
    bucket_id in ('social-media', 'whatsapp-media')
    and (storage.foldername(name))[1] = any ((select private.business_ids())::text[])
  )
  with check (
    bucket_id in ('social-media', 'whatsapp-media')
    and (storage.foldername(name))[1] = any ((select private.business_ids())::text[])
  );


-- =============================================================================
-- 8. Realtime
-- =============================================================================
-- Postgres Changes for the live inbox (messages, conversations, contacts) and
-- live dashboards. Subscribers only receive rows their RLS policies allow; the
-- app also filters on business_id, as Realtime knows no x-business-id header.
-- Deletions are not announced: Realtime cannot check who may see a row that is
-- gone, so every client would hear of everyone's.
do $$
declare
  v_table text;
begin
  if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    create publication supabase_realtime;
  end if;
  alter publication supabase_realtime set (publish = 'insert, update');

  if (select puballtables from pg_publication where pubname = 'supabase_realtime') then
    return;
  end if;

  foreach v_table in array array[
    'conversations', 'messages', 'contacts', 'campaigns', 'appointments', 'reviews', 'social_posts'
  ] loop
    if not exists (
      select 1 from pg_publication_tables
       where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = v_table
    ) then
      execute format('alter publication supabase_realtime add table public.%I', v_table);
    end if;
  end loop;
end;
$$;


-- =============================================================================
-- 9. Background jobs (pg_cron + pg_net)
-- =============================================================================

-- Asynchronous POST to the worker Edge Function. Runs as the cron job owner;
-- reads its target and shared secret from Vault so nothing is hard-coded.
create or replace function private.invoke_worker(p_job text)
returns bigint
language plpgsql
set search_path = ''
as $$
declare
  v_project_url   text;
  v_worker_secret text;
begin
  select d.decrypted_secret into v_project_url   from vault.decrypted_secrets d where d.name = 'project_url';
  select d.decrypted_secret into v_worker_secret from vault.decrypted_secrets d where d.name = 'worker_secret';

  if v_project_url is null or v_worker_secret is null then
    raise exception 'background worker not configured: Vault secrets "project_url" and "worker_secret" are required'
      using hint = 'select vault.create_secret(''https://<project-ref>.supabase.co'', ''project_url''); '
                || 'select vault.create_secret(''<long random string>'', ''worker_secret'');';
  end if;

  return net.http_post(
    url                  := rtrim(v_project_url, '/') || '/functions/v1/process-scheduled-jobs',
    headers              := jsonb_build_object(
                              'Content-Type', 'application/json',
                              'x-worker-secret', v_worker_secret
                            ),
    body                 := jsonb_build_object('job', p_job, 'scheduled_at', now()),
    -- Kept below the one-minute cadence; the worker should bound each run to ~45 s.
    timeout_milliseconds := 55000
  );
end;
$$;

comment on function private.invoke_worker(text) is
  'Called by pg_cron: POSTs {"job": ...} to the process-scheduled-jobs Edge Function with the x-worker-secret header.';

revoke all on function private.invoke_worker(text) from public;

-- cron.schedule() upserts by job name, so these definitions are safe to re-run.
-- Pause one with:  select cron.alter_job(jobid, active := false) from cron.job where jobname = '...';
select cron.schedule('hub-process-campaigns',    '* * * * *', $job$ select private.invoke_worker('campaigns') $job$);
select cron.schedule('hub-process-automations',  '* * * * *', $job$ select private.invoke_worker('automations') $job$);
select cron.schedule('hub-process-social-posts', '* * * * *', $job$ select private.invoke_worker('social_posts') $job$);
select cron.schedule('hub-purge-cron-history',   '17 3 * * *',
  $job$ delete from cron.job_run_details where end_time < now() - interval '7 days' $job$);
