// Expenses and profit: reading what the database says, the words and months of the screens, the owner's actions, the month's page,
// what End of day takes off the drawer, and how it shows under Activity (npm run test:unit).
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { before, beforeEach, describe, test } from 'node:test'

import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

import { DayView } from '@/app/(app)/end-of-day/_components/day-view'
import { ProfitSummary } from '@/app/(app)/profit/_components/profit-summary'
import { describeLine, parseFeed } from '@/lib/audit/format'
import { loadProductCosts } from '@/lib/data/profit'
import { parseDayTakings } from '@/lib/dayclose/format'
import {
  alreadySavedText,
  counts,
  defaultDay,
  EXPENSE_CATEGORIES,
  firstMonth,
  hasFigures,
  monthLabel,
  monthParam,
  parseDrawer,
  parseExpenses,
  parseProfitMonth,
  profitRefusal,
  resultText,
  shiftMonth,
} from '@/lib/profit/format'

import { authState } from './review-mocks/review-auth.mjs'
import { refreshed } from './review-mocks/review-next-cache.mjs'
import { reset, state } from '../mocks/state.mjs'
import { createSupabaseServerClient } from '@/lib/supabase/server'

const ID = 'e7e00000-0000-4000-8000-000000000001'
const ITEM = '17e00000-0000-4000-8000-000000000001'
const REQUEST = '5e000000-0000-4000-8000-000000000001'
const TODAY = '2026-12-16'
const html = (element) => renderToStaticMarkup(element).replace(/<!-- -->/g, '')
const text = (element) => html(element).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ')
const ok = (data = null) => () => ({ data, error: null })
const refuse = (hint, code = 'P0001') => () => ({ data: null, error: { hint, code, message: 'raw words' } })

const figures = (over = {}) => ({ visits: 0, visit_count: 0, packages: 0, refunds: 0, sales: 0, unpaid: 0, cost: 0, let_go: 0, expenses: 0, categories: [], profit: 0, ...over })
const month = (over = {}) => ({
  month: '2026-12-01',
  today: TODAY,
  time_zone: 'Africa/Douala',
  now: figures(),
  before: figures(),
  without_cost: { products: 0, quantity: 0, amount: 0, items: [] },
  ...over,
})
const busy = figures({
  visits: 1165000,
  visit_count: 23,
  packages: 100000,
  refunds: 25000,
  sales: 1240000,
  unpaid: 120000,
  cost: 410000,
  let_go: 5000,
  expenses: 360000,
  categories: [{ category: 'stock', amount: 900000 }, { category: 'rent', amount: 200000 }, { category: 'wages', amount: 160000 }, { category: 'owner', amount: 50000 }],
  profit: 465000,
})

describe('what the database says, read safely', () => {
  test('a month', () => {
    const data = parseProfitMonth(month({ now: busy, without_cost: { products: 2, quantity: 7, amount: 30000, items: [{ item_id: ITEM, name: 'Phone case', quantity: 3, amount: 6000 }, { item_id: null, name: 'Loose sweets', quantity: 4, amount: 2000 }, { item_id: ITEM }, null] } }))
    assert.equal(data.month, '2026-12')
    assert.deepEqual([data.now.sales, data.now.cost, data.now.expenses, data.now.letGo, data.now.profit, data.now.visitCount], [1240000, 410000, 360000, 5000, 465000, 23])
    assert.deepEqual(data.withoutCost.items, [{ itemId: ITEM, name: 'Phone case', quantity: 3, amount: 6000 }, { itemId: null, name: 'Loose sweets', quantity: 4, amount: 2000 }])
  })

  test('what is not a month is not read as a month of noughts', () => {
    for (const nonsense of [null, 'x', [], {}, month({ month: 'December' }), month({ today: null }), month({ now: null }), month({ before: {} }), month({ now: { sales: 5 } })]) assert.equal(parseProfitMonth(nonsense), null, JSON.stringify(nonsense))
  })

  test('a kind of expense this app does not know is left out of the breakdown', () => {
    const data = parseProfitMonth(month({ now: figures({ categories: [{ category: 'bribes', amount: 9 }, { category: 'rent', amount: 5 }] }) }))
    assert.deepEqual(data.now.categories, [{ category: 'rent', amount: 5 }])
  })

  test('expenses: rows of the table; one that is not an expense is left out', () => {
    const row = (over = {}) => ({ id: ID, day: TODAY, amount: 2500, category: 'transport', paid_from: 'drawer', note: null, ...over })
    assert.deepEqual(parseExpenses([row(), row({ note: 'taxi', paid_from: 'mtn_momo' }), row({ category: 'bribes' }), row({ paid_from: 'shells' }), row({ day: 'today' }), row({ id: null }), null]), [
      { id: ID, day: TODAY, amount: 2500, category: 'transport', paidFrom: 'drawer', note: '' },
      { id: ID, day: TODAY, amount: 2500, category: 'transport', paidFrom: 'mtn_momo', note: 'taxi' },
    ])
    assert.deepEqual(parseExpenses(null), [])
  })

  test('what was paid from the drawer: counted or not', () => {
    assert.deepEqual(parseDrawer({ total: 2500, counted: null, lines: [{ id: ID, category: 'transport', note: null, amount: 2500 }, { id: ID, category: '?' }] }), { total: 2500, counted: null, lines: [{ id: ID, category: 'transport', note: '', amount: 2500 }] })
    assert.equal(parseDrawer({ total: 0, counted: 0, lines: [] }).counted, 0, 'counted with nothing paid is not the same as not counted')
    for (const nonsense of [null, {}, [], { lines: [] }]) assert.equal(parseDrawer(nonsense), null)
  })
})

describe('the months and the words', () => {
  test('before and after, over a new year', () => {
    assert.equal(shiftMonth('2026-12', 1), '2027-01')
    assert.equal(shiftMonth('2027-01', -1), '2026-12')
    assert.equal(firstMonth('2026-12'), '2025-01')
    assert.equal(monthLabel('2026-12'), 'December 2026')
  })

  test('the month in the address, or this one when it is none that can be looked at', () => {
    assert.equal(monthParam('2026-11', '2026-12'), '2026-11')
    assert.equal(monthParam('2025-01', '2026-12'), '2025-01', 'as far back as two years')
    for (const odd of [undefined, '', '2027-01', '2024-12', '2026-13', '2026-00', 'november', '2026-11-05']) assert.equal(monthParam(odd, '2026-12'), '2026-12', String(odd))
  })

  test('an expense added from a month’s page: today in this month, the last day of an earlier one', () => {
    assert.equal(defaultDay('2026-12', TODAY), TODAY)
    assert.equal(defaultDay('2026-11', TODAY), '2026-11-30')
    assert.equal(defaultDay('2026-02', TODAY), '2026-02-28')
    assert.equal(defaultDay('2024-02', TODAY), '2024-02-29')
  })

  test('how a month came out', () => {
    const money = (n) => `${n} XAF`
    assert.equal(resultText(465000, money), 'You made 465000 XAF')
    assert.equal(resultText(-20000, money), 'You lost 20000 XAF')
    assert.equal(resultText(0, money), 'You broke even')
  })

  test('stock and the owner’s own money do not count, everything else does (the same two the database leaves out)', () => {
    assert.deepEqual(EXPENSE_CATEGORIES.filter((c) => !counts(c)), ['stock', 'owner'])
    const sql = readFileSync(new URL('../../supabase/migrations/20261216170000_expenses_and_profit.sql', import.meta.url), 'utf8')
    assert.ok(sql.includes("category not in ('stock', 'owner')"))
    for (const category of EXPENSE_CATEGORIES) assert.ok(sql.includes(`'${category}'`), category)
  })

  test('a month with nothing in it has no result to announce', () => {
    assert.equal(hasFigures(parseProfitMonth(month()).now), false)
    assert.equal(hasFigures(parseProfitMonth(month({ now: figures({ categories: [{ category: 'owner', amount: 5000 }] }) })).now), true)
    assert.equal(hasFigures(parseProfitMonth(month({ now: figures({ visit_count: 1 }) })).now), true)
  })

  test('an expense that an earlier press had saved: what is kept is named', () => {
    assert.match(alreadySavedText(JSON.stringify({ amount: 2500, category: 'transport', removed: false })), /^This had already been saved before your connection dropped, as 2.500 XAF \(Transport\)\. Your change was not saved/)
    assert.match(alreadySavedText(JSON.stringify({ amount: 2500, category: 'transport', removed: true })), /has been removed since\. Nothing was saved now: write it down again\.$/)
    assert.match(alreadySavedText(JSON.stringify({ amount: 2500, category: 'owner', removed: false })), /as 2.500 XAF \(I took it for myself\)\./)
    for (const odd of [null, undefined, '', 'not json', '42', JSON.stringify({ amount: 2500, category: 'bribes' })]) {
      assert.match(alreadySavedText(odd), /^This had already been saved before your connection dropped\. Your change was not saved/, String(odd))
    }
  })

  test('refusals in words, never the database’s own', () => {
    for (const hint of ['manager_only', 'bad_amount', 'bad_category', 'bad_paid_from', 'bad_day', 'gone']) assert.notEqual(profitRefusal({ hint }, 'fallback'), 'fallback', hint)
    assert.equal(profitRefusal({ code: '42501' }, 'fallback'), 'Only the business owner or a manager can do this.')
    assert.equal(profitRefusal({ code: 'XX000', hint: null }, 'fallback'), 'fallback')
  })
})

describe('the month’s page', () => {
  const view = (over) => text(h(ProfitSummary, { data: parseProfitMonth(month(over)) }))

  test('a good month: the result first, then what it is made of', () => {
    const page = view({ now: busy, before: figures({ visit_count: 9, sales: 390000, profit: 390000 }) })
    assert.match(page, /December so far You made 465.000 XAF/)
    assert.match(page, /The whole of November: you made 390.000 XAF\./)
    assert.match(page, /What you sold 1.240.000 XAF/)
    assert.match(page, /23 finished visits 1.165.000 XAF · prepaid packages 100.000 XAF · less 25.000 XAF given back/)
    assert.match(page, /120.000 XAF of it has not been paid yet\. See who owes you/)
    assert.match(page, /What the products you sold cost you −410.000 XAF/)
    assert.match(page, /Your expenses −360.000 XAF Rent 200.000 XAF · Staff pay 160.000 XAF/)
    assert.match(page, /What you let customers off −5.000 XAF/)
    assert.match(page, /What’s left 465.000 XAF/)
  })

  test('stock and the owner’s own money are shown apart, with why', () => {
    const page = view({ now: busy })
    assert.match(page, /Also went out, and not taken off your profit Stock to sell 900.000 XAF This comes off your profit as each thing sells/)
    assert.match(page, /Money you took for yourself 50.000 XAF Money you take for yourself is not a cost of the business/)
  })

  test('a month that lost money says so', () => {
    const page = view({ now: figures({ visit_count: 2, visits: 30000, sales: 30000, expenses: 50000, categories: [{ category: 'rent', amount: 50000 }], profit: -20000 }) })
    assert.match(page, /You lost 20.000 XAF/)
    assert.match(page, /Short by 20.000 XAF/)
    assert.doesNotMatch(page, /What’s left/)
    assert.doesNotMatch(page, /cost you|let customers off|not been paid yet|Also went out|no cost price/, 'no line for what did not happen')
  })

  test('a month with nothing in it does not say you broke even', () => {
    const page = view({})
    assert.match(page, /Nothing recorded in December yet/)
    assert.doesNotMatch(page, /broke even|You made|You lost/)
    assert.match(view({ month: '2026-10-01', before: figures({ visit_count: 1, sales: 5000, profit: 5000 }) }), /Nothing was recorded in October .*September: you made 5.000 XAF\./)
  })

  test('a month that is over is not "so far", and is compared with the one before it by name', () => {
    const page = view({ month: '2026-11-01', now: busy, before: figures({ visit_count: 3, profit: -1000 }) })
    assert.match(page, /November You made/)
    assert.doesNotMatch(page, /so far|whole of/)
    assert.match(page, /October: you lost 1.000 XAF\./)
  })

  test('products sold with no cost price are named, with the way to put that right', () => {
    const items = [{ item_id: ITEM, name: 'Phone case', quantity: 3, amount: 6000 }, { item_id: null, name: 'Loose sweets', quantity: 4, amount: 2000 }]
    const page = view({ now: busy, without_cost: { products: 11, quantity: 30, amount: 267500, items } })
    assert.match(page, /11 products you sold have no cost price/)
    assert.match(page, /They sold for 267.500 XAF, and all of that is counted as profit until you say what they cost you\./)
    assert.match(page, /Phone case · 3 sold/)
    assert.match(page, /Loose sweets · 4 sold · not in your catalog/)
    assert.match(page, /and 9 more/)
    assert.match(html(h(ProfitSummary, { data: parseProfitMonth(month({ now: busy, without_cost: { products: 2, quantity: 7, amount: 8000, items } })) })), /href="\/profit\/costs"/)
    assert.doesNotMatch(view({ now: busy, without_cost: { products: 1, quantity: 4, amount: 2000, items: [items[1]] } }), /Add cost prices/, 'nothing to add a price to')
  })
})

describe('End of day', () => {
  const day = (current = null) => parseDayTakings({
    day: TODAY,
    time_zone: 'UTC',
    methods: [{ method: 'cash', visits: 3, visits_amount: 40000, takings: 40000 }],
    payments: [],
    payments_total: 0,
    online_deposits: { count: 0, amount: 0 },
    suggested_opening: 10000,
    suggested_opening_day: '2026-12-15',
    current,
    versions: [],
  })
  const count = (paidOut) => ({ id: ID, version: 1, opening_cash: 10000, cash_paid_out: paidOut, cash_left: 40000, note: null, counted_by: 'u1', counted_at: '2026-12-16T19:00:00Z', lines: [{ method: 'cash', takings: 40000, expected: 50000 - paidOut, counted: 50000 - paidOut }] })
  const drawer = { total: 8500, counted: null, lines: [{ id: ID, category: 'transport', note: 'taxi', amount: 2500 }, { id: ITEM, category: 'supplies', note: '', amount: 6000 }] }
  const view = (data, paid) => html(h(DayView, { data, drawer: paid, today: TODAY, team: {} }))

  test('what was paid from the drawer is listed, and comes off what should be there', () => {
    const page = view(day(), drawer)
    assert.match(page, /Paid from the drawer/)
    assert.match(page, /Transport<span class="text-muted-foreground"> · taxi<\/span>/)
    assert.match(page, /Add something you paid/)
    assert.match(page, /Should be in the drawer<\/span><span[^>]*>41.500 XAF/, '10,000 + 40,000 − 8,500')
  })

  test('with nothing written down the drawer is what it always was', () => {
    const page = view(day(), { total: 0, counted: null, lines: [] })
    assert.match(page, /Nothing written down\./)
    assert.match(page, /Should be in the drawer<\/span><span[^>]*>50.000 XAF/)
  })

  test('a day counted with expenses: "anything else" is only what was typed besides them', () => {
    const page = view(day(count(10000)), { ...drawer, counted: 8500 })
    assert.match(page, /id="dc-paid-out"[^>]*value="1500"/)
    assert.match(page, /Should be in the drawer<\/span><span[^>]*>40.000 XAF/)
    assert.doesNotMatch(page, /changed after the day was counted/)
  })

  test('an expense taken off after the count: the day says so', () => {
    const page = view(day(count(10000)), { total: 6000, counted: 8500, lines: [drawer.lines[1]] })
    assert.match(page, /What was paid from the drawer changed after the day was counted/)
    assert.match(page, /It was 8.500 XAF when the day was counted and is 6.000 XAF now/)
    assert.match(page, /id="dc-paid-out"[^>]*value="1500"/)
  })

  test('more written down since "anything else" was typed: the day asks whether it is the same money', () => {
    // counted with a 5,000 taxi typed as anything else (or before there was a list), and the taxi written down afterwards
    const taxi = { total: 5000, counted: 0, lines: [{ id: ID, category: 'transport', note: 'taxi', amount: 5000 }] }
    const page = text(h(DayView, { data: day(count(5000)), drawer: taxi, today: TODAY, team: {} }))
    assert.match(page, /Is this counted twice\? 5.000 XAF was written down as paid from the drawer after this 5.000 XAF was put in\./)
    assert.match(page, /It is part of it/)
    assert.match(page, /It is separate/)
    assert.doesNotMatch(view(day(count(0)), taxi), /counted twice/, 'nothing was typed that it could be part of')
    assert.doesNotMatch(view(day(count(10000)), { ...drawer, counted: 8500 }), /counted twice/, 'nothing has been added since')
    assert.doesNotMatch(view(day(count(10000)), { total: 6000, counted: 8500, lines: [drawer.lines[1]] }), /counted twice/, 'something was taken off since')
    assert.doesNotMatch(view(day(), drawer), /counted twice/, 'a day not counted, opened with its expenses already there')
  })

  test('more paid from the drawer than it had: the day asks whether it really was', () => {
    assert.match(view(day(), { total: 400000, counted: null, lines: [{ id: ID, category: 'stock', note: '', amount: 400000 }] }), /More is written down as taken out than the drawer had/)
    assert.doesNotMatch(view(day(), drawer), /More is written down as taken out/)
  })

  test('how it was paid is only filled in where it is known', () => {
    const source = readFileSync(new URL('../../app/(app)/profit/_components/add-expense.tsx', import.meta.url), 'utf8')
    assert.match(source, /useState<PaidFrom \| null>\(draft\.paidFrom \?\? null\)/)
    assert.match(source, /!category \|\| !paidFrom \|\| !dayOk/)
  })

  test('a count from before there were expenses keeps what was typed then', () => {
    const page = view(day(count(3000)), { total: 0, counted: 0, lines: [] })
    assert.match(page, /id="dc-paid-out"[^>]*value="3000"/)
  })

  test('the count sends only what was taken out besides the expenses (the database adds those)', () => {
    const source = readFileSync(new URL('../../app/(app)/end-of-day/_components/day-view.tsx', import.meta.url), 'utf8')
    assert.match(source, /paidOut: otherOut,/)
  })
})

describe('the products on the cost price page', () => {
  beforeEach(() => reset())

  test('the ones no longer in the catalog are there too, last; a price taken off from today shows as none', async () => {
    const item = (id, name, archived = null) => ({ id, name, price_amount: 2000, tracked_by_unit: false, archived_at: archived })
    state.tables.catalog_items = () => ({ data: [item('a', 'Zip case'), item('b', 'Charger'), item('c', 'Airpods', '2026-12-01T10:00:00Z')], error: null })
    // (newest first, as asked for)
    state.tables.product_costs = () => ({ data: [{ catalog_item_id: 'b', amount: null, from_day: TODAY }, { catalog_item_id: 'c', amount: 40000, from_day: '2026-11-03' }, { catalog_item_id: 'b', amount: 700, from_day: '2000-01-01' }, { catalog_item_id: 'a', amount: 0, from_day: '2000-01-01' }], error: null })
    state.tables.product_units = () => ({ data: [], error: null })
    state.tables.unit_costs = () => ({ data: [], error: null })
    const products = await loadProductCosts(await createSupabaseServerClient(), TODAY)
    assert.deepEqual(products.map((p) => [p.name, p.cost, p.archived]), [['Charger', null, false], ['Zip case', 0, false], ['Airpods', 40000, true]])
    assert.ok(!state.calls.find((call) => call.table === 'catalog_items').filters.some((f) => f[1] === 'archived_at'), 'the archived ones are asked for')
  })
})

describe('the actions (doubles)', () => {
  let actions
  before(async () => {
    actions = await import('@/app/(app)/profit/actions')
  })
  beforeEach(() => {
    reset()
    refreshed.count = 0
    authState.role = 'manager'
  })
  const input = (over = {}) => ({ amount: 2500, category: 'transport', paidFrom: 'drawer', day: TODAY, note: '  taxi ', requestId: REQUEST, ...over })

  test('an expense goes to the database as typed, with the press’s own id', async () => {
    let asked = null
    state.rpc.add_expense = (args) => ((asked = args), { data: ID, error: null })
    const result = await actions.addExpense(input())
    assert.equal(result.ok, true, result.message)
    assert.deepEqual(asked, { p_amount: 2500, p_category: 'transport', p_paid_from: 'drawer', p_day: TODAY, p_note: 'taxi', p_request_id: REQUEST })
    assert.match(result.message, /^Saved: 2.500 XAF \(Transport\)\.$/)
    assert.deepEqual(result.data, { id: ID })
    assert.equal(refreshed.count, 1)
  })

  test('pressed again with something else after a lost answer: nothing is called saved that was not', async () => {
    state.rpc.add_expense = () => ({ data: null, error: { hint: 'already_saved', code: '23505', message: 'raw words', details: JSON.stringify({ amount: 2500, category: 'transport', removed: false }) } })
    const result = await actions.addExpense(input({ amount: 25000, category: 'rent' }))
    assert.equal(result.ok, true)
    assert.deepEqual(result.data, { id: null })
    assert.match(result.message, /as 2.500 XAF \(Transport\)\. Your change was not saved/)
    assert.doesNotMatch(result.message, /25.000|raw words/)
    assert.equal(refreshed.count, 1, 'the list shows the one that is kept')
  })

  test('nonsense never reaches the database', async () => {
    state.rpc.add_expense = () => assert.fail('asked')
    for (const bad of [{ amount: 0 }, { amount: -5 }, { amount: 2.5 }, { amount: Number.NaN }, { amount: 1_000_000_001 }, { category: 'bribes' }, { paidFrom: 'shells' }, { day: 'friday' }, { note: 'x'.repeat(201) }, { requestId: 'once' }]) {
      assert.equal((await actions.addExpense(input(bad))).ok, false, JSON.stringify(bad))
    }
  })

  test('staff are turned away before anything is asked', async () => {
    authState.role = 'staff'
    for (const name of ['add_expense', 'set_expense_removed', 'set_product_cost', 'set_unit_cost']) state.rpc[name] = () => assert.fail(name)
    assert.equal((await actions.addExpense(input())).ok, false)
    assert.equal((await actions.setExpenseRemoved(ID, true)).ok, false)
    assert.equal((await actions.saveProductCost({ itemId: ITEM, amount: 700, always: false })).ok, false)
    assert.equal((await actions.saveUnitCost({ unitId: ITEM, amount: 700 })).ok, false)
  })

  test('taken off and put back', async () => {
    const asked = []
    state.rpc.set_expense_removed = (args) => (asked.push(args), { data: null, error: null })
    assert.equal((await actions.setExpenseRemoved(ID, true)).message, 'Removed.')
    assert.equal((await actions.setExpenseRemoved(ID, false)).message, 'Put back.')
    assert.deepEqual(asked, [{ p_id: ID, p_removed: true }, { p_id: ID, p_removed: false }])
    state.rpc.set_expense_removed = refuse('gone')
    assert.equal((await actions.setExpenseRemoved(ID, true)).message, 'This is not there any more. Refresh the page.')
    assert.equal((await actions.setExpenseRemoved('nope', true)).ok, false)
  })

  test('a cost price: from today, for always, or none any more', async () => {
    const asked = []
    state.rpc.set_product_cost = (args) => (asked.push(args), { data: null, error: null })
    assert.equal((await actions.saveProductCost({ itemId: ITEM, amount: 700, always: false })).message, 'Cost price saved.')
    assert.equal((await actions.saveProductCost({ itemId: ITEM, amount: 800, always: true })).ok, true)
    assert.equal((await actions.saveProductCost({ itemId: ITEM, amount: null, always: false })).message, 'Cost price removed.')
    assert.deepEqual(asked, [{ p_item_id: ITEM, p_amount: 700, p_always: false }, { p_item_id: ITEM, p_amount: 800, p_always: true }, { p_item_id: ITEM, p_amount: null, p_always: false }])
    for (const amount of [-1, 7.5, 100_000_001]) assert.equal((await actions.saveProductCost({ itemId: ITEM, amount, always: false })).ok, false, String(amount))
    assert.equal(asked.length, 3)
  })

  test('a unit’s own cost price', async () => {
    let asked = null
    state.rpc.set_unit_cost = (args) => ((asked = args), { data: null, error: null })
    assert.equal((await actions.saveUnitCost({ unitId: ITEM, amount: 180000 })).ok, true)
    assert.deepEqual(asked, { p_unit_id: ITEM, p_amount: 180000 })
  })

  test('what goes wrong in the database is not said in its words', async () => {
    const quiet = console.error
    console.error = () => {}
    try {
      for (const name of ['add_expense', 'set_expense_removed', 'set_product_cost', 'set_unit_cost']) state.rpc[name] = () => ({ data: null, error: { code: 'XX000', message: 'raw words' } })
      for (const result of [await actions.addExpense(input()), await actions.setExpenseRemoved(ID, true), await actions.saveProductCost({ itemId: ITEM, amount: 700, always: false }), await actions.saveUnitCost({ unitId: ITEM, amount: 700 })]) {
        assert.equal(result.ok, false)
        assert.doesNotMatch(result.message, /raw words/)
      }
    } finally {
      console.error = quiet
    }
  })

  test('a lost right is said as such', async () => {
    state.rpc.add_expense = refuse('manager_only', '42501')
    assert.equal((await actions.addExpense(input())).message, 'Only the business owner or a manager can do this.')
    state.rpc.add_expense = ok(ID)
  })
})

describe('under Activity', () => {
  const line = (action, pair) => parseFeed([{ last_id: 1, at: '2026-12-16T10:00:00Z', actor_id: ID, actor_email: 'mary@shop.example', entity: 'expenses', action, how_many: 1, labels: ['Grace'], changes: {
    category: pair('wages'), amount: pair(120000), paid_from: pair('mtn_momo'), day: pair('2026-12-16'),
  } }])[0]

  test('who wrote an expense down, and what it was', () => {
    const said = describeLine(line('added', (v) => [null, v]), 'me', 'UTC')
    assert.equal(said.what, 'Added the expense “Grace”')
    assert.equal(said.area, 'Expenses')
    assert.ok(said.details.includes('For: Staff pay'), said.details.join(' | '))
    assert.ok(said.details.some((d) => /^Amount: 120.000 XAF$/.test(d)), said.details.join(' | '))
    assert.ok(said.details.includes('Paid with: MTN Mobile Money'))
  })

  test('who took it off, and what it was', () => {
    const said = describeLine(line('removed', (v) => [v, null]), 'me', 'UTC')
    assert.equal(said.what, 'Removed the expense “Grace”')
    assert.ok(said.details.includes('For: Staff pay'))
  })
})

describe('the menu', () => {
  test('the entry is for the owner and managers', () => {
    const source = readFileSync(new URL('../../lib/navigation.ts', import.meta.url), 'utf8')
    assert.match(source, /id: 'finance'[\s\S]*?access: 'manager'[\s\S]*?href: '\/profit', label: msg\('Expenses & profit'\)/)
    assert.match(source, /access === 'manager' \? viewer\.manager/)
  })
})
