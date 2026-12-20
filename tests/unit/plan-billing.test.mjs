// Paying the platform for a plan (lib/server/payments.ts), with a stand-in database and a stand-in Fapshi: the price is the database's,
// one payment page per thing bought, nothing counts as paid until Fapshi's own answer says so, and every way it can go wrong tells the
// owner what to do (npm run test:unit). The database's side (the price, applying a paid plan once, renewals) is
// tests/sql/52_plan_billing.sql.
import assert from 'node:assert/strict'
import { afterEach, beforeEach, describe, test } from 'node:test'

import { checkPayment, forgetPaymentCredentials, startCheckout } from '@/lib/server/payments'

import { client, reset, state } from '../mocks/state.mjs'

const BIZ = '0b000000-0000-4000-8000-0000000000b1'
const PAYMENT = 'a9000000-0000-4000-8000-000000000001'
const payment = (over = {}) => ({
  id: PAYMENT,
  business_id: BIZ,
  method: 'fapshi',
  status: 'pending',
  purpose: 'plan',
  amount: 9900,
  description: 'Standard plan, 1 month',
  provider_ref: 'ref0123456789abcdef',
  provider_tx_id: null,
  checkout_url: null,
  checked_at: null,
  ...over,
})
const PLAN = { purpose: 'plan', planCode: 'standard', period: 'month' }

/** A stand-in Fapshi at FAPSHI_BASE_URL: what it was asked, and its answers by path. */
let asked
let answers
const realFetch = globalThis.fetch
beforeEach(() => {
  reset()
  forgetPaymentCredentials()
  process.env.FAPSHI_BASE_URL = 'https://fapshi.test'
  asked = []
  answers = {}
  globalThis.fetch = async (url, init) => {
    const path = new URL(url).pathname
    asked.push({ path, method: init.method, headers: init.headers, body: init.body ? JSON.parse(init.body) : null })
    const answer = answers[path] ?? Object.entries(answers).find(([prefix]) => path.startsWith(prefix))?.[1]
    if (!answer) throw new Error('not reachable')
    return new Response(JSON.stringify(answer.body), { status: answer.status ?? 200, headers: { 'Content-Type': 'application/json' } })
  }
  state.rpc.get_payment_credentials = () => ({ data: [{ mode: 'sandbox', api_user: 'user-1', api_key: 'key-1', webhook_secret: null }], error: null })
})
afterEach(() => {
  globalThis.fetch = realFetch
  delete process.env.FAPSHI_BASE_URL
})

describe('starting a payment', () => {
  test('the database’s price goes to Fapshi with our reference; the page is kept on the payment; the owner is sent to it', async () => {
    const begun = []
    const attached = []
    state.rpc.begin_payment = (args) => (begun.push(args), { data: payment(), error: null })
    state.rpc.attach_checkout = (args) => (attached.push(args), { data: null, error: null })
    answers['/initiate-pay'] = { body: { link: 'https://checkout.fapshi.test/pay/abc', transId: 'TX123' } }

    const result = await startCheckout(client, BIZ, PLAN, 'https://hub.example')
    assert.deepEqual(result, { ok: true, message: undefined, data: { url: 'https://checkout.fapshi.test/pay/abc' } })
    assert.deepEqual(begun, [{ p_business_id: BIZ, p_purpose: 'plan', p_plan_code: 'standard', p_period: 'month', p_pack_id: undefined, p_charge_id: undefined }])
    assert.equal(asked.length, 1)
    assert.equal(asked[0].method, 'POST')
    assert.equal(asked[0].headers.apiuser, 'user-1')
    assert.equal(asked[0].headers.apikey, 'key-1')
    assert.deepEqual(asked[0].body, {
      amount: 9900,
      externalId: 'ref0123456789abcdef',
      redirectUrl: `https://hub.example/billing/return?payment=${PAYMENT}`,
      message: 'Standard plan, 1 month',
    })
    assert.deepEqual(attached, [{ p_payment_id: PAYMENT, p_tx_id: 'TX123', p_url: 'https://checkout.fapshi.test/pay/abc' }])
  })

  test('a page still open for the same thing is given again: Fapshi is not asked for a second one', async () => {
    state.rpc.begin_payment = () => ({ data: payment({ checkout_url: 'https://checkout.fapshi.test/pay/old', provider_tx_id: 'TX1' }), error: null })
    const result = await startCheckout(client, BIZ, PLAN, 'https://hub.example')
    assert.equal(result.data.url, 'https://checkout.fapshi.test/pay/old')
    assert.equal(asked.length, 0)
  })

  test('payments not set up, not the owner, a plan not for sale: said plainly, Fapshi never asked', async () => {
    state.rpc.begin_payment = () => ({ data: null, error: { code: 'HB503', message: 'Payments are not set up yet' } })
    assert.match((await startCheckout(client, BIZ, PLAN, 'https://hub.example')).message, /not open yet/)
    state.rpc.begin_payment = () => ({ data: null, error: { code: '42501', message: 'raw' } })
    assert.equal((await startCheckout(client, BIZ, PLAN, 'https://hub.example')).message, 'Only an owner of the business can pay.')
    state.rpc.begin_payment = () => ({ data: null, error: { code: '22023', message: 'This plan cannot be bought' } })
    assert.equal((await startCheckout(client, BIZ, PLAN, 'https://hub.example')).message, 'This plan cannot be bought.')
    assert.equal(asked.length, 0)
  })

  test('Fapshi busy: the payment is closed (nothing can be paid on it) and the owner is told to try again; Fapshi refusing: try later', async () => {
    const cancelled = []
    state.rpc.begin_payment = () => ({ data: payment(), error: null })
    state.rpc.cancel_checkout = (args) => (cancelled.push(args), { data: null, error: null })
    const log = console.error
    console.error = () => {}
    try {
      answers['/initiate-pay'] = { status: 503, body: { message: 'busy' } }
      const busy = await startCheckout(client, BIZ, PLAN, 'https://hub.example')
      assert.equal(busy.ok, false)
      assert.equal(busy.message, 'Fapshi did not answer. Try again in a moment.')
      answers['/initiate-pay'] = { status: 400, body: { message: 'amount too low' } }
      assert.equal((await startCheckout(client, BIZ, PLAN, 'https://hub.example')).message, 'Fapshi could not open a payment page. Try again later.')
      answers['/initiate-pay'] = { body: { link: 'http://not-secure.test', transId: 'TX9' } }
      assert.equal((await startCheckout(client, BIZ, PLAN, 'https://hub.example')).ok, false, 'a page that is not https is no page')
    } finally {
      console.error = log
    }
    assert.equal(cancelled.length, 3)
    assert.ok(cancelled.every((c) => c.p_payment_id === PAYMENT && c.p_error))
  })
})

describe('what Fapshi says afterwards', () => {
  test('paid: what Fapshi said, with the amount, is recorded (the database applies the plan once)', async () => {
    const settled = []
    state.tables.payments = () => ({ data: [payment({ provider_tx_id: 'TX123' })], error: null })
    state.rpc.settle_payment = (args) => (settled.push(args), { data: payment({ status: 'paid' }), error: null })
    answers['/payment-status/'] = { body: { transId: 'TX123', status: 'SUCCESSFUL', amount: 9900 } }
    const result = await checkPayment(PAYMENT)
    assert.equal(result.status, 'paid')
    assert.equal(asked[0].path, '/payment-status/TX123')
    assert.deepEqual(settled, [{ p_payment_id: PAYMENT, p_fapshi_status: 'SUCCESSFUL', p_amount: 9900, p_error: undefined }])
  })

  test('Fapshi unreachable: never a failure, recorded as not known yet with the reason (asked again later)', async () => {
    const settled = []
    state.tables.payments = () => ({ data: [payment({ provider_tx_id: 'TX123' })], error: null })
    state.rpc.settle_payment = (args) => (settled.push(args), { data: payment(), error: null })
    await checkPayment(PAYMENT)
    assert.equal(settled[0].p_fapshi_status, 'UNKNOWN')
    assert.match(settled[0].p_error, /could not be reached/)
  })

  test('not asked: a payment that is over, one without a page, one asked a moment ago, one that does not exist', async () => {
    state.rpc.settle_payment = () => assert.fail('settled')
    for (const row of [
      payment({ status: 'paid', provider_tx_id: 'TX1' }),
      payment({ provider_tx_id: null }),
      payment({ provider_tx_id: 'TX1', checked_at: new Date(Date.now() - 2000).toISOString() }),
    ]) {
      state.tables.payments = () => ({ data: [row], error: null })
      assert.equal((await checkPayment(PAYMENT)).id, PAYMENT)
    }
    state.tables.payments = () => ({ data: [], error: null })
    assert.equal(await checkPayment(PAYMENT), null)
    assert.equal(asked.length, 0)
  })
})
