// A month that is over is the owner's to change: its expenses, what its sales had cost, and what was let off in it. What the screens offer
// to whom, and what somebody is told (npm run test:unit). The rule itself is the database's: tests/sql/42_past_months.sql.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { beforeEach, describe, test } from 'node:test'

import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

import { OwedLine } from '@/app/(app)/contacts/_components/contact-owes'
import { CostList } from '@/app/(app)/profit/_components/cost-list'
import { ExpenseList } from '@/app/(app)/profit/_components/expense-list'
import { ProfitSummary } from '@/app/(app)/profit/_components/profit-summary'
import { loadExpenses, loadProductCosts } from '@/lib/data/profit'
import { createSupabaseServerClient } from '@/lib/supabase/server'

import { authState } from './review-mocks/review-auth.mjs'
import { reset, state } from '../mocks/state.mjs'

const TODAY = '2026-12-16'
const NOW = Date.parse('2026-12-16T12:00:00Z')
const ME = '3a000000-0000-4000-8000-00000000000a'
const BOSS = '3a000000-0000-4000-8000-00000000000c'
const ID = 'e7e00000-0000-4000-8000-000000000001'
const refused = { code: '42501', hint: 'owner_changes_past_months', message: 'raw words' }

describe('which expenses the list offers to take off', () => {
  beforeEach(() => reset())

  const row = (id, day, by = ME, created = '2026-12-10T09:00:00Z') => ({ id, day, amount: 2500, category: 'rent', paid_from: 'cash', note: null, recorded_by: by, created_at: created })
  const locked = async (rows, viewer = {}) => {
    state.tables.expenses = () => ({ data: rows, error: null })
    const list = await loadExpenses(await createSupabaseServerClient(), '2026-11', { id: ME, owner: false, today: TODAY, now: NOW, ...viewer })
    return Object.fromEntries(list.map((e) => [e.id, e.locked]))
  }

  test('a manager: not those of a month that is over, up to its last day; this month’s, from its first', async () => {
    assert.deepEqual(await locked([row('a', '2026-11-30'), row('b', '2025-12-31'), row('c', '2026-12-01'), row('d', TODAY)]), { a: true, b: true, c: false, d: false })
  })

  test('the owner: all of them', async () => {
    assert.deepEqual(await locked([row('a', '2026-11-30'), row('c', '2026-12-01')], { owner: true }), { a: false, c: false })
  })

  test('a late bill a manager wrote down within the last hour is theirs to take off; somebody else’s, or an older one, is not', async () => {
    assert.deepEqual(
      await locked([row('mine', '2026-11-30', ME, '2026-12-16T11:01:00Z'), row('older', '2026-11-30', ME, '2026-12-16T10:59:00Z'), row('theirs', '2026-11-30', BOSS, '2026-12-16T11:59:00Z'), row('nobody', '2026-11-30', null, '2026-12-16T11:59:00Z')]),
      { mine: false, older: true, theirs: true, nobody: true },
    )
  })

  test('a lock stands where the bin was', () => {
    const list = (isLocked) => renderToStaticMarkup(h(ExpenseList, { today: TODAY, expenses: [{ id: ID, day: '2026-11-30', amount: 2500, category: 'rent', paidFrom: 'cash', note: '', locked: isLocked }] }))
    assert.match(list(true), /aria-label="This is from a month that is over, so only the owner can remove it\."/)
    assert.doesNotMatch(list(true), /aria-label="Remove rent/)
    assert.match(list(true), /again today/, 'it can still be written down again for today')
    assert.match(list(false), /aria-label="Remove rent/)
    assert.doesNotMatch(list(false), /only the owner/)
  })
})

describe('the cost price page', () => {
  beforeEach(() => reset())

  const load = async ({ costs = [], units = [], timeZone = 'UTC' }) => {
    state.tables.catalog_items = () => ({ data: [{ id: 'p', name: 'Laptop', price_amount: 300000, tracked_by_unit: true, archived_at: null }], error: null })
    state.tables.product_costs = () => ({ data: costs.map(([amount, from_day]) => ({ catalog_item_id: 'p', amount, from_day })), error: null })
    state.tables.product_units = () => ({ data: units.map(([id, status, sold_at]) => ({ id, catalog_item_id: 'p', serial: id, specs: null, status, sold_at })), error: null })
    state.tables.unit_costs = () => ({ data: [], error: null })
    return (await loadProductCosts(await createSupabaseServerClient(), TODAY, timeZone))[0]
  }

  test('a price that begins with this month is known as one', async () => {
    assert.equal((await load({ costs: [[2500, '2026-12-01']] })).startsOn, '2026-12-01')
  })

  test('a price that was taken off is not a product nobody has priced', async () => {
    assert.equal((await load({ costs: [[null, '2026-12-16'], [2500, '2000-01-01']] })).priced, true)
    assert.equal((await load({})).priced, false)
  })

  test('nothing is said about where prices begin when there may be more of them than the API gave', async () => {
    const others = Array.from({ length: 999 }, () => [2500, '2026-12-01'])
    state.tables.catalog_items = () => ({ data: [{ id: 'p', name: 'Laptop', price_amount: 300000, tracked_by_unit: false, archived_at: null }], error: null })
    state.tables.product_costs = () => ({ data: [{ catalog_item_id: 'p', amount: 2500, from_day: '2026-12-01' }, ...others.map(() => ({ catalog_item_id: 'other', amount: 1, from_day: '2026-12-01' }))], error: null })
    state.tables.product_units = () => ({ data: [], error: null })
    state.tables.unit_costs = () => ({ data: [], error: null })
    assert.equal((await loadProductCosts(await createSupabaseServerClient(), TODAY))[0].startsOn, null)
  })

  test('not a price that always held, one with a history, one taken off, or none', async () => {
    assert.equal((await load({ costs: [[2500, '2000-01-01']] })).startsOn, null)
    assert.equal((await load({ costs: [[3000, '2026-12-10'], [2500, '2026-12-01']] })).startsOn, null)
    assert.equal((await load({ costs: [[null, '2026-12-01']] })).startsOn, null)
    assert.equal((await load({})).startsOn, null)
  })

  test('a unit that sold in a month that is over is known as one, by the business’s own days', async () => {
    const units = [['old', 'sold', '2026-11-06T10:00:00Z'], ['turn', 'sold', '2026-11-30T23:30:00Z'], ['new', 'sold', '2026-12-02T10:00:00Z'], ['shelf', 'available', null]]
    const known = async (timeZone) => Object.fromEntries((await load({ units, timeZone })).units.map((u) => [u.id, u.soldBefore]))
    assert.deepEqual(await known('UTC'), { shelf: false, old: true, turn: true, new: false })
    // half past midnight on the first, in Douala
    assert.deepEqual(await known('Africa/Douala'), { shelf: false, old: true, turn: false, new: false })
  })

  const page = (owner, product = {}) =>
    renderToStaticMarkup(h(CostList, { owner, products: [{ id: 'p', name: 'Laptop', price: 300000, cost: 2500, priced: true, startsOn: '2026-12-01', tracked: true, archived: false, units: [{ id: 'u1', label: 'SN-1', status: 'sold', soldBefore: true, cost: 90000 }, { id: 'u2', label: 'SN-2', status: 'available', soldBefore: false, cost: null }], ...product }] }))
  const input = (html, id) => html.match(new RegExp(`<input[^>]*id="unit-cost-${id}"[^>]*>`))[0]

  test('to a manager: a unit sold in a month that is over cannot be typed into, one in stock can', () => {
    const html = page(false)
    assert.match(input(html, 'u1'), /disabled=""/)
    assert.doesNotMatch(input(html, 'u2'), /disabled=""/)
    assert.equal(html.match(/Sold in a month that is over, so only the owner can change this\./g).length, 1)
  })

  test('to the owner: both can', () => {
    const html = page(true)
    assert.doesNotMatch(input(html, 'u1'), /disabled=""/)
    assert.doesNotMatch(input(html, 'u2'), /disabled=""/)
    assert.doesNotMatch(html, /month that is over/)
  })

  test('the owner is offered to give a price that begins with a month to the sales before it; a manager is not', () => {
    assert.match(page(true), /Use it for those sales too/)
    assert.doesNotMatch(page(false), /Use it for those sales too/)
    assert.doesNotMatch(page(true, { startsOn: null }), /Use it for those sales too/)
  })

  test('the two buttons that reach back say how far, to each', () => {
    // (they appear once a price is typed, which a page that is only rendered cannot do)
    const source = readFileSync(new URL('../../app/(app)/profit/_components/cost-list.tsx', import.meta.url), 'utf8')
    assert.match(source, /\{owner \? 'It was always this' : 'This month’s sales too'\}/)
    assert.match(source, /\{owner \? 'It was never right' : 'Off this month’s sales too'\}/)
  })
})

describe('a month with a product nobody priced', () => {
  const figures = { visits: 15000, visitCount: 1, packages: 0, refunds: 0, sales: 15000, unpaid: 0, cost: 0, letGo: 0, expenses: 0, categories: [], profit: 15000 }
  const page = (month, owner) => renderToStaticMarkup(h(ProfitSummary, { owner, data: { month, today: TODAY, now: figures, before: figures, withoutCost: { products: 1, quantity: 1, amount: 15000, items: [{ itemId: ID, name: 'Charger', quantity: 1, amount: 15000 }] } } }))

  test('a manager is not asked to price what sold in a month that is over', () => {
    assert.match(page('2026-11', false), /until the owner says what it cost\. This month is over\./)
    assert.doesNotMatch(page('2026-11', false), /Add cost prices/)
  })

  test('the owner is, and so is a manager for the month that is going', () => {
    for (const html of [page('2026-11', true), page('2026-12', false), page('2026-12', true)]) {
      assert.match(html, /until you say what it costs you\./)
      assert.match(html, /Add cost prices/)
    }
  })
})

describe('a debt that was let off', () => {
  const entry = { id: ID, kind: 'forgiven', amount: 30000, day: '2026-11-06', visitId: null, method: null, reference: '', note: '', dueOn: null, voided: null, what: '', ownersOnly: true }
  const line = (props) => renderToStaticMarkup(h(OwedLine, { entry, manager: true, ...props }))

  test('a lock stands where “Undo” was, when it is the owner’s', () => {
    assert.match(line({ locked: true }), /aria-label="This was let off in a month that is over, so only the owner can undo it\."/)
    assert.doesNotMatch(line({ locked: true }), />Undo</)
    assert.match(line({ locked: false }), />Undo</)
  })

  test('staff see neither', () => {
    assert.doesNotMatch(line({ manager: false, locked: true }), /Undo|only the owner/)
  })

  test('the customer’s page knows who is looking', () => {
    assert.match(readFileSync(new URL('../../app/(app)/contacts/[id]/page.tsx', import.meta.url), 'utf8'), /owner=\{user\.role === 'owner'\}/)
  })
})

describe('the time zone, which says when a month is over', () => {
  const form = () => {
    const data = new FormData()
    for (const [key, value] of Object.entries({ business_name: 'Kemi Tech', timezone: 'Pacific/Kiritimati', default_phone_region: 'CM', opt_out_keywords: 'STOP', customer_language: 'en' })) data.set(key, value)
    return data
  }
  const saved = async (role) => {
    reset()
    authState.role = role
    let patch = null
    state.tables.business_settings = (op) => {
      if (op.action !== 'update') return { data: [{ customer_language: 'en', booking_keywords: ['book'] }], error: null }
      patch = op.values ?? op.payload ?? op.patch ?? op.data
      return { data: [{ business_id: 'b' }], error: null }
    }
    const { saveBusinessProfile } = await import('@/app/(app)/settings/actions')
    const result = await saveBusinessProfile(null, form())
    assert.equal(result.ok, true, result.message)
    return patch
  }

  test('a manager saves the rest of the business profile, and not the zone', async () => {
    const patch = await saved('manager')
    assert.equal(patch.business_name, 'Kemi Tech')
    assert.ok(!('timezone' in patch), JSON.stringify(patch))
  })

  test('the owner saves it', async () => {
    assert.equal((await saved('owner')).timezone, 'Pacific/Kiritimati')
  })

  test('to a manager the box cannot be typed into', () => {
    const source = readFileSync(new URL('../../app/(app)/settings/_components/business-forms.tsx', import.meta.url), 'utf8')
    assert.match(source, /name="timezone"[^>]*readOnly=\{!owner\}/)
    assert.match(readFileSync(new URL('../../app/(app)/settings/page.tsx', import.meta.url), 'utf8'), /owner=\{isOwner\}/)
  })
})

describe('what a manager is told when the database refuses', () => {
  beforeEach(() => {
    reset()
    authState.role = 'manager'
  })

  test('taking an expense off', async () => {
    const actions = await import('@/app/(app)/profit/actions')
    state.rpc.set_expense_removed = () => ({ data: null, error: refused })
    const result = await actions.setExpenseRemoved(ID, true)
    assert.deepEqual([result.ok, result.message], [false, 'This is from a month that is over, so only the owner can change it.'])
  })

  test('changing what a unit had cost', async () => {
    const actions = await import('@/app/(app)/profit/actions')
    state.rpc.set_unit_cost = () => ({ data: null, error: refused })
    const result = await actions.saveUnitCost({ unitId: ID, amount: 1000 })
    assert.deepEqual([result.ok, result.message], [false, 'This is from a month that is over, so only the owner can change it.'])
  })

  test('undoing what was let off', async () => {
    const actions = await import('@/app/(app)/owes/actions')
    state.rpc.undo_owed_entry = () => ({ data: null, error: refused })
    const result = await actions.undoOwedEntry(ID)
    assert.deepEqual([result.ok, result.message], [false, 'This was let off in a month that is over, so only the owner can undo it.'])
  })
})
