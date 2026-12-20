\set ON_ERROR_STOP on
-- Who a campaign goes to (the founder board's condition: campaign sending tested before anything goes through Meta). Run after
-- 50_earlier_visit.sql (t.as_user, t.as_service, t.u, t.hint_of, t.newcomer; B is another business). The weekly offer limit at claim is
-- in 47_due_and_offer_limit.sql (D6); the sending worker in tests/unit/campaign-sending.test.mjs. Its own business M (UTC). Every block
-- runs in a transaction that is rolled back.
set timezone = 'UTC';

create or replace function t.cm() returns uuid language sql immutable as $$ select 'e7d00000-0000-4000-8000-0000000000db'::uuid $$;
create or replace function t.cmx(p text) returns uuid language sql immutable as $$ select ('e7db0000-0000-4000-8000-0000000000' || p)::uuid $$;
-- A campaign of M, due now (scheduled a minute ago) unless said otherwise.
create or replace function t.cm_campaign(p_template uuid, p_tags text[] default '{}', p_status text default 'scheduled', p_when interval default '-1 minute')
returns uuid language plpgsql as $$
declare v uuid := gen_random_uuid();
begin
  insert into public.campaigns (id, business_id, name, template_id, status, scheduled_for, target_tags)
  values (v, t.cm(), 'Offer', p_template, p_status::public.campaign_status, now() + p_when, p_tags);
  return v;
end $$;
-- start_campaign as the worker calls it: "started|recipients|error", or "none" when it did not take the campaign.
create or replace function t.cm_start(p_campaign uuid) returns text language plpgsql as $$
declare r record; v text := 'none';
begin
  set local role service_role;
  for r in select * from public.start_campaign(p_campaign) loop
    v := r.started || '|' || r.recipients || '|' || coalesce(r.error, '');
  end loop;
  reset role;
  return v;
end $$;
create or replace function t.cm_names(p_campaign uuid) returns text[] language sql stable as $$
  select coalesce(array_agg(c.full_name order by c.full_name), '{}') from public.campaign_recipients r join public.contacts c on c.id = r.contact_id where r.campaign_id = p_campaign
$$;
grant execute on all functions in schema t to public;

insert into public.businesses (id, name) values (t.cm(), 'Salon M');
update public.business_settings set timezone = 'UTC', business_name = 'Salon M' where business_id = t.cm();
insert into public.whatsapp_templates (id, business_id, meta_template_id, name, language, category, status) values
  (t.cmx('e1'), t.cm(), 'm-cm-1', 'cm_marketing', 'en', 'marketing', 'approved'),
  (t.cmx('e2'), t.cm(), 'm-cm-2', 'cm_paused', 'en', 'marketing', 'paused'),
  (t.cmx('e3'), t.cm(), 'm-cm-3', 'cm_code', 'en', 'authentication', 'approved');

\echo '== M0 privileges: the worker starts, claims and finishes campaigns; signed-in people do not'
do $$
begin
  assert has_function_privilege('service_role', 'public.start_campaign(uuid)', 'execute')
     and has_function_privilege('service_role', 'public.claim_campaign_recipients(uuid, integer)', 'execute')
     and has_function_privilege('service_role', 'public.finish_campaigns()', 'execute')
     and not has_function_privilege('authenticated', 'public.start_campaign(uuid)', 'execute')
     and not has_function_privilege('authenticated', 'public.claim_campaign_recipients(uuid, integer)', 'execute')
     and not has_function_privilege('anon', 'public.start_campaign(uuid)', 'execute');
end $$;

\echo '== M1 the recipients: this business''s customers who agreed to marketing messages, with the campaign''s tags'
begin;
do $$
declare ada uuid; bo uuid; cy uuid; dee uuid; other uuid; c_vip uuid; c_all uuid;
begin
  perform t.as_service();
  ada := t.newcomer('Ada VIP', '+237699510001', t.cm());
  bo := t.newcomer('Bo Plain', '+237699510002', t.cm());
  cy := t.newcomer('Cy No Consent', '+237699510003', t.cm());
  dee := t.newcomer('Dee Stopped', '+237699510004', t.cm());
  update public.contacts set marketing_opt_in = true where id in (ada, bo, dee);
  update public.contacts set tags = array['VIP'] where id in (ada, cy, dee);
  -- Dee sent STOP: no more consent.
  update public.contacts set marketing_opt_in = false, marketing_stopped_at = now() where id = dee;
  -- Another business's customer, with consent and the tag.
  other := t.newcomer('Other Business', '+237699510009', t.b());
  update public.contacts set marketing_opt_in = true, tags = array['VIP'] where id = other;

  c_vip := t.cm_campaign(t.cmx('e1'), array['VIP']);
  assert t.cm_start(c_vip) = 'true|1|', 'Ada only';
  assert t.cm_names(c_vip) = array['Ada VIP'];
  assert (select status from public.campaigns where id = c_vip) = 'sending';
  c_all := t.cm_campaign(t.cmx('e1'));
  assert t.cm_start(c_all) = 'true|2|';
  assert t.cm_names(c_all) = array['Ada VIP', 'Bo Plain'], 'no tags: everyone who agreed, of this business only';
  -- Started once: a second start takes nothing.
  assert t.cm_start(c_all) = 'none';
end $$;
rollback;

\echo '== M2 only a scheduled campaign whose time has come starts; a template not approved, or one for codes, fails with the reason'
begin;
do $$
declare c uuid; ada uuid;
begin
  perform t.as_service();
  ada := t.newcomer('Ada', '+237699510011', t.cm());
  update public.contacts set marketing_opt_in = true where id = ada;
  assert t.cm_start(t.cm_campaign(t.cmx('e1'), '{}', 'draft', null)) = 'none', 'a draft';
  assert t.cm_start(t.cm_campaign(t.cmx('e1'), '{}', 'scheduled', '1 hour')) = 'none', 'not yet';
  c := t.cm_campaign(t.cmx('e2'));
  assert t.cm_start(c) like 'false|0|Template "cm_paused" is not approved%';
  assert (select status = 'failed' and last_error like 'Template "cm_paused" is not approved%' from public.campaigns where id = c);
  c := t.cm_campaign(t.cmx('e3'));
  assert t.cm_start(c) like 'false|0|%authentication template%';
  assert not exists (select 1 from public.campaign_recipients r join public.campaigns k on k.id = r.campaign_id where k.business_id = t.cm()), 'nobody was added';
end $$;
rollback;

\echo '== M3 the month''s allowance: a campaign larger than what is left fails and says so; extra messages make up the difference'
begin;
do $$
declare c uuid; ada uuid; bo uuid; v_month date := private.business_month(t.cm(), now());
begin
  perform t.as_service();
  ada := t.newcomer('Ada', '+237699510021', t.cm());
  bo := t.newcomer('Bo', '+237699510022', t.cm());
  update public.contacts set marketing_opt_in = true where id in (ada, bo);
  -- The Free plan allows 300 a month: 299 are used.
  insert into public.plan_usage (business_id, month, campaign_messages) values (t.cm(), v_month, 299);
  c := t.cm_campaign(t.cmx('e1'));
  assert t.cm_start(c) like 'false|0|Not enough campaign messages: this campaign has 2 recipients, and 1 are left%', t.cm_start(c);
  assert (select status from public.campaigns where id = c) = 'failed';
  -- One extra message bought: it goes, one from the plan and one from the pack.
  update public.business_plans set extra_messages = 1 where business_id = t.cm();
  c := t.cm_campaign(t.cmx('e1'));
  assert t.cm_start(c) = 'true|2|';
  assert (select (messages_from_plan, messages_from_packs) from public.campaigns where id = c) = (1, 1);
  assert (select extra_messages from public.business_plans where business_id = t.cm()) = 0;
  assert (select campaign_messages from public.plan_usage where business_id = t.cm() and month = v_month) = 300;
end $$;
rollback;

\echo '== M4 sending: consent is asked again at the claim; a customer deleted meanwhile is skipped; the campaign completes when all are done'
begin;
do $$
declare ada uuid; bo uuid; cy uuid; c uuid; claimed uuid[]; done uuid[];
begin
  perform t.as_service();
  ada := t.newcomer('Ada', '+237699510031', t.cm());
  bo := t.newcomer('Bo', '+237699510032', t.cm());
  cy := t.newcomer('Cy', '+237699510033', t.cm());
  update public.contacts set marketing_opt_in = true where id in (ada, bo, cy);
  c := t.cm_campaign(t.cmx('e1'));
  assert t.cm_start(c) = 'true|3|';
  -- Bo says STOP and Cy is deleted before the worker comes.
  update public.contacts set marketing_opt_in = false, marketing_stopped_at = now() where id = bo;
  delete from public.contacts where id = cy;
  set local role service_role;
  select array_agg(x.contact_id) into claimed from public.claim_campaign_recipients(c, 25) x;
  reset role;
  assert claimed = array[ada], claimed::text;
  assert (select string_agg(coalesce(error_message, '-'), ',' order by error_message) from public.campaign_recipients where campaign_id = c and status = 'skipped')
       = 'Contact opted out before sending,Contact was deleted before sending';
  -- Not finished while Ada's message is on its way; finished once it went.
  set local role service_role;
  select array_agg(x) into done from public.finish_campaigns() x;
  reset role;
  assert done is null or not (c = any (done));
  update public.campaign_recipients set status = 'sent', sent_at = now() where campaign_id = c and contact_id = ada;
  set local role service_role;
  select array_agg(x) into done from public.finish_campaigns() x;
  reset role;
  assert c = any (done) and (select status from public.campaigns where id = c) = 'completed';
end $$;
rollback;

\echo '== all passed'
