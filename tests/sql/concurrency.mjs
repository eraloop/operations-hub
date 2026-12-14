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
const ask = (scratch, sql) =>
  new Promise((resolve, reject) => {
    const child = spawn(scratch.program('psql'), ['-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1', '-d', scratch.database], { env: scratch.env })
    let out = ''
    let err = ''
    child.stdout.on('data', (data) => (out += data))
    child.stderr.on('data', (data) => (err += data))
    child.on('close', (code) => (code === 0 ? resolve(out.trim().split('\n')[0]) : reject(new Error(`psql failed: ${err.trim()}`))))
    child.stdin.end(`begin;\n${sql};\nselect pg_sleep(0.15);\ncommit;\n`)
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
