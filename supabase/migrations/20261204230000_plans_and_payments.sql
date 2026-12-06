-- =============================================================================
-- Plans and payments
-- =============================================================================
-- Client businesses use the platform on a plan: Free, or a paid plan they buy
-- for a month or a year at a time (mobile money cannot be charged
-- automatically). Past the end of what was paid, a business is back on Free:
-- nothing is deleted, it just cannot add more than Free allows. Owners pay on
-- Fapshi's payment page; the server only counts a payment as paid once Fapshi
-- itself says so. The platform admin edits the plans and prices, gives a plan
-- by hand, sells packs of extra campaign messages, and bills one-off charges.
--
-- What the plans limit: customers added by the team, campaign messages a month,
-- people on the team, posts a month. Never limited, so that customers are always
-- served: incoming messages and inbox replies, bookings, appointment messages,
-- reminders and review requests.
-- =============================================================================


-- =============================================================================
-- 1. Plans and packs (the platform admin edits them)
-- =============================================================================

create type public.plan_period as enum ('month', 'year');

create table public.plans (
  code               text primary key,
  name               text not null,
  -- XAF, whole francs. A year is sold at its own price (10 months to start with).
  price_month        integer not null default 0,
  price_year         integer not null default 0,
  -- null: no limit.
  customers          integer,
  campaign_messages  integer,
  team_members       integer,
  posts              integer,
  -- Owners may buy it. Free is what a business has when it has paid for nothing.
  for_sale           boolean not null default true,
  sort_order         smallint not null default 0,
  updated_at         timestamptz not null default now(),

  constraint plans_code_valid check (code in ('free', 'standard', 'pro')),
  constraint plans_name_valid check (name = btrim(name) and char_length(name) between 1 and 40 and name !~ '[[:cntrl:]]'),
  constraint plans_free_costs_nothing check (code <> 'free' or (price_month = 0 and price_year = 0 and not for_sale)),
  -- Fapshi takes payments of 100 XAF or more.
  constraint plans_prices_valid check (
    code = 'free' or (price_month between 100 and 10000000 and price_year between 100 and 100000000)
  ),
  constraint plans_limits_valid check (
    coalesce(customers, 0) between 0 and 10000000
    and coalesce(campaign_messages, 0) between 0 and 10000000
    and coalesce(team_members, 1) between 1 and 1000
    and coalesce(posts, 0) between 0 and 100000
  )
);

comment on table public.plans is
  'What client businesses can buy. Limits: null = no limit. Everyone signed in reads them; platform admins edit them.';
comment on column public.plans.campaign_messages is
  'Campaign messages a month (calendar month in the business''s time zone). Packs of extra messages come on top.';

insert into public.plans (code, name, price_month, price_year, customers, campaign_messages, team_members, posts, for_sale, sort_order) values
  ('free',     'Free',         0,      0,  100,   300,  2,   10, false, 0),
  ('standard', 'Standard',  9900,  99000, 2000,  5000,  5,   60, true,  1),
  ('pro',      'Pro',      24900, 249000, null, 20000, 15, null, true,  2);

create trigger set_updated_at before update on public.plans for each row execute function private.set_updated_at();

create table public.message_packs (
  id          uuid primary key default gen_random_uuid(),
  messages    integer not null,
  price       integer not null,
  for_sale    boolean not null default true,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),

  constraint message_packs_messages_valid check (messages between 100 and 1000000),
  constraint message_packs_price_valid check (price between 100 and 100000000)
);

comment on table public.message_packs is
  'Packs of extra campaign messages. They do not expire and are used once a month''s messages are used up.';

insert into public.message_packs (messages, price) values (1000, 2500), (5000, 10000);

create trigger set_updated_at before update on public.message_packs for each row execute function private.set_updated_at();


-- =============================================================================
-- 2. What each business has
-- =============================================================================

create table public.business_plans (
  business_id     uuid primary key references public.businesses (id) on delete cascade,
  -- The plan paid for, until paid_until; Free once that has passed.
  plan_code       text not null default 'free' references public.plans (code),
  paid_until      timestamptz,
  -- Extra campaign messages bought in packs (or given by hand), not used yet.
  extra_messages  integer not null default 0,
  -- The end date the last reminder was about, and which: 1 = a week before, 2 = a day before.
  reminded_for    timestamptz,
  reminders_sent  smallint not null default 0,
  updated_at      timestamptz not null default now(),

  constraint business_plans_period_valid check ((plan_code = 'free') = (paid_until is null)),
  constraint business_plans_extra_valid check (extra_messages between 0 and 100000000),
  constraint business_plans_reminders_valid check (reminders_sent between 0 and 2)
);

comment on table public.business_plans is
  'The plan each business paid for and until when, and its extra campaign messages. Members read it; it changes through the payment functions.';

create index business_plans_plan_code_idx on public.business_plans (plan_code);

create trigger set_updated_at before update on public.business_plans for each row execute function private.set_updated_at();
create trigger keep_business before update of business_id on public.business_plans
  for each row when (new.business_id is distinct from old.business_id) execute function private.keep_business();

create or replace function private.seed_business_plan()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.business_plans (business_id) values (new.id) on conflict do nothing;
  return null;
end;
$$;

create trigger seed_business_plan
  after insert on public.businesses
  for each row execute function private.seed_business_plan();

insert into public.business_plans (business_id) select b.id from public.businesses b on conflict do nothing;

-- What a business used, month by month (its time zone): campaign messages taken
-- from its plan, and posts published. Deleting a campaign or a post does not
-- give them back. Only the database's own functions write it.
create table public.plan_usage (
  business_id        uuid not null references public.businesses (id) on delete cascade,
  month              date not null,
  campaign_messages  integer not null default 0,
  posts_published    integer not null default 0,

  primary key (business_id, month),
  constraint plan_usage_counts_valid check (campaign_messages >= 0 and posts_published >= 0),
  constraint plan_usage_month_valid check (month = date_trunc('month', month)::date)
);

create trigger keep_business before update of business_id on public.plan_usage
  for each row when (new.business_id is distinct from old.business_id) execute function private.keep_business();

comment on table public.plan_usage is
  'Campaign messages taken from the plan and posts published, per business and month (business time zone). Server only.';


-- =============================================================================
-- 3. Payments, charges and receipts
-- =============================================================================

create type public.payment_purpose as enum ('plan', 'messages', 'charge');
create type public.payment_method as enum ('fapshi', 'manual');
create type public.payment_status as enum ('pending', 'paid', 'failed', 'expired', 'cancelled', 'refunded');
create type public.charge_status as enum ('open', 'paid', 'cancelled');

-- One-off amounts the platform admin bills a client (set-up help and the like).
create table public.charges (
  id                uuid primary key default gen_random_uuid(),
  business_id       uuid not null references public.businesses (id) on delete cascade,
  description       text not null,
  amount            integer not null,
  status            public.charge_status not null default 'open',
  created_by_email  text,
  created_at        timestamptz not null default now(),
  paid_at           timestamptz,
  cancelled_at      timestamptz,

  constraint charges_description_valid check (description = btrim(description) and char_length(description) between 1 and 200 and description !~ '[[:cntrl:]]'),
  constraint charges_amount_valid check (amount between 100 and 100000000),
  constraint charges_dates_valid check ((status = 'paid') = (paid_at is not null) and (status = 'cancelled') = (cancelled_at is not null))
);

create index charges_business_id_idx on public.charges (business_id, created_at desc);

create trigger keep_business before update of business_id on public.charges
  for each row when (new.business_id is distinct from old.business_id) execute function private.keep_business();

comment on table public.charges is
  'One-off amounts the platform admin bills a client; the owner pays them like a plan. Owners and platform admins read them.';

create sequence public.payment_receipt_numbers as bigint;

create table public.payments (
  id                 uuid primary key default gen_random_uuid(),
  -- Kept for the platform's accounts when a client is deleted.
  business_id        uuid references public.businesses (id) on delete set null,
  business_name      text not null,
  purpose            public.payment_purpose not null,
  plan_code          text references public.plans (code),
  period             public.plan_period,
  messages           integer,
  charge_id          uuid references public.charges (id) on delete set null,
  description        text not null,
  amount             integer not null,
  currency           text not null default 'XAF',
  method             public.payment_method not null,
  status             public.payment_status not null default 'pending',
  -- Fapshi: our reference (externalId), its transaction ID and payment page.
  provider_ref       text,
  provider_tx_id     text,
  checkout_url       text,
  expires_at         timestamptz,
  -- When the server asks Fapshi again (pending, or failed while the page still takes payments).
  next_check_at      timestamptz,
  check_count        integer not null default 0,
  checked_at         timestamptz,
  created_by_email   text,
  receipt_number     bigint,
  paid_at            timestamptz,
  refunded_at        timestamptz,
  note               text,
  error              text,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),

  constraint payments_provider_ref_key unique (provider_ref),
  constraint payments_provider_tx_id_key unique (provider_tx_id),
  constraint payments_receipt_number_key unique (receipt_number),
  constraint payments_currency_valid check (currency = 'XAF'),
  constraint payments_amount_valid check (amount between 0 and 100000000 and (method <> 'fapshi' or amount >= 100)),
  constraint payments_description_valid check (char_length(description) between 1 and 300),
  constraint payments_note_valid check (note is null or char_length(note) <= 500),
  constraint payments_plan_valid check ((purpose = 'plan') = (plan_code is not null) and (purpose = 'plan' or period is null)),
  constraint payments_plan_period check (method <> 'fapshi' or purpose <> 'plan' or period is not null),
  constraint payments_messages_valid check ((purpose = 'messages') = (messages is not null) and coalesce(messages, 1) > 0),
  constraint payments_charge_valid check (purpose = 'charge' or charge_id is null),
  constraint payments_fapshi_valid check (method <> 'fapshi' or (provider_ref is not null and expires_at is not null)),
  constraint payments_manual_valid check (method <> 'manual' or (status in ('paid', 'refunded') and provider_tx_id is null)),
  constraint payments_paid_valid check (
    (status in ('paid', 'refunded')) = (paid_at is not null)
    and (status = 'refunded') = (refunded_at is not null)
    and (receipt_number is null or paid_at is not null)
  )
);

create index payments_business_id_idx on public.payments (business_id, created_at desc);
create index payments_created_at_idx on public.payments (created_at desc);
create index payments_to_check_idx on public.payments (next_check_at) where status in ('pending', 'failed') and method = 'fapshi';
create index payments_charge_id_idx on public.payments (charge_id) where charge_id is not null;
create index payments_plan_code_idx on public.payments (plan_code) where plan_code is not null;

create trigger set_updated_at before update on public.payments for each row execute function private.set_updated_at();

-- No planner statistics on what describes a business's payments (they are visible across businesses).
alter table public.payments
  alter column business_name set statistics 0,
  alter column description set statistics 0,
  alter column created_by_email set statistics 0,
  alter column note set statistics 0,
  alter column provider_ref set statistics 0,
  alter column provider_tx_id set statistics 0,
  alter column checkout_url set statistics 0,
  alter column error set statistics 0;
alter table public.charges
  alter column description set statistics 0,
  alter column created_by_email set statistics 0;

-- A client deleted: the payment stays for the platform's accounts, with the business's name only.
create or replace function private.forget_payer()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.created_by_email := null;
  new.note := null;
  return new;
end;
$$;

create trigger forget_payer before update of business_id on public.payments
  for each row when (old.business_id is not null and new.business_id is null) execute function private.forget_payer();
-- A payment stays with its business, or loses it when the client is deleted.
create trigger keep_business before update of business_id on public.payments
  for each row when (new.business_id is distinct from old.business_id and new.business_id is not null)
  execute function private.keep_business();

comment on table public.payments is
  'Payments of client businesses to the platform: on Fapshi''s payment page or recorded by hand. Owners read their business''s; platform admins all.';
comment on column public.payments.receipt_number is
  'Number on the receipt, given when a payment of more than 0 XAF is paid.';


-- =============================================================================
-- 4. Fapshi's credentials (in Vault, like Meta's)
-- =============================================================================

alter table public.platform_settings
  add column fapshi_mode text not null default 'sandbox',
  add column fapshi_api_user_vault_id uuid,
  add column fapshi_api_key_vault_id uuid,
  add column fapshi_webhook_secret_vault_id uuid,
  add constraint platform_settings_fapshi_mode_valid check (fapshi_mode in ('sandbox', 'live'));

comment on column public.platform_settings.fapshi_mode is
  'sandbox: test payments (sandbox.fapshi.com); live: real money (live.fapshi.com). Each has its own keys.';

grant update (fapshi_mode) on table public.platform_settings to authenticated;

create or replace function public.set_payment_secret(p_kind text, p_value text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_secret_id uuid;
begin
  if not (private.is_platform_admin() or private.is_service_role()) then
    raise exception 'only a platform admin can change the payment credentials' using errcode = 'insufficient_privilege';
  end if;
  if p_kind not in ('fapshi_api_user', 'fapshi_api_key', 'fapshi_webhook_secret') then
    raise exception 'unknown payment credential: %', p_kind using errcode = 'invalid_parameter_value';
  end if;
  if char_length(btrim(coalesce(p_value, ''))) > 500 then
    raise exception 'That is too long for a payment credential' using errcode = 'invalid_parameter_value';
  end if;

  v_secret_id := private.put_secret('platform:' || p_kind, p_value, 'Payment credential managed by public.set_payment_secret()');
  update public.platform_settings p
     set fapshi_api_user_vault_id       = case when p_kind = 'fapshi_api_user' then v_secret_id else p.fapshi_api_user_vault_id end,
         fapshi_api_key_vault_id        = case when p_kind = 'fapshi_api_key' then v_secret_id else p.fapshi_api_key_vault_id end,
         fapshi_webhook_secret_vault_id = case when p_kind = 'fapshi_webhook_secret' then v_secret_id else p.fapshi_webhook_secret_vault_id end
   where p.id = 1;
end;
$$;

comment on function public.set_payment_secret(text, text) is
  'Stores a Fapshi credential in Supabase Vault (create or rotate). Platform admin or service role.';

create or replace function public.get_payment_credentials()
returns table (mode text, api_user text, api_key text, webhook_secret text)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not private.is_service_role() then
    raise exception 'Payment credentials can only be read with the service role' using errcode = 'insufficient_privilege';
  end if;
  return query
    select p.fapshi_mode,
           (select d.decrypted_secret from vault.decrypted_secrets d where d.id = p.fapshi_api_user_vault_id),
           (select d.decrypted_secret from vault.decrypted_secrets d where d.id = p.fapshi_api_key_vault_id),
           (select d.decrypted_secret from vault.decrypted_secrets d where d.id = p.fapshi_webhook_secret_vault_id)
      from public.platform_settings p
     where p.id = 1;
end;
$$;

comment on function public.get_payment_credentials() is
  'Decrypted Fapshi credentials. Service role only - never call from browser code.';

create or replace function private.payments_ready()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select p.fapshi_api_user_vault_id is not null and p.fapshi_api_key_vault_id is not null
                     from public.platform_settings p where p.id = 1), false);
$$;


-- =============================================================================
-- 5. The plan in effect, and what it allows
-- =============================================================================

create or replace function private.plan_in_effect(p_business_id uuid)
returns public.plans
language sql
stable
security definer
set search_path = ''
as $$
  select p.*
    from public.plans p
   where p.code = coalesce(
           (select bp.plan_code from public.business_plans bp where bp.business_id = p_business_id and bp.paid_until > now()),
           'free');
$$;

comment on function private.plan_in_effect(uuid) is
  'The plan a business uses now: the one it paid for until paid_until, else Free.';

-- The first day of the business's month (its time zone) at a moment.
create or replace function private.business_month(p_business_id uuid, p_at timestamptz)
returns date
language sql
stable
security definer
set search_path = ''
as $$
  select date_trunc('month', p_at at time zone coalesce(
           (select s.timezone from public.business_settings s where s.business_id = p_business_id), 'UTC'))::date;
$$;

-- What a plan limit looks like to the person who meets it. errcode HB402: the app shows the message as it is.
create or replace function private.plan_limit_reached(p_plan public.plans, p_what text)
returns void
language plpgsql
set search_path = ''
as $$
begin
  raise exception '%', format('Your %s plan allows %s. Choose a bigger plan in Plan & billing to add more.', p_plan.name, p_what)
    using errcode = 'HB402';
end;
$$;

-- Campaign messages of the month taken from the plan (not from packs).
alter table public.campaigns
  add column usage_month date,
  add column messages_from_plan integer,
  add column messages_from_packs integer,
  add constraint campaigns_usage_valid check (
    (usage_month is null) = (messages_from_plan is null)
    and (messages_from_plan is null) = (messages_from_packs is null)
    and coalesce(messages_from_plan, 0) >= 0 and coalesce(messages_from_packs, 0) >= 0
  );

comment on column public.campaigns.usage_month is
  'The month (business time zone) whose campaign messages this campaign used, set when it starts sending.';
comment on column public.campaigns.messages_from_packs is
  'Of its recipients, how many came out of extra messages bought in packs; given back when it is cancelled.';

create index campaigns_usage_idx on public.campaigns (business_id, usage_month) where usage_month is not null;

create or replace function private.campaign_messages_used(p_business_id uuid, p_month date)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select u.campaign_messages from public.plan_usage u where u.business_id = p_business_id and u.month = p_month), 0);
$$;

-- The month a post counts in: the one it was checked against when it was
-- scheduled (social_posts.plan_month).
alter table public.social_posts add column plan_month date;

comment on column public.social_posts.plan_month is
  'The month (business time zone) whose posts allowance this post uses, set when it is scheduled. Once published it stays counted in plan_usage.';

-- Published posts of the month (kept even when a post is deleted from the app), and
-- the ones waiting to go out in it.
create or replace function private.posts_in_month(p_business_id uuid, p_month date, p_except uuid default null)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select u.posts_published from public.plan_usage u where u.business_id = p_business_id and u.month = p_month), 0)
       + (select count(*)::integer
            from public.social_posts p
           where p.business_id = p_business_id
             and p.status in ('scheduled', 'publishing')
             and p.plan_month = p_month
             and p.id is distinct from p_except);
$$;

-- A request of someone signed in, made through the app or the Data API (also
-- inside functions they call): the plan limits apply to them. Not to the
-- service role (the webhook, the worker), nor to the setup.
create or replace function private.is_member_request()
returns boolean
language sql
stable
set search_path = ''
as $$
  select coalesce(auth.jwt() ->> 'role', '') = 'authenticated';
$$;

-- Everything the Plan page shows: the plan in effect, what was paid, the limits and what is used.
create or replace function public.plan_overview(p_business_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_plan    public.plans;
  v_bp      public.business_plans;
  v_month   date;
begin
  if not (p_business_id = any (private.business_ids()) or private.is_platform_admin() or private.is_service_role()) then
    raise exception 'Only members of the business can see its plan' using errcode = 'insufficient_privilege';
  end if;
  select * into v_bp from public.business_plans bp where bp.business_id = p_business_id;
  if not found then
    raise exception 'business % does not exist', p_business_id using errcode = 'no_data_found';
  end if;
  v_plan := private.plan_in_effect(p_business_id);
  v_month := private.business_month(p_business_id, now());

  return jsonb_build_object(
    'plan', to_jsonb(v_plan),
    'paid_plan_code', v_bp.plan_code,
    'paid_until', v_bp.paid_until,
    'extra_messages', v_bp.extra_messages,
    'month', v_month,
    'payments_ready', private.payments_ready(),
    'usage', jsonb_build_object(
      'customers', (select count(*) from public.contacts c where c.business_id = p_business_id),
      'campaign_messages', private.campaign_messages_used(p_business_id, v_month),
      'team_members', (select count(*) from public.business_members m
                        where m.business_id = p_business_id
                          and not exists (select 1 from public.platform_admins a where a.user_id = m.user_id)),
      'posts', private.posts_in_month(p_business_id, v_month)
    )
  );
end;
$$;

comment on function public.plan_overview(uuid) is
  'The plan in effect, what was paid until when, the limits and what is used this month. Members of the business and platform admins.';


-- =============================================================================
-- 6. The limits, where things are added
-- =============================================================================

-- 6.1 Customers: only what the team adds or imports. A customer who writes or
-- books on WhatsApp always gets in (the webhook adds them with the service role).
create or replace function private.check_customer_limit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_business  uuid;
  v_plan      public.plans;
  v_count     integer;
begin
  if not private.is_member_request() then
    return null;
  end if;
  for v_business in select distinct i.business_id from inserted i loop
    v_plan := private.plan_in_effect(v_business);
    continue when v_plan.customers is null;
    perform pg_advisory_xact_lock(hashtextextended('customers:' || v_business::text, 0));
    select count(*) into v_count from public.contacts c where c.business_id = v_business;
    if v_count > v_plan.customers then
      perform private.plan_limit_reached(v_plan, format('%s customers (you would have %s)', v_plan.customers, v_count));
    end if;
  end loop;
  return null;
end;
$$;

create trigger contacts_customer_limit
  after insert on public.contacts
  referencing new table as inserted
  for each statement execute function private.check_customer_limit();

-- 6.2 Team: add_member as before, with the plan's limit for someone new. Platform
-- admins neither count nor are limited (they help clients).
create or replace function public.add_member(p_business_id uuid, p_user_id uuid, p_role public.member_role)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_member  public.business_members;
  v_plan    public.plans;
  v_count   integer;
begin
  if private.lock_team(p_business_id) = 'deleting' then
    raise exception 'This client is being deleted' using errcode = 'check_violation';
  end if;
  select * into v_member from public.business_members m where m.business_id = p_business_id and m.user_id = p_user_id;
  if not found then
    if not exists (select 1 from public.platform_admins a where a.user_id = p_user_id) then
      v_plan := private.plan_in_effect(p_business_id);
      select count(*) into v_count
        from public.business_members m
       where m.business_id = p_business_id
         and not exists (select 1 from public.platform_admins a where a.user_id = m.user_id);
      if v_plan.team_members is not null and v_count >= v_plan.team_members then
        perform private.plan_limit_reached(v_plan, format('%s %s on the team', v_plan.team_members,
                                                          case when v_plan.team_members = 1 then 'person' else 'people' end));
      end if;
    end if;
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

-- 6.3 Posts: counted when they are scheduled (or published at once), in the
-- month they go out (a time already passed goes out now). Drafts are free.
create or replace function private.check_post_limit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_plan   public.plans;
  v_month  date;
begin
  if not private.is_member_request() or new.status <> 'scheduled' then
    return new;
  end if;
  v_month := private.business_month(new.business_id, greatest(coalesce(new.scheduled_for, now()), now()));
  -- Moved within the month it already counts in: nothing more is used.
  if tg_op = 'UPDATE' and old.status = 'scheduled' and old.plan_month = v_month then
    return new;
  end if;
  v_plan := private.plan_in_effect(new.business_id);
  if v_plan.posts is not null then
    perform pg_advisory_xact_lock(hashtextextended('posts:' || new.business_id::text, 0));
    if private.posts_in_month(new.business_id, v_month, new.id) >= v_plan.posts then
      perform private.plan_limit_reached(v_plan, format('%s posts a month (%s is full)', v_plan.posts, to_char(v_month, 'FMMonth YYYY')));
    end if;
  end if;
  new.plan_month := v_month;
  return new;
end;
$$;

create trigger social_posts_plan_limit
  before insert or update of status, scheduled_for on public.social_posts
  for each row execute function private.check_post_limit();

-- A published post stays counted in its month, whatever happens to it in the app.
create or replace function private.note_post_published()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status = 'published' and (tg_op = 'INSERT' or old.status is distinct from 'published') then
    insert into public.plan_usage (business_id, month, posts_published)
    values (new.business_id, coalesce(new.plan_month, private.business_month(new.business_id, coalesce(new.published_at, now()))), 1)
    on conflict (business_id, month) do update set posts_published = public.plan_usage.posts_published + 1;
  end if;
  return null;
end;
$$;

create trigger social_posts_note_published
  after insert or update of status on public.social_posts
  for each row execute function private.note_post_published();

-- What was there before: posts waiting count in the month they go out, published ones in theirs.
update public.social_posts p
   set plan_month = private.business_month(p.business_id, greatest(coalesce(p.scheduled_for, now()), now()))
 where p.status in ('scheduled', 'publishing');
insert into public.plan_usage (business_id, month, posts_published)
select p.business_id, private.business_month(p.business_id, coalesce(p.published_at, p.updated_at)), count(*)
  from public.social_posts p
 where p.status = 'published'
 group by 1, 2
on conflict (business_id, month) do update set posts_published = excluded.posts_published;

-- 6.4 Campaign messages: start_campaign as before, taking its recipients out of
-- the month's messages, then out of packs; without enough, it fails and says so.
create or replace function public.start_campaign(p_campaign_id uuid)
returns table (started boolean, recipients integer, error text)
language plpgsql
set search_path = ''
set statement_timeout = '25s' -- PostgREST applies it to the call
as $$
#variable_conflict use_column
declare
  v_campaign    record;
  v_template    record;
  v_count       integer;
  v_error       text;
  v_plan        public.plans;
  v_month       date;
  v_left        integer;
  v_extra       integer;
  v_from_plan   integer;
  v_from_packs  integer;
begin
  select c.id, c.business_id, c.template_id, c.target_tags into v_campaign
    from public.campaigns c
    join public.businesses b on b.id = c.business_id
   where c.id = p_campaign_id
     and c.status = 'scheduled'
     and c.scheduled_for <= now()
     and b.status = 'active'
     for update of c skip locked;
  if not found then
    return;
  end if;

  select t.name, t.status, t.category into v_template
    from public.whatsapp_templates t
   where t.id = v_campaign.template_id;

  v_error := case
    when v_template.status <> 'approved' then
      format('Template "%s" is not approved (status: %s)', v_template.name, v_template.status)
    when v_template.category = 'authentication' then
      format('Template "%s" is an authentication template; campaigns need a marketing or utility template', v_template.name)
  end;

  if v_error is not null then
    update public.campaigns c set status = 'failed', last_error = v_error where c.id = v_campaign.id;
    return query select false, 0, v_error;
    return;
  end if;

  -- One campaign of a business at a time past this point: the month's messages are counted once.
  select bp.extra_messages into v_extra from public.business_plans bp where bp.business_id = v_campaign.business_id for update;
  v_extra := coalesce(v_extra, 0);
  v_plan := private.plan_in_effect(v_campaign.business_id);
  v_month := private.business_month(v_campaign.business_id, now());

  if v_plan.campaign_messages is not null then
    select count(*) into v_count
      from public.contacts ct
     where ct.business_id = v_campaign.business_id
       and ct.marketing_opt_in
       and (cardinality(v_campaign.target_tags) = 0 or ct.tags && v_campaign.target_tags);
    v_left := greatest(v_plan.campaign_messages - private.campaign_messages_used(v_campaign.business_id, v_month), 0);
    if v_count > v_left + v_extra then
      v_error := format(
        'Not enough campaign messages: this campaign has %s recipients, and %s are left (%s this month on the %s plan, %s extra). '
        'Buy extra messages or a bigger plan in Plan & billing, then duplicate the campaign to send it.',
        v_count, v_left + v_extra, v_left, v_plan.name, v_extra);
      update public.campaigns c set status = 'failed', last_error = v_error where c.id = v_campaign.id;
      return query select false, 0, v_error;
      return;
    end if;
  end if;

  insert into public.campaign_recipients (campaign_id, contact_id)
  select v_campaign.id, ct.id
    from public.contacts ct
   where ct.business_id = v_campaign.business_id
     and ct.marketing_opt_in
     and (cardinality(v_campaign.target_tags) = 0 or ct.tags && v_campaign.target_tags)
  on conflict on constraint campaign_recipients_campaign_contact_key do nothing;
  get diagnostics v_count = row_count;

  if v_plan.campaign_messages is null then
    v_from_plan := v_count;
    v_from_packs := 0;
  else
    v_from_plan := least(v_count, v_left);
    -- The audience can only have grown by a few since it was counted; packs never go below 0.
    v_from_packs := least(v_count - v_from_plan, v_extra);
  end if;

  if v_from_packs > 0 then
    update public.business_plans bp set extra_messages = bp.extra_messages - v_from_packs where bp.business_id = v_campaign.business_id;
  end if;
  if v_from_plan > 0 then
    insert into public.plan_usage (business_id, month, campaign_messages) values (v_campaign.business_id, v_month, v_from_plan)
    on conflict (business_id, month) do update set campaign_messages = public.plan_usage.campaign_messages + excluded.campaign_messages;
  end if;

  update public.campaigns c
     set status = 'sending', started_at = now(), last_error = null,
         usage_month = v_month, messages_from_plan = v_from_plan, messages_from_packs = v_from_packs
   where c.id = v_campaign.id;

  return query select true, v_count, null::text;
end;
$$;

-- Cancelling gives back the messages of the recipients not sent to: to the
-- packs first (they were paid for), then to the month.
create or replace function public.cancel_campaign(p_campaign_id uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_campaign  public.campaigns;
  v_skipped   integer;
  v_to_packs  integer;
  v_to_plan   integer;
begin
  if cardinality(private.business_ids()) = 0 then
    raise exception 'Only members of the business can cancel its campaigns' using errcode = 'insufficient_privilege';
  end if;

  select * into v_campaign
    from public.campaigns c
   where c.id = p_campaign_id
     and c.business_id = any (private.business_ids())
     for update;
  if not found then
    raise exception 'Campaign not found' using errcode = 'no_data_found';
  end if;
  if v_campaign.status not in ('draft', 'scheduled', 'sending') then
    raise exception 'This campaign is % and cannot be cancelled', v_campaign.status using errcode = 'check_violation';
  end if;

  update public.campaigns c set status = 'cancelled' where c.id = p_campaign_id;

  -- Recipients a running batch already took ('sending') still get their message.
  update public.campaign_recipients r
     set status = 'skipped', error_message = 'Campaign cancelled'
   where r.campaign_id = p_campaign_id
     and r.status = 'pending';
  get diagnostics v_skipped = row_count;

  if v_skipped > 0 and v_campaign.usage_month is not null then
    v_to_packs := least(v_skipped, v_campaign.messages_from_packs);
    v_to_plan := least(v_skipped - v_to_packs, v_campaign.messages_from_plan);
    update public.campaigns c
       set messages_from_packs = c.messages_from_packs - v_to_packs,
           messages_from_plan  = c.messages_from_plan - v_to_plan
     where c.id = p_campaign_id;
    if v_to_packs > 0 then
      update public.business_plans bp set extra_messages = bp.extra_messages + v_to_packs where bp.business_id = v_campaign.business_id;
    end if;
    if v_to_plan > 0 then
      update public.plan_usage u
         set campaign_messages = greatest(u.campaign_messages - v_to_plan, 0)
       where u.business_id = v_campaign.business_id and u.month = v_campaign.usage_month;
    end if;
  end if;
  return v_skipped;
end;
$$;


-- =============================================================================
-- 7. Paying
-- =============================================================================

-- A plan bought: the same plan goes on from where it ends; another starts now,
-- with what is left of the current one turned into days of the new one.
create or replace function private.apply_plan(p_business_id uuid, p_plan_code text, p_period public.plan_period)
returns timestamptz
language plpgsql
set search_path = ''
as $$
declare
  v_bp       public.business_plans;
  v_old      public.plans;
  v_new      public.plans;
  v_length   interval := case p_period when 'year' then interval '1 year' else interval '1 month' end;
  v_until    timestamptz;
begin
  select * into v_bp from public.business_plans bp where bp.business_id = p_business_id for update;
  select * into v_new from public.plans p where p.code = p_plan_code;
  if v_bp.plan_code = p_plan_code and v_bp.paid_until > now() then
    v_until := v_bp.paid_until + v_length;
  else
    v_until := now() + v_length;
    if v_bp.paid_until > now() and v_bp.plan_code <> 'free' then
      select * into v_old from public.plans p where p.code = v_bp.plan_code;
      v_until := v_until + make_interval(
        secs => extract(epoch from v_bp.paid_until - now()) * v_old.price_month::numeric / greatest(v_new.price_month, 1));
    end if;
  end if;
  update public.business_plans bp
     set plan_code = p_plan_code, paid_until = v_until, reminded_for = null, reminders_sent = 0
   where bp.business_id = p_business_id;
  return v_until;
end;
$$;

-- What a paid payment brings, once.
create or replace function private.payment_paid(p_payment public.payments)
returns void
language plpgsql
set search_path = ''
as $$
begin
  if p_payment.business_id is null then
    return; -- the client was deleted in the meantime
  end if;
  case p_payment.purpose
    when 'plan' then
      perform private.apply_plan(p_payment.business_id, p_payment.plan_code, p_payment.period);
    when 'messages' then
      update public.business_plans bp set extra_messages = bp.extra_messages + p_payment.messages where bp.business_id = p_payment.business_id;
    when 'charge' then
      update public.charges ch set status = 'paid', paid_at = now() where ch.id = p_payment.charge_id and ch.status = 'open';
      if not found then
        -- Money taken all the same: the platform admin sees it, to give it back.
        update public.payments y
           set error = 'Paid after the charge was cancelled or paid by hand: give it back if it was a mistake.'
         where y.id = p_payment.id;
      end if;
  end case;
end;
$$;

create or replace function private.caller_email()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select u.email::text from auth.users u where u.id = auth.uid();
$$;

-- An owner starts paying: the payment, at the price of the moment (never a
-- price from the browser). A payment page still open for the same thing is
-- given again rather than a second one.
create or replace function public.begin_payment(
  p_business_id  uuid,
  p_purpose      public.payment_purpose,
  p_plan_code    text default null,
  p_period       public.plan_period default null,
  p_pack_id      uuid default null,
  p_charge_id    uuid default null
)
returns public.payments
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_name         text;
  v_plan         public.plans;
  v_pack         public.message_packs;
  v_charge       public.charges;
  v_amount       integer;
  v_description  text;
  v_payment      public.payments;
begin
  if not (p_business_id = any (private.owned_business_ids()) or private.is_service_role()) then
    raise exception 'Only the owner of the business can pay' using errcode = 'insufficient_privilege';
  end if;
  if not private.payments_ready() then
    raise exception 'Payments are not set up yet' using errcode = 'HB503';
  end if;
  select b.name into v_name from public.businesses b where b.id = p_business_id and b.status = 'active';
  if not found then
    raise exception 'This business cannot pay now' using errcode = 'check_violation';
  end if;

  case p_purpose
    when 'plan' then
      select * into v_plan from public.plans p where p.code = p_plan_code and p.for_sale;
      if not found or p_period is null then
        raise exception 'This plan cannot be bought' using errcode = 'invalid_parameter_value';
      end if;
      v_amount := case p_period when 'year' then v_plan.price_year else v_plan.price_month end;
      v_description := format('%s plan, %s', v_plan.name, case p_period when 'year' then '1 year' else '1 month' end);
    when 'messages' then
      select * into v_pack from public.message_packs k where k.id = p_pack_id and k.for_sale;
      if not found then
        raise exception 'This pack cannot be bought' using errcode = 'invalid_parameter_value';
      end if;
      v_amount := v_pack.price;
      v_description := format('%s extra campaign messages', to_char(v_pack.messages, 'FM999G999G999'));
    when 'charge' then
      select * into v_charge from public.charges ch where ch.id = p_charge_id and ch.business_id = p_business_id and ch.status = 'open';
      if not found then
        raise exception 'This charge is not open' using errcode = 'invalid_parameter_value';
      end if;
      v_amount := v_charge.amount;
      v_description := v_charge.description;
  end case;

  -- The same thing, still payable on its page for a while: that one.
  select * into v_payment
    from public.payments y
   where y.business_id = p_business_id
     and y.method = 'fapshi'
     and y.status = 'pending'
     and y.purpose = p_purpose
     and y.plan_code is not distinct from (case when p_purpose = 'plan' then p_plan_code end)
     and y.period is not distinct from (case when p_purpose = 'plan' then p_period end)
     and y.messages is not distinct from v_pack.messages
     and y.charge_id is not distinct from (case when p_purpose = 'charge' then p_charge_id end)
     and y.amount = v_amount
     and y.checkout_url is not null
     and y.expires_at > now() + interval '30 minutes'
   order by y.created_at desc
   limit 1;
  if found then
    return v_payment;
  end if;

  insert into public.payments (
    business_id, business_name, purpose, plan_code, period, messages, charge_id, description, amount, method,
    provider_ref, expires_at, next_check_at, created_by_email)
  values (
    p_business_id, v_name, p_purpose,
    case when p_purpose = 'plan' then p_plan_code end,
    case when p_purpose = 'plan' then p_period end,
    v_pack.messages,
    case when p_purpose = 'charge' then p_charge_id end,
    v_description, v_amount, 'fapshi',
    replace(gen_random_uuid()::text, '-', ''), now() + interval '24 hours', now() + interval '2 minutes', private.caller_email())
  returning * into v_payment;
  return v_payment;
end;
$$;

comment on function public.begin_payment(uuid, public.payment_purpose, text, public.plan_period, uuid, uuid) is
  'An owner starts paying for a plan, a pack or a charge; returns the payment (pending) or the one already open. Owner or service role.';

create or replace function public.attach_checkout(p_payment_id uuid, p_tx_id text, p_url text)
returns void
language plpgsql
set search_path = ''
as $$
begin
  if p_tx_id is null or p_tx_id !~ '^[A-Za-z0-9_-]{1,100}$' or p_url is null or p_url !~ '^https://' or char_length(p_url) > 1000 then
    raise exception 'Fapshi answered without a usable payment page' using errcode = 'invalid_parameter_value';
  end if;
  update public.payments y
     set provider_tx_id = p_tx_id, checkout_url = p_url
   where y.id = p_payment_id and y.status = 'pending' and y.provider_tx_id is null;
  if not found then
    raise exception 'This payment has its page already, or is over' using errcode = 'check_violation';
  end if;
end;
$$;

comment on function public.attach_checkout(uuid, text, text) is
  'Keeps the Fapshi transaction and payment page of a payment. Service role only.';

-- Fapshi did not give a page: nothing can be paid on this one.
create or replace function public.cancel_checkout(p_payment_id uuid, p_error text)
returns void
language sql
set search_path = ''
as $$
  update public.payments y
     set status = 'cancelled', error = left(p_error, 500), next_check_at = null
   where y.id = p_payment_id and y.status = 'pending' and y.provider_tx_id is null;
$$;

comment on function public.cancel_checkout(uuid, text) is
  'A payment whose Fapshi page could not be made. Service role only.';

-- What Fapshi says about a payment, once the server asked it (never what a
-- webhook claims). Paid: the plan, pack or charge is applied, once, and the
-- receipt numbered. Failed stays open while the payment page still takes
-- payments (the owner may try again on it). Returns the payment as it is now.
create or replace function public.settle_payment(p_payment_id uuid, p_fapshi_status text, p_amount integer default null, p_error text default null)
returns public.payments
language plpgsql
set search_path = ''
as $$
declare
  v_payment  public.payments;
  v_status   text := upper(coalesce(p_fapshi_status, 'UNKNOWN'));
  v_over     boolean;
  v_give_up  boolean;
  v_delay    interval;
begin
  select * into v_payment from public.payments y where y.id = p_payment_id for update;
  if not found then
    raise exception 'payment % does not exist', p_payment_id using errcode = 'no_data_found';
  end if;
  if v_payment.method <> 'fapshi' or v_payment.status not in ('pending', 'failed') then
    return v_payment; -- paid, refunded, expired, cancelled: final
  end if;

  -- The page takes payments for a day; Fapshi's answer about it is awaited a week longer.
  v_over := now() > v_payment.expires_at + interval '1 hour';
  v_give_up := now() > v_payment.expires_at + interval '7 days';
  -- 1, 1, 2, 2, 5, 5, 10, 15, 30 minutes, then hourly.
  v_delay := case
               when v_payment.check_count >= 9 then interval '1 hour'
               else make_interval(mins => (array[1, 1, 2, 2, 5, 5, 10, 15, 30])[v_payment.check_count + 1])
             end;

  if v_status = 'SUCCESSFUL' then
    -- Applied only for the amount asked: anything else is for the platform admin to look at.
    if p_amount is distinct from v_payment.amount then
      update public.payments y
         set error = case
                       when p_amount is null then 'Fapshi says it is paid, but not how much: check it in Fapshi''s dashboard.'
                       else format('Fapshi reports %s XAF paid instead of %s: check it in Fapshi''s dashboard.', p_amount, v_payment.amount)
                     end,
             checked_at = now(), check_count = y.check_count + 1,
             next_check_at = case when v_give_up then null else now() + interval '1 hour' end
       where y.id = p_payment_id
      returning * into v_payment;
      return v_payment;
    end if;
    update public.payments y
       set status = 'paid', paid_at = now(), checked_at = now(), check_count = y.check_count + 1, next_check_at = null, error = null,
           receipt_number = case when y.amount > 0 then nextval('public.payment_receipt_numbers') end
     where y.id = p_payment_id
    returning * into v_payment;
    perform private.payment_paid(v_payment);
    return v_payment;
  end if;

  update public.payments y
     set status        = case
                           when v_status = 'EXPIRED' or (v_over and y.status = 'pending' and v_status in ('PENDING', 'CREATED')) then 'expired'
                           when v_status = 'FAILED' then 'failed'
                           else y.status
                         end::public.payment_status,
         error         = case
                           when p_error is not null and v_give_up then left('Fapshi could not be asked for a week after the page closed: check this payment in Fapshi''s dashboard. ' || p_error, 500)
                           when p_error is not null then left(p_error, 500)
                           else y.error
                         end,
         checked_at    = now(),
         check_count   = y.check_count + 1,
         next_check_at = case
                           when v_status = 'EXPIRED' then null
                           -- Fapshi answered about a page that is over: nothing more to wait for.
                           when v_over and v_status in ('PENDING', 'CREATED', 'FAILED') then null
                           -- Fapshi did not answer (or said something else): asked again, for a week after the page closed.
                           when v_give_up then null
                           else now() + v_delay
                         end
   where y.id = p_payment_id
  returning * into v_payment;
  return v_payment;
end;
$$;

comment on function public.settle_payment(uuid, text, integer, text) is
  'Records what Fapshi said about a payment after the server asked it; applies a paid one once. Service role only.';

-- The worker's list: payments to ask Fapshi about now. Pages that were never
-- made are closed first.
create or replace function public.payments_to_check(p_limit integer default 50)
returns setof public.payments
language plpgsql
set search_path = ''
as $$
begin
  update public.payments y
     set status = 'cancelled', error = coalesce(y.error, 'The payment page was never opened at Fapshi'), next_check_at = null
   where y.method = 'fapshi' and y.status = 'pending' and y.provider_tx_id is null and y.created_at < now() - interval '15 minutes';
  return query
    select y.*
      from public.payments y
     where y.method = 'fapshi'
       and y.status in ('pending', 'failed')
       and y.provider_tx_id is not null
       and y.next_check_at <= now()
     order by y.next_check_at
     limit p_limit;
end;
$$;

comment on function public.payments_to_check(integer) is
  'Worker: Fapshi payments to check now (and pages never made are closed). Service role only.';


-- =============================================================================
-- 8. The platform admin's tools
-- =============================================================================

create or replace function private.check_platform_admin()
returns void
language plpgsql
stable
set search_path = ''
as $$
begin
  if not (private.is_platform_admin() or private.is_service_role()) then
    raise exception 'Only a platform admin can do that' using errcode = 'insufficient_privilege';
  end if;
end;
$$;

-- A plan given by hand (paid in cash, by transfer, or offered), until a date.
-- Free ends what was paid. Recorded as a payment, with a receipt for an amount.
create or replace function public.give_plan(p_business_id uuid, p_plan_code text, p_paid_until timestamptz, p_amount integer default 0, p_note text default null)
returns public.payments
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_name     text;
  v_plan     public.plans;
  v_payment  public.payments;
begin
  perform private.check_platform_admin();
  select b.name into v_name from public.businesses b where b.id = p_business_id and b.status <> 'deleting' for update;
  if not found then
    raise exception 'business % does not exist', p_business_id using errcode = 'no_data_found';
  end if;
  select * into v_plan from public.plans p where p.code = p_plan_code;
  if not found then
    raise exception 'There is no plan %', p_plan_code using errcode = 'invalid_parameter_value';
  end if;
  if p_plan_code <> 'free' and (p_paid_until is null or p_paid_until <= now() or p_paid_until > now() + interval '5 years') then
    raise exception 'Choose an end date within the next 5 years' using errcode = 'invalid_parameter_value';
  end if;
  if coalesce(p_amount, 0) < 0 or coalesce(p_amount, 0) > 100000000 then
    raise exception 'The amount must be 0 or more' using errcode = 'invalid_parameter_value';
  end if;

  update public.business_plans bp
     set plan_code = p_plan_code,
         paid_until = case when p_plan_code = 'free' then null else p_paid_until end,
         reminded_for = null, reminders_sent = 0
   where bp.business_id = p_business_id;
  if p_plan_code = 'free' and coalesce(p_amount, 0) = 0 then
    return null;
  end if;

  insert into public.payments (business_id, business_name, purpose, plan_code, description, amount, method, status, paid_at, receipt_number, note, created_by_email)
  values (p_business_id, v_name, 'plan', p_plan_code,
          case when p_plan_code = 'free' then 'Free plan'
               else format('%s plan until %s', v_plan.name, to_char(p_paid_until at time zone 'UTC', 'FMDD Mon YYYY')) end,
          coalesce(p_amount, 0), 'manual', 'paid', now(),
          case when coalesce(p_amount, 0) > 0 then nextval('public.payment_receipt_numbers') end,
          nullif(btrim(coalesce(p_note, '')), ''), private.caller_email())
  returning * into v_payment;
  return v_payment;
end;
$$;

comment on function public.give_plan(uuid, text, timestamptz, integer, text) is
  'Platform admin: gives a client a plan until a date (Free ends a paid plan), recorded as a payment by hand.';

create or replace function public.add_messages_by_hand(p_business_id uuid, p_messages integer, p_amount integer default 0, p_note text default null)
returns public.payments
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_name     text;
  v_payment  public.payments;
begin
  perform private.check_platform_admin();
  if p_messages is null or p_messages not between 1 and 1000000 then
    raise exception 'Give between 1 and 1,000,000 messages' using errcode = 'invalid_parameter_value';
  end if;
  if coalesce(p_amount, 0) not between 0 and 100000000 then
    raise exception 'The amount must be 0 or more' using errcode = 'invalid_parameter_value';
  end if;
  select b.name into v_name from public.businesses b where b.id = p_business_id and b.status <> 'deleting' for update;
  if not found then
    raise exception 'business % does not exist', p_business_id using errcode = 'no_data_found';
  end if;
  update public.business_plans bp set extra_messages = bp.extra_messages + p_messages where bp.business_id = p_business_id;
  insert into public.payments (business_id, business_name, purpose, messages, description, amount, method, status, paid_at, receipt_number, note, created_by_email)
  values (p_business_id, v_name, 'messages', p_messages, format('%s extra campaign messages', to_char(p_messages, 'FM999G999G999')),
          coalesce(p_amount, 0), 'manual', 'paid', now(),
          case when coalesce(p_amount, 0) > 0 then nextval('public.payment_receipt_numbers') end,
          nullif(btrim(coalesce(p_note, '')), ''), private.caller_email())
  returning * into v_payment;
  return v_payment;
end;
$$;

comment on function public.add_messages_by_hand(uuid, integer, integer, text) is
  'Platform admin: adds extra campaign messages to a client, recorded as a payment by hand.';

create or replace function public.create_charge(p_business_id uuid, p_description text, p_amount integer)
returns public.charges
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_charge  public.charges;
begin
  perform private.check_platform_admin();
  if not exists (select 1 from public.businesses b where b.id = p_business_id and b.status <> 'deleting') then
    raise exception 'business % does not exist', p_business_id using errcode = 'no_data_found';
  end if;
  insert into public.charges (business_id, description, amount, created_by_email)
  values (p_business_id, btrim(regexp_replace(coalesce(p_description, ''), '\s+', ' ', 'g')), p_amount, private.caller_email())
  returning * into v_charge;
  return v_charge;
end;
$$;

comment on function public.create_charge(uuid, text, integer) is
  'Platform admin: bills a client a one-off amount, which its owner pays like a plan.';

create or replace function public.cancel_charge(p_charge_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.check_platform_admin();
  update public.charges ch set status = 'cancelled', cancelled_at = now() where ch.id = p_charge_id and ch.status = 'open';
  if not found then
    raise exception 'This charge is not open' using errcode = 'check_violation';
  end if;
  -- A payment whose page was never made is over. A page that exists may still be
  -- paid (the server asks Fapshi to close it): such a payment is recorded, and
  -- says it came after the charge was cancelled.
  update public.payments y
     set status = 'cancelled', next_check_at = null, error = 'The charge was cancelled'
   where y.charge_id = p_charge_id and y.status = 'pending' and y.provider_tx_id is null;
end;
$$;

create or replace function public.mark_charge_paid(p_charge_id uuid, p_note text default null)
returns public.payments
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_charge   public.charges;
  v_name     text;
  v_payment  public.payments;
begin
  perform private.check_platform_admin();
  update public.charges ch set status = 'paid', paid_at = now() where ch.id = p_charge_id and ch.status = 'open'
  returning * into v_charge;
  if not found then
    raise exception 'This charge is not open' using errcode = 'check_violation';
  end if;
  select b.name into v_name from public.businesses b where b.id = v_charge.business_id;
  insert into public.payments (business_id, business_name, purpose, charge_id, description, amount, method, status, paid_at, receipt_number, note, created_by_email)
  values (v_charge.business_id, v_name, 'charge', v_charge.id, v_charge.description, v_charge.amount, 'manual', 'paid', now(),
          nextval('public.payment_receipt_numbers'), nullif(btrim(coalesce(p_note, '')), ''), private.caller_email())
  returning * into v_payment;
  return v_payment;
end;
$$;

-- Money given back by hand (Fapshi's dashboard, mobile money): the payment says
-- so. What it bought is not taken back here; give_plan does that if need be.
create or replace function public.refund_payment(p_payment_id uuid, p_note text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.check_platform_admin();
  if char_length(btrim(coalesce(p_note, ''))) not between 1 and 500 then
    raise exception 'Say why, in a few words' using errcode = 'invalid_parameter_value';
  end if;
  update public.payments y
     set status = 'refunded', refunded_at = now(),
         note = left(concat_ws(' · ', y.note, 'Refunded: ' || btrim(p_note)), 500)
   where y.id = p_payment_id and y.status = 'paid' and y.amount > 0;
  if not found then
    raise exception 'Only a paid payment of more than 0 XAF can be refunded' using errcode = 'check_violation';
  end if;
end;
$$;


-- =============================================================================
-- 9. Reminders before a paid plan ends
-- =============================================================================

-- Plans ending within a week (kind 1) or a day (kind 2) whose owners were not
-- reminded yet, with the owners' addresses.
create or replace function public.plan_reminders_due()
returns table (business_id uuid, business_name text, plan_name text, paid_until timestamptz, kind smallint, owner_emails text[], time_zone text)
language sql
stable
security definer
set search_path = ''
as $$
  select bp.business_id, b.name, p.name, bp.paid_until,
         (case when bp.paid_until <= now() + interval '1 day' then 2 else 1 end)::smallint,
         (select coalesce(array_agg(u.email::text order by u.email), '{}')
            from public.business_members m
            join auth.users u on u.id = m.user_id
           where m.business_id = bp.business_id and m.role = 'owner' and u.email is not null),
         coalesce((select s.timezone from public.business_settings s where s.business_id = bp.business_id), 'UTC')
    from public.business_plans bp
    join public.businesses b on b.id = bp.business_id
    join public.plans p on p.code = bp.plan_code
   where b.status = 'active'
     and bp.plan_code <> 'free'
     and bp.paid_until > now()
     and bp.paid_until <= now() + interval '7 days'
     and (bp.reminded_for is distinct from bp.paid_until
          or bp.reminders_sent < case when bp.paid_until <= now() + interval '1 day' then 2 else 1 end)
     and private.is_service_role();
$$;

comment on function public.plan_reminders_due() is
  'Paid plans ending within 7 days (kind 1) or 1 day (kind 2) whose owners were not reminded of that yet. Service role only.';

create or replace function public.note_plan_reminder(p_business_id uuid, p_paid_until timestamptz, p_kind smallint)
returns boolean
language sql
set search_path = ''
as $$
  update public.business_plans bp
     set reminded_for = p_paid_until,
         reminders_sent = greatest(case when bp.reminded_for = p_paid_until then bp.reminders_sent else 0 end, p_kind)
   where bp.business_id = p_business_id
     and bp.paid_until = p_paid_until
  returning true;
$$;

comment on function public.note_plan_reminder(uuid, timestamptz, smallint) is
  'Records that the owners were reminded (1 = a week before, 2 = a day before) of this end date. Service role only.';

-- pg_cron calls the app itself (not the Edge Function) for what it sends by
-- email: Vault secrets "site_url" (the app's address) and "worker_secret".
-- Without site_url (the app is only on a computer), nothing happens.
create or replace function private.invoke_app(p_path text)
returns bigint
language plpgsql
set search_path = ''
as $$
declare
  v_site_url       text;
  v_worker_secret  text;
begin
  select d.decrypted_secret into v_site_url      from vault.decrypted_secrets d where d.name = 'site_url';
  select d.decrypted_secret into v_worker_secret from vault.decrypted_secrets d where d.name = 'worker_secret';
  if v_site_url is null or v_worker_secret is null or v_site_url !~ '^https://' then
    return null;
  end if;
  return net.http_post(
    url                  := rtrim(v_site_url, '/') || p_path,
    headers              := jsonb_build_object('Content-Type', 'application/json', 'x-worker-secret', v_worker_secret),
    body                 := jsonb_build_object('scheduled_at', now()),
    timeout_milliseconds := 55000
  );
end;
$$;

comment on function private.invoke_app(text) is
  'Called by pg_cron: POSTs to a path of the app (Vault site_url) with the x-worker-secret header; nothing without site_url.';

select cron.schedule('hub-plan-reminders', '7 * * * *', $job$ select private.invoke_app('/api/jobs/plan-reminders') $job$);
-- Only when a Fapshi payment is waiting to be checked.
select cron.schedule('hub-check-payments', '* * * * *', $job$
  select private.invoke_worker('payments')
   where exists (select 1 from public.payments y
                  where y.method = 'fapshi' and y.status in ('pending', 'failed') and y.next_check_at <= now())
$job$);


-- =============================================================================
-- 10. Row level security and privileges
-- =============================================================================

alter table public.plans enable row level security;
create policy "Everyone signed in reads the plans"
  on public.plans for select to authenticated
  using (true);
create policy "Platform admins edit the plans"
  on public.plans for update to authenticated
  using ((select private.is_platform_admin()))
  with check ((select private.is_platform_admin()));
revoke all on table public.plans from public, anon, authenticated;
grant select on table public.plans to authenticated;
grant update (name, price_month, price_year, customers, campaign_messages, team_members, posts, for_sale) on table public.plans to authenticated;
grant all on table public.plans to service_role;

alter table public.message_packs enable row level security;
create policy "Everyone signed in reads the packs"
  on public.message_packs for select to authenticated
  using (true);
create policy "Platform admins add packs"
  on public.message_packs for insert to authenticated
  with check ((select private.is_platform_admin()));
create policy "Platform admins edit packs"
  on public.message_packs for update to authenticated
  using ((select private.is_platform_admin()))
  with check ((select private.is_platform_admin()));
revoke all on table public.message_packs from public, anon, authenticated;
grant select on table public.message_packs to authenticated;
grant insert (messages, price, for_sale), update (messages, price, for_sale) on table public.message_packs to authenticated;
grant all on table public.message_packs to service_role;

alter table public.plan_usage enable row level security;
create policy "Only the database's functions keep the usage"
  on public.plan_usage for all to authenticated
  using (false)
  with check (false);
revoke all on table public.plan_usage from public, anon, authenticated;
grant all on table public.plan_usage to service_role;

alter table public.business_plans enable row level security;
create policy "Members and platform admins read the plan"
  on public.business_plans for select to authenticated
  using (business_id = any ((select private.business_ids())::uuid[]) or (select private.is_platform_admin()));
revoke all on table public.business_plans from public, anon, authenticated;
grant select on table public.business_plans to authenticated;
grant all on table public.business_plans to service_role;

alter table public.charges enable row level security;
create policy "Owners and platform admins read charges"
  on public.charges for select to authenticated
  using (business_id = any ((select private.owned_business_ids())::uuid[]) or (select private.is_platform_admin()));
revoke all on table public.charges from public, anon, authenticated;
grant select on table public.charges to authenticated;
grant all on table public.charges to service_role;

alter table public.payments enable row level security;
create policy "Owners and platform admins read payments"
  on public.payments for select to authenticated
  using (business_id = any ((select private.owned_business_ids())::uuid[]) or (select private.is_platform_admin()));
revoke all on table public.payments from public, anon, authenticated;
grant select on table public.payments to authenticated;
grant all on table public.payments to service_role;
revoke all on sequence public.payment_receipt_numbers from public, anon, authenticated;
grant usage on sequence public.payment_receipt_numbers to service_role;

revoke all on function
  private.seed_business_plan(), private.payments_ready(), private.plan_in_effect(uuid), private.business_month(uuid, timestamptz),
  private.plan_limit_reached(public.plans, text), private.campaign_messages_used(uuid, date), private.posts_in_month(uuid, date, uuid),
  private.is_member_request(), private.check_customer_limit(), private.check_post_limit(), private.apply_plan(uuid, text, public.plan_period),
  private.payment_paid(public.payments), private.caller_email(), private.check_platform_admin(), private.invoke_app(text),
  private.forget_payer(), private.note_post_published()
from public;
-- start_campaign and settle_payment run as the service role (the worker, the server).
grant execute on function
  private.plan_in_effect(uuid), private.business_month(uuid, timestamptz), private.campaign_messages_used(uuid, date),
  private.apply_plan(uuid, text, public.plan_period), private.payment_paid(public.payments)
to service_role;

revoke all on function
  public.get_payment_credentials(), public.attach_checkout(uuid, text, text), public.cancel_checkout(uuid, text),
  public.settle_payment(uuid, text, integer, text), public.payments_to_check(integer), public.plan_reminders_due(),
  public.note_plan_reminder(uuid, timestamptz, smallint)
from public, anon, authenticated;
grant execute on function
  public.get_payment_credentials(), public.attach_checkout(uuid, text, text), public.cancel_checkout(uuid, text),
  public.settle_payment(uuid, text, integer, text), public.payments_to_check(integer), public.plan_reminders_due(),
  public.note_plan_reminder(uuid, timestamptz, smallint)
to service_role;

revoke all on function
  public.set_payment_secret(text, text), public.plan_overview(uuid),
  public.begin_payment(uuid, public.payment_purpose, text, public.plan_period, uuid, uuid),
  public.give_plan(uuid, text, timestamptz, integer, text), public.add_messages_by_hand(uuid, integer, integer, text),
  public.create_charge(uuid, text, integer), public.cancel_charge(uuid), public.mark_charge_paid(uuid, text),
  public.refund_payment(uuid, text)
from public, anon;
grant execute on function
  public.set_payment_secret(text, text), public.plan_overview(uuid),
  public.begin_payment(uuid, public.payment_purpose, text, public.plan_period, uuid, uuid),
  public.give_plan(uuid, text, timestamptz, integer, text), public.add_messages_by_hand(uuid, integer, integer, text),
  public.create_charge(uuid, text, integer), public.cancel_charge(uuid), public.mark_charge_paid(uuid, text),
  public.refund_payment(uuid, text)
to authenticated, service_role;
