// Things only many at once can show (run by tests/sql/run.mjs after the suites, which are one statement after another):
// a link used by several at the same moment works once, a burst of wrong codes is still counted, and a reward used on
// two visits at the same moment is used once, the notification key pair is made once and a notification is claimed once.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'

import { must } from '../../scripts/db/scratch.mjs'

const A = 'a1000000-0000-4000-8000-000000000001'
const ADA = 'c1000000-0000-4000-8000-000000000001'

/**
 * One psql, started now. The statement runs in a transaction that stays open a moment after it (as a slower server,
 * or a busy one, would hold it): what the others do meanwhile cannot see its effects yet, which is exactly when
 * a function that only checks, then writes, goes wrong.
 */
const ask = (scratch, sql, { hold = 0.15 } = {}) =>
  new Promise((resolve, reject) => {
    const child = spawn(scratch.program('psql'), ['-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1', '-d', scratch.database], { env: scratch.env })
    let out = ''
    let err = ''
    child.stdout.on('data', (data) => (out += data))
    child.stderr.on('data', (data) => (err += data))
    child.on('close', (code) => (code === 0 ? resolve(out.trim().split('\n')[0]) : reject(new Error(`psql failed: ${err.trim()}`))))
    child.stdin.end(`begin;\n${sql};\nselect pg_sleep(${hold});\ncommit;\n`)
  })

const redeem = (scratch, { token, code, session, place }) =>
  ask(
    scratch,
    `select public.redeem_customer_link('${A}', ${token ? `sha256(convert_to('${token}', 'UTF8'))` : 'null'}, ${code ? `sha256(convert_to('${code}', 'UTF8'))` : 'null'}, sha256(convert_to('${session}', 'UTF8')), sha256(convert_to('${place}', 'UTF8')))`,
  ).then((json) => JSON.parse(json))

const count = (scratch, sql) => must(scratch.psql(['-At', '-c', sql]), 'Counting').stdout.trim()

export async function customerConcurrency(scratch) {
  must(scratch.psql(['-c', `update public.business_settings set customer_app_enabled = true where business_id = '${A}'`]), 'Turning the app on')
  must(
    scratch.psql([
      '-c',
      `select public.issue_customer_link('${A}', '${ADA}', sha256(convert_to('conc-token', 'UTF8')), sha256(convert_to('CONC1234', 'UTF8')), 'staff', null)`,
    ]),
    'Making a link',
  )

  // Twelve at once with the same link: one gets in.
  const together = await Promise.all(Array.from({ length: 12 }, (_, i) => redeem(scratch, { token: 'conc-token', session: `conc-session-${i}`, place: `conc-place-${i}` })))
  assert.equal(together.filter((answer) => answer.ok).length, 1, `a link used by twelve at the same moment must let in one: ${JSON.stringify(together.map((a) => a.ok || a.reason))}`)
  assert.equal(together.filter((answer) => answer.reason === 'invalid').length, 11)
  const sessions = Number(count(scratch, `select count(*) from public.customer_sessions where token_hash in (${Array.from({ length: 12 }, (_, i) => `sha256(convert_to('conc-session-${i}', 'UTF8'))`).join(', ')})`))
  assert.equal(sessions, 1, 'and one session was made')

  // Thirty wrong codes at once from one place: ten are counted as wrong, the rest are stopped.
  const burst = await Promise.all(Array.from({ length: 30 }, (_, i) => redeem(scratch, { code: `WRONG${String(i).padStart(3, '0')}`, session: `conc-burst-${i}`, place: 'conc-burst-place' })))
  const reasons = burst.map((answer) => answer.reason)
  assert.equal(reasons.filter((reason) => reason === 'invalid').length, 10, `a burst of guesses must not outrun the limit: ${JSON.stringify(reasons)}`)
  assert.equal(reasons.filter((reason) => reason === 'too_many').length, 20)

  // Sixty-one wrong codes at once, each from a place of its own: sixty are counted, then the business is stopped.
  const spread = await Promise.all(Array.from({ length: 70 }, (_, i) => redeem(scratch, { code: `SPREAD${String(i).padStart(2, '0')}`, session: `conc-spread-${i}`, place: `conc-spread-place-${i}` })))
  const total = Number(count(scratch, `select count(*) from private.customer_sign_in_failures where business_id = '${A}'`))
  assert.ok(total <= 60 + 10, `the failures counted at one business stay within its limit (${total})`)
  assert.ok(spread.filter((answer) => answer.reason === 'too_many').length >= 10, 'and the rest are stopped')
  console.log('ok customer sign-in under many at once (one link, one session; guesses within the limits)')
}

const OWNER = '00000000-0000-0000-0000-00000000000c'

/** A checkout with a reward, as the owner of the business (one psql, transaction held open a moment). */
const checkoutWithReward = (scratch, { grant, visit }) =>
  ask(
    scratch,
    `select public.save_visit_with_reward('${grant}', '${visit}', '${ADA}', 'completed', '[{"item_name": "Braids", "item_type": "service", "quantity": 1, "unit_price": 10000}]'::jsonb, null, null, null, 'cash', null, 2000, null)
       from (select set_config('request.jwt.claims', '{"role":"authenticated","sub":"${OWNER}"}', true), set_config('request.headers', '{"x-business-id":"${A}"}', true)) as claims`,
  ).then(
    () => 'used',
    (error) => (/cannot be used any more/.test(error.message) ? 'refused' : `failed: ${error.message}`),
  )

export async function rewardConcurrency(scratch) {
  const sql = (text) => must(scratch.psql(['-At', '-c', text]), 'Setting up').stdout.trim()
  const grant = 'e5000000-0000-4000-8000-0000000000a1'
  const visits = ['e5000000-0000-4000-8000-0000000000b1', 'e5000000-0000-4000-8000-0000000000b2', 'e5000000-0000-4000-8000-0000000000b3']
  sql(`insert into public.reward_grants (id, business_id, contact_id, code, reward_kind, reward_percent, valid_until, source_count, imported)
       values ('${grant}', '${A}', '${ADA}', 'RWCONC01', 'percent', 20, current_date + 30, 1, true)`)
  for (const visit of visits) sql(`insert into public.visits (id, business_id, contact_id, status) values ('${visit}', '${A}', '${ADA}', 'in_progress')`)

  // One reward, three visits finished at the same moment: it goes to one of them.
  const answers = await Promise.all(visits.map((visit) => checkoutWithReward(scratch, { grant, visit })))
  assert.deepEqual([...answers].sort(), ['refused', 'refused', 'used'], `a reward used at three checkouts at once must be used once: ${JSON.stringify(answers)}`)
  assert.equal(sql(`select count(*) from public.reward_grants where id = '${grant}' and status = 'used'`), '1')
  assert.equal(sql(`select count(*) from public.visits where id in (${visits.map((v) => `'${v}'`).join(', ')}) and status = 'completed'`), '1', 'and one visit has it, the others were not completed')
  console.log('ok a reward at several checkouts at once (used once)')
}

/** Notifications: the first key pair stays, and a message goes to one run only, however many claim at once. */
export async function pushConcurrency(scratch) {
  const sql = (text) => must(scratch.psql(['-At', '-c', text]), 'Setting up').stdout.trim()

  // Eight runs make a pair at the same moment: all of them are handed the same one, and one is kept.
  const pairs = Array.from({ length: 8 }, (_, i) => [String.fromCharCode(65 + i).repeat(87), String.fromCharCode(97 + i).repeat(43)])
  const kept = await Promise.all(pairs.map(([publicKey, privateKey]) => ask(scratch, `select public.save_push_keys('${publicKey}', '${privateKey}')::text`)))
  assert.equal(new Set(kept).size, 1, `all eight must be given the same pair: ${JSON.stringify(kept)}`)
  assert.equal(sql('select count(*) from public.push_server_keys'), '1')
  assert.ok(pairs.some(([publicKey]) => kept[0].includes(publicKey)), 'and it is one of the eight')

  // Thirty messages are due; six runs claim at once: each message is claimed once.
  const session = `sha256(convert_to('push-conc', 'UTF8'))`
  sql(`update public.business_settings set customer_app_enabled = true where business_id = '${A}'`)
  sql(`insert into public.customer_sessions (business_id, contact_id, token_hash, expires_at) values ('${A}', '${ADA}', ${session}, now() + interval '1 day')`)
  sql(`select public.save_push_subscription('${A}', ${session}, 'https://fcm.googleapis.com/fcm/send/conc', repeat('A', 87), repeat('B', 22))`)
  sql(`select private.push_enqueue('${A}', '${ADA}', 'reward', 'conc-' || i, '{}', now() - interval '1 minute', now() + interval '1 day') from generate_series(1, 30) i`)
  const claims = await Promise.all(Array.from({ length: 6 }, () => ask(scratch, `select string_agg(outbox_id::text, ',') from public.claim_push_batch(10)`)))
  const ids = claims.flatMap((line) => (line ? line.split(',') : []))
  assert.equal(new Set(ids).size, ids.length, `a message must go to one run only: ${ids.length - new Set(ids).size} were claimed twice`)
  assert.equal(ids.length, 30, `and all thirty are claimed: ${ids.length}`)
  assert.equal(sql(`select count(*) from public.push_outbox where attempts = 1 and lease_token is not null`), '30')

  // Six updates for the same day, sent by the owner at the same moment: one takes the day.
  const queueUpdate = (n) =>
    ask(
      scratch,
      `select public.queue_app_update('Concurrent ${n}', null, null, null, timestamptz '2030-03-05 10:00+00')
         from (select set_config('request.jwt.claims', '{"role":"authenticated","sub":"${OWNER}"}', true), set_config('request.headers', '{"x-business-id":"${A}"}', true)) as claims`,
    ).then(
      () => 'queued',
      (error) => (/day_taken|cannot go to the app/.test(error.message) ? 'refused' : `failed: ${error.message}`),
    )
  const answers = await Promise.all(Array.from({ length: 6 }, (_, i) => queueUpdate(i)))
  assert.deepEqual([...answers].sort(), ['queued', 'refused', 'refused', 'refused', 'refused', 'refused'], `updates sent at once must take the day once: ${JSON.stringify(answers)}`)
  assert.equal(sql(`select count(*) from public.community_updates where to_app and body like 'Concurrent %'`), '1')
  console.log('ok notifications under many at once (one key pair; each message claimed once; one update takes the day)')
}

/**
 * Resellers: a correction that moves a sale away (it holds the visit until it commits) and, at the same time, another sale that
 * completes the same reseller's card (it holds the reseller's rewards, and writes a reward that refers to the first visit). Neither
 * may wait for the other in a circle.
 */
export async function resellerConcurrency(scratch) {
  const sql = (text) => must(scratch.psql(['-At', '-c', text]), 'Setting up').stdout.trim()
  const BO = 'c1000000-0000-4000-8000-0000000000c1'
  const DI = 'c1000000-0000-4000-8000-0000000000c2'
  const CAT = 'ca000000-0000-4000-8000-0000000000c1'
  const ITEM = 'ca000000-0000-4000-8000-0000000000c2'
  const OLD = 'e6000000-0000-4000-8000-0000000000c1'
  const NEW = 'e6000000-0000-4000-8000-0000000000c2'
  sql(`insert into public.contacts (id, business_id, full_name, phone_e164, is_reseller) values ('${BO}', '${A}', 'Bo Concurrent', '+237680000001', true), ('${DI}', '${A}', 'Di Concurrent', '+237680000002', true)`)
  sql(`insert into public.catalog_categories (id, business_id, name, kind) values ('${CAT}', '${A}', 'Laptops concurrent', 'product')`)
  sql(`insert into public.catalog_items (id, business_id, category_id, item_type, name, price_amount, price_display, in_stock, stock_quantity, is_active) values ('${ITEM}', '${A}', '${CAT}', 'product', 'ThinkPad concurrent', 50000, 'fixed', true, 50, true)`)
  sql(`insert into public.reward_rules (business_id, audience, kind, target_category_id, needed, window_kind, reward_kind, reward_percent, reward_valid_days, active) values ('${A}', 'resellers', 'sales', '${CAT}', 2, 'none', 'percent', 10, 30, true)`)
  for (const visit of [OLD, NEW]) {
    sql(`insert into public.visits (id, business_id, contact_id, status, completed_at) values ('${visit}', '${A}', '${ADA}', 'completed', now())`)
    sql(`insert into public.visit_items (business_id, visit_id, catalog_item_id, category_id, item_type, item_name, quantity, unit_price) values ('${A}', '${visit}', '${ITEM}', '${CAT}', 'product', 'ThinkPad concurrent', 1, 50000)`)
  }
  const asOwner = `from (select set_config('request.jwt.claims', '{"role":"authenticated","sub":"${OWNER}"}', true), set_config('request.headers', '{"x-business-id":"${A}"}', true)) as claims`
  sql(`select set_config('request.jwt.claims', '{"role":"service_role"}', false); select public.set_visit_sold_by('${OLD}', '${BO}')`)
  assert.equal(sql(`select count(*) from public.attributions where referrer_id = '${BO}'`), '1')

  // The correction first (it holds the visit for a while), then the sale that completes Bo's card, whose rewards are looked at at once.
  const correction = ask(scratch, `select public.set_visit_sold_by('${OLD}', '${DI}') ${asOwner}`, { hold: 0.7 }).then(() => 'done', (error) => `failed: ${error.message}`)
  await new Promise((resolve) => setTimeout(resolve, 200))
  const sale = ask(scratch, `select public.set_visit_sold_by('${NEW}', '${BO}') ${asOwner}; set constraints all immediate`, { hold: 0.15 }).then(() => 'done', (error) => `failed: ${error.message}`)
  const [first, second] = await Promise.all([correction, sale])
  assert.deepEqual([first, second], ['done', 'done'], `a correction and a sale at the same moment must not wait for each other in a circle: ${first} / ${second}`)
  assert.equal(sql(`select count(*) from public.attributions where visit_id = '${OLD}' and referrer_id = '${DI}'`), '1', 'the correction was made')
  assert.equal(sql(`select count(*) from public.reward_grants where contact_id = '${BO}' and status = 'available'`), '0', 'and Bo, left with one sale of two, has no reward')
  console.log('ok resellers under many at once (a correction and a sale together: no circle of waiting)')
}

/**
 * Events: eight people ask for the last three places at the same moment (three get one, the others are told it is full, nobody
 * is given a place twice), the same person asking eight times at once has one place, and the team ticking a friend as having come
 * (which makes the customer who brought them earn a reward) at the same moment as another of the team takes them off the list
 * never waits in a circle.
 */
export async function eventConcurrency(scratch) {
  const sql = (text) => must(scratch.psql(['-At', '-c', text]), 'Setting up').stdout.trim()
  const EVENT = 'ee000000-0000-4000-8000-0000000000c1'
  const EVENT2 = 'ee000000-0000-4000-8000-0000000000c2'
  const FRIEND = 'c1000000-0000-4000-8000-0000000000e1'
  const asServer = `from (select set_config('request.jwt.claims', '{"role":"service_role"}', true)) as claims`
  const signUp = (event, name, phone) =>
    ask(scratch, `select public.event_sign_up('${A}', '${event}', '${name}', '${phone}', null, null, 'page')`, { hold: 0.3 }).then((json) => JSON.parse(json))

  sql(`insert into public.events (id, business_id, title, starts_at, ends_at, capacity, status) values ('${EVENT}', '${A}', 'Concurrent evening', now() + interval '1 day', now() + interval '1 day 2 hours', 3, 'published')`)
  const answers = await Promise.all(Array.from({ length: 8 }, (_, i) => signUp(EVENT, `Guest ${i + 1}`, `+23769600000${i + 1}`)))
  assert.equal(answers.filter((answer) => answer.ok).length, 3, `three places: ${JSON.stringify(answers.map((a) => a.ok || a.reason))}`)
  assert.equal(answers.filter((answer) => answer.reason === 'full').length, 5)
  assert.equal(count(scratch, `select count(*) from public.event_signups where event_id = '${EVENT}'`), '3', 'three places, three people')

  // The same person eight times at once: one place, and all are told they are signed up.
  sql(`insert into public.events (id, business_id, title, starts_at, ends_at, status) values ('${EVENT2}', '${A}', 'Second concurrent', now() - interval '10 minutes', now() + interval '2 hours', 'published')`)
  const same = await Promise.all(Array.from({ length: 8 }, () => signUp(EVENT2, 'Same Person', '+237696100001')))
  assert.equal(same.filter((answer) => answer.ok).length, 8, 'all are told they are signed up')
  assert.equal(same.filter((answer) => answer.already === false).length, 1, 'and one of them made the sign-up')
  assert.equal(count(scratch, `select count(*) from public.event_signups where event_id = '${EVENT2}'`), '1', 'one place')

  // A friend of Ada's comes to the event; the team ticks them while another of the team takes them off the list.
  sql(`insert into public.contacts (id, business_id, full_name, phone_e164) values ('${FRIEND}', '${A}', 'Friend Concurrent', '+237696200001')`)
  sql(`insert into public.attributions (business_id, kind, referrer_id, invitee_id, via, created_at) values ('${A}', 'invite', '${ADA}', '${FRIEND}', 'booking', now() - interval '1 day')`)
  const rule = sql(`insert into public.reward_rules (business_id, audience, kind, needed, window_kind, reward_kind, reward_percent, reward_valid_days, active) values ('${A}', 'customers', 'friends', 1, 'none', 'percent', 10, 30, true) returning id`)
  const signup = sql(`select public.add_event_attendee('${EVENT2}', '${FRIEND}') ${asServer}`).split('\n')[0]
  const tick = ask(scratch, `select public.set_event_attendance('${signup}', 'attended') ${asServer}; set constraints all immediate`, { hold: 0.5 }).then(() => 'done', (error) => `failed: ${error.message}`)
  await new Promise((resolve) => setTimeout(resolve, 150))
  const remove = ask(scratch, `select public.remove_event_signup('${signup}') ${asServer}; set constraints all immediate`, { hold: 0.1 }).then(() => 'done', (error) => `failed: ${error.message}`)
  const [first, second] = await Promise.all([tick, remove])
  assert.deepEqual([first, second], ['done', 'done'], `ticking and removing at the same moment must not wait in a circle: ${first} / ${second}`)
  assert.equal(count(scratch, `select count(*) from public.event_signups where id = '${signup}'`), '0', 'taken off the list')
  assert.equal(count(scratch, `select count(*) from public.reward_grants where rule_id = '${rule}' and status = 'pending'`), '0', 'and what they earned goes with them')

  // A friend who came to the event is un-ticked (or removed) at the very moment another friend's visit makes the same customer's card
  // full: the reward being earned points at the sign-up that is being changed. Neither waits for the other in a circle.
  sql(`update public.reward_rules set active = false where business_id = '${A}'`)
  const REF = 'c1000000-0000-4000-8000-0000000000f0'
  const FA = 'c1000000-0000-4000-8000-0000000000f1'
  const FC = 'c1000000-0000-4000-8000-0000000000f2'
  const FD = 'c1000000-0000-4000-8000-0000000000f3'
  const FE = 'c1000000-0000-4000-8000-0000000000f4'
  sql(`insert into public.contacts (id, business_id, full_name, phone_e164) values ('${REF}', '${A}', 'Referrer Concurrent', '+237696300000'), ('${FA}', '${A}', 'Friend A', '+237696300001'), ('${FC}', '${A}', 'Friend C', '+237696300002'), ('${FD}', '${A}', 'Friend D', '+237696300003'), ('${FE}', '${A}', 'Friend E', '+237696300004')`)
  sql(`insert into public.attributions (business_id, kind, referrer_id, invitee_id, via, created_at) values ('${A}', 'invite', '${REF}', '${FA}', 'booking', now() - interval '3 days'), ('${A}', 'invite', '${REF}', '${FC}', 'booking', now() - interval '3 days'), ('${A}', 'invite', '${REF}', '${FD}', 'booking', now() - interval '3 days'), ('${A}', 'invite', '${REF}', '${FE}', 'booking', now() - interval '3 days')`)
  const rule2 = sql(`insert into public.reward_rules (business_id, audience, kind, needed, window_kind, reward_kind, reward_percent, reward_valid_days, active) values ('${A}', 'customers', 'friends', 2, 'none', 'percent', 10, 30, true) returning id`).split('\n')[0]
  const EVENT3 = 'ee000000-0000-4000-8000-0000000000c3'
  sql(`insert into public.events (id, business_id, title, starts_at, ends_at, status) values ('${EVENT3}', '${A}', 'Third concurrent', now() - interval '30 minutes', now() + interval '2 hours', 'published')`)
  const visitItem = (visit, friend) =>
    `insert into public.visits (id, business_id, contact_id, status, completed_at) values ('${visit}', '${A}', '${friend}', 'completed', now()); insert into public.visit_items (business_id, visit_id, item_type, item_name, quantity, unit_price) values ('${A}', '${visit}', 'service', 'Concurrent service', 1, 10000)`
  for (const [how, call] of [['un-ticked', (id) => `public.set_event_attendance('${id}', 'registered')`], ['removed', (id) => `public.remove_event_signup('${id}')`]]) {
    const friendEvent = how === 'removed' ? FD : FA
    const other = how === 'removed' ? FE : FC
    const signupId = sql(`select public.add_event_attendee('${EVENT3}', '${friendEvent}') ${asServer}`).split('\n')[0]
    sql(`select public.set_event_attendance('${signupId}', 'attended') ${asServer}`)
    // (the card needs two: this friend's event, and the other friend's visit that arrives in the middle of it)
    const change = ask(scratch, `select ${call(signupId)} ${asServer}`, { hold: 1.2 }).then(() => 'done', (error) => `failed: ${error.message}`)
    await new Promise((resolve) => setTimeout(resolve, 400))
    const visit = ask(scratch, visitItem(`ee000000-0000-4000-8000-0000000000d${how === 'removed' ? 2 : 1}`, other), { hold: 0.05 }).then(() => 'done', (error) => `failed: ${error.message}`)
    const [first, second] = await Promise.all([change, visit])
    assert.deepEqual([first, second], ['done', 'done'], `a friend ${how} while another friend's visit completes the card must not wait in a circle: ${first} / ${second}`)
    assert.equal(count(scratch, `select count(*) from public.reward_grants where rule_id = '${rule2}' and status in ('pending', 'available')`), '0', `and nothing is earned with a friend who was ${how}`)
    sql(`update public.reward_grants set status = 'withdrawn' where rule_id = '${rule2}'`)
    // (the visit that completed the first card is cancelled, so that it does not help the next one)
    sql(`update public.visits set status = 'cancelled', cancelled_at = now() where contact_id = '${other}'`)
  }
  console.log('ok events many at once (the last places given once each; one place for one person; a tick and a removal together; a change while a reward is earned)')
}

/**
 * End of day: ten counts of the same day at the same moment (the owner counting again from several screens, say) each get a version of
 * their own, none is lost and none fails on the version already taken.
 */
export async function dayCloseConcurrency(scratch) {
  const today = `(now() at time zone coalesce((select s.timezone from public.business_settings s where s.business_id = '${A}'), 'UTC'))::date`
  const asOwner = `from (select set_config('request.jwt.claims', '{"role":"authenticated","sub":"${OWNER}"}', true), set_config('request.headers', '{"x-business-id":"${A}"}', true)) as claims`
  const save = (cash) =>
    ask(scratch, `select public.save_day_close(${today}, 0, 0, null, '{"cash": ${cash}}'::jsonb) ${asOwner}`, { hold: 0.3 }).then(
      (json) => JSON.parse(json).version,
      (error) => `failed: ${error.message}`,
    )
  const versions = await Promise.all(Array.from({ length: 10 }, (_, i) => save(1000 + i)))
  assert.deepEqual([...versions].sort((a, b) => a - b), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10], `ten counts at the same moment: ten versions, none twice, none lost: ${JSON.stringify(versions)}`)
  assert.equal(count(scratch, `select count(*) from public.day_closes where business_id = '${A}' and day = ${today}`), '10')
  assert.equal(count(scratch, `select count(*) from public.day_close_lines l join public.day_closes c on c.id = l.close_id where c.business_id = '${A}' and c.day = ${today} and l.method = 'cash'`), '10', 'each with its own lines')
  console.log('ok end of day counts many at once (ten counts of one day: ten versions)')
}

/**
 * Mobile Money payments at checkout: ten taps on "ask the customer to pay" at the same moment make one request; and one payment that two
 * visits are finished with at the same moment pays one of them (the other is told it is used), with no circle of waiting.
 */
export async function checkoutPaymentConcurrency(scratch) {
  const sql = (text) => must(scratch.psql(['-At', '-c', text]), 'Setting up').stdout.trim().split('\n')[0]
  const asServer = `from (select set_config('request.jwt.claims', '{"role":"service_role"}', true)) as claims`
  const asOwner = `from (select set_config('request.jwt.claims', '{"role":"authenticated","sub":"${OWNER}"}', true), set_config('request.headers', '{"x-business-id":"${A}"}', true)) as claims`

  // Ten requests for the same bill at once: one.
  const asking = () => ask(scratch, `select (public.begin_checkout_payment('${A}', '${ADA}', 77000, null, 'live', 'conc-account')).id ${asServer}`, { hold: 0.3 }).then((id) => id, (error) => `failed: ${error.message}`)
  const ids = await Promise.all(Array.from({ length: 10 }, asking))
  assert.equal(new Set(ids).size, 1, `ten taps at the same moment: one request: ${JSON.stringify(ids)}`)
  assert.equal(count(scratch, `select count(*) from public.checkout_payments where business_id = '${A}' and amount = 77000`), '1')

  // One payment, two visits finished at once.
  const payment = sql(`select (public.begin_checkout_payment('${A}', '${ADA}', 66000, null, 'live', 'conc-account')).id ${asServer}`)
  sql(`select public.attach_checkout_page('${payment}', 'conc-trans-1', 'https://checkout.fapshi.test/conc-1') ${asServer}`)
  sql(`select public.settle_checkout_payment('${payment}', 'SUCCESSFUL', 66000, 'mobile money') ${asServer}`)
  const V1 = 'cc000000-0000-4000-8000-0000000000a1'
  const V2 = 'cc000000-0000-4000-8000-0000000000a2'
  for (const visit of [V1, V2]) {
    sql(`insert into public.visits (id, business_id, contact_id, status, completed_at, amount_paid, payment_method) values ('${visit}', '${A}', '${ADA}', 'completed', now(), 66000, 'cash')`)
  }
  const attach = (visit) => ask(scratch, `select public.attach_checkout_payment('${payment}', '${visit}') ${asOwner}`, { hold: 0.4 }).then(() => 'done', (error) => `failed: ${error.message}`)
  const [first, second] = await Promise.all([attach(V1), attach(V2)])
  assert.deepEqual([first, second].filter((answer) => answer === 'done').length, 1, `one visit gets the payment: ${first} / ${second}`)
  assert.match([first, second].find((answer) => answer !== 'done') ?? '', /already_used|visit_has_payment/, 'and the other is told it is used')
  assert.equal(count(scratch, `select count(*) from public.visits v join public.checkout_payments p on p.visit_id = v.id where p.id = '${payment}' and v.payment_reference = 'conc-trans-1'`), '1')
  console.log('ok Mobile Money payments many at once (ten taps: one request; one payment, two visits: one gets it)')
}

/**
 * What customers owe: ten payments of the same debt at the same moment take no more than is owed; and a visit cancelled while its debt is
 * being paid either drops the debt or keeps the payment, never both.
 */
export async function owesConcurrency(scratch) {
  const sql = (text) => must(scratch.psql(['-At', '-c', text]), 'Setting up').stdout.trim().split('\n')[0]
  const asOwner = `from (select set_config('request.jwt.claims', '{"role":"authenticated","sub":"${OWNER}"}', true), set_config('request.headers', '{"x-business-id":"${A}"}', true)) as claims`
  const WHO = 'cc000000-0000-4000-8000-0000000000b1'
  sql(`insert into public.contacts (id, business_id, full_name, phone_e164) values ('${WHO}', '${A}', 'Owes At Once', '+237699499901')`)
  sql(`insert into public.owed_entries (business_id, contact_id, kind, amount) values ('${A}', '${WHO}', 'owed', 5000)`)
  const pay = (amount) => ask(scratch, `select public.record_owed_payment('${WHO}', ${amount}, 'cash') ${asOwner}`, { hold: 0.3 }).then(() => 'paid', (error) => `failed: ${error.message}`)
  const answers = await Promise.all(Array.from({ length: 10 }, () => pay(1000)))
  assert.equal(answers.filter((answer) => answer === 'paid').length, 5, `ten payments of 1,000 towards 5,000 at once: five: ${JSON.stringify(answers)}`)
  for (const answer of answers.filter((a) => a !== 'paid')) assert.match(answer, /owes nothing|more than they owe/, 'the others are told so')
  assert.equal(count(scratch, `select private.owed_balance('${A}', '${WHO}')`), '0')

  for (let round = 0; round < 6; round++) {
    const visit = `cc000000-0000-4000-8000-0000000001${String(round).padStart(2, '0')}`
    sql(`insert into public.visits (id, business_id, contact_id, status, completed_at, amount_paid, payment_method) values ('${visit}', '${A}', '${WHO}', 'completed', now(), 1000, 'cash')`)
    sql(`insert into public.owed_entries (business_id, contact_id, kind, amount, visit_id) values ('${A}', '${WHO}', 'owed', 4000, '${visit}')`)
    const cancel = ask(scratch, `update public.visits set status = 'cancelled' where id = '${visit}'`, { hold: 0.2 }).then(() => 'cancelled', (error) => `failed: ${error.message}`)
    const paying = pay(3000)
    const [cancelled, paid] = await Promise.all([cancel, paying])
    assert.equal([cancelled === 'cancelled', paid === 'paid'].filter(Boolean).length, 1, `a cancel and a payment at once: one of them: ${cancelled} / ${paid}`)
    assert.equal(count(scratch, `select private.owed_balance('${A}', '${WHO}')`), paid === 'paid' ? '1000' : '0', 'and what is owed is never below nothing')
    if (paid === 'paid') sql(`insert into public.owed_entries (business_id, contact_id, kind, amount) values ('${A}', '${WHO}', 'forgiven', 1000)`)
  }
  console.log('ok what customers owe, many at once (ten payments of one debt: five; a cancel and a payment: one of them)')
}

/** A checkout and a staff member deleting that customer, at the same moment: the checkout is saved, the delete gives way. */
export async function deleteConcurrency(scratch) {
  const customer = 'c1d00000-0000-4000-8000-000000000001'
  const visit = 'c1d00000-0000-4000-8000-000000000002'
  must(
    scratch.psql([
      '-c',
      `insert into public.contacts (id, business_id, full_name, phone_e164) values ('${customer}', '${A}', 'Race Customer', '+237699700001');
       insert into public.visits (id, business_id, contact_id, status) values ('${visit}', '${A}', '${customer}', 'in_progress');`,
    ]),
    'A customer who is being served',
  )
  const until = async (sql, what) => {
    for (let i = 0; i < 300 && count(scratch, sql) !== '1'; i++) await new Promise((resolve) => setTimeout(resolve, 100))
    assert.equal(count(scratch, sql), '1', what)
  }
  // The dangerous moment: the checkout has taken the visit and not yet reached the customer. A third session holds a lock the checkout asks for
  // just there, so it stays in that moment until the delete has had its answer, however slow this computer is.
  const gate = spawn(scratch.program('psql'), ['-X', '-q', '-At', '-d', scratch.database], { env: scratch.env, stdio: ['pipe', 'ignore', 'ignore'] })
  let checkout
  let answer
  try {
    gate.stdin.write('select pg_advisory_lock(4040);\n')
    await until(`select count(*) from pg_locks where locktype = 'advisory' and objid = 4040 and granted`, 'the gate is shut')
    checkout = ask(scratch, `select 1 from public.visits where id = '${visit}' for no key update;\nselect pg_advisory_xact_lock(4040);\nupdate public.visits set status = 'completed', completed_at = now(), amount_paid = 5000, payment_method = 'cash' where id = '${visit}'`, { hold: 0 })
    checkout.catch(() => {})
    await until(`select count(*) from pg_locks where locktype = 'advisory' and objid = 4040 and not granted`, 'the checkout has the visit and has not finished')
    answer = await ask(
      scratch,
      `set local lock_timeout = '10s';
       set local role authenticated;
       select set_config('request.jwt.claims', '{"role":"authenticated","sub":"00000000-0000-0000-0000-00000000000b"}', true), set_config('request.headers', '{"x-business-id":"${A}"}', true);
       delete from public.contacts where id = '${customer}'`,
      { hold: 0 },
    ).then(
      () => 'deleted',
      (error) => (/A visit of this customer is being saved/.test(error.message) ? 'gave way' : `failed: ${error.message}`),
    )
  } finally {
    gate.stdin.end('select pg_advisory_unlock(4040);\n')
  }
  await checkout
  assert.equal(answer, 'gave way', 'a delete during a checkout gives way')
  assert.equal(count(scratch, `select status || ':' || amount_paid from public.visits where id = '${visit}'`), 'completed:5000', 'and the sale is saved')
  must(scratch.psql(['-c', `delete from public.contacts where id = '${customer}'`]), 'Clearing up')
  console.log('ok deleting a customer during their checkout (the delete gives way, the sale is saved)')
}
