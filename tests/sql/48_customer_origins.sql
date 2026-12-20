\set ON_ERROR_STOP on
-- Which post or ad brought each customer (migration 20261220110000). Run after 47_due_and_offer_limit.sql (t.as_user, t.as_service, t.u,
-- t.team, t.hint_of, t.newcomer; owner 0c, staff 0b, B's owner 0f). Its own business O (UTC). Every block runs in a transaction that is
-- rolled back.
set timezone = 'UTC';

create or replace function t.og() returns uuid language sql immutable as $$ select 'e7d00000-0000-4000-8000-0000000000d8'::uuid $$;
-- Two posts whose ids begin alike, one of O and one of B (a reference finds the business's own); another post of O.
create or replace function t.og_post() returns uuid language sql immutable as $$ select '1a2b3c4d-0000-4000-8000-0000000000e1'::uuid $$;
create or replace function t.og_post_b() returns uuid language sql immutable as $$ select '1a2b3c4d-0000-4000-8000-0000000000e2'::uuid $$;
create or replace function t.og_post2() returns uuid language sql immutable as $$ select '5e6f7a8b-0000-4000-8000-0000000000e3'::uuid $$;
-- record_contact_origin as the webhook calls it.
create or replace function t.og_record(p_contact uuid, p_channel text, p_hex text default null, p_ad text default null, p_headline text default null, p_url text default null)
returns boolean language plpgsql as $$
declare r boolean;
begin
  set local role service_role;
  r := public.record_contact_origin(p_contact, p_channel, p_hex, p_ad, p_headline, p_url);
  reset role;
  return r;
end $$;
-- The report as one of the team sees it: "channel|post caption or ad headline|customers|spent" lines, in order.
create or replace function t.og_report(p_who text default '0c', p_since timestamptz default null) returns text[] language plpgsql as $$
declare r text[];
begin
  set local role authenticated;
  perform t.as_user(p_who, t.og());
  select coalesce(array_agg(x.channel || '|' || coalesce(x.post_caption, x.ad_headline, '-') || '|' || x.customers || '|' || x.spent), '{}')
    into r from public.origin_report(p_since) x;
  reset role;
  return r;
end $$;
grant execute on all functions in schema t to public;

insert into public.businesses (id, name) values (t.og(), 'Salon O');
insert into public.business_members (business_id, user_id, role) values (t.og(), t.u('0c'), 'owner'), (t.og(), t.u('0b'), 'staff');
update public.business_settings set timezone = 'UTC', business_name = 'Salon O' where business_id = t.og();
insert into public.social_posts (id, business_id, platforms, caption) values
  (t.og_post(), t.og(), array['instagram'], 'New knotless braids styles for the holidays'),
  (t.og_post2(), t.og(), array['facebook'], 'Our December offer'),
  (t.og_post_b(), t.b(), array['instagram'], 'Laptops on sale');

\echo '== O0 privileges: the webhook (server) records; the team reads its own; the report is for the owner and managers'
do $$
begin
  assert has_function_privilege('service_role', 'public.record_contact_origin(uuid, text, text, text, text, text)', 'execute')
     and not has_function_privilege('authenticated', 'public.record_contact_origin(uuid, text, text, text, text, text)', 'execute')
     and not has_function_privilege('anon', 'public.record_contact_origin(uuid, text, text, text, text, text)', 'execute')
     and has_function_privilege('authenticated', 'public.origin_report(timestamptz)', 'execute')
     and not has_function_privilege('anon', 'public.origin_report(timestamptz)', 'execute')
     and has_table_privilege('authenticated', 'public.contact_origins', 'select')
     and not has_table_privilege('authenticated', 'public.contact_origins', 'insert')
     and not has_table_privilege('authenticated', 'public.contact_origins', 'update')
     and not has_table_privilege('authenticated', 'public.contact_origins', 'delete')
     and not has_table_privilege('anon', 'public.contact_origins', 'select');
  assert (select relrowsecurity from pg_class where oid = 'public.contact_origins'::regclass), 'row level security is on';
end $$;

\echo '== O1 recorded once, the post found among the business''s own, the channel replaces "whatsapp" (and only that)'
begin;
do $$
declare ada uuid; bo uuid; cy uuid; o public.contact_origins;
begin
  perform t.as_service();
  ada := t.newcomer('Ada Instagram', '+237699480001', t.og());
  update public.contacts set acquisition_source = 'whatsapp' where id = ada;
  assert t.og_record(ada, 'instagram', '1a2b3c4d'), 'recorded';
  select * into o from public.contact_origins where contact_id = ada;
  assert o.channel = 'instagram' and o.social_post_id = t.og_post() and o.business_id = t.og(), 'the business''s own post, not B''s: ' || o::text;
  assert (select acquisition_source from public.contacts where id = ada) = 'instagram';
  -- Once: a second origin changes nothing.
  assert not t.og_record(ada, 'ad', null, 'ad-1', 'Another ad');
  assert (select channel from public.contact_origins where contact_id = ada) = 'instagram';

  -- An ad, for a customer who came through the booking page first: the ad is kept, the channel stays the booking page.
  bo := t.newcomer('Bo Ad', '+237699480002', t.og());
  update public.contacts set acquisition_source = 'web_booking' where id = bo;
  assert t.og_record(bo, 'ad', null, '  120210000000001  ', repeat('Braids sale ', 30), 'https://fb.me/abc');
  select * into o from public.contact_origins where contact_id = bo;
  assert o.ad_id = '120210000000001' and char_length(o.ad_headline) = 200 and o.source_url = 'https://fb.me/abc' and o.social_post_id is null, o::text;
  assert (select acquisition_source from public.contacts where id = bo) = 'web_booking';

  -- A reference no post matches: the channel alone.
  cy := t.newcomer('Cy Facebook', '+237699480003', t.og());
  assert t.og_record(cy, 'facebook', 'ffffffff');
  assert (select social_post_id is null and channel = 'facebook' from public.contact_origins where contact_id = cy);
  -- Not a reference at all: ignored.
  assert t.og_record(t.newcomer('Di Odd', '+237699480004', t.og()), 'facebook', 'not-hex!');

  -- Not a channel; not a customer.
  assert t.hint_of(format('select t.og_record(%L, %L)', ada, 'tiktok')) = '22023:';
  assert not t.og_record(gen_random_uuid(), 'ad');
end $$;
rollback;

\echo '== O2 the report: posts and ads, the most customers first, what they spent; the owner and managers only; since a day'
begin;
do $$
declare ada uuid; amy uuid; bo uuid; r text[];
begin
  perform t.as_service();
  ada := t.newcomer('Ada', '+237699480011', t.og());
  amy := t.newcomer('Amy', '+237699480012', t.og());
  bo := t.newcomer('Bo', '+237699480013', t.og());
  perform t.og_record(ada, 'instagram', '1a2b3c4d');
  perform t.og_record(amy, 'instagram', '1a2b3c4d');
  perform t.og_record(bo, 'ad', null, 'ad-9', 'Holiday braids 20% off');
  update public.contacts set total_spent_amount = 12000 where id = ada;
  update public.contacts set total_spent_amount = 3000 where id = amy;
  update public.contacts set total_spent_amount = 25000 where id = bo;

  r := t.og_report();
  assert r = array['instagram|New knotless braids styles for the holidays|2|15000', 'ad|Holiday braids 20% off|1|25000'], r::text;
  assert t.hint_of('select t.og_report(''0b'')') = '42501:', 'staff do not see the money';
  assert t.og_report('0c', now() + interval '1 day') = '{}'::text[], 'nothing recorded since tomorrow';
  -- Another business sees none of it.
  set local role authenticated;
  perform t.as_user('0f', t.b());
  assert (select count(*) from public.origin_report(null)) = 0;
  reset role;
end $$;
rollback;

\echo '== O3 the team reads its own customers'' origins, and no other business''s'
begin;
do $$
declare ada uuid; n integer;
begin
  perform t.as_service();
  ada := t.newcomer('Ada', '+237699480021', t.og());
  perform t.og_record(ada, 'instagram', '1a2b3c4d');
  set local role authenticated;
  perform t.as_user('0b', t.og());
  select count(*) into n from public.contact_origins where contact_id = ada;
  assert n = 1, 'staff read it';
  perform t.as_user('0f', t.b());
  select count(*) into n from public.contact_origins;
  assert n = 0, 'another business reads nothing';
  reset role;
end $$;
rollback;

\echo '== O4 a deleted post leaves the channel; a deleted customer takes their origin along'
begin;
do $$
declare ada uuid;
begin
  perform t.as_service();
  ada := t.newcomer('Ada', '+237699480031', t.og());
  perform t.og_record(ada, 'instagram', '1a2b3c4d');
  delete from public.social_posts where id = t.og_post();
  assert (select social_post_id is null and channel = 'instagram' from public.contact_origins where contact_id = ada);
  delete from public.contacts where id = ada;
  assert not exists (select 1 from public.contact_origins where contact_id = ada);
end $$;
rollback;

\echo '== all passed'
