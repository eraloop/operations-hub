\set ON_ERROR_STOP on
-- The item a post sells, in the reply to its comments (migration 20261221120000). Run after 37_post_kit.sql (business O:
-- t.ow, t.ow_do, t.pk_post; manager 0a, staff 0b) and 02_studio.sql. Every block runs in a transaction that is rolled back.
set timezone = 'UTC';

-- An item of O (or of another business), as the server writes it.
create or replace function t.ri_item(p_name text, p_price integer, p_display public.price_display default 'fixed', p_images text[] default '{}',
  p_business uuid default null, p_type public.catalog_item_type default 'product') returns uuid language plpgsql as $$
declare v uuid; cat uuid; b uuid := coalesce(p_business, t.ow());
begin
  perform t.as_service();
  select id into cat from public.catalog_categories where business_id = b and name = 'Reply items';
  if cat is null then
    insert into public.catalog_categories (business_id, name) values (b, 'Reply items') returning id into cat;
  end if;
  insert into public.catalog_items (business_id, category_id, item_type, name, price_amount, price_display, image_urls)
  values (b, cat, p_type, p_name, p_price, p_display, p_images) returning id into v;
  return v;
end $$;
-- A post of O on Facebook that answers "price", naming this item.
create or replace function t.ri_post(p_item uuid) returns uuid language plpgsql as $$
declare p uuid;
begin
  perform t.as_service();
  p := t.pk_post('Wax dresses are back', now());
  update public.social_posts set platforms = '{facebook}' where id = p;
  insert into public.comment_reply_rules (post_id, business_id, keywords, message, catalog_item_id) values (p, t.ow(), '{price}', 'Sizes S to XL.', p_item);
  return p;
end $$;
-- Someone comments, and the worker claims the reply: the row it gets.
create or replace function t.ri_claim(p_post uuid, p_who text) returns jsonb language plpgsql as $$
declare r jsonb; v bigint;
begin
  perform t.as_service();
  insert into public.comment_replies (business_id, post_id, platform, comment_id, commenter_id, keyword, commented_at)
  values (t.ow(), p_post, 'facebook', 'c-ri-' || p_who, 'u-ri-' || p_who, 'price', now()) returning id into v;
  set local role service_role;
  select to_jsonb(c) into r from public.claim_comment_replies(5, array[v]) c;
  assert r is not null, 'claimed';
  reset role;
  return r;
end $$;
grant execute on all functions in schema t to public;

\echo '== R0 privileges: the worker claims; the team names an item in their own rule'
do $$
begin
  assert has_function_privilege('service_role', 'public.claim_comment_replies(integer, bigint[])', 'execute');
  assert not has_function_privilege('authenticated', 'public.claim_comment_replies(integer, bigint[])', 'execute');
  assert not has_function_privilege('anon', 'public.claim_comment_replies(integer, bigint[])', 'execute');
  assert has_column_privilege('authenticated', 'public.comment_reply_rules', 'catalog_item_id', 'insert');
  assert has_column_privilege('authenticated', 'public.comment_reply_rules', 'catalog_item_id', 'update');
  assert (select attstattarget from pg_attribute where attrelid = 'public.comment_reply_rules'::regclass and attname = 'catalog_item_id') = 0;
end $$;

\echo '== R1 the reply carries the item as the catalog has it when it goes'
begin;
do $$
declare item uuid; p uuid; r jsonb;
begin
  item := t.ri_item('Wax dress', 15000, 'fixed', array['https://files.test/a.jpg', 'https://files.test/b.jpg']);
  p := t.ri_post(item);
  r := t.ri_claim(p, '1');
  assert r ->> 'message' = 'Sizes S to XL.', r::text;
  assert (r ->> 'item_name', (r ->> 'item_price_amount')::int, r ->> 'item_price_display', r ->> 'item_image', (r ->> 'item_in_stock')::boolean)
       = ('Wax dress', 15000, 'fixed', 'https://files.test/a.jpg', true), r::text;

  -- A new price in the catalog is the price people are told.
  update public.catalog_items set price_amount = 12000, price_display = 'from' where id = item;
  r := t.ri_claim(p, '2');
  assert ((r ->> 'item_price_amount')::int, r ->> 'item_price_display') = (12000, 'from'), r::text;

  -- Out of stock: said so.
  update public.catalog_items set in_stock = false where id = item;
  r := t.ri_claim(p, '3');
  assert (r ->> 'item_in_stock')::boolean is false, r::text;

  -- Without a photo, or with a blank one: none.
  update public.catalog_items set image_urls = array['  '] where id = item;
  r := t.ri_claim(p, '4');
  assert r -> 'item_image' = 'null'::jsonb and r ->> 'item_name' = 'Wax dress', r::text;

  -- Switched off, or archived: left out, and the reply still goes.
  update public.catalog_items set is_active = false where id = item;
  r := t.ri_claim(p, '5');
  assert r ->> 'message' = 'Sizes S to XL.' and r -> 'item_name' = 'null'::jsonb and r -> 'item_in_stock' = 'null'::jsonb, r::text;
  update public.catalog_items set is_active = true, archived_at = now() where id = item;
  r := t.ri_claim(p, '6');
  assert r ->> 'message' = 'Sizes S to XL.' and r -> 'item_name' = 'null'::jsonb, r::text;
end $$;
rollback;

\echo '== R2 a service is never out of stock; a reply without an item is as before'
begin;
do $$
declare item uuid; p uuid; r jsonb;
begin
  item := t.ri_item('Knotless braids', 25000, 'from', '{}', null, 'service');
  update public.catalog_items set in_stock = false where id = item;
  p := t.ri_post(item);
  r := t.ri_claim(p, '1');
  assert (r ->> 'item_name', (r ->> 'item_in_stock')::boolean, r ->> 'item_price_display') = ('Knotless braids', true, 'from'), r::text;

  p := t.ri_post(null);
  r := t.ri_claim(p, '2');
  assert r ->> 'message' = 'Sizes S to XL.' and r -> 'item_name' = 'null'::jsonb and r -> 'item_price_amount' = 'null'::jsonb, r::text;
end $$;
rollback;

\echo '== R3 only an item of the same business; removing the item keeps the rule'
begin;
do $$
declare mine uuid; theirs uuid; p uuid;
begin
  mine := t.ri_item('Wax dress', 15000);
  theirs := t.ri_item('Their dress', 9000, 'fixed', '{}', t.b());
  p := t.ri_post(mine);
  assert t.ow_do('0a', format('update public.comment_reply_rules set catalog_item_id = %L where post_id = %L', theirs, p)) like '23503:%',
    'another business''s item';
  assert t.ow_do('0a', format('update public.comment_reply_rules set catalog_item_id = null where post_id = %L', p)) = 'no error';
  assert t.ow_do('0a', format('update public.comment_reply_rules set catalog_item_id = %L where post_id = %L', mine, p)) = 'no error';
  perform t.as_service();
  delete from public.catalog_items where id = mine;
  assert (select catalog_item_id is null and enabled and message = 'Sizes S to XL.' from public.comment_reply_rules where post_id = p);
end $$;
rollback;

\echo '== R4 with approval on, the owner or a manager chooses the item'
begin;
do $$
declare a uuid; b uuid; p uuid; upd text := 'update public.comment_reply_rules set %s where post_id = %L';
begin
  a := t.ri_item('Wax dress', 15000);
  b := t.ri_item('Cheap dress', 100);
  p := t.ri_post(a);
  perform t.as_service();
  update public.business_settings set post_approval = true where business_id = t.ow();
  assert t.ow_do('0b', format(upd, format('catalog_item_id = %L', b), p)) = '23514:approval_needed';
  assert t.ow_do('0b', format(upd, 'catalog_item_id = null', p)) = '23514:approval_needed', 'nor take it away';
  assert t.ow_do('0b', format(upd, format('enabled = true, catalog_item_id = %L', a), p)) = 'no error', 'saving the post again with the same item';
  assert t.ow_do('0a', format(upd, format('catalog_item_id = %L', b), p)) = 'no error';
  assert (select catalog_item_id = b from public.comment_reply_rules where post_id = p);
  perform t.as_service();
  update public.business_settings set post_approval = false where business_id = t.ow();
  assert t.ow_do('0b', format(upd, format('catalog_item_id = %L', a), p)) = 'no error', 'approval off: the team chooses';
end $$;
rollback;

\echo 'comment reply item: all passed'
