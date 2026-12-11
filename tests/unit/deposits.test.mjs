// Online deposits: the words, and the server flow with doubles and a fake Fapshi (npm run test:unit).
import assert from 'node:assert/strict'
import { afterEach, before, beforeEach, describe, test } from 'node:test'

import { deadlineText, depositLabel, depositReleasedText, depositRequestText, mediumLabel } from '@/lib/appointments/deposits'

import { reset, state } from '../mocks/state.mjs'
import { forgetSent } from '../mocks/whatsapp-outbox.mjs'

const BIZ = '0b000000-0000-4000-8000-0000000000b1'
const APPT = 'a1000000-0000-4000-8000-000000000001'
const DEP = 'd1000000-0000-4000-8000-000000000001'
const REF = 'ref-live-u'
const NOW = Date.parse('2026-12-10T09:00:00Z')

describe('the words', () => {
  test('the deadline: a time today, a day and time otherwise, in the business time zone', () => {
    assert.equal(deadlineText('2026-12-10T13:30:00Z', 'Africa/Douala', false, NOW), '14:30')
    assert.equal(deadlineText('2026-12-10T13:30:00Z', 'Africa/Douala', true, NOW), '14h30')
    assert.equal(deadlineText('2026-12-11T13:30:00Z', 'Africa/Douala', false, NOW), 'Fri 11 Dec, 14:30')
    assert.match(deadlineText('2026-12-11T13:30:00Z', 'Africa/Douala', true, NOW), /^ven\. 11 déc\.? à 14h30$/)
  })
  test('the payment message, with or without the release; the release message says why', () => {
    const base = { amount: 2000, dueAt: '2026-12-10T13:30:00Z', link: 'https://checkout.fapshi.com/x', timeZone: 'Africa/Douala', now: NOW }
    assert.equal(
      depositRequestText({ ...base, releases: true, language: 'en' }),
      'To keep your booking, please pay the 2,000 XAF deposit by 14:30 (MTN MoMo or Orange Money):\nhttps://checkout.fapshi.com/x\nIf it isn’t paid by then, the time goes to someone else.',
    )
    const fr = depositRequestText({ ...base, releases: false, language: 'fr' })
    assert.ok(fr.startsWith('Pour garder votre rendez-vous, merci de payer l’acompte de 2 000 FCFA avant 14h30'), fr)
    assert.ok(fr.endsWith('L’acompte est déduit du prix le jour du rendez-vous.'))
    assert.match(depositReleasedText('Friday at 10:00', 'en'), /^The deposit was not paid in time, so your booking \(Friday at 10:00\) has been released/)
    assert.match(depositReleasedText('vendredi à 10h00', 'fr'), /^L’acompte n’a pas été payé à temps/)
  })
  test('for the team', () => {
    assert.equal(depositLabel('late'), 'Paid after the deadline: refund or rebook')
    assert.equal(depositLabel('refunded'), 'Refunded')
    assert.equal(mediumLabel('mobile money'), 'MTN MoMo')
    assert.equal(mediumLabel('orange money'), 'Orange Money')
    assert.equal(mediumLabel(null), null)
  })
})

/** A fake Fapshi behind fetch: answers by path; records the calls. */
function fakeFapshi(routes) {
  const calls = []
  const real = globalThis.fetch
  globalThis.fetch = async (url, init) => {
    const path = new URL(url).pathname
    const body = init?.body ? JSON.parse(init.body) : null
    calls.push({ url: String(url), path, method: init?.method, body, headers: init?.headers })
    const route = routes[path] ?? Object.entries(routes).find(([p]) => p.endsWith('*') && path.startsWith(p.slice(0, -1)))?.[1]
    const [status, payload] = route ? route(body, path) : [404, { message: 'Not found' }]
    return new Response(payload === undefined ? '' : JSON.stringify(payload), { status, headers: { 'Content-Type': 'application/json' } })
  }
  return { calls, restore: () => (globalThis.fetch = real), paths: () => calls.map((c) => c.path) }
}

const depositRow = (patch = {}) => ({
  id: DEP,
  business_id: BIZ,
  appointment_id: APPT,
  amount: 2000,
  status: 'pending',
  mode: 'live',
  account_ref: REF,
  fapshi_trans_id: null,
  link: null,
  due_at: '2026-12-10T11:00:00Z',
  paid_at: null,
  medium: null,
  fapshi_status: null,
  checked_at: null,
  asked_at: null,
  ended_at: null,
  link_closed_at: null,
  done_at: null,
  check_after: '2026-12-10T09:00:00Z',
  retries: 0,
  checks: 0,
  last_error: null,
  handled_at: null,
  handled_by: null,
  created_by: null,
  created_at: new Date().toISOString(),
  updated_at: '2026-12-10T09:00:00Z',
  ...patch,
})
const account = (patch = {}) => ({ data: [{ mode: 'live', api_user: 'u', api_key: 'k', account_ref: REF, webhook_token: 'a'.repeat(64), can_ask: true, ...patch }], error: null })
const rpcNames = () => state.calls.filter((c) => c.rpc).map((c) => c.rpc)

describe('asking for a deposit (doubles)', () => {
  let deposits
  let fake
  before(async () => {
    process.env.SITE_URL = 'https://hub.example.com'
    deposits = await import('@/lib/server/deposits')
  })
  beforeEach(() => {
    reset()
    forgetSent()
    state.rpc.get_deposit_account = () => account()
    state.tables.business_settings = () => ({ data: [{ business_name: 'Salon Ama', customer_language: 'fr', deposits_online: true, timezone: 'Africa/Douala', deposit_release: true }], error: null })
  })
  afterEach(() => fake?.restore())

  test('a new page of the salon’s own Fapshi: amount, our reference, the way back, the reason', async () => {
    let begun = null
    state.rpc.begin_deposit = (args) => ((begun = args), { data: [depositRow()], error: null })
    let attached = null
    state.rpc.attach_deposit_page = (args) => ((attached = args), { data: [depositRow({ fapshi_trans_id: args.p_trans_id, link: args.p_link })], error: null })
    fake = fakeFapshi({ '/initiate-pay': () => [200, { link: 'https://checkout.fapshi.com/pay/abc', transId: 'tx-abc', dateInitiated: '2026-12-10' }] })
    const asked = await deposits.requestDeposit(BIZ, APPT, { customerBooking: true })
    assert.equal(asked.ok, true, asked.message)
    assert.equal(asked.link, 'https://checkout.fapshi.com/pay/abc')
    assert.deepEqual(begun, { p_business_id: BIZ, p_appointment_id: APPT, p_created_by: undefined })
    assert.deepEqual(attached, { p_deposit_id: DEP, p_trans_id: 'tx-abc', p_link: 'https://checkout.fapshi.com/pay/abc' })
    const call = fake.calls[0]
    assert.deepEqual(call.body, { amount: 2000, externalId: DEP, redirectUrl: `https://hub.example.com/deposit/${DEP}`, message: 'Acompte – Salon Ama' })
    assert.deepEqual([call.headers.apiuser, call.headers.apikey], ['u', 'k'])
  })

  test('the request ended while the page was being made: that page is closed again', async () => {
    state.rpc.begin_deposit = () => ({ data: [depositRow()], error: null })
    state.rpc.attach_deposit_page = () => ({ data: null, error: { code: 'P0002', message: 'Deposit not found, ended, or it already has a page' } })
    state.tables.appointment_deposits = () => ({ data: [depositRow({ status: 'cancelled' })], error: null })
    fake = fakeFapshi({ '/initiate-pay': () => [200, { link: 'https://checkout.fapshi.com/pay/abc', transId: 'tx-abc' }], '/expire-pay': () => [200, {}] })
    const asked = await deposits.requestDeposit(BIZ, APPT)
    assert.equal(asked.ok, false)
    assert.deepEqual(fake.paths(), ['/initiate-pay', '/expire-pay'])
  })

  test('nothing asked: online deposits off, no account or disconnecting, nothing to ask, too close, already paid, time up', async () => {
    state.tables.business_settings = () => ({ data: [{ deposits_online: false }], error: null })
    assert.equal((await deposits.requestDeposit(BIZ, APPT, { customerBooking: true })).reason, 'off')
    state.tables.business_settings = () => ({ data: [{ deposits_online: true }], error: null })
    state.rpc.get_deposit_account = () => ({ data: [], error: null })
    assert.equal((await deposits.requestDeposit(BIZ, APPT, { customerBooking: true })).reason, 'not_connected')
    state.rpc.get_deposit_account = () => account({ can_ask: false })
    assert.equal((await deposits.requestDeposit(BIZ, APPT)).reason, 'not_connected', 'disconnecting')
    state.rpc.get_deposit_account = () => account()
    state.rpc.begin_deposit = () => ({ data: null, error: { code: '23514', message: 'The deposit is below what Fapshi takes (100 XAF)' } })
    assert.equal((await deposits.requestDeposit(BIZ, APPT)).reason, 'not_needed')
    state.rpc.begin_deposit = () => ({ data: null, error: { code: '23514', message: 'Too close to the appointment to ask a deposit online' } })
    assert.equal((await deposits.requestDeposit(BIZ, APPT)).reason, 'too_close')
    state.rpc.begin_deposit = () => ({ data: null, error: { code: '23514', message: 'The time to pay the current link is up; it ends in a minute' } })
    assert.equal((await deposits.requestDeposit(BIZ, APPT)).reason, 'busy')
    state.rpc.begin_deposit = () => ({ data: [depositRow({ status: 'paid' })], error: null })
    assert.equal((await deposits.requestDeposit(BIZ, APPT)).reason, 'paid')
  })

  test('Fapshi gives no page: the request ends as failed, the booking stays', async () => {
    state.rpc.begin_deposit = () => ({ data: [depositRow()], error: null })
    let failed = null
    state.rpc.deposit_page_failed = (args) => ((failed = args), { data: null, error: null })
    fake = fakeFapshi({ '/initiate-pay': () => [503, { message: 'Service unavailable' }] })
    const asked = await deposits.requestDeposit(BIZ, APPT)
    assert.equal(asked.reason, 'fapshi')
    assert.equal(failed.p_deposit_id, DEP)
    assert.match(failed.p_error, /503/)
  })

  test('the link on WhatsApp: sent once (again only on purpose); refused, the request ends and the team is told', async () => {
    const deposit = depositRow({ due_at: '2026-12-10T13:30:00Z' })
    const target = { businessId: BIZ, conversationId: 'c1', recipient: { phone: '+237670000000' }, deposit, link: 'https://checkout.fapshi.com/pay/abc' }
    assert.equal(await deposits.sendDepositLink(target), 'sent')
    assert.equal(await deposits.sendDepositLink(target), 'duplicate')
    assert.equal(state.sent.length, 1)
    assert.match(state.sent[0].content, /^Pour garder votre rendez-vous, merci de payer l’acompte de 2 000 FCFA/)
    assert.equal(await deposits.sendDepositLink({ ...target, again: true }), 'sent')
    state.failSend = 'Recipient not on WhatsApp'
    assert.equal(await deposits.sendDepositLink({ ...target, again: true }), 'failed')
    let ended = null
    state.rpc.end_deposit_request = (args) => ((ended = args), { data: null, error: null })
    let note = null
    state.tables.conversation_notes = (op) => ((note = op.values), { data: null, error: null })
    await deposits.depositLinkNotDelivered(BIZ, 'c1', deposit)
    assert.deepEqual(ended, { p_deposit_id: DEP, p_reason: 'The payment link could not be sent on WhatsApp' })
    assert.match(note.body, /could not be sent on WhatsApp\. The booking is kept/)
  })
})

describe('what Fapshi says (doubles)', () => {
  let deposits
  let fake
  before(async () => {
    deposits = await import('@/lib/server/deposits')
  })
  beforeEach(() => {
    reset()
    state.rpc.get_deposit_account = () => account()
  })
  afterEach(() => fake?.restore())

  test('one question at a time: a check another caller just made is not repeated', async () => {
    state.tables.appointment_deposits = () => ({ data: [depositRow({ fapshi_trans_id: 'tx-9' })], error: null })
    let claims = 0
    state.rpc.claim_deposit_check = () => ({ data: claims++ === 0, error: null })
    state.rpc.settle_deposit = () => ({ data: [depositRow({ status: 'paid' })], error: null })
    fake = fakeFapshi({ '/payment-status/tx-9': () => [200, { status: 'SUCCESSFUL', amount: 2000, medium: 'mobile money' }] })
    const results = await Promise.all([1, 2, 3, 4].map(() => deposits.checkDeposit(DEP)))
    assert.equal(fake.calls.length, 1, 'one question to Fapshi')
    assert.equal(results.filter((r) => r.answered === 'SUCCESSFUL').length, 1)
  })

  test('no answer, refused keys, other keys (webhook or the customer’s page): nothing recorded, the job’s schedule untouched; refused keys noted', async () => {
    state.tables.appointment_deposits = () => ({ data: [depositRow({ fapshi_trans_id: 'tx-9' })], error: null })
    state.rpc.claim_deposit_check = () => ({ data: true, error: null })
    let problem = null
    state.rpc.note_deposit_keys_problem = (args) => ((problem = args.p_problem), { data: null, error: null })
    fake = fakeFapshi({ '/payment-status/tx-9': () => [429, { message: 'Too many requests' }] })
    assert.equal((await deposits.checkDeposit(DEP)).answered, null)
    fake.restore()
    fake = fakeFapshi({ '/payment-status/tx-9': () => [401, { message: 'Unauthorized' }] })
    await deposits.checkDeposit(DEP)
    assert.match(problem, /Fapshi refused the keys/, 'the owner is told whoever asked')
    state.rpc.get_deposit_account = () => account({ account_ref: 'another-service' })
    await deposits.checkDeposit(DEP)
    assert.ok(!rpcNames().includes('settle_deposit') && !rpcNames().includes('deposit_retry_later'))
    // The job records it and waits longer; refused keys are noted for the owner.
    const retries = []
    state.rpc.deposit_retry_later = (args) => (retries.push(args.p_error), { data: null, error: null })
    state.rpc.note_deposit_keys_problem = (args) => ((problem = args.p_problem), { data: null, error: null })
    await deposits.recordAnswer(depositRow(), { kind: 'unreachable', error: 'Fapshi refused the keys: 401', keysRefused: true })
    assert.match(retries.at(-1), /refused the keys/)
    assert.match(problem, /Fapshi refused the keys/)
  })

  test('closing a page: closed (also an empty answer, or over already), retry later, or unreachable', async () => {
    let closed = 0
    state.rpc.deposit_page_closed = () => (closed++, { data: null, error: null })
    state.rpc.note_deposit_keys_problem = () => ({ data: null, error: null })
    const acc = (await deposits.depositAccount(BIZ))
    fake = fakeFapshi({ '/expire-pay': () => [200, undefined] })
    assert.equal(await deposits.closeDepositPage(depositRow({ fapshi_trans_id: 'tx-1' }), acc), 'closed', 'no JSON body')
    fake.restore()
    fake = fakeFapshi({ '/expire-pay': () => [400, { message: 'Link already expired' }] })
    assert.equal(await deposits.closeDepositPage(depositRow({ fapshi_trans_id: 'tx-1' }), acc), 'closed')
    fake.restore()
    fake = fakeFapshi({ '/expire-pay': () => [502, { message: 'Bad gateway' }] })
    assert.equal(await deposits.closeDepositPage(depositRow({ fapshi_trans_id: 'tx-1' }), acc), 'retry')
    fake.restore()
    fake = fakeFapshi({ '/expire-pay': () => [403, { message: 'Forbidden' }] })
    assert.equal(await deposits.closeDepositPage(depositRow({ fapshi_trans_id: 'tx-1' }), acc), 'unreachable')
    assert.equal(await deposits.closeDepositPage(depositRow({ fapshi_trans_id: 'tx-1', account_ref: 'other' }), acc), 'unreachable')
    assert.equal(await deposits.closeDepositPage(depositRow({ fapshi_trans_id: 'tx-1' }), null), 'unreachable')
    assert.equal(await deposits.closeDepositPage(depositRow(), acc), 'closed', 'no page: nothing to close')
    assert.equal(closed, 3)
  })

  test('the keys checked with Fapshi’s balance', async () => {
    fake = fakeFapshi({ '/balance': () => [200, { service: 'Salon Ama deposits', balance: 1200, currency: 'XAF' }] })
    assert.deepEqual(await deposits.checkFapshiKeys({ mode: 'live', apiUser: 'u', apiKey: 'k' }), { ok: true, service: 'Salon Ama deposits' })
    assert.equal(fake.calls[0].url, 'https://live.fapshi.com/balance', 'the live service for live keys')
    fake.restore()
    fake = fakeFapshi({ '/balance': () => [401, { message: 'Unauthorized' }] })
    const refused = await deposits.checkFapshiKeys({ mode: 'sandbox', apiUser: 'u', apiKey: 'bad' })
    assert.equal(refused.ok, false)
    assert.match(refused.message, /did not accept these keys for sandbox/)
  })
})

describe('the minute job (doubles)', () => {
  let job
  let fake
  before(async () => {
    process.env.WORKER_SECRET = 'worker-secret'
    job = await import('@/app/api/jobs/deposits/route')
  })
  beforeEach(() => {
    reset()
    forgetSent()
    state.rpc.get_deposit_account = () => account()
    state.rpc.finish_deposit_disconnects = () => ({ data: 0, error: null })
    state.rpc.deposit_page_closed = () => ({ data: null, error: null })
    state.rpc.deposit_retry_later = () => ({ data: null, error: null })
    state.rpc.deposit_done = () => ({ data: null, error: null })
    state.rpc.claim_deposit_check = () => ({ data: true, error: null })
    state.rpc.deposit_page_not_closed = () => ({ data: null, error: null })
  })
  afterEach(() => fake?.restore())
  const call = () => job.POST(new Request('https://hub.example.com/api/jobs/deposits', { method: 'POST', headers: { 'x-worker-secret': 'worker-secret' } }))
  const overdue = (patch = {}) => depositRow({ fapshi_trans_id: 'tx-5', due_at: new Date(Date.now() - 60_000).toISOString(), fapshi_status: 'CREATED', ...patch })
  const settleAs = (row) => () => ({ data: [row], error: null })

  test('the secret is required', async () => {
    const res = await job.POST(new Request('https://hub.example.com/api/jobs/deposits', { method: 'POST', headers: { 'x-worker-secret': 'nope' } }))
    assert.equal(res.status, 401)
  })

  test('past the deadline: the page closed first, Fapshi asked again, released on its "not paid", the customer told why', async () => {
    const due = overdue()
    state.rpc.claim_deposits_due = () => ({ data: [due], error: null })
    state.rpc.settle_deposit = settleAs(due)
    let ended = null
    state.rpc.end_unpaid_deposit = (args) => ((ended = args), { data: true, error: null })
    state.tables.appointments = () => ({ data: [{ id: APPT, service_name: 'Braids', start_time: '2026-12-12T09:00:00Z', contact: { id: 'ct', phone_e164: '+237670000000', whatsapp_user_id: null, last_customer_message_at: new Date().toISOString() } }], error: null })
    state.tables.business_settings = () => ({ data: [{ timezone: 'Africa/Douala', business_name: 'Salon Ama', customer_language: 'en' }], error: null })
    state.rpc.ensure_conversation = () => ({ data: 'conv-1', error: null })
    fake = fakeFapshi({ '/expire-pay': () => [200, {}], '/payment-status/tx-5': () => [200, { status: 'EXPIRED' }] })
    const summary = await (await call()).json()
    assert.deepEqual(fake.paths(), ['/expire-pay', '/payment-status/tx-5'])
    assert.deepEqual(ended, { p_deposit_id: DEP, p_release: true })
    assert.equal(summary.released, 1)
    assert.match(state.sent[0].content, /^The deposit was not paid in time, so your booking .* has been released/)
  })

  test('no answer after closing the page (429): never released; kept once past the limit', async () => {
    const due = overdue({ link_closed_at: new Date().toISOString() })
    state.rpc.claim_deposits_due = () => ({ data: [due], error: null })
    state.tables.appointment_deposits = () => ({ data: [due], error: null })
    const ended = []
    state.rpc.end_unpaid_deposit = (args) => (ended.push(args), { data: false, error: null })
    fake = fakeFapshi({ '/payment-status/tx-5': () => [429, { message: 'Too many requests' }] })
    await call()
    assert.deepEqual(ended, [], 'asked again later')
    state.rpc.claim_deposits_due = () => ({ data: [{ ...due, due_at: new Date(Date.now() - 31 * 60_000).toISOString() }], error: null })
    await call()
    assert.deepEqual(ended, [{ p_deposit_id: DEP, p_release: false }], 'kept, not released')
  })

  test('Fapshi still takes payments after the close (CREATED): not released, closed again next turn', async () => {
    const due = overdue()
    state.rpc.claim_deposits_due = () => ({ data: [due], error: null })
    state.rpc.settle_deposit = settleAs(due)
    let ended = false
    state.rpc.end_unpaid_deposit = () => ((ended = true), { data: true, error: null })
    let reopened = null
    state.rpc.deposit_page_not_closed = (args) => ((reopened = args), { data: null, error: null })
    fake = fakeFapshi({ '/expire-pay': () => [200, {}], '/payment-status/tx-5': () => [200, { status: 'CREATED' }] })
    await call()
    assert.equal(ended, false)
    assert.deepEqual(reopened, { p_deposit_id: DEP })
  })

  test('someone else just asked Fapshi: the job does not ask again this turn', async () => {
    const waiting = depositRow({ fapshi_trans_id: 'tx-7', due_at: new Date(Date.now() + 3_600_000).toISOString() })
    state.rpc.claim_deposits_due = () => ({ data: [waiting], error: null })
    state.rpc.claim_deposit_check = () => ({ data: false, error: null })
    fake = fakeFapshi({})
    await call()
    assert.equal(fake.calls.length, 0)
  })

  test('the customer is paying right now: a few more minutes, nothing closed', async () => {
    const due = overdue({ fapshi_status: 'PENDING', fapshi_trans_id: 'tx-6' })
    state.rpc.claim_deposits_due = () => ({ data: [due], error: null })
    state.rpc.settle_deposit = settleAs(due)
    let ended = false
    state.rpc.end_unpaid_deposit = () => ((ended = true), { data: true, error: null })
    fake = fakeFapshi({ '/payment-status/tx-6': () => [200, { status: 'PENDING' }] })
    await call()
    assert.equal(ended, false)
    assert.deepEqual(fake.paths(), ['/payment-status/tx-6'])
  })

  test('the keys changed or were refused: the booking kept, never released unverified', async () => {
    const due = overdue()
    state.rpc.get_deposit_account = () => account({ account_ref: 'a-new-service' })
    state.rpc.claim_deposits_due = () => ({ data: [due], error: null })
    let ended = null
    state.rpc.end_unpaid_deposit = (args) => ((ended = args), { data: false, error: null })
    fake = fakeFapshi({})
    const summary = await (await call()).json()
    assert.deepEqual(ended, { p_deposit_id: DEP, p_release: false })
    assert.equal(fake.calls.length, 0, 'other keys are not used on this page')
    assert.equal(summary.kept, 1)
  })

  test('a cancelled booking’s page: closed, then asked once more, so a payment made just before is flagged', async () => {
    const cancelled = depositRow({ status: 'cancelled', fapshi_trans_id: 'tx-8' })
    state.rpc.claim_deposits_due = () => ({ data: [cancelled], error: null })
    state.rpc.settle_deposit = settleAs(depositRow({ status: 'late' }))
    fake = fakeFapshi({ '/expire-pay': () => [400, { message: 'Link already expired' }], '/payment-status/tx-8': () => [200, { status: 'SUCCESSFUL', amount: 2000, medium: 'mobile money' }] })
    const summary = await (await call()).json()
    assert.deepEqual(fake.paths(), ['/expire-pay', '/payment-status/tx-8'])
    assert.equal(summary.late, 1)
    assert.ok(!rpcNames().includes('deposit_done'), 'late is done by itself')
  })

  test('a cancelled booking’s page that Fapshi says expired: done; one that cannot be closed: retried with a growing wait', async () => {
    const cancelled = depositRow({ status: 'cancelled', fapshi_trans_id: 'tx-8' })
    state.rpc.claim_deposits_due = () => ({ data: [cancelled], error: null })
    state.rpc.settle_deposit = settleAs(cancelled)
    let done = 0
    state.rpc.deposit_done = () => (done++, { data: null, error: null })
    fake = fakeFapshi({ '/expire-pay': () => [200, {}], '/payment-status/tx-8': () => [200, { status: 'EXPIRED' }] })
    await call()
    assert.equal(done, 1)
    fake.restore()
    const retried = []
    state.rpc.deposit_retry_later = (args) => (retried.push(args.p_error), { data: null, error: null })
    fake = fakeFapshi({ '/expire-pay': () => [502, { message: 'Bad gateway' }] })
    await call()
    assert.deepEqual(retried, ['Fapshi did not close the page yet'])
  })

  test('past Fapshi’s 24 hours, an ended page is given up', async () => {
    const old = depositRow({ status: 'unpaid', fapshi_trans_id: 'tx-9', created_at: new Date(Date.now() - 26 * 3_600_000).toISOString() })
    state.rpc.claim_deposits_due = () => ({ data: [old], error: null })
    let done = null
    state.rpc.deposit_done = (args) => ((done = args), { data: null, error: null })
    fake = fakeFapshi({})
    await call()
    assert.equal(done.p_deposit_id, DEP)
    assert.equal(fake.calls.length, 0)
  })
})

describe('the webhook (doubles)', () => {
  let hook
  let fake
  before(async () => {
    hook = await import('@/app/api/webhooks/fapshi/deposits/[token]/route')
  })
  beforeEach(() => {
    reset()
    state.rpc.get_deposit_account = () => account()
    state.rpc.claim_deposit_check = () => ({ data: true, error: null })
  })
  afterEach(() => fake?.restore())
  const post = (token, body) =>
    hook.POST(new Request(`https://hub.example.com/api/webhooks/fapshi/deposits/${token}`, { method: 'POST', body: JSON.stringify(body) }), {
      params: Promise.resolve({ token }),
    })

  test('only a known token; what it says only makes the server ask Fapshi', async () => {
    assert.equal((await post('not-a-token', {})).status, 404)
    state.tables.deposit_accounts = () => ({ data: [], error: null })
    assert.equal((await post('a'.repeat(64), { transId: 'tx-1', status: 'SUCCESSFUL' })).status, 404)

    state.tables.deposit_accounts = () => ({ data: [{ business_id: BIZ }], error: null })
    state.tables.appointment_deposits = () => ({ data: [depositRow({ fapshi_trans_id: 'tx-1' })], error: null })
    let settled = null
    state.rpc.settle_deposit = (args) => ((settled = args), { data: [depositRow({ status: 'paid' })], error: null })
    fake = fakeFapshi({ '/payment-status/tx-1': () => [200, { status: 'SUCCESSFUL', amount: 2000, medium: 'orange money' }] })
    const res = await post('a'.repeat(64), { transId: 'tx-1', status: 'SUCCESSFUL', amount: 999999 })
    assert.equal(res.status, 200)
    assert.deepEqual(await res.json(), { received: true, status: 'paid' })
    assert.equal(settled.p_amount, 2000, 'what Fapshi said, not the webhook')
    const lookup = state.calls.find((c) => c.table === 'appointment_deposits' && c.filters.some((f) => f[1] === 'fapshi_trans_id'))
    assert.ok(lookup.filters.some((f) => f[1] === 'business_id' && f[2] === BIZ), 'only this salon’s deposits')
  })
})

describe('the staff actions (doubles)', () => {
  let actions
  before(async () => {
    actions = await import('@/app/(app)/appointments/actions')
  })
  beforeEach(() => reset())

  test('an edit writes the deposit only when staff changed it (a payment may have come meanwhile)', async () => {
    let update = null
    state.tables.business_settings = () => ({ data: [{ timezone: 'Africa/Douala' }], error: null })
    state.tables.appointments = (op) => {
      if (op.action === 'update') update = op.values
      return { data: op.action === 'select' ? [{ status: 'confirmed', start_time: '2026-12-12T09:00:00Z' }] : [{ id: APPT }], error: null }
    }
    const base = { id: APPT, contactId: 'c1000000-0000-4000-8000-000000000001', serviceName: 'Braids', startLocal: '2026-12-12T10:00', durationMins: 60, notes: 'Bring photos', notify: false }
    await actions.saveAppointment({ ...base, depositAmount: 2000, depositPaid: false, depositWas: { amount: 2000, paid: false } })
    assert.ok(!('deposit_paid' in update) && !('deposit_amount' in update), JSON.stringify(update))
    await actions.saveAppointment({ ...base, depositAmount: 3000, depositPaid: true, depositWas: { amount: 2000, paid: false } })
    assert.equal(update.deposit_amount, 3000)
    assert.equal(update.deposit_paid, true)
  })
})
