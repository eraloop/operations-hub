-- Receipts and quotes a customer can open from WhatsApp.
--
--   A receipt is a page for one completed visit: what they had, what they paid and, if anything, what is still to pay. It is made from the visit
--   as it is now, so it never needs writing twice; the link is made the first time somebody sends it. It is a receipt, not an invoice.
--   A quote is a price in writing, for one customer, good until a day. It can be called off, and it can become a visit.
--
-- Each has a random key, and the key is all the public page needs: whoever has the link can read that one receipt or quote and nothing else.
-- The pages are served by the app with the service role (public_receipt, public_quote); no visitor reads these tables.

create table public.receipt_links (
  visit_id    uuid primary key,
  business_id uuid not null references public.businesses (id) on delete cascade,
  key         uuid not null default gen_random_uuid(),
  created_at  timestamptz not null default now(),

  constraint receipt_links_key_once unique (key),
  constraint receipt_links_visit_fkey foreign key (business_id, visit_id)
    references public.visits (business_id, id) on delete cascade
);

create index receipt_links_business_idx on public.receipt_links (business_id);

comment on table public.receipt_links is 'The key of the receipt page of a visit, made the first time the receipt is sent. Read and written through functions only.';

alter table public.receipt_links enable row level security;
revoke all on table public.receipt_links from public, anon, authenticated;
grant all on table public.receipt_links to service_role;

create table public.quotes (
  id           uuid primary key default gen_random_uuid(),
  business_id  uuid not null references public.businesses (id) on delete cascade,
  contact_id   uuid not null,
  key          uuid not null default gen_random_uuid(),
  -- [{"name": "Box braids", "quantity": 1, "unit_price": 15000, "catalog_item_id": "..." or null}], as save_quote checked them.
  items        jsonb not null,
  total        bigint not null,
  note         text,
  -- The last day the price holds, in the business's own days.
  valid_until  date not null,
  created_by   uuid references auth.users (id) on delete set null,
  created_at   timestamptz not null default now(),
  cancelled_at timestamptz,
  -- The visit it became.
  visit_id     uuid,
  -- The screen's own id for one press of the button: a second request with it makes nothing.
  request_id   uuid,

  constraint quotes_key_once unique (key),
  constraint quotes_items_valid check (jsonb_typeof(items) = 'array' and jsonb_array_length(items) between 1 and 30),
  constraint quotes_total_valid check (total between 0 and 3000000000000),
  constraint quotes_note_valid check (note is null or char_length(note) <= 500),
  constraint quotes_contact_fkey foreign key (business_id, contact_id)
    references public.contacts (business_id, id) on delete cascade,
  constraint quotes_visit_fkey foreign key (business_id, visit_id)
    references public.visits (business_id, id) on delete set null (visit_id)
);

create index quotes_contact_idx on public.quotes (business_id, contact_id, created_at desc);
create index quotes_visit_idx on public.quotes (visit_id) where visit_id is not null;
create unique index quotes_request_once on public.quotes (business_id, request_id) where request_id is not null;

comment on table public.quotes is 'Prices in writing for a customer. Written through save_quote, cancel_quote and quote_sold.';

alter table public.quotes enable row level security;
create policy "Members see the quotes of their business"
  on public.quotes for select to authenticated
  using (business_id = any ((select private.business_ids())::uuid[]));
revoke all on table public.quotes from public, anon, authenticated;
grant select on table public.quotes to authenticated;
grant all on table public.quotes to service_role;

-- The key of a completed visit's receipt page: made the first time, the same ever after. Raises, by hint: visit_gone, visit_not_completed.
create or replace function public.visit_receipt_link(p_visit_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_business uuid := private.current_business_id();
  v_status   public.visit_status;
  v_key      uuid;
begin
  if v_business is null or not (v_business = any (private.business_ids())) then
    raise exception 'Only members of the business can send receipts' using errcode = 'insufficient_privilege';
  end if;
  select v.status into v_status from public.visits v where v.id = p_visit_id and v.business_id = v_business;
  if not found then
    raise exception 'Visit not found' using errcode = 'no_data_found', hint = 'visit_gone';
  end if;
  if v_status <> 'completed' then
    raise exception 'A receipt is for a completed visit' using errcode = 'check_violation', hint = 'visit_not_completed';
  end if;
  insert into public.receipt_links (visit_id, business_id) values (p_visit_id, v_business) on conflict (visit_id) do nothing;
  select l.key into v_key from public.receipt_links l where l.visit_id = p_visit_id;
  return v_key;
end;
$$;

-- What a receipt page says (service role only). Null: no such receipt. {"valid": false, ...}: the visit is not a completed one any more.
create or replace function public.public_receipt(p_key uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_visit    public.visits;
  v_settings public.business_settings;
  v_who      text;
begin
  if not private.is_service_role() then
    raise exception 'Not allowed' using errcode = 'insufficient_privilege';
  end if;
  select v.* into v_visit
    from public.receipt_links l
    join public.visits v on v.id = l.visit_id and v.business_id = l.business_id
    join public.businesses b on b.id = l.business_id and b.status <> 'deleting'
   where l.key = p_key;
  if not found then
    return null;
  end if;
  select s.* into v_settings from public.business_settings s where s.business_id = v_visit.business_id;
  if v_visit.status <> 'completed' then
    return jsonb_build_object('valid', false, 'business_id', v_visit.business_id, 'business_name', v_settings.business_name, 'language', v_settings.customer_language);
  end if;
  select nullif(btrim(c.full_name), '') into v_who from public.contacts c where c.id = v_visit.contact_id;
  return jsonb_build_object(
    'valid', true,
    'business_id', v_visit.business_id,
    'business_name', v_settings.business_name,
    'language', v_settings.customer_language,
    'time_zone', coalesce(v_settings.timezone, 'UTC'),
    'number', upper(left(replace(p_key::text, '-', ''), 8)),
    'customer', v_who,
    'completed_at', v_visit.completed_at,
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
               'name', i.item_name, 'quantity', i.quantity, 'unit_price', i.unit_price,
               'package', i.customer_package_id is not null,
               'serial', u.serial, 'warranty_until', u.warranty_until)
             order by i.created_at, i.id)
        from public.visit_items i
        left join public.product_units u on u.id = i.product_unit_id and u.business_id = i.business_id
       where i.visit_id = v_visit.id), '[]'::jsonb),
    'subtotal', v_visit.subtotal_amount,
    'package_amount', v_visit.package_amount,
    'discount', v_visit.discount_amount,
    'paid', v_visit.amount_paid,
    'method', v_visit.payment_method,
    'left_to_pay', coalesce((
      select o.left_to_pay from private.owed_open(v_visit.business_id, v_visit.contact_id) o where o.visit_id = v_visit.id), 0));
end;
$$;

-- A new quote for a customer. p_items: [{"name", "quantity", "unit_price", "catalog_item_id"?}]. Returns its id. Raises, by hint: contact_gone,
-- bad_items, bad_until.
create or replace function public.save_quote(p_contact_id uuid, p_items jsonb, p_note text default null, p_valid_until date default null, p_request_id uuid default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_business uuid := private.current_business_id();
  v_today    date;
  v_until    date;
  v_line     jsonb;
  v_name     text;
  v_quantity numeric;
  v_price    numeric;
  v_item     uuid;
  v_items    jsonb := '[]'::jsonb;
  v_total    bigint := 0;
  v_id       uuid;
begin
  if v_business is null or not (v_business = any (private.business_ids())) then
    raise exception 'Only members of the business can make quotes' using errcode = 'insufficient_privilege';
  end if;
  perform 1 from public.contacts c where c.id = p_contact_id and c.business_id = v_business for no key update;
  if not found then
    raise exception 'Customer not found' using errcode = 'no_data_found', hint = 'contact_gone';
  end if;
  if p_request_id is not null then
    select q.id into v_id from public.quotes q where q.business_id = v_business and q.request_id = p_request_id;
    if found then
      return v_id;
    end if;
  end if;
  select (now() at time zone coalesce(s.timezone, 'UTC'))::date into v_today from public.business_settings s where s.business_id = v_business;
  v_today := coalesce(v_today, (now() at time zone 'UTC')::date);
  v_until := coalesce(p_valid_until, v_today + 14);
  if v_until < v_today or v_until > v_today + 366 then
    raise exception 'A quote is good until a day from today to a year on' using errcode = 'invalid_parameter_value', hint = 'bad_until';
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) not between 1 and 30 then
    raise exception 'A quote has 1 to 30 lines' using errcode = 'invalid_parameter_value', hint = 'bad_items';
  end if;
  for v_line in select e.value from jsonb_array_elements(p_items) with ordinality e order by e.ordinality loop
    if jsonb_typeof(v_line) <> 'object' or jsonb_typeof(v_line -> 'name') is distinct from 'string'
       or jsonb_typeof(v_line -> 'quantity') is distinct from 'number' or jsonb_typeof(v_line -> 'unit_price') is distinct from 'number' then
      raise exception 'A line has a name, a quantity and a price' using errcode = 'invalid_parameter_value', hint = 'bad_items';
    end if;
    v_name := btrim(v_line ->> 'name');
    v_quantity := (v_line ->> 'quantity')::numeric;
    v_price := (v_line ->> 'unit_price')::numeric;
    if char_length(v_name) not between 1 and 120
       or v_quantity <> trunc(v_quantity) or v_quantity not between 1 and 100
       or v_price <> trunc(v_price) or v_price not between 0 and 1000000000 then
      raise exception 'A line has a name, a quantity from 1 to 100 and a price in francs' using errcode = 'invalid_parameter_value', hint = 'bad_items';
    end if;
    -- (an item of this business's catalog, or none)
    v_item := null;
    if (v_line ->> 'catalog_item_id') ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      select i.id into v_item from public.catalog_items i where i.id = (v_line ->> 'catalog_item_id')::uuid and i.business_id = v_business;
    end if;
    v_items := v_items || jsonb_build_array(jsonb_build_object('name', v_name, 'quantity', v_quantity::integer, 'unit_price', v_price::bigint, 'catalog_item_id', v_item));
    v_total := v_total + v_quantity::bigint * v_price::bigint;
  end loop;
  insert into public.quotes (business_id, contact_id, items, total, note, valid_until, created_by, request_id)
  values (v_business, p_contact_id, v_items, v_total, left(nullif(btrim(p_note), ''), 500), v_until, auth.uid(), p_request_id)
  returning id into v_id;
  return v_id;
end;
$$;

-- A quote called off: its page says so. Raises, by hint: quote_gone, quote_sold (it became a visit).
create or replace function public.cancel_quote(p_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_business uuid := private.current_business_id();
  v_quote    public.quotes;
begin
  if v_business is null or not (v_business = any (private.business_ids())) then
    raise exception 'Only members of the business can change quotes' using errcode = 'insufficient_privilege';
  end if;
  select q.* into v_quote from public.quotes q where q.id = p_id and q.business_id = v_business for update;
  if not found then
    raise exception 'Quote not found' using errcode = 'no_data_found', hint = 'quote_gone';
  end if;
  if v_quote.visit_id is not null then
    raise exception 'This quote became a visit' using errcode = 'check_violation', hint = 'quote_sold';
  end if;
  update public.quotes q set cancelled_at = coalesce(q.cancelled_at, now()) where q.id = p_id;
  return true;
end;
$$;

-- The visit a quote became: a completed visit of the same customer. The first one stays. Raises, by hint: quote_gone, visit_gone.
create or replace function public.quote_sold(p_id uuid, p_visit_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_business uuid := private.current_business_id();
  v_quote    public.quotes;
begin
  if v_business is null or not (v_business = any (private.business_ids())) then
    raise exception 'Only members of the business can change quotes' using errcode = 'insufficient_privilege';
  end if;
  select q.* into v_quote from public.quotes q where q.id = p_id and q.business_id = v_business and q.cancelled_at is null for update;
  if not found then
    raise exception 'Quote not found' using errcode = 'no_data_found', hint = 'quote_gone';
  end if;
  if not exists (select 1 from public.visits v where v.id = p_visit_id and v.business_id = v_business and v.contact_id = v_quote.contact_id and v.status = 'completed') then
    raise exception 'Visit not found' using errcode = 'no_data_found', hint = 'visit_gone';
  end if;
  update public.quotes q set visit_id = p_visit_id where q.id = p_id and q.visit_id is null;
  return found;
end;
$$;

-- What a quote's page says (service role only). Null: no such quote. state: open, expired (its last day has passed), cancelled, or accepted (it
-- became a visit).
create or replace function public.public_quote(p_key uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_quote    public.quotes;
  v_settings public.business_settings;
  v_today    date;
begin
  if not private.is_service_role() then
    raise exception 'Not allowed' using errcode = 'insufficient_privilege';
  end if;
  select q.* into v_quote
    from public.quotes q
    join public.businesses b on b.id = q.business_id and b.status <> 'deleting'
   where q.key = p_key;
  if not found then
    return null;
  end if;
  select s.* into v_settings from public.business_settings s where s.business_id = v_quote.business_id;
  v_today := (now() at time zone coalesce(v_settings.timezone, 'UTC'))::date;
  return jsonb_build_object(
    'state', case when v_quote.visit_id is not null then 'accepted' when v_quote.cancelled_at is not null then 'cancelled' when v_quote.valid_until < v_today then 'expired' else 'open' end,
    'business_id', v_quote.business_id,
    'business_name', v_settings.business_name,
    'language', v_settings.customer_language,
    'time_zone', coalesce(v_settings.timezone, 'UTC'),
    'number', upper(left(replace(p_key::text, '-', ''), 8)),
    'customer', (select nullif(btrim(c.full_name), '') from public.contacts c where c.id = v_quote.contact_id),
    'created_at', v_quote.created_at,
    'valid_until', v_quote.valid_until,
    -- (without the catalog ids: they are the business's own)
    'items', (select jsonb_agg(e.value - 'catalog_item_id' order by e.ordinality) from jsonb_array_elements(v_quote.items) with ordinality e),
    'total', v_quote.total,
    'note', v_quote.note);
end;
$$;

revoke all on function
  public.visit_receipt_link(uuid), public.public_receipt(uuid), public.save_quote(uuid, jsonb, text, date, uuid), public.cancel_quote(uuid), public.quote_sold(uuid, uuid), public.public_quote(uuid)
from public, anon, authenticated, service_role;

grant execute on function public.visit_receipt_link(uuid), public.save_quote(uuid, jsonb, text, date, uuid), public.cancel_quote(uuid), public.quote_sold(uuid, uuid) to authenticated;
grant execute on function public.public_receipt(uuid), public.public_quote(uuid) to service_role;
