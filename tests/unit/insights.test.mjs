// Customer intelligence: the screens' helpers (labels, group references, rules and
// their words), the contacts list in a smart group, and the smart-group actions
// with the doubles (npm run test:unit).
import assert from 'node:assert/strict'
import { before, beforeEach, describe, test } from 'node:test'

import { audienceLabel, repeatLabel, routineTrigger } from '@/lib/campaigns/format'
import { routineFields } from '@/lib/campaigns/mapping'
import {
  BUILTIN_GROUPS,
  describeRules,
  GROUP_KEYS,
  groupRefValue,
  parseGroupRef,
  readRules,
  rhythmText,
  smartGroupRulesSchema,
  targetGroupName,
} from '@/lib/customers/insights'

import { reset, state } from '../mocks/state.mjs'
import { authState } from './review-mocks/review-auth.mjs'

const CAT = '11111111-1111-4111-8111-111111111111'
const ITEM = '22222222-2222-4222-8222-222222222222'

describe('group references and labels', () => {
  test('a built-in key or a custom id, nothing else', () => {
    assert.deepEqual(parseGroupRef('vip'), { group: 'vip', groupId: null })
    assert.deepEqual(parseGroupRef(` ${CAT.toUpperCase()} `), { group: null, groupId: CAT })
    for (const bad of ['', null, undefined, 'VIP', 'custom', 'drop table', '1111']) assert.equal(parseGroupRef(bad), null, String(bad))
    assert.equal(groupRefValue({ group: 'due', groupId: null }), 'due')
    assert.equal(groupRefValue({ group: null, groupId: CAT }), CAT)
    assert.deepEqual(GROUP_KEYS, ['vip', 'regular', 'new', 'due', 'at_risk', 'lost', 'never', 'community'], 'as the database knows them (private.is_group_key)')
    assert.ok(GROUP_KEYS.every((key) => BUILTIN_GROUPS[key].name && BUILTIN_GROUPS[key].description))
  })
  test('names of the group a campaign or automation uses', () => {
    const names = new Map([[CAT, 'Laptop buyers']])
    assert.equal(targetGroupName({ target_group: 'at_risk', target_group_id: null }, names), 'About to leave')
    assert.equal(targetGroupName({ target_group: null, target_group_id: CAT }, names), 'Laptop buyers')
    assert.equal(targetGroupName({ target_group: null, target_group_id: ITEM }, names), 'A deleted group')
    assert.equal(targetGroupName({ target_group: null, target_group_id: null }, names), null)
    assert.equal(audienceLabel([], 'VIP'), 'VIP')
    assert.equal(audienceLabel(['Walk-In'], 'VIP'), 'VIP · tagged Walk-In')
    assert.equal(audienceLabel([], null), 'Everyone with marketing consent')
  })
  test('rhythm in words', () => {
    assert.equal(rhythmText(10), 'every 10 days')
    assert.equal(rhythmText(42), 'every 6 weeks')
    assert.equal(rhythmText(90), 'every 3 months')
    assert.equal(rhythmText(365), 'about once a year')
  })
  test('the smart-group automation, in words and template values', () => {
    const text = routineTrigger({ type: 'smart_group', send_time: '10:00:00', offset_hours: null, repeat_after_days: 90 }, 'Africa/Douala', 'About to leave')
    assert.equal(text, 'Every day at 10:00 (Africa/Douala), to customers in “About to leave” with marketing consent, each at most once every 90 days')
    assert.equal(repeatLabel(null), 'once only')
    const fields = routineFields('smart_group').map((f) => f.field)
    assert.ok(fields.includes('last_visit_date') && fields.includes('weeks_since_last_visit') && fields.includes('first_name'))
    assert.ok(!routineFields('birthday').some((f) => f.field === 'last_visit_date'))
  })
})

describe('custom rules', () => {
  const ok = (rules) => smartGroupRulesSchema.safeParse(rules).success
  test('what the database accepts, the form accepts (and the other way round)', () => {
    assert.ok(ok({ bought_category_ids: [CAT], bought_min_days: 330, bought_max_days: 365 }))
    assert.ok(ok({ visited_min_days: 30 }))
    assert.ok(ok({ value_tiers: ['vip'], risk_levels: ['due', 'at_risk'], tags: ['Walk-In'], sources: ['whatsapp'], min_visits: 2, min_spend_12m: 50000 }))
    assert.ok(!ok({}), 'at least one rule')
    assert.ok(!ok({ color: 'red' }), 'no unknown rule')
    assert.ok(!ok({ bought_category_ids: ['not-a-uuid'] }))
    assert.ok(!ok({ visited_min_days: 40, visited_max_days: 10 }))
    assert.ok(!ok({ bought_min_days: 300 }), 'a window needs what was bought')
    assert.ok(!ok({ risk_levels: ['due', 'due'] }), 'each choice once')
    assert.ok(!ok({ min_visits: 2.5 }))
    assert.ok(!ok({ value_tiers: ['gold'] }))
    assert.ok(!ok({ min_visits: 0 }))
    assert.ok(!ok({ tags: [''] }))
    assert.deepEqual(readRules({ visited_min_days: 30, junk: 1 }), {}, 'unreadable stored rules: none')
  })
  test('in words', () => {
    const lines = describeRules(
      { bought_category_ids: [CAT], bought_item_ids: [ITEM], bought_min_days: 330, bought_max_days: 365, visited_max_days: 30, min_spend_12m: 50000, value_tiers: ['vip', 'high'], risk_levels: ['at_risk'], tags: ['A', 'B', 'C'], sources: ['walk_in'] },
      { categories: new Map([[CAT, 'Laptops']]), items: new Map(), money: (n) => `${n.toLocaleString('en-GB')} XAF` },
    )
    assert.deepEqual(lines, [
      'Last visit in the last 30 days',
      'Bought Laptops or a removed item 330–365 days ago',
      'Spent 50,000 XAF or more in the last 12 months',
      'Value: VIP or High value',
      'Now: About to leave',
      'Tagged A, B or C',
      'Came from walk in',
    ])
    assert.deepEqual(describeRules({ visited_min_days: 60 }), ['Last visit 60 or more days ago'])
    assert.deepEqual(describeRules({ min_spend_12m: 50000 }), ['Spent a set amount or more in the last 12 months'], 'amounts are the owner\'s')
  })
})

describe('the contacts list in a smart group (doubles)', () => {
  let contacts
  before(async () => {
    contacts = await import('@/lib/data/contacts')
  })
  test('the filter is read from the URL and kept in links', () => {
    const filters = contacts.readContactFilters({ group: 'at_risk', q: 'ada', page: '2' })
    assert.deepEqual(filters.group, { group: 'at_risk', groupId: null })
    assert.equal(contacts.contactFilterParams(filters, 3).toString(), 'q=ada&group=at_risk&page=3')
    assert.equal(contacts.readContactFilters({ group: 'nonsense' }).group, null)
  })
})

describe('smart group actions (doubles)', () => {
  let actions
  before(async () => {
    actions = await import('@/app/(app)/contacts/groups/actions')
  })
  beforeEach(() => {
    reset()
    authState.role = 'staff'
  })

  test('a spending rule is the owner\'s: staff can neither set nor change one, but keep it when renaming', async () => {
    state.tables.smart_groups = (op) => {
      if (op.action === 'select') return { data: [{ rules: { tags: ['VIP'], min_spend_12m: 50000 } }], error: null }
      return { data: [{ id: CAT }], error: null }
    }
    const set = await actions.saveSmartGroup({ name: 'Big spenders', rules: { min_spend_12m: 50000 } })
    assert.equal(set.ok, false)
    assert.match(set.message, /Only the business owner/)
    const changed = await actions.saveSmartGroup({ id: CAT, name: 'Big spenders', rules: { tags: ['VIP'], min_spend_12m: 90000 } })
    assert.equal(changed.ok, false)
    assert.ok(!state.calls.some((c) => c.table === 'smart_groups' && (c.action === 'insert' || c.action === 'update')))
    const renamed = await actions.saveSmartGroup({ id: CAT, name: 'VIP spenders', rules: { tags: ['VIP'], min_spend_12m: 50000 } })
    assert.equal(renamed.ok, true, renamed.message)
    authState.role = 'owner'
    const owner = await actions.saveSmartGroup({ name: 'Big spenders', rules: { min_spend_12m: 50000 } })
    assert.equal(owner.ok, true, owner.message)
  })

  test('saved with the rules checked first; a taken name is said plainly', async () => {
    state.tables.smart_groups = (op) => ({ data: op.action === 'insert' ? [{ id: CAT }] : [], error: null })
    const created = await actions.saveSmartGroup({ name: '  Laptop buyers ', rules: { bought_category_ids: [CAT], bought_min_days: 330, bought_max_days: 365 } })
    assert.equal(created.ok, true, created.message)
    const insert = state.calls.find((c) => c.table === 'smart_groups' && c.action === 'insert')
    assert.deepEqual(insert.values, { name: 'Laptop buyers', rules: { bought_category_ids: [CAT], bought_min_days: 330, bought_max_days: 365 } })

    const refused = await actions.saveSmartGroup({ name: 'X', rules: { bought_min_days: 3 } })
    assert.equal(refused.ok, false)
    assert.ok(!state.calls.some((c) => c.table === 'smart_groups' && c.action === 'insert' && c.values.name === 'X'))

    state.tables.smart_groups = () => ({ data: null, error: { code: '23505', message: 'duplicate key' } })
    const taken = await actions.saveSmartGroup({ name: 'Laptop buyers', rules: { min_visits: 2 } })
    assert.equal(taken.ok, false)
    assert.equal(taken.fieldErrors.name, 'Choose another name')
  })

  test('deleting is refused while a scheduled campaign or an automation that is on uses it', async () => {
    state.tables.campaigns = () => ({ data: [{ name: 'December' }], error: null })
    state.tables.automation_routines = () => ({ data: [], error: null })
    state.tables.smart_groups = () => ({ data: [{ id: CAT }], error: null })
    const used = await actions.deleteSmartGroup(CAT)
    assert.equal(used.ok, false)
    assert.match(used.message, /campaign “December”/)
    assert.ok(!state.calls.some((c) => c.table === 'smart_groups' && c.action === 'update'))

    state.tables.campaigns = () => ({ data: [], error: null })
    const done = await actions.deleteSmartGroup(CAT)
    assert.equal(done.ok, true, done.message)
    const archive = state.calls.find((c) => c.table === 'smart_groups' && c.action === 'update')
    assert.ok(archive.values.archived_at, 'archived, not deleted')
    assert.deepEqual(archive.filters.find((f) => f[0] === 'is'), ['is', 'archived_at', null])
  })
})
