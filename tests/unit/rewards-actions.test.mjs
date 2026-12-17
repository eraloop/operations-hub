// The owner's reward-rule actions and the team's reward actions (app/(app)/rewards/actions.ts) with doubles for the
// session and the database (npm run test:unit).
import assert from 'node:assert/strict'
import { before, beforeEach, describe, test } from 'node:test'

import { authState } from './review-mocks/review-auth.mjs'
import { refreshed } from './review-mocks/review-next-cache.mjs'
import { reset, state } from '../mocks/state.mjs'

const RULE = 'a1b00000-0000-4000-8000-000000000001'
const CAT = 'ca700000-0000-4000-8000-000000000001'
const ITEM = 'a7e00000-0000-4000-8000-000000000001'
const GRANT = 'b1a00000-0000-4000-8000-000000000001'
const CONTACT = 'c7c00000-0000-4000-8000-000000000001'

const good = (over = {}) => ({
  audience: 'customers',
  kind: 'visits',
  categoryId: CAT,
  itemId: null,
  needed: 3,
  windowKind: 'from_first',
  windowMonths: 3,
  calendarPeriod: null,
  rewardKind: 'free_item',
  rewardPercent: null,
  rewardAmount: null,
  rewardItemId: ITEM,
  rewardText: null,
  validDays: 60,
  ...over,
})

describe('the reward rule actions', () => {
  let actions
  before(async () => {
    actions = await import('@/app/(app)/rewards/actions')
  })
  beforeEach(() => {
    reset()
    authState.role = 'owner'
    refreshed.count = 0
  })
  const written = () => state.calls.filter((call) => call.table === 'reward_rules')

  test('a rule of friends: no category or item, a minimum spend only here; written as asked', async () => {
    state.tables.reward_rules = () => ({ data: [{ id: RULE }], error: null })
    const result = await actions.saveRewardRule(good({ kind: 'friends', categoryId: null, itemId: null, minSpend: 20000, rewardKind: 'percent', rewardPercent: 10, rewardItemId: null }))
    assert.equal(result.ok, true, result.message)
    assert.equal(written()[0].values.kind, 'friends')
    assert.equal(written()[0].values.min_spend, 20000)
    assert.equal(written()[0].values.target_category_id, null)
    const without = await actions.saveRewardRule(good({ kind: 'friends', categoryId: null, itemId: null, rewardKind: 'percent', rewardPercent: 10, rewardItemId: null }))
    assert.equal(without.ok, true)
    assert.equal(written().at(-1).values.min_spend, null, 'nothing asked')
  })

  describe('the owner decides what friends earned', () => {
    test('approved or declined, the database is told, with the owner’s words; the answers in words', async () => {
      const asked = []
      state.rpc.decide_pending_reward = (args) => (asked.push(args), { data: true, error: null })
      assert.deepEqual(await actions.decideReward(GRANT, true), { ok: true, message: 'Approved: the customer can use it, and is told.', data: undefined })
      assert.deepEqual(asked.at(-1), { p_grant_id: GRANT, p_approve: true, p_reason: undefined })
      const declined = await actions.decideReward(GRANT, false, '  The same person  ')
      assert.equal(declined.message, 'Declined. The friends it was earned with are not counted again.')
      assert.equal(asked.at(-1).p_reason, 'The same person')
      assert.equal(asked.at(-1).p_approve, false)
    })

    test('only the owner; a reward decided already, or gone, is said so', async () => {
      state.rpc.decide_pending_reward = () => assert.fail('asked')
      authState.role = 'staff'
      assert.equal((await actions.decideReward(GRANT, true)).ok, false)
      authState.role = 'owner'
      assert.equal((await actions.decideReward('nope', true)).ok, false)
      state.rpc.decide_pending_reward = () => ({ data: null, error: { code: '23514', hint: 'not_pending', message: 'raw' } })
      assert.match((await actions.decideReward(GRANT, true)).message, /decided already/)
      state.rpc.decide_pending_reward = () => ({ data: null, error: { code: 'P0002', message: 'x' } })
      assert.match((await actions.decideReward(GRANT, false)).message, /does not exist any more/)
    })

    test('a reward that went away when it was looked at again: nothing was approved, and it is said so', async () => {
      state.rpc.decide_pending_reward = () => ({ data: false, error: null })
      const result = await actions.decideReward(GRANT, true)
      assert.equal(result.ok, false)
      assert.match(result.message, /does not count any more/)
      assert.match(result.message, /Nothing was approved/)
    })
  })

  test('sales are counted for resellers only: the owner cannot write a rule of sales for customers', async () => {
    state.tables.reward_rules = () => ({ data: [{ id: RULE }], error: null })
    const refused = await actions.saveRewardRule(good({ audience: 'customers', kind: 'sales' }))
    assert.equal(refused.ok, false)
    assert.deepEqual(refused.fieldErrors, { kind: 'Sales are counted for resellers only' })
    assert.deepEqual(written(), [], 'nothing was written')
    const accepted = await actions.saveRewardRule(good({ audience: 'resellers', kind: 'sales' }))
    assert.equal(accepted.ok, true, accepted.message)
    assert.equal(written()[0].values.kind, 'sales')
    assert.equal(written()[0].values.audience, 'resellers')
  })

  test('a new rule: what the owner wrote, in the database’s words, and nothing of the other rewards', async () => {
    state.tables.reward_rules = () => ({ data: [{ id: RULE }], error: null })
    const result = await actions.saveRewardRule(good())
    assert.deepEqual(result, { ok: true, message: 'Rule added. It is off until you switch it on.', data: { id: RULE } })
    const [call] = written()
    assert.equal(call.action, 'insert')
    assert.deepEqual(call.values, {
      audience: 'customers', kind: 'visits', target_category_id: CAT, target_item_id: null, needed: 3, min_spend: null,
      window_kind: 'from_first', window_months: 3, calendar_period: null,
      reward_kind: 'free_item', reward_percent: null, reward_amount: null, reward_item_id: ITEM, reward_text: null, reward_valid_days: 60,
    })
    assert.equal(refreshed.count, 1)
  })

  test('only what the chosen kind needs is kept (a percent rule keeps no item, a calendar rule no months)', async () => {
    state.tables.reward_rules = () => ({ data: [{ id: RULE }], error: null })
    await actions.saveRewardRule(good({ rewardKind: 'percent', rewardPercent: 15, rewardItemId: ITEM, rewardAmount: 500, rewardText: 'x', windowKind: 'calendar', windowMonths: 3, calendarPeriod: 'quarter' }))
    assert.deepEqual(
      [written()[0].values.reward_percent, written()[0].values.reward_item_id, written()[0].values.reward_amount, written()[0].values.reward_text, written()[0].values.window_months, written()[0].values.calendar_period],
      [15, null, null, null, null, 'quarter'],
    )
    state.calls.length = 0
    await actions.saveRewardRule(good({ rewardKind: 'other', rewardText: '  A free coffee  ', rewardItemId: null, windowKind: 'none', windowMonths: 3 }))
    assert.deepEqual([written()[0].values.reward_text, written()[0].values.window_months, written()[0].values.window_kind], ['A free coffee', null, 'none'])
  })

  test('changing a rule updates that one', async () => {
    state.tables.reward_rules = () => ({ data: [{ id: RULE }], error: null })
    const result = await actions.saveRewardRule(good({ id: RULE }))
    assert.equal(result.message, 'Rule saved.')
    assert.deepEqual([written()[0].action, written()[0].filters], ['update', [['eq', 'id', RULE]]])
  })

  test('what does not make sense is said field by field, and nothing is written', async () => {
    const cases = [
      [good({ needed: 0 }), 'needed'],
      [good({ needed: 1001 }), 'needed'],
      [good({ windowKind: 'from_first', windowMonths: null }), 'windowMonths'],
      [good({ windowKind: 'from_first', windowMonths: 37 }), 'windowMonths'],
      [good({ windowKind: 'calendar', calendarPeriod: null }), 'calendarPeriod'],
      [good({ rewardKind: 'percent', rewardPercent: null, rewardItemId: null }), 'rewardPercent'],
      [good({ rewardKind: 'percent', rewardPercent: 101, rewardItemId: null }), 'rewardPercent'],
      [good({ rewardKind: 'amount', rewardAmount: null, rewardItemId: null }), 'rewardAmount'],
      [good({ rewardKind: 'free_item', rewardItemId: null }), 'rewardItemId'],
      [good({ rewardKind: 'other', rewardText: '  ', rewardItemId: null }), 'rewardText'],
      [good({ categoryId: CAT, itemId: ITEM }), 'itemId'],
      [good({ validDays: 0 }), 'validDays'],
      [good({ validDays: 731 }), 'validDays'],
      [good({ audience: 'everyone' }), 'audience'],
      [good({ kind: 'wat' }), 'kind'],
      [good({ kind: 'friends' }), 'itemId'],
      [good({ kind: 'friends', categoryId: null, minSpend: 0 }), 'minSpend'],
      [good({ minSpend: 5000 }), 'minSpend'],
      [good({ categoryId: 'not-an-id' }), 'categoryId'],
    ]
    for (const [input, field] of cases) {
      const result = await actions.saveRewardRule(input)
      assert.equal(result.ok, false, JSON.stringify(input))
      assert.ok(result.fieldErrors?.[field], `${field}: ${JSON.stringify(result)}`)
    }
    assert.equal(written().length, 0)
  })

  test('only the owner writes rules; if the database lets nothing through, that is said too', async () => {
    authState.role = 'staff'
    assert.deepEqual(await actions.saveRewardRule(good()), { ok: false, message: 'Only the business owner or a manager can do this.' })
    authState.role = 'owner'
    state.tables.reward_rules = () => ({ data: [], error: null })
    assert.equal((await actions.saveRewardRule(good())).message, 'Only the business owner or a manager can change reward rules.')
    assert.equal((await actions.setRewardRuleActive(RULE, true)).message, 'Only the business owner or a manager can change reward rules.')
    assert.equal((await actions.deleteRewardRule(RULE)).message, 'Only the business owner or a manager can delete reward rules.')
  })

  test('the database’s refusals are said in plain words', async () => {
    state.tables.reward_rules = () => ({ data: null, error: { code: '23514', message: 'check' } })
    assert.match((await actions.saveRewardRule(good())).message, /not accepted/)
    state.tables.reward_rules = () => ({ data: null, error: { code: '23503', message: 'fk' } })
    assert.match((await actions.saveRewardRule(good())).message, /not in your catalogue/)
  })

  test('switching on and off, and deleting', async () => {
    state.tables.reward_rules = () => ({ data: [{ id: RULE }], error: null })
    assert.match((await actions.setRewardRuleActive(RULE, true)).message, /counts visits from today/)
    assert.deepEqual([written().at(-1).action, written().at(-1).values], ['update', { active: true }])
    assert.match((await actions.setRewardRuleActive(RULE, false)).message, /already earned can still be used/)
    assert.match((await actions.deleteRewardRule(RULE)).message, /already earned stay/)
    assert.equal(written().at(-1).action, 'delete')
    for (const bad of [() => actions.setRewardRuleActive('nope', true), () => actions.setRewardRuleActive(RULE, 'yes'), () => actions.deleteRewardRule('nope')]) {
      assert.equal((await bad()).ok, false)
    }
  })

  test('anyone on the team takes back an unused reward; once only', async () => {
    authState.role = 'staff'
    state.rpc.withdraw_reward_grant = () => ({ data: null, error: null })
    assert.deepEqual(await actions.withdrawReward(GRANT, 'Given by mistake'), { ok: true, message: 'Reward taken back.', data: undefined })
    assert.deepEqual(state.calls.at(-1), { rpc: 'withdraw_reward_grant', args: { p_grant_id: GRANT, p_reason: 'Given by mistake' } })
    state.rpc.withdraw_reward_grant = () => ({ data: null, error: { code: '23514', hint: 'not_available', message: 'x' } })
    assert.match((await actions.withdrawReward(GRANT, '')).message, /already used or taken back/)
    state.rpc.withdraw_reward_grant = () => ({ data: null, error: { code: 'P0002', message: 'x' } })
    assert.match((await actions.withdrawReward(GRANT, '')).message, /does not exist/)
    assert.equal((await actions.withdrawReward('nope', '')).ok, false)
    state.rpc.withdraw_reward_grant = () => ({ data: null, error: null })
    await actions.withdrawReward(GRANT, 'x'.repeat(500))
    assert.equal(state.calls.at(-1).args.p_reason.length, 200, 'a reason is kept short')
  })

  test('a contact is marked as a reseller, or not', async () => {
    authState.role = 'staff'
    state.tables.contacts = () => ({ data: [{ id: CONTACT }], error: null })
    assert.equal((await actions.setContactReseller(CONTACT, true)).message, 'Marked as a reseller.')
    assert.deepEqual(state.calls.filter((c) => c.table === 'contacts').at(-1).values, { is_reseller: true })
    assert.equal((await actions.setContactReseller(CONTACT, false)).message, 'Marked as a customer.')
    assert.equal((await actions.setContactReseller('nope', true)).ok, false)
    state.tables.contacts = () => ({ data: [], error: null })
    assert.equal((await actions.setContactReseller(CONTACT, true)).ok, false, 'not this business’s customer')
  })
})
