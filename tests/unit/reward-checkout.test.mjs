// Rewards at checkout: what a reward takes off (the same sum as the database's), the words when one is refused, and the
// checkout action choosing the right function, with doubles (npm run test:unit).
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { before, beforeEach, describe, test } from 'node:test'

import { REWARD_REFUSALS, rewardDiscount, rewardToTick } from '@/lib/rewards/checkout'
import { rewardText } from '@/lib/rewards/sentence'

import { reset, state } from '../mocks/state.mjs'

process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://proj.supabase.co'
const CONTACT = 'c7c00000-0000-4000-8000-000000000001'
const VISIT = '7e000000-0000-4000-8000-000000000001'
const GRANT = 'e1000000-0000-4000-8000-000000000001'
const OFFER = 'e2000000-0000-4000-8000-000000000002'
const BRAIDS = 'a1000000-0000-4000-8000-000000000001'
const NAILS = 'a1000000-0000-4000-8000-000000000002'

const reward = (kind, over = {}) => ({
  terms: { kind, percent: kind === 'percent' ? 20 : null, amount: kind === 'amount' ? 3000 : null, item: kind === 'free_item' ? 'Nails' : null, text: kind === 'other' ? 'A coffee' : null },
  itemId: kind === 'free_item' ? NAILS : null,
  ...over,
})
const line = (id, price) => ({ catalog_item_id: id, unit_price: price })

describe('what a reward takes off a bill', () => {
  test('a percent comes off what is to pay: the subtotal less what packages pay', () => {
    assert.equal(rewardDiscount(reward('percent'), [line(BRAIDS, 10000)], 10000, 0), 2000)
    assert.equal(rewardDiscount(reward('percent'), [line(BRAIDS, 10000)], 10000, 4000), 1200)
    assert.equal(rewardDiscount(reward('percent'), [line(BRAIDS, 1005)], 1005, 0), 201, 'rounded to a whole franc')
    assert.equal(rewardDiscount(reward('percent'), [line(BRAIDS, 10000)], 10000, 12000), 0, 'packages paid it all')
    assert.equal(rewardDiscount(reward('percent'), [], null, 0), 0, 'a visit with no prices has nothing to take off')
  })

  test('an amount, never more than the bill', () => {
    assert.equal(rewardDiscount(reward('amount'), [line(BRAIDS, 10000)], 10000, 0), 3000)
    assert.equal(rewardDiscount(reward('amount'), [line(BRAIDS, 2000)], 2000, 0), 2000)
    assert.equal(rewardDiscount(reward('amount', { terms: { kind: 'amount', percent: null, amount: 15000, item: null, text: null } }), [line(BRAIDS, 10000)], 10000, 0), 10000)
  })

  test('a free item: its price on the visit (one of it), and nothing if it is not on the visit', () => {
    assert.equal(rewardDiscount(reward('free_item'), [line(BRAIDS, 10000), line(NAILS, 5000)], 15000, 0), 5000)
    assert.equal(rewardDiscount(reward('free_item'), [line(NAILS, 5000), line(NAILS, 5000)], 10000, 0), 5000, 'one of two')
    assert.equal(rewardDiscount(reward('free_item'), [line(BRAIDS, 10000)], 10000, 0), 0, 'add it to the visit to take it off')
    assert.equal(rewardDiscount(reward('free_item'), [line(NAILS, 5000)], 5000, 5000), 0, 'already paid by a package')
  })

  test('a free item paid by a package is not the free one: the package already gave it', () => {
    const lines = [{ ...line(NAILS, 5000), customer_package_id: 'pkg-1' }, line(BRAIDS, 10000)]
    assert.equal(rewardDiscount(reward('free_item'), lines, 15000, 5000), 0)
    assert.equal(rewardDiscount(reward('free_item'), [...lines, line(NAILS, 5000)], 20000, 5000), 5000, 'a second one, to pay, is')
  })

  test('something else is handed over: nothing off the bill', () => {
    assert.equal(rewardDiscount(reward('other'), [line(BRAIDS, 10000)], 10000, 0), 0)
  })

  test('a reward not filled in yet reads as dots, never "null%"', () => {
    assert.equal(rewardText({ kind: 'percent', percent: null, amount: null, item: null, text: null }, 'en'), '…% off your next visit')
    assert.equal(rewardText({ kind: 'amount', percent: null, amount: null, item: null, text: null }, 'en'), '… off your next visit')
  })
})

describe('the reward ticked when the checkout opens', () => {
  const rewards = [{ id: 'free-nails', ...reward('free_item') }, { id: 'percent', ...reward('percent') }]
  const items = (...lines) => lines.map(([id, price, quantity = 1]) => ({ catalog_item_id: id, unit_price: price, quantity }))
  test('the first that takes something off this visit: not one that would be used up for nothing', () => {
    assert.equal(rewardToTick(rewards, items([BRAIDS, 10000]))?.id, 'percent', 'the free nails is not on the visit')
    assert.equal(rewardToTick(rewards, items([BRAIDS, 10000], [NAILS, 5000]))?.id, 'free-nails')
    assert.equal(rewardToTick(rewards, items([BRAIDS, null]))?.id, undefined, 'nothing priced: nothing ticked')
    assert.equal(rewardToTick(rewards, []), null)
    assert.equal(rewardToTick([{ id: 'other', ...reward('other') }], items([BRAIDS, 10000])), null, 'something handed over is ticked by hand')
  })
})

describe('what the database can refuse, in words', () => {
  test('every reason the checkout function raises has its words (so a refusal is never a raw message)', () => {
    const sql = readFileSync(new URL('../../supabase/migrations/20261214120000_reward_checkout.sql', import.meta.url), 'utf8')
    const hints = new Set([...sql.matchAll(/hint = '([a-z_]+)'/g)].map((match) => match[1]))
    assert.ok(hints.size >= 5, [...hints].join())
    for (const hint of hints) assert.ok(REWARD_REFUSALS[hint], hint)
    for (const hint of Object.keys(REWARD_REFUSALS)) assert.ok(hints.has(hint), `${hint} is never raised`)
  })
})

describe('the checkout action', () => {
  let visits
  let authState
  before(async () => {
    visits = await import('@/app/(app)/visits/actions')
    ;({ authState } = await import('./review-mocks/review-auth.mjs'))
  })
  beforeEach(() => {
    reset()
    authState.role = 'staff'
  })

  const input = (patch = {}) => ({
    visitId: VISIT,
    contactId: CONTACT,
    status: 'completed',
    items: [{ catalog_item_id: BRAIDS, item_type: 'service', item_name: 'Braids', quantity: 1, unit_price: 10000 }],
    requestNotes: '',
    staffNotes: '',
    discountAmount: 2000,
    ...patch,
  })
  const rpcs = () => state.calls.filter((call) => call.rpc).map((call) => call.rpc)

  test('with a reward: its own function, with the reward, and no offer; the words say so', async () => {
    let asked = null
    state.rpc.save_visit_with_reward = (args) => ((asked = args), { data: VISIT, error: null })
    state.rpc.save_staff_visit = () => ({ data: null, error: { message: 'the plain one must not be called' } })
    const result = await visits.saveVisit(input({ rewardId: GRANT }))
    assert.equal(result.ok, true, result.message)
    assert.equal(result.message, 'Visit completed with the reward.')
    assert.equal(asked.p_reward_grant_id, GRANT)
    assert.equal(asked.p_discount_amount, 2000)
    assert.ok(!('p_redeem_offer_id' in asked), 'the wrapper takes no offer')
    assert.deepEqual(rpcs(), ['save_visit_with_reward'])
  })

  test('without one: the plain function, as before', async () => {
    let asked = null
    state.rpc.save_staff_visit = (args) => ((asked = args), { data: VISIT, error: null })
    const result = await visits.saveVisit(input({ visitId: null }))
    assert.equal(result.ok, true, result.message)
    assert.equal(asked.p_redeem_offer_id, null)
    assert.deepEqual(rpcs(), ['save_staff_visit'])
  })

  test('a reward and an offer are refused before anything is saved', async () => {
    const result = await visits.saveVisit(input({ rewardId: GRANT, redeemOfferId: OFFER }))
    assert.equal(result.ok, false)
    assert.equal(result.message, REWARD_REFUSALS.one_benefit)
    assert.deepEqual(rpcs(), [])
  })

  test('a visit that is not completed never uses the reward (it is chosen at checkout)', async () => {
    state.rpc.save_staff_visit = () => ({ data: VISIT, error: null })
    const result = await visits.saveVisit(input({ status: 'in_progress', rewardId: GRANT }))
    assert.equal(result.ok, true, result.message)
    assert.deepEqual(rpcs(), ['save_staff_visit'])
  })

  test('a visit that used a reward keeps it when it is edited, even if the form forgot it', async () => {
    state.tables.reward_grants = () => ({ data: [{ id: GRANT }], error: null })
    let asked = null
    state.rpc.save_visit_with_reward = (args) => ((asked = args), { data: VISIT, error: null })
    const result = await visits.saveVisit(input())
    assert.equal(result.ok, true, result.message)
    assert.equal(asked.p_reward_grant_id, GRANT)
    const lookup = state.calls.find((call) => call.table === 'reward_grants')
    assert.deepEqual(lookup.filters, [['eq', 'used_visit_id', VISIT], ['eq', 'status', 'used']])
  })

  describe('and who sold it', () => {
    const RESELLER = 'c7c00000-0000-4000-8000-0000000000e1'
    let sold
    beforeEach(() => {
      sold = []
      state.rpc.save_staff_visit = () => ({ data: VISIT, error: null })
      state.tables.contacts = () => ({ data: [{ is_reseller: true }], error: null })
      state.rpc.set_visit_sold_by = (args) => (sold.push(args), { data: true, error: null })
    })

    test('a completed visit recorded under a reseller: saved first, then the sale is recorded under their name by its own function', async () => {
      const result = await visits.saveVisit(input({ discountAmount: 0, soldBy: RESELLER }))
      assert.equal(result.ok, true, result.message)
      assert.equal(result.message, 'Visit completed & checked out.')
      assert.deepEqual(sold, [{ p_visit_id: VISIT, p_reseller_id: RESELLER }])
      const order = state.calls.filter((call) => call.rpc).map((call) => call.rpc)
      assert.deepEqual(order, ['save_staff_visit', 'set_visit_sold_by'])
    })

    test('null takes it away; left out, nothing is asked (the visit is edited as before)', async () => {
      await visits.saveVisit(input({ discountAmount: 0, soldBy: null }))
      assert.deepEqual(sold, [{ p_visit_id: VISIT, p_reseller_id: null }])
      sold.length = 0
      await visits.saveVisit(input({ discountAmount: 0 }))
      assert.deepEqual(sold, [])
    })

    test('a reseller cannot sell to themselves, and only a reseller can sell: refused before anything is saved', async () => {
      state.rpc.save_staff_visit = () => assert.fail('saved')
      let result = await visits.saveVisit(input({ contactId: RESELLER, soldBy: RESELLER }))
      assert.deepEqual([result.ok, result.fieldErrors], [false, { soldBy: 'Not the buyer' }])
      assert.match(result.message, /cannot sell to themselves/)
      state.tables.contacts = () => ({ data: [{ is_reseller: false }], error: null })
      result = await visits.saveVisit(input({ soldBy: RESELLER }))
      assert.deepEqual([result.ok, result.fieldErrors], [false, { soldBy: 'Not a reseller' }])
      state.tables.contacts = () => ({ data: [], error: null })
      assert.equal((await visits.saveVisit(input({ soldBy: RESELLER }))).ok, false, 'a customer that is not there')
      assert.deepEqual(sold, [])
    })

    test('a visit that is not completed records no sale', async () => {
      await visits.saveVisit(input({ status: 'in_progress', soldBy: RESELLER }))
      assert.deepEqual(sold, [])
    })

    test('the visit is saved even when the sale cannot be recorded: the window still closes (saving again could make a second visit), and the screen is told to say so loudly, in words', async () => {
      state.rpc.set_visit_sold_by = () => ({ data: null, error: { code: '23514', hint: 'not_reseller', message: 'raw' } })
      const result = await visits.saveVisit(input({ discountAmount: 0, soldBy: RESELLER }))
      assert.equal(result.ok, true)
      assert.equal(result.message, 'Visit completed & checked out.')
      assert.match(result.data.warning, /^The visit was saved, but who sold it could not be recorded: Only a reseller can have sales under their name.*Open the visit from the list to try again\.$/)
      state.rpc.set_visit_sold_by = () => ({ data: null, error: { message: 'down' } })
      assert.match((await visits.saveVisit(input({ discountAmount: 0, soldBy: RESELLER }))).data.warning, /recorded: down Open the visit/)
      state.rpc.set_visit_sold_by = () => ({ data: true, error: null })
      assert.equal((await visits.saveVisit(input({ discountAmount: 0, soldBy: RESELLER }))).data.warning, null, 'nothing to warn of')
    })

    test('the reasons the database gives for a refused sale are the ones that have words', () => {
      const sql = readFileSync(new URL('../../supabase/migrations/20261214150000_reseller_sales.sql', import.meta.url), 'utf8')
      const hints = [...sql.matchAll(/hint = '([a-z_]+)'/g)].map((m) => m[1]).sort()
      assert.deepEqual(hints, ['not_reseller', 'self_sale'])
      const action = readFileSync(new URL('../../app/(app)/visits/actions.ts', import.meta.url), 'utf8')
      for (const hint of hints) assert.match(action, new RegExp(`${hint}:`), hint)
    })
  })

  test('each refusal comes back in its words', async () => {
    for (const hint of Object.keys(REWARD_REFUSALS)) {
      state.rpc.save_visit_with_reward = () => ({ data: null, error: { code: '23514', hint, message: 'raw' } })
      const result = await visits.saveVisit(input({ rewardId: GRANT }))
      assert.equal(result.ok, false)
      assert.equal(result.message, REWARD_REFUSALS[hint], hint)
    }
  })
})
