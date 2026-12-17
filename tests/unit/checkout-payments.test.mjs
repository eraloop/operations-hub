// Mobile Money payment at checkout: the words, the server flow with doubles and a fake Fapshi, the team's actions, and the checkout using a payment
// (npm run test:unit).
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { afterEach, before, beforeEach, describe, test } from 'node:test'

import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

import { MobileMoneyPayment, mobileMoneyName } from '@/app/(app)/visits/_components/mobile-money-payment'
import { paymentRequestText, paymentView, toCollect, USE_REFUSALS, usablePayment } from '@/lib/checkout-payments/format'
import { UnlinkedPayments } from '@/app/(app)/end-of-day/_components/unlinked-payments'
import { parseUnlinked } from '@/lib/dayclose/format'

import { authState } from './review-mocks/review-auth.mjs'
import { refreshed } from './review-mocks/review-next-cache.mjs'
import { reset, state } from '../mocks/state.mjs'
import { forgetSent } from '../mocks/whatsapp-outbox.mjs'

process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://proj.supabase.co'
const BIZ = '0b000000-0000-4000-8000-0000000000b1'
const PAY = 'c0000000-0000-4000-8000-000000000001'
const CONTACT = 'c7c00000-0000-4000-8000-000000000001'
const VISIT = '7e000000-0000-4000-8000-000000000001'
const REF = 'ref-live-u'

const row = (patch = {}) => ({
  id: PAY,
  business_id: BIZ,
  contact_id: CONTACT,
  visit_id: null,
  amount: 12000,
  status: 'pending',
  mode: 'live',
  account_ref: REF,
  fapshi_trans_id: 'trans-1',
  link: 'https://checkout.fapshi.com/trans-1',
  medium: null,
  method: null,
  fapshi_status: null,
  asked_at: null,
  swept_at: null,
  last_error: null,
  created_by: null,
  created_at: new Date().toISOString(),
  paid_at: null,
  closed_at: null,
  ...patch,
})
const account = (patch = {}) => ({ data: [{ mode: 'live', api_user: 'u', api_key: 'k', account_ref: REF, webhook_token: 'a'.repeat(64), can_ask: true, ...patch }], error: null })
const rpcNames = () => state.calls.filter((c) => c.rpc).map((c) => c.rpc)

/** A fake Fapshi behind fetch: answers by path; records the calls. */
function fakeFapshi(routes) {
  const calls = []
  const real = globalThis.fetch
  globalThis.fetch = async (url, init) => {
    const path = new URL(url).pathname
    const body = init?.body ? JSON.parse(init.body) : null
    calls.push({ path, method: init?.method, body })
    const route = routes[path] ?? Object.entries(routes).find(([p]) => p.endsWith('*') && path.startsWith(p.slice(0, -1)))?.[1]
    const [status, payload] = route ? route(body, path) : [404, { message: 'Not found' }]
    return new Response(payload === undefined ? '' : JSON.stringify(payload), { status, headers: { 'Content-Type': 'application/json' } })
  }
  return { calls, restore: () => (globalThis.fetch = real), paths: () => calls.map((c) => c.path) }
}

describe('the words and the view', () => {
  test('a payment as the screen sees it: waiting, paid, closed, failed; the page only while it takes a payment; a test is said to be one', () => {
    assert.deepEqual(paymentView(row()), {
      id: PAY, amount: 12000, state: 'waiting', test: false, link: 'https://checkout.fapshi.com/trans-1', method: null, reference: 'trans-1', used: false, contactId: CONTACT, tryFailed: false, problem: null,
    })
    const paid = paymentView(row({ status: 'paid', method: 'orange_money', visit_id: VISIT }))
    assert.deepEqual([paid.state, paid.link, paid.method, paid.used], ['paid', null, 'orange_money', true])
    assert.equal(paymentView(row({ status: 'cancelled' })).state, 'closed')
    assert.equal(paymentView(row({ status: 'expired' })).state, 'closed')
    assert.equal(paymentView(row({ status: 'failed', link: null })).state, 'failed')
    assert.equal(paymentView(row({ mode: 'sandbox' })).test, true)
    assert.equal(paymentView(row({ method: 'visa' })).method, null, 'a way that is not one is not shown')
  })

  test('the last try failed is said once, not as a problem; what is a real problem is kept', () => {
    const failed = paymentView(row({ fapshi_status: 'FAILED', last_error: 'A payment attempt failed; the customer can try again on the same page' }))
    assert.deepEqual([failed.tryFailed, failed.problem], [true, null])
    assert.equal(paymentView(row({ last_error: 'Fapshi says 11999 XAF were paid, not 12000: check it in Fapshi' })).problem, 'Fapshi says 11999 XAF were paid, not 12000: check it in Fapshi')
    assert.equal(paymentView(row({ status: 'cancelled', fapshi_status: 'FAILED' })).tryFailed, false, 'only while it waits')
  })

  test('the message with the link, in the customer’s language', () => {
    assert.equal(paymentRequestText({ businessName: 'Salon Ama', amount: 12000, link: 'https://x.example/p', language: 'en' }), 'Salon Ama: to pay 12,000 XAF by Mobile Money (MTN or Orange), open this link: https://x.example/p')
    assert.equal(paymentRequestText({ businessName: 'Salon Ama', amount: 12000, link: 'https://x.example/p', language: 'fr' }), 'Salon Ama : pour payer 12 000 FCFA par Mobile Money (MTN ou Orange), ouvrez ce lien : https://x.example/p')
    assert.equal(paymentRequestText({ businessName: null, amount: 500, link: 'https://x.example/p', language: 'en' }), 'to pay 500 XAF by Mobile Money (MTN or Orange), open this link: https://x.example/p')
  })

  test('every reason the database raises has its words (so a refusal is never a raw message)', () => {
    const sql = readFileSync(new URL('../../supabase/migrations/20261215100000_checkout_payments.sql', import.meta.url), 'utf8')
    const raised = new Set([...sql.matchAll(/hint = '([a-z_]+)'/g)].map((match) => match[1]))
    const problems = new Set([...sql.matchAll(/return '([a-z_]+)'/g)].map((match) => match[1]))
    assert.ok(problems.size >= 8, [...problems].join())
    for (const hint of [...problems, 'visit_not_completed', 'amount_differs']) assert.ok(USE_REFUSALS[hint], `${hint} has no words`)
    for (const hint of Object.keys(USE_REFUSALS)) assert.ok(raised.has(hint) || problems.has(hint), `${hint} is never raised`)
    assert.equal(mobileMoneyName('orange_money'), 'Orange Money')
    assert.equal(mobileMoneyName('mtn_momo'), 'MTN Mobile Money')
    assert.equal(mobileMoneyName(null), 'Mobile Money')
  })
})

describe('asking the customer to pay (doubles)', () => {
  let payments
  let fake
  before(async () => {
    process.env.SITE_URL = 'https://hub.example.com'
    payments = await import('@/lib/server/checkout-payments')
  })
  beforeEach(() => {
    reset()
    forgetSent()
    state.rpc.get_deposit_account = () => account()
    state.tables.business_settings = () => ({ data: [{ business_name: 'Salon Ama', customer_language: 'fr' }], error: null })
  })
  afterEach(() => fake?.restore())
  const ask = (patch = {}) => payments.requestCheckoutPayment(BIZ, { contactId: CONTACT, amount: 12000, createdBy: 'user-1', ...patch })

  test('a page of the salon’s own Fapshi: the amount, our reference, the way back, the reason; the page is kept on the request', async () => {
    let begun = null
    let attached = null
    state.rpc.begin_checkout_payment = (args) => ((begun = args), { data: [row({ link: null, fapshi_trans_id: null })], error: null })
    state.rpc.attach_checkout_page = (args) => ((attached = args), { data: [row()], error: null })
    fake = fakeFapshi({ '/initiate-pay': () => [200, { link: 'https://checkout.fapshi.com/trans-1', transId: 'trans-1' }] })
    const result = await ask()
    assert.equal(result.ok, true)
    assert.equal(result.payment.link, 'https://checkout.fapshi.com/trans-1')
    assert.deepEqual(begun, { p_business_id: BIZ, p_contact_id: CONTACT, p_amount: 12000, p_created_by: 'user-1', p_mode: 'live', p_account_ref: REF })
    assert.deepEqual(fake.calls[0].body, { amount: 12000, externalId: `co-${PAY}`, redirectUrl: `https://hub.example.com/pay/${PAY}`, message: 'Paiement – Salon Ama' })
    assert.deepEqual(attached, { p_id: PAY, p_trans_id: 'trans-1', p_link: 'https://checkout.fapshi.com/trans-1' })
  })

  test('the request still waiting for this bill comes back with its page: Fapshi is not asked again', async () => {
    state.rpc.begin_checkout_payment = () => ({ data: [row()], error: null })
    fake = fakeFapshi({})
    const result = await ask()
    assert.equal(result.ok, true)
    assert.deepEqual(fake.calls, [])
    assert.ok(!rpcNames().includes('attach_checkout_page'))
  })

  test('no Fapshi account, or one being disconnected: said, and nothing is asked', async () => {
    state.rpc.begin_checkout_payment = () => assert.fail('asked')
    state.rpc.get_deposit_account = () => ({ data: [], error: null })
    const none = await ask()
    assert.deepEqual([none.ok, none.reason], [false, 'not_connected'])
    assert.match(none.message, /Connect your Fapshi account/)
    state.rpc.get_deposit_account = () => account({ can_ask: false })
    assert.equal((await ask()).reason, 'not_connected')
  })

  test('what the database refuses is said in words', async () => {
    for (const [hint, reason] of [['bad_amount', 'bad_amount'], ['too_many', 'too_many'], ['no_customer', 'no_customer']]) {
      state.rpc.begin_checkout_payment = () => ({ data: null, error: { hint, message: 'raw words' } })
      const result = await ask()
      assert.deepEqual([result.ok, result.reason], [false, reason])
      assert.doesNotMatch(result.message, /raw words/)
    }
    state.rpc.begin_checkout_payment = () => ({ data: null, error: { code: 'XX000', message: 'connection lost' } })
    await assert.rejects(ask(), /Could not start the payment/)
  })

  test('Fapshi gives no page: the request ends with the reason, and the customer is told to try again; refused keys are noted for the owner', async () => {
    let failed = null
    state.rpc.begin_checkout_payment = () => ({ data: [row({ link: null, fapshi_trans_id: null })], error: null })
    state.rpc.checkout_payment_failed = (args) => ((failed = args), { data: null, error: null })
    fake = fakeFapshi({ '/initiate-pay': () => [503, { message: 'busy' }] })
    const slow = await ask()
    assert.deepEqual([slow.ok, slow.reason], [false, 'fapshi'])
    assert.match(slow.message, /did not answer/)
    assert.equal(failed.p_id, PAY)
    fake.restore()
    let noted = null
    state.rpc.note_deposit_keys_problem = (args) => ((noted = args), { data: null, error: null })
    fake = fakeFapshi({ '/initiate-pay': () => [401, { message: 'bad keys' }] })
    const refused = await ask()
    assert.equal(refused.ok, false)
    assert.match(noted.p_problem, /refused the keys/)
  })

  test('two taps at once: the page that lost is closed again, and the one that stands is shown', async () => {
    state.rpc.begin_checkout_payment = () => ({ data: [row({ link: null, fapshi_trans_id: null })], error: null })
    state.rpc.attach_checkout_page = () => ({ data: null, error: { hint: 'ended', message: 'has its page already' } })
    state.tables.checkout_payments = () => ({ data: [row({ fapshi_trans_id: 'trans-first', link: 'https://checkout.fapshi.com/trans-first' })], error: null })
    fake = fakeFapshi({ '/initiate-pay': () => [200, { link: 'https://checkout.fapshi.com/trans-2', transId: 'trans-2' }], '/expire-pay': () => [200, {}] })
    const result = await ask()
    assert.equal(result.ok, true)
    assert.equal(result.payment.link, 'https://checkout.fapshi.com/trans-first')
    assert.deepEqual(fake.paths(), ['/initiate-pay', '/expire-pay'])
    assert.equal(fake.calls[1].body.transId, 'trans-2')
  })
})

describe('whether it was paid (doubles)', () => {
  let payments
  let fake
  before(async () => {
    payments = await import('@/lib/server/checkout-payments')
  })
  beforeEach(() => {
    reset()
    state.rpc.get_deposit_account = () => account()
  })
  afterEach(() => fake?.restore())

  test('Fapshi’s answer goes to the database as it is (status, amount, medium); the payment is whatever the database then says', async () => {
    state.tables.checkout_payments = () => ({ data: [row()], error: null })
    state.rpc.claim_checkout_check = () => ({ data: true, error: null })
    let settled = null
    state.rpc.settle_checkout_payment = (args) => ((settled = args), { data: [row({ status: 'paid', method: 'mtn_momo' })], error: null })
    fake = fakeFapshi({ '/payment-status/*': () => [200, { transId: 'trans-1', status: 'SUCCESSFUL', amount: 12000, medium: 'mobile money' }] })
    const now = await payments.checkCheckoutPayment(PAY, { businessId: BIZ })
    assert.equal(now.status, 'paid')
    assert.deepEqual(settled, { p_id: PAY, p_status: 'SUCCESSFUL', p_amount: 12000, p_medium: 'mobile money' })
    assert.deepEqual(fake.paths(), ['/payment-status/trans-1'])
  })

  test('another business’s payment is nobody’s; a payment over, or asked a moment ago, is not asked about again', async () => {
    state.tables.checkout_payments = () => ({ data: [row()], error: null })
    fake = fakeFapshi({})
    assert.equal(await payments.checkCheckoutPayment(PAY, { businessId: 'another-business' }), null)
    state.tables.checkout_payments = () => ({ data: [], error: null })
    assert.equal(await payments.checkCheckoutPayment(PAY, { businessId: BIZ }), null)
    state.tables.checkout_payments = () => ({ data: [row({ status: 'paid' })], error: null })
    assert.equal((await payments.checkCheckoutPayment(PAY, { businessId: BIZ })).status, 'paid')
    state.tables.checkout_payments = () => ({ data: [row()], error: null })
    state.rpc.claim_checkout_check = () => ({ data: false, error: null })
    assert.equal((await payments.checkCheckoutPayment(PAY, { businessId: BIZ })).status, 'pending')
    assert.deepEqual(fake.calls, [])
  })

  test('a request the team closed, or whose page ended, is still asked about (a late payment is money); one older than a day is not', async () => {
    state.rpc.claim_checkout_check = () => ({ data: true, error: null })
    state.rpc.settle_checkout_payment = () => ({ data: [row({ status: 'paid' })], error: null })
    fake = fakeFapshi({ '/payment-status/*': () => [200, { status: 'SUCCESSFUL', amount: 12000, medium: 'orange money' }] })
    for (const status of ['cancelled', 'expired']) {
      state.tables.checkout_payments = () => ({ data: [row({ status })], error: null })
      assert.equal((await payments.checkCheckoutPayment(PAY)).status, 'paid', status)
    }
    fake.calls.length = 0
    state.tables.checkout_payments = () => ({ data: [row({ status: 'cancelled', created_at: new Date(Date.now() - 27 * 3_600_000).toISOString() })], error: null })
    assert.equal((await payments.checkCheckoutPayment(PAY)).status, 'cancelled')
    assert.deepEqual(fake.calls, [])
  })

  test('Fapshi not answering is not a failure: nothing is recorded, the payment stays as it is; refused keys are noted', async () => {
    state.tables.checkout_payments = () => ({ data: [row()], error: null })
    state.rpc.claim_checkout_check = () => ({ data: true, error: null })
    state.rpc.settle_checkout_payment = () => assert.fail('settled')
    fake = fakeFapshi({ '/payment-status/*': () => [500, { message: 'down' }] })
    assert.equal((await payments.checkCheckoutPayment(PAY)).status, 'pending')
    fake.restore()
    let noted = 0
    state.rpc.note_deposit_keys_problem = () => (noted++, { data: null, error: null })
    fake = fakeFapshi({ '/payment-status/*': () => [401, { message: 'no' }] })
    assert.equal((await payments.checkCheckoutPayment(PAY)).status, 'pending')
    assert.equal(noted, 1)
    fake.restore()
    // A page made with other keys than those now connected cannot be checked with them.
    state.rpc.get_deposit_account = () => account({ account_ref: 'other-keys' })
    fake = fakeFapshi({})
    assert.equal((await payments.checkCheckoutPayment(PAY)).status, 'pending')
    assert.deepEqual(fake.calls, [])
  })
})

describe('giving up on a request (doubles)', () => {
  let payments
  let fake
  let answers
  before(async () => {
    payments = await import('@/lib/server/checkout-payments')
  })
  beforeEach(() => {
    reset()
    answers = []
    state.rpc.get_deposit_account = () => account()
    state.tables.checkout_payments = () => ({ data: [row()], error: null })
    state.rpc.cancel_checkout_payment = () => ({ data: [row({ status: 'cancelled' })], error: null })
    state.rpc.settle_checkout_payment = (args) => (answers.push(args.p_status), { data: [row({ status: args.p_status === 'SUCCESSFUL' ? 'paid' : args.p_status === 'EXPIRED' ? 'expired' : 'pending', method: 'mtn_momo' })], error: null })
  })
  afterEach(() => fake?.restore())

  test('Fapshi is asked first, the page is closed, Fapshi asked once more, and the request ends', async () => {
    fake = fakeFapshi({ '/payment-status/*': () => [200, { status: 'CREATED' }], '/expire-pay': () => [200, {}] })
    const result = await payments.cancelCheckoutPayment(BIZ, PAY)
    assert.equal(result.ok, true)
    assert.equal(result.payment.status, 'cancelled')
    assert.deepEqual(fake.paths(), ['/payment-status/trans-1', '/expire-pay', '/payment-status/trans-1'])
  })

  test('the customer paid a moment ago: nothing is closed or cancelled, the payment is shown as in', async () => {
    state.rpc.cancel_checkout_payment = () => assert.fail('cancelled')
    fake = fakeFapshi({ '/payment-status/*': () => [200, { status: 'SUCCESSFUL', amount: 12000, medium: 'mobile money' }], '/expire-pay': () => [200, {}] })
    const result = await payments.cancelCheckoutPayment(BIZ, PAY)
    assert.equal(result.ok, false)
    assert.match(result.message, /has just paid/)
    assert.equal(result.payment.status, 'paid')
    assert.deepEqual(fake.paths(), ['/payment-status/trans-1'])
  })

  test('the customer paid as the page was closed: the second question says so', async () => {
    state.rpc.cancel_checkout_payment = () => assert.fail('cancelled')
    let asked = 0
    fake = fakeFapshi({ '/payment-status/*': () => [200, ++asked === 1 ? { status: 'PENDING' } : { status: 'SUCCESSFUL', amount: 12000, medium: 'orange money' }], '/expire-pay': () => [200, {}] })
    const result = await payments.cancelCheckoutPayment(BIZ, PAY)
    assert.equal(result.ok, false)
    assert.equal(result.payment.status, 'paid')
    assert.deepEqual(answers, ['PENDING', 'SUCCESSFUL'])
  })

  test('a page Fapshi no longer has (any 4xx but a refusal of the keys) is closed: the request can end whatever the words', async () => {
    for (const status of [400, 404, 409, 410, 422]) {
      fake = fakeFapshi({ '/payment-status/*': () => [200, { status: 'CREATED' }], '/expire-pay': () => [status, { message: 'Something Fapshi says in its own words' }] })
      const result = await payments.cancelCheckoutPayment(BIZ, PAY)
      assert.equal(result.ok, true, String(status))
      fake.restore()
    }
  })

  test('Fapshi not answering to the close (or refusing the keys, or busy): the request stays as it was, to try again', async () => {
    state.rpc.cancel_checkout_payment = () => assert.fail('cancelled')
    for (const status of [503, 429, 500]) {
      fake = fakeFapshi({ '/payment-status/*': () => [200, { status: 'CREATED' }], '/expire-pay': () => [status, { message: 'busy' }] })
      const result = await payments.cancelCheckoutPayment(BIZ, PAY)
      assert.equal(result.ok, false, String(status))
      assert.match(result.message, /did not answer/)
      fake.restore()
    }
  })

  test('no page made, other keys than those connected, another business, a request already over', async () => {
    fake = fakeFapshi({})
    state.tables.checkout_payments = () => ({ data: [row({ fapshi_trans_id: null, link: null })], error: null })
    assert.equal((await payments.cancelCheckoutPayment(BIZ, PAY)).ok, true)
    state.tables.checkout_payments = () => ({ data: [row()], error: null })
    state.rpc.get_deposit_account = () => account({ account_ref: 'other-keys' })
    assert.equal((await payments.cancelCheckoutPayment(BIZ, PAY)).ok, true, 'ended, though its page cannot be closed from here')
    assert.deepEqual(fake.calls, [])
    const other = await payments.cancelCheckoutPayment('another-business', PAY)
    assert.deepEqual([other.ok, other.payment], [false, null])
    state.tables.checkout_payments = () => ({ data: [row({ status: 'paid' })], error: null })
    const paid = await payments.cancelCheckoutPayment(BIZ, PAY)
    assert.deepEqual([paid.ok, paid.payment.status], [true, 'paid'], 'cancelling what is paid changes nothing')
  })

  test('the other requests of a customer are closed when a visit is finished: one that was paid as it closed is said', async () => {
    const OTHER = 'c0000000-0000-4000-8000-0000000000aa'
    const PAID_ONE = 'c0000000-0000-4000-8000-0000000000bb'
    state.tables.checkout_payments = (op) => (op.columns === 'id' ? { data: [{ id: PAY }, { id: OTHER }], error: null } : { data: [row({ id: OTHER })], error: null })
    fake = fakeFapshi({ '/payment-status/*': () => [200, { status: 'CREATED' }], '/expire-pay': () => [200, {}] })
    const cancelled = []
    state.rpc.cancel_checkout_payment = (args) => (cancelled.push(args.p_id), { data: [row({ status: 'cancelled' })], error: null })
    assert.deepEqual(await payments.cancelOtherRequests(BIZ, CONTACT, PAY), { paidNow: false })
    assert.deepEqual(cancelled, [OTHER], 'not the one the visit used')
    fake.restore()
    state.tables.checkout_payments = (op) => (op.columns === 'id' ? { data: [{ id: PAID_ONE }], error: null } : { data: [row({ id: PAID_ONE })], error: null })
    fake = fakeFapshi({ '/payment-status/*': () => [200, { status: 'SUCCESSFUL', amount: 12000, medium: 'mobile money' }] })
    assert.deepEqual(await payments.cancelOtherRequests(BIZ, CONTACT, null), { paidNow: true })
    const asked = state.calls.find((call) => call.table === 'checkout_payments' && call.columns === 'id')
    assert.ok(asked.filters.some(([kind, column, value]) => kind === 'eq' && column === 'status' && value === 'pending'))
    assert.ok(asked.filters.some(([kind, column]) => kind === 'is' && column === 'visit_id'))
  })

  test('before the Fapshi keys change, the pages asked at checkout with the old ones are closed and their requests ended', async () => {
    const ended = []
    state.tables.checkout_payments = () => ({ data: [{ id: PAY, fapshi_trans_id: 'trans-1' }, { id: 'no-page', fapshi_trans_id: null }], error: null })
    state.rpc.cancel_checkout_payment = (args) => (ended.push(args.p_id), { data: [row({ status: 'cancelled' })], error: null })
    fake = fakeFapshi({ '/expire-pay': () => [200, {}] })
    await payments.closeOpenCheckoutPages(BIZ, { mode: 'live', apiUser: 'u', apiKey: 'k', accountRef: REF, webhookToken: 'w', canAsk: true })
    assert.deepEqual(fake.paths(), ['/expire-pay'])
    assert.deepEqual([...ended].sort(), [PAY, 'no-page'].sort())
  })
})

describe('finding it again, sending the link, the sweep (doubles)', () => {
  let payments
  let fake
  before(async () => {
    payments = await import('@/lib/server/checkout-payments')
  })
  beforeEach(() => {
    reset()
    forgetSent()
    state.rpc.get_deposit_account = () => account()
  })
  afterEach(() => fake?.restore())

  test('what the window finds for a customer: a payment that came in first, else the one waiting with its page', async () => {
    state.tables.checkout_payments = () => ({ data: [row({ id: 'waiting' }), row({ id: 'paid-one', status: 'paid' })], error: null })
    assert.equal((await payments.openCheckoutPayment(BIZ, CONTACT)).id, 'paid-one')
    state.tables.checkout_payments = () => ({ data: [row({ id: 'no-page', link: null }), row({ id: 'waiting' })], error: null })
    assert.equal((await payments.openCheckoutPayment(BIZ, CONTACT)).id, 'waiting')
    state.tables.checkout_payments = () => ({ data: [], error: null })
    assert.equal(await payments.openCheckoutPayment(BIZ, CONTACT), null)
    const asked = state.calls.at(-1)
    assert.deepEqual(asked.filters.slice(0, 3), [['eq', 'business_id', BIZ], ['eq', 'contact_id', CONTACT], ['in', 'status', ['pending', 'paid']]])
    assert.ok(asked.filters.some(([kind, column]) => kind === 'is' && column === 'visit_id'), 'not one already on a visit')
  })

  test('the link on WhatsApp, in the customer’s language, while their 24 hours are open; otherwise the team copies it', async () => {
    state.tables.business_settings = () => ({ data: [{ business_name: 'Salon Ama', customer_language: 'fr' }], error: null })
    state.rpc.ensure_conversation = () => ({ data: 'conv-1', error: null })
    const recent = new Date(Date.now() - 3_600_000).toISOString()
    state.tables.contacts = () => ({ data: [{ id: CONTACT, phone_e164: '+237670000001', whatsapp_user_id: null, last_customer_message_at: recent }], error: null })
    const payment = { id: PAY, amount: 12000, link: 'https://checkout.fapshi.com/trans-1', contact_id: CONTACT }
    assert.equal(await payments.sendPaymentLink(BIZ, payment), 'sent')
    assert.equal(state.sent[0].content, 'Salon Ama : pour payer 12 000 FCFA par Mobile Money (MTN ou Orange), ouvrez ce lien : https://checkout.fapshi.com/trans-1')
    assert.equal(state.sent[0].recipient.phone, '+237670000001')
    assert.equal(await payments.sendPaymentLink(BIZ, payment), 'sent', 'sent again on purpose')
    state.tables.contacts = () => ({ data: [{ id: CONTACT, phone_e164: '+237670000001', whatsapp_user_id: null, last_customer_message_at: new Date(Date.now() - 30 * 3_600_000).toISOString() }], error: null })
    assert.equal(await payments.sendPaymentLink(BIZ, payment), 'window_closed')
    state.tables.contacts = () => ({ data: [{ id: CONTACT, phone_e164: null, whatsapp_user_id: null, last_customer_message_at: recent }], error: null })
    assert.equal(await payments.sendPaymentLink(BIZ, payment), 'no_phone')
    assert.equal(await payments.sendPaymentLink(BIZ, { ...payment, contact_id: null }), 'no_phone', 'a walk-in')
    assert.equal(await payments.sendPaymentLink(BIZ, { ...payment, link: null }), 'no_phone')
    assert.equal(state.sent.length, 2)
  })

  describe('the sweep', () => {
    const acc = { mode: 'live', apiUser: 'u', apiKey: 'k', accountRef: REF, webhookToken: 'w', canAsk: true }
    let settled
    let ended
    beforeEach(() => {
      settled = []
      ended = []
      state.rpc.settle_checkout_payment = (args) => (settled.push(args.p_status), { data: [row({ status: args.p_status === 'SUCCESSFUL' ? 'paid' : args.p_status === 'EXPIRED' ? 'expired' : 'pending' })], error: null })
      state.rpc.cancel_checkout_payment = (args) => (ended.push(args.p_id), { data: [row({ status: 'cancelled' })], error: null })
      state.rpc.checkout_payment_failed = (args) => (ended.push(`failed ${args.p_id}`), { data: null, error: null })
      state.tables.checkout_payments = () => ({ data: [row()], error: null })
    })
    const answer = (...statuses) => {
      let i = 0
      return () => [200, { status: statuses[Math.min(i++, statuses.length - 1)], amount: 12000, medium: 'mobile money' }]
    }

    test('a customer who paid by the link on WhatsApp is found before anything is closed', async () => {
      fake = fakeFapshi({ '/payment-status/*': answer('SUCCESSFUL'), '/expire-pay': () => [200, {}] })
      assert.equal(await payments.sweepStale(row(), acc), 'paid')
      assert.deepEqual(fake.paths(), ['/payment-status/trans-1'])
    })

    test('a page still open: Fapshi is asked, the page closed, Fapshi asked again; over when it says the page ended', async () => {
      fake = fakeFapshi({ '/payment-status/*': answer('CREATED', 'EXPIRED'), '/expire-pay': () => [200, {}] })
      assert.equal(await payments.sweepStale(row(), acc), 'closed')
      assert.deepEqual(fake.paths(), ['/payment-status/trans-1', '/expire-pay', '/payment-status/trans-1'])
      fake.restore()
      fake = fakeFapshi({ '/payment-status/*': answer('FAILED', 'FAILED'), '/expire-pay': () => [200, {}] })
      assert.equal(await payments.sweepStale(row(), acc), 'closed', 'a failed try that nobody repeats is over')
      assert.deepEqual(ended, [PAY], 'ended (and looked at once more later)')
    })

    test('someone approving on their phone right now is given time; not for ever', async () => {
      fake = fakeFapshi({ '/payment-status/*': answer('PENDING'), '/expire-pay': () => [200, {}] })
      assert.equal(await payments.sweepStale(row(), acc), 'retry')
      assert.deepEqual(fake.paths(), ['/payment-status/trans-1'], 'not closed under them')
      fake.restore()
      fake = fakeFapshi({ '/payment-status/*': answer('PENDING', 'EXPIRED'), '/expire-pay': () => [200, {}] })
      assert.equal(await payments.sweepStale(row({ created_at: new Date(Date.now() - 100 * 60_000).toISOString() }), acc), 'closed')
      assert.deepEqual(fake.paths(), ['/payment-status/trans-1', '/expire-pay', '/payment-status/trans-1'])
    })

    test('the page was closed and the customer paid in between: recorded; the close did not take, or still paying, or no answer: again later', async () => {
      fake = fakeFapshi({ '/payment-status/*': answer('CREATED', 'SUCCESSFUL'), '/expire-pay': () => [200, {}] })
      assert.equal(await payments.sweepStale(row(), acc), 'paid')
      fake.restore()
      for (const second of ['CREATED', 'PENDING']) {
        fake = fakeFapshi({ '/payment-status/*': answer('CREATED', second), '/expire-pay': () => [200, {}] })
        assert.equal(await payments.sweepStale(row(), acc), 'retry', second)
        fake.restore()
      }
      let asked = 0
      fake = fakeFapshi({ '/payment-status/*': () => (++asked === 1 ? [200, { status: 'CREATED' }] : [503, { message: 'down' }]), '/expire-pay': () => [200, {}] })
      assert.equal(await payments.sweepStale(row(), acc), 'retry', 'no answer the second time')
      fake.restore()
      fake = fakeFapshi({ '/payment-status/*': () => [503, { message: 'down' }] })
      assert.equal(await payments.sweepStale(row(), acc), 'retry', 'no answer the first time')
      fake.restore()
      fake = fakeFapshi({ '/payment-status/*': answer('CREATED'), '/expire-pay': () => [503, { message: 'busy' }] })
      assert.equal(await payments.sweepStale(row(), acc), 'retry', 'not closed')
      assert.deepEqual(ended, [])
    })

    test('a close Fapshi answers with a 4xx other than "expired" (its page is gone) does not hold the sweep up for ever', async () => {
      fake = fakeFapshi({ '/payment-status/*': answer('CREATED', 'EXPIRED'), '/expire-pay': () => [409, { message: 'Not expirable' }] })
      assert.equal(await payments.sweepStale(row(), acc), 'closed')
    })

    test('no page, other keys than those connected, keys refused: the request ends', async () => {
      fake = fakeFapshi({ '/payment-status/*': () => [401, { message: 'no' }] })
      assert.equal(await payments.sweepStale(row({ fapshi_trans_id: null, link: null }), acc), 'closed')
      assert.equal(await payments.sweepStale(row(), { ...acc, accountRef: 'other' }), 'closed')
      assert.equal(await payments.sweepStale(row(), null), 'closed')
      assert.equal(await payments.sweepStale(row(), acc), 'closed', 'refused keys')
      assert.deepEqual(ended, [`failed ${PAY}`, PAY, PAY, PAY])
      assert.deepEqual(fake.paths(), ['/payment-status/trans-1'])
    })

    test('the second look at a request that ended: a late payment is recorded; Fapshi answering ends the looking; no answer is tried again', async () => {
      const done = []
      state.rpc.checkout_second_look_done = (args) => (done.push(args.p_id), { data: null, error: null })
      const ended_ = row({ status: 'cancelled' })
      fake = fakeFapshi({ '/payment-status/*': answer('SUCCESSFUL') })
      assert.equal(await payments.lookAgain(ended_, acc), 'paid')
      assert.deepEqual(done, [], 'paid: nothing more to look at')
      fake.restore()
      fake = fakeFapshi({ '/payment-status/*': answer('EXPIRED') })
      assert.equal(await payments.lookAgain(ended_, acc), 'closed')
      assert.deepEqual(done, [PAY])
      fake.restore()
      fake = fakeFapshi({ '/payment-status/*': () => [503, { message: 'down' }] })
      assert.equal(await payments.lookAgain(ended_, acc), 'retry')
      assert.deepEqual(done, [PAY], 'not marked: looked at again')
      assert.equal(await payments.lookAgain(row({ status: 'expired', fapshi_trans_id: null }), acc), 'closed')
      assert.equal(await payments.lookAgain(ended_, null), 'closed', 'keys gone: nothing can be asked')
      assert.deepEqual(done, [PAY, PAY, PAY])
    })
  })
})

describe('the team’s actions (doubles)', () => {
  let actions
  let fake
  before(async () => {
    process.env.SITE_URL = 'https://hub.example.com'
    actions = await import('@/app/(app)/visits/payment-actions')
  })
  beforeEach(() => {
    reset()
    forgetSent()
    authState.role = 'staff'
    state.rpc.get_deposit_account = () => account()
    state.tables.contacts = () => ({ data: [{ id: CONTACT }], error: null })
    state.tables.business_settings = () => ({ data: [{ business_name: 'Salon Ama', customer_language: 'en' }], error: null })
  })
  afterEach(() => fake?.restore())

  test('any member asks; the customer must be the business’s; the amount is one Fapshi takes', async () => {
    state.rpc.begin_checkout_payment = () => ({ data: [row()], error: null })
    const asked = await actions.startMobileMoneyPayment({ contactId: CONTACT, amount: 12000 })
    assert.equal(asked.ok, true, asked.message)
    assert.equal(asked.data.payment.state, 'waiting')
    assert.equal(asked.data.payment.amount, 12000)
    state.rpc.begin_checkout_payment = () => assert.fail('asked')
    assert.equal((await actions.startMobileMoneyPayment({ contactId: CONTACT, amount: 99 })).ok, false)
    assert.equal((await actions.startMobileMoneyPayment({ contactId: CONTACT, amount: 10_000_001 })).ok, false)
    assert.equal((await actions.startMobileMoneyPayment({ contactId: CONTACT, amount: 1200.5 })).ok, false)
    assert.equal((await actions.startMobileMoneyPayment({ contactId: 'nope', amount: 12000 })).ok, false)
    state.tables.contacts = () => ({ data: [], error: null })
    const stranger = await actions.startMobileMoneyPayment({ contactId: CONTACT, amount: 12000 })
    assert.deepEqual([stranger.ok, stranger.message], [false, 'Customer not found.'])
  })

  test('checking: the payment of this business only; cancelling and sending the link the same', async () => {
    state.tables.checkout_payments = () => ({ data: [row({ business_id: 'another-business' })], error: null })
    assert.equal((await actions.checkMobileMoneyPayment(PAY)).ok, false)
    assert.equal((await actions.cancelMobileMoneyPayment(PAY)).ok, false)
    assert.equal((await actions.sendMobileMoneyLink(PAY)).ok, false)
    assert.equal((await actions.checkMobileMoneyPayment('nope')).ok, false)
    assert.equal((await actions.cancelMobileMoneyPayment('nope')).ok, false)
    assert.equal((await actions.sendMobileMoneyLink('nope')).ok, false)
    assert.equal((await actions.openMobileMoneyPayment('nope')).ok, false)
    state.tables.checkout_payments = () => ({ data: [row({ status: 'paid', method: 'orange_money' })], error: null })
    const now = await actions.checkMobileMoneyPayment(PAY)
    assert.deepEqual([now.ok, now.data.payment.state, now.data.payment.method], [true, 'paid', 'orange_money'])
  })

  test('the link on WhatsApp: said whether it went, or has to be copied; a request that is over is not sent', async () => {
    state.tables.checkout_payments = () => ({ data: [row()], error: null })
    state.tables.contacts = () => ({ data: [{ id: CONTACT, phone_e164: '+237670000001', whatsapp_user_id: null, last_customer_message_at: new Date(Date.now() - 3_600_000).toISOString() }], error: null })
    state.rpc.ensure_conversation = () => ({ data: 'conv-1', error: null })
    const sent = await actions.sendMobileMoneyLink(PAY)
    assert.deepEqual([sent.ok, sent.data.sent, sent.message], [true, true, 'The payment link was sent on WhatsApp.'])
    state.tables.contacts = () => ({ data: [{ id: CONTACT, phone_e164: '+237670000001', whatsapp_user_id: null, last_customer_message_at: null }], error: null })
    const copied = await actions.sendMobileMoneyLink(PAY)
    assert.deepEqual([copied.ok, copied.data.sent], [true, false])
    assert.match(copied.message, /copy the link/)
    state.tables.checkout_payments = () => ({ data: [row({ status: 'cancelled' })], error: null })
    assert.equal((await actions.sendMobileMoneyLink(PAY)).ok, false)
  })

  test('opening the window again: nothing, or the payment found (a waiting one is asked about at once)', async () => {
    state.tables.checkout_payments = () => ({ data: [], error: null })
    const none = await actions.openMobileMoneyPayment(CONTACT)
    assert.deepEqual([none.ok, none.data.payment], [true, null])
    state.tables.checkout_payments = () => ({ data: [row()], error: null })
    state.rpc.claim_checkout_check = () => ({ data: true, error: null })
    state.rpc.settle_checkout_payment = () => ({ data: [row({ status: 'paid', method: 'mtn_momo' })], error: null })
    fake = fakeFapshi({ '/payment-status/*': () => [200, { status: 'SUCCESSFUL', amount: 12000, medium: 'mobile money' }] })
    const found = await actions.openMobileMoneyPayment(CONTACT)
    assert.equal(found.data.payment.state, 'paid')
  })
})

describe('the checkout using a payment (doubles)', () => {
  let visits
  beforeEach(async () => {
    visits ??= await import('@/app/(app)/visits/actions')
    reset()
    refreshed.count = 0
    authState.role = 'staff'
    state.rpc.save_staff_visit = () => ({ data: VISIT, error: null })
  })
  const input = (patch = {}) => ({
    visitId: VISIT,
    contactId: CONTACT,
    status: 'completed',
    items: [{ catalog_item_id: null, item_type: 'service', item_name: 'Braids', quantity: 1, unit_price: 12000 }],
    requestNotes: '',
    staffNotes: '',
    paymentMethod: 'mtn_momo',
    amountPaid: 12000,
    paymentReference: 'trans-1',
    checkoutPaymentId: PAY,
    ...patch,
  })

  test('checked before the visit is saved (with the bill’s own figures), used on the visit once it is: in that order', async () => {
    let checked = null
    let used = null
    state.rpc.check_checkout_payment_use = (args) => ((checked = args), { data: null, error: null })
    state.rpc.attach_checkout_payment = (args) => ((used = args), { data: true, error: null })
    const result = await visits.saveVisit(input())
    assert.equal(result.ok, true, result.message)
    assert.deepEqual(checked, { p_payment_id: PAY, p_visit_id: VISIT, p_contact_id: CONTACT, p_amount_paid: 12000 })
    assert.deepEqual(used, { p_payment_id: PAY, p_visit_id: VISIT })
    assert.deepEqual(state.calls.filter((c) => c.rpc).map((c) => c.rpc), ['check_checkout_payment_use', 'save_staff_visit', 'attach_checkout_payment'])
    assert.equal(result.data.warning, null)
  })

  test('a payment that cannot be used is refused, in words, before anything is saved', async () => {
    state.rpc.save_staff_visit = () => assert.fail('saved')
    state.rpc.attach_checkout_payment = () => assert.fail('used')
    for (const hint of ['amount_differs', 'test_payment', 'already_used', 'payment_not_paid', 'not_theirs']) {
      state.rpc.check_checkout_payment_use = () => ({ data: null, error: { hint, message: 'raw words' } })
      const result = await visits.saveVisit(input())
      assert.equal(result.ok, false)
      assert.equal(result.message, USE_REFUSALS[hint])
    }
    state.rpc.check_checkout_payment_use = () => ({ data: null, error: { hint: 'something_new', message: 'raw words' } })
    assert.match((await visits.saveVisit(input())).message, /cannot be used on this visit/)
  })

  test('a visit not finished uses no payment; one with no payment asks nothing', async () => {
    state.rpc.check_checkout_payment_use = () => assert.fail('checked')
    state.rpc.attach_checkout_payment = () => assert.fail('used')
    assert.equal((await visits.saveVisit(input({ status: 'in_progress' }))).ok, true)
    assert.equal((await visits.saveVisit(input({ checkoutPaymentId: null }))).ok, true)
    assert.equal((await visits.saveVisit(input({ checkoutPaymentId: undefined }))).ok, true)
    assert.equal((await visits.saveVisit(input({ checkoutPaymentId: 'nope' }))).ok, false)
  })

  test('the visit is saved but the payment could not be put on it: said loudly, with where the money is', async () => {
    state.rpc.check_checkout_payment_use = () => ({ data: null, error: null })
    state.rpc.attach_checkout_payment = () => ({ data: null, error: { hint: 'already_used', message: 'raw words' } })
    const result = await visits.saveVisit(input())
    assert.equal(result.ok, true)
    assert.match(result.data.warning, /The visit was saved, but the Mobile Money payment could not be linked to it: This Mobile Money payment already paid another visit\./)
    assert.match(result.data.warning, /in your Fapshi account/)
    assert.doesNotMatch(result.data.warning, /raw words/)
  })

  test('the database refusing to move what a payment fixed (a visit saved again with another amount) is said in the same words', async () => {
    state.rpc.check_checkout_payment_use = () => ({ data: null, error: null })
    state.rpc.save_staff_visit = () => ({ data: null, error: { hint: 'amount_differs', message: 'This visit was paid by Mobile Money through Fapshi' } })
    const result = await visits.saveVisit(input())
    assert.equal(result.ok, false)
    assert.equal(result.message, USE_REFUSALS.amount_differs)
  })
})

describe('what the window shows', () => {
  const view = (patch = {}) => ({
    id: PAY, amount: 12000, state: 'waiting', test: false, link: 'https://checkout.fapshi.com/trans-1', method: null, reference: 'trans-1', used: false, contactId: CONTACT, tryFailed: false, problem: null, ...patch,
  })
  const show = (props) => renderToStaticMarkup(h(MobileMoneyPayment, { contactId: CONTACT, collectNow: 12000, fapshi: { ready: true, test: false }, attached: null, view: null, onView: () => {}, ...props }))

  test('without a Fapshi account: how to connect one, and nothing to press', () => {
    const out = show({ fapshi: { ready: false, test: false } })
    assert.match(out, /connect your Fapshi account \(Appointments → Deposits\)/)
    assert.doesNotMatch(out, /Ask the customer to pay/)
  })

  test('with one, nothing asked yet: the bill to collect is on the button, which waits until the customer’s requests are looked for', () => {
    const out = show({})
    assert.match(out, /Ask the customer to pay 12,000 XAF/)
    assert.match(out, /Fapshi keeps 3% of each payment/)
    assert.match(out, /<button[^>]*disabled[^>]*>/, 'not before what is waiting for them was looked for')
    assert.match(show({ collectNow: 50 }), /Mobile Money payments start at 100 XAF/)
    assert.match(show({ contactId: null }), /Choose the customer first/)
  })

  test('waiting: the code to scan, the link, the way to send it, to cancel; a failed try; a request for another amount', () => {
    const out = show({ view: view() })
    assert.match(out, /Waiting for the customer to pay 12,000 XAF/)
    assert.match(out, /Scan to pay by Mobile Money/)
    assert.match(out, /Copy link/)
    assert.match(out, /Send on WhatsApp/)
    assert.match(out, /Cancel request/)
    assert.match(show({ view: view({ tryFailed: true }) }), /The last try failed/)
    assert.match(show({ view: view({ problem: 'Fapshi says 11999 XAF were paid, not 12000: check it in Fapshi' }) }), /Fapshi says 11999 XAF were paid/)
    assert.match(show({ view: view(), collectNow: 15000 }), /This request is for 12,000 XAF, but 15,000 XAF is to be collected now/)
    assert.match(show({ view: view(), collectNow: 15000 }), /Cancel it and ask for 15,000 XAF/, 'the link for the old amount is closed and the customer asked for the new one')
    assert.match(show({ view: view(), collectNow: 50 }), /Cancel request/, 'a bill too small for Fapshi: only to cancel')
    assert.match(out, /aria-live="polite"/)
    assert.match(out, /width="180"|180px/, 'a code big enough to scan at a counter')
    assert.match(show({ view: view({ test: true }) }), /a test payment cannot finish the visit/)
    assert.match(show({ fapshi: { ready: true, test: true } }), /Test account/)
  })

  test('paid: how, the reference, and what is to be done; a test payment, or one for another amount, is not enough', () => {
    const paid = view({ state: 'paid', method: 'orange_money', link: null })
    const out = show({ view: paid })
    assert.match(out, /Paid 12,000 XAF by Orange Money/)
    assert.match(out, /Fapshi reference trans-1/)
    assert.match(out, /Complete the visit to put this payment on it/)
    assert.match(show({ view: { ...paid, test: true } }), /test payment \(Fapshi’s sandbox\): no real money came in/)
    assert.match(show({ view: paid, collectNow: 10000 }), /Change “Amount paid in all” so that 12,000 XAF is to be collected now/)
    assert.match(show({ view: { ...paid, used: true } }), /already paid another visit/)
  })

  test('an ended request, or none made: the customer can be asked again', () => {
    assert.match(show({ view: view({ state: 'closed', link: null }) }), /The last request ended without a payment/)
    assert.match(show({ view: view({ state: 'failed', link: null }) }), /Fapshi could not make a payment page/)
    assert.match(show({ view: view({ state: 'closed', link: null }) }), /Ask the customer to pay 12,000 XAF/)
  })

  test('a finished visit that a payment paid: how, with the reference, and nothing to press', () => {
    const out = show({ attached: { amount: 12000, method: 'mtn_momo', reference: 'trans-1' } })
    assert.match(out, /Paid 12,000 XAF by MTN Mobile Money through Fapshi/)
    assert.match(out, /Reference trans-1/)
    assert.doesNotMatch(out, /Ask the customer to pay|Cancel request/)
  })
})

describe('what is to be collected, and which payment finishes the bill', () => {
  const view = (patch = {}) => paymentView(row({ status: 'paid', method: 'mtn_momo', ...patch }))

  test('the bill less a deposit paid ahead, never below nothing, none when there is no total', () => {
    assert.equal(toCollect(12000, 4000), 8000)
    assert.equal(toCollect(12000, 0), 12000)
    assert.equal(toCollect(3000, 4000), 0)
    assert.equal(toCollect(null, 4000), null)
  })

  test('only a payment that came in, with real money, not on a visit, for exactly that amount, finishes it', () => {
    assert.equal(usablePayment(view(), 12000)?.id, PAY)
    assert.equal(usablePayment(view(), 11000), null, 'another amount')
    assert.equal(usablePayment(view(), null), null, 'no total yet')
    assert.equal(usablePayment(view({ mode: 'sandbox' }), 12000), null, 'a test')
    assert.equal(usablePayment(view({ visit_id: VISIT }), 12000), null, 'already on a visit')
    assert.equal(usablePayment(paymentView(row()), 12000), null, 'still waiting')
    assert.equal(usablePayment(paymentView(row({ status: 'cancelled' })), 12000), null)
    assert.equal(usablePayment(null, 12000), null)
    // A completed visit with a deposit of 4,000 paid ahead and a 12,000 bill: the customer pays 8,000.
    assert.equal(usablePayment(view({ amount: 8000 }), toCollect(12000, 4000))?.amount, 8000)
    assert.equal(usablePayment(view({ amount: 12000 }), toCollect(12000, 4000)), null, 'asked for the whole bill by mistake: it does not finish a bill with a deposit paid')
  })
})

describe('finding a customer’s payment again, and a notice from Fapshi (doubles)', () => {
  let payments
  let fake
  before(async () => {
    payments = await import('@/lib/server/checkout-payments')
  })
  beforeEach(() => {
    reset()
    state.rpc.get_deposit_account = () => account()
  })
  afterEach(() => fake?.restore())

  test('money that came in (live) comes first, even a month old; a waiting request only while its page lasts; never a test payment', async () => {
    const old = new Date(Date.now() - 20 * 24 * 3_600_000).toISOString()
    const day2 = new Date(Date.now() - 30 * 3_600_000).toISOString()
    state.tables.checkout_payments = () => ({ data: [row({ id: 'waiting' }), row({ id: 'old-paid', status: 'paid', created_at: old })], error: null })
    assert.equal((await payments.openCheckoutPayment(BIZ, CONTACT)).id, 'old-paid')
    state.tables.checkout_payments = () => ({ data: [row({ id: 'test', status: 'paid', mode: 'sandbox' }), row({ id: 'waiting' })], error: null })
    assert.equal((await payments.openCheckoutPayment(BIZ, CONTACT)).id, 'waiting', 'a test payment is not found as money')
    state.tables.checkout_payments = () => ({ data: [row({ id: 'dead', created_at: day2 })], error: null })
    assert.equal(await payments.openCheckoutPayment(BIZ, CONTACT), null, 'its page is over')
    const asked = state.calls.at(-1)
    assert.ok(asked.filters.some(([kind, column]) => kind === 'is' && column === 'sorted_at'), 'not what was sorted out')
    assert.ok(asked.filters.some(([kind, column]) => kind === 'gt' && column === 'created_at'))
  })

  test('a notice that says paid makes the question be asked at once; any other notice keeps the pace', async () => {
    const { POST } = await import('@/app/api/webhooks/fapshi/deposits/[token]/route')
    const asked = []
    state.tables.deposit_accounts = () => ({ data: [{ business_id: BIZ }], error: null })
    state.tables.appointment_deposits = () => ({ data: [], error: null })
    state.tables.checkout_payments = () => ({ data: [row()], error: null })
    state.rpc.claim_checkout_check = (args) => (asked.push(args.p_min_seconds), { data: true, error: null })
    state.rpc.settle_checkout_payment = () => ({ data: [row({ status: 'paid' })], error: null })
    fake = fakeFapshi({ '/payment-status/*': () => [200, { status: 'SUCCESSFUL', amount: 12000, medium: 'mobile money' }] })
    const notice = (body, token = 'a'.repeat(64)) => POST(new Request('https://x.example/api/webhooks/fapshi/deposits/t', { method: 'POST', body: JSON.stringify(body) }), { params: Promise.resolve({ token }) })
    const paid = await notice({ transId: 'trans-1', status: 'SUCCESSFUL' })
    assert.deepEqual(await paid.json(), { received: true, status: 'paid' })
    await notice({ transId: 'trans-1', status: 'PENDING' })
    await notice({ externalId: `co-${PAY}`, status: 'FAILED' })
    assert.deepEqual(asked, [1, 5, 5])
    assert.equal((await notice({ transId: 'trans-1' }, 'nope')).status, 404, 'a token that is not one')
    state.tables.checkout_payments = () => ({ data: [], error: null })
    assert.deepEqual(await (await notice({ transId: 'unknown' })).json(), { received: true, known: false })
  })
})

describe('the sweep route (doubles)', () => {
  let route
  let fake
  before(async () => {
    route = await import('@/app/api/jobs/checkout-payments/route')
  })
  beforeEach(() => {
    reset()
    process.env.WORKER_SECRET = 'worker-secret'
    state.rpc.get_deposit_account = () => account()
    state.tables.checkout_payments = () => ({ data: [row()], error: null })
  })
  afterEach(() => fake?.restore())
  const call = (secret) => route.POST(new Request('https://x.example/api/jobs/checkout-payments', { method: 'POST', headers: secret === undefined ? {} : { 'x-worker-secret': secret } }))

  test('only with the worker secret', async () => {
    state.rpc.claim_checkout_stale = () => assert.fail('claimed')
    assert.equal((await call(undefined)).status, 401)
    assert.equal((await call('wrong')).status, 401)
    delete process.env.WORKER_SECRET
    assert.equal((await call('worker-secret')).status, 503)
  })

  test('each claimed request: one nobody finished is swept, one that ended is looked at once more', async () => {
    const pending = row({ id: 'p1' })
    const ended = row({ id: 'p2', status: 'cancelled' })
    state.rpc.claim_checkout_stale = () => ({ data: [pending, ended], error: null })
    const done = []
    state.rpc.checkout_second_look_done = (args) => (done.push(args.p_id), { data: null, error: null })
    state.rpc.settle_checkout_payment = (args) => ({ data: [row({ status: args.p_status === 'SUCCESSFUL' ? 'paid' : args.p_status === 'EXPIRED' ? 'expired' : 'pending' })], error: null })
    state.rpc.cancel_checkout_payment = () => ({ data: [row({ status: 'cancelled' })], error: null })
    fake = fakeFapshi({ '/payment-status/*': () => [200, { status: 'EXPIRED' }], '/expire-pay': () => [200, {}] })
    const response = await call('worker-secret')
    assert.equal(response.status, 200)
    assert.deepEqual(await response.json(), { claimed: 2, paid: 0, closed: 2, retry: 0, failed: 0, left: 0 })
    assert.deepEqual(done, ['p2'])
  })

  test('one that fails does not stop the others; the database failing to claim is an error', async () => {
    state.rpc.claim_checkout_stale = () => ({ data: [row({ id: 'p1' }), row({ id: 'p2' })], error: null })
    let first = true
    state.rpc.get_deposit_account = () => {
      if (first) {
        first = false
        return { data: null, error: { message: 'down' } }
      }
      return account()
    }
    fake = fakeFapshi({ '/payment-status/*': () => [200, { status: 'EXPIRED' }] })
    state.rpc.settle_checkout_payment = () => ({ data: [row({ status: 'expired' })], error: null })
    const response = await call('worker-secret')
    const body = await response.json()
    assert.equal(body.claimed, 2)
    assert.ok(body.failed >= 1, JSON.stringify(body))
    state.rpc.claim_checkout_stale = () => ({ data: null, error: { message: 'down' } })
    assert.equal((await call('worker-secret')).status, 500)
  })
})

describe('finishing a visit closes the customer’s other requests (doubles)', () => {
  let visits
  let fake
  const OTHER = 'c0000000-0000-4000-8000-0000000000aa'
  beforeEach(async () => {
    visits ??= await import('@/app/(app)/visits/actions')
    reset()
    refreshed.count = 0
    authState.role = 'staff'
    state.rpc.save_staff_visit = () => ({ data: VISIT, error: null })
    state.rpc.get_deposit_account = () => account()
    state.tables.checkout_payments = (op) => (op.columns === 'id' ? { data: [{ id: OTHER }], error: null } : { data: [row({ id: OTHER })], error: null })
    state.rpc.cancel_checkout_payment = () => ({ data: [row({ id: OTHER, status: 'cancelled' })], error: null })
    state.rpc.settle_checkout_payment = (args) => ({ data: [row({ id: OTHER, status: args.p_status === 'SUCCESSFUL' ? 'paid' : 'pending' })], error: null })
  })
  afterEach(() => fake?.restore())
  const input = (patch = {}) => ({
    visitId: VISIT,
    contactId: CONTACT,
    status: 'completed',
    items: [{ catalog_item_id: null, item_type: 'service', item_name: 'Braids', quantity: 1, unit_price: 12000 }],
    requestNotes: '',
    staffNotes: '',
    paymentMethod: 'cash',
    amountPaid: 12000,
    ...patch,
  })

  test('paid in cash: the link asked of the customer is closed, so it cannot be paid a second time', async () => {
    const cancelled = []
    state.rpc.cancel_checkout_payment = (args) => (cancelled.push(args.p_id), { data: [row({ id: OTHER, status: 'cancelled' })], error: null })
    fake = fakeFapshi({ '/payment-status/*': () => [200, { status: 'CREATED' }], '/expire-pay': () => [200, {}] })
    const result = await visits.saveVisit(input())
    assert.equal(result.ok, true, result.message)
    assert.deepEqual(cancelled, [OTHER])
    assert.equal(result.data.warning, null)
  })

  test('a customer who paid as it closed: said, with where the money is', async () => {
    fake = fakeFapshi({ '/payment-status/*': () => [200, { status: 'SUCCESSFUL', amount: 12000, medium: 'mobile money' }] })
    const result = await visits.saveVisit(input())
    assert.equal(result.ok, true)
    assert.match(result.data.warning, /paid by Mobile Money while this visit was being finished/)
    assert.match(result.data.warning, /End of day/)
  })

  test('a visit not finished closes nothing; Fapshi failing does not stop the visit', async () => {
    state.rpc.cancel_checkout_payment = () => assert.fail('cancelled')
    fake = fakeFapshi({})
    assert.equal((await visits.saveVisit(input({ status: 'in_progress' }))).ok, true)
    state.rpc.cancel_checkout_payment = () => ({ data: null, error: { message: 'down' } })
    state.tables.checkout_payments = () => ({ data: null, error: { message: 'down' } })
    assert.equal((await visits.saveVisit(input())).ok, true)
  })
})

describe('money that came in and is on no visit', () => {
  const unlinked = (patch = {}) => ({ payment_id: PAY, amount: 7000, method: 'mtn_momo', reference: 'trans-9', paid_at: '2026-12-15T10:30:00+00:00', customer: 'Ada', visit_status: null, note: null, ...patch })

  test('read as the database gives it; a row that is not one is left out', () => {
    const rows = parseUnlinked([unlinked(), unlinked({ visit_status: 'cancelled', payment_id: 'p2' }), unlinked({ note: 'Fapshi says 5400 XAF were paid, not 5500: check it in Fapshi', payment_id: 'p3' }), { amount: 5 }, null, unlinked({ paid_at: 'never' })])
    assert.equal(rows.length, 3)
    assert.deepEqual([rows[0].customer, rows[0].amount, rows[0].visitStatus, rows[0].note], ['Ada', 7000, null, null])
    assert.equal(rows[1].visitStatus, 'cancelled')
    assert.match(rows[2].note, /Fapshi says 5400/)
    assert.deepEqual(parseUnlinked(null), [])
  })

  test('the notice: what to do, each payment with its customer, when and Fapshi’s reference; nothing when there is none', () => {
    const html = (payments) => renderToStaticMarkup(h(UnlinkedPayments, { payments: parseUnlinked(payments), timeZone: 'Africa/Douala' }))
    assert.equal(html([]), '')
    const out = html([unlinked(), unlinked({ payment_id: 'p2', visit_status: 'cancelled', customer: 'Bo' }), unlinked({ payment_id: 'p3', note: 'Fapshi says 5400 XAF were paid, not 5500: check it in Fapshi' })])
    assert.match(out, /3 Mobile Money payments through Fapshi need sorting out/)
    assert.match(out, /The money is in your Fapshi account/)
    assert.match(out, /Ada · MTN Mobile Money/)
    assert.match(out, /Bo · MTN Mobile Money[\s\S]*?its visit was cancelled/)
    assert.match(out, /Fapshi says 5400 XAF were paid, not 5500/)
    assert.match(out, /trans-9/)
    assert.match(out, /15 Dec,? 11:30/, 'in the business’s time')
    assert.match(out, /Sorted out…/)
    assert.match(html([unlinked()]), /1 Mobile Money payment through Fapshi needs sorting out/)
  })
})

describe('marking money as sorted out', () => {
  let sort
  beforeEach(async () => {
    sort ??= (await import('@/app/(app)/end-of-day/payment-actions')).sortOutPayment
    reset()
    refreshed.count = 0
    authState.role = 'manager'
  })

  test('the owner or a manager, once, with a note; staff cannot; nothing odd is sent to the database', async () => {
    let asked = null
    state.rpc.sort_out_checkout_payment = (args) => ((asked = args), { data: true, error: null })
    for (const role of ['owner', 'manager']) {
      authState.role = role
      assert.equal((await sort(PAY, '  given back from Fapshi  ')).ok, true)
    }
    assert.deepEqual(asked, { p_payment_id: PAY, p_note: 'given back from Fapshi' })
    assert.equal(refreshed.count, 2)
    assert.equal((await sort(PAY, '   ')).ok, true)
    assert.equal(asked.p_note, null)
    await sort(PAY, 'x'.repeat(500))
    assert.equal(asked.p_note.length, 300)
    authState.role = 'staff'
    state.rpc.sort_out_checkout_payment = () => assert.fail('asked')
    assert.equal((await sort(PAY, '')).ok, false)
    authState.role = 'manager'
    assert.equal((await sort('nope', '')).ok, false)
  })

  test('already sorted, or not money that came in: said; a database failure is not shown raw', async () => {
    state.rpc.sort_out_checkout_payment = () => ({ data: false, error: null })
    const again = await sort(PAY, '')
    assert.deepEqual([again.ok, again.message], [false, 'This payment was already sorted out, or is not money that came in.'])
    state.rpc.sort_out_checkout_payment = () => ({ data: null, error: { code: 'XX000', message: 'connection to server lost: secret' } })
    const failed = await sort(PAY, '')
    assert.equal(failed.ok, false)
    assert.doesNotMatch(failed.message, /secret|connection/)
    state.rpc.sort_out_checkout_payment = () => ({ data: null, error: { code: '42501', message: 'No business' } })
    assert.match((await sort(PAY, '')).message, /owner or a manager/)
  })
})
