// The resellers' monthly list (lib/resellers/format.ts, the page's view and its loader) with doubles (npm run test:unit).
import assert from 'node:assert/strict'
import { before, beforeEach, describe, test } from 'node:test'

import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

import { csvCell, groupByReseller, localStamp, monthBounds, monthLabel, monthParam, parseSales, salesCsv, shiftMonth } from '@/lib/resellers/format'

import { client, reset, state } from '../mocks/state.mjs'

const BO = 'c7c00000-0000-4000-8000-0000000000b1'
const DI = 'c7c00000-0000-4000-8000-0000000000d1'
const row = (over = {}) => ({
  reseller_id: BO,
  reseller_name: 'Bo Reseller',
  visit_id: `7e000000-0000-4000-8000-${String(Math.floor(Math.random() * 1e12)).padStart(12, '0')}`,
  sold_at: '2026-12-15T09:30:00+00:00',
  buyer_name: 'Ada',
  items: 'ThinkPad T480 x2, Mouse',
  subtotal: 305000,
  discount: 10000,
  paid: 295000,
  ...over,
})

describe('reading the list', () => {
  test('a row as the database gives it; what is not one is left out; a bad answer is no sales', () => {
    const [sale] = parseSales([row()])
    assert.deepEqual([sale.resellerName, sale.buyerName, sale.items, sale.subtotal, sale.discount, sale.paid], ['Bo Reseller', 'Ada', 'ThinkPad T480 x2, Mouse', 305000, 10000, 295000])
    assert.equal(parseSales([row({ paid: null })])[0].paid, null, 'not paid yet is not nought')
    assert.deepEqual(parseSales([row({ reseller_id: '' }), row({ sold_at: 'soon' }), null, 'x', 4]), [])
    assert.deepEqual(parseSales(null), [])
    assert.deepEqual(parseSales({}), [])
    assert.equal(parseSales([row({ reseller_name: '', buyer_name: '', subtotal: 'lots' })])[0].subtotal, 0)
  })

  test('the month in the address: a month, or this month', () => {
    assert.equal(monthParam('2026-11', '2026-12'), '2026-11')
    for (const bad of [undefined, '', '2026-13', '2026-00', '26-11', '2026-1', 'x', '1999-12', '2026-11-01']) assert.equal(monthParam(bad, '2026-12'), '2026-12', String(bad))
  })

  test('the month before and after, across a year; its first day and the next month’s, as the database asks', () => {
    assert.equal(shiftMonth('2026-12', 1), '2027-01')
    assert.equal(shiftMonth('2027-01', -1), '2026-12')
    assert.equal(shiftMonth('2026-03', -3), '2025-12')
    assert.deepEqual(monthBounds('2026-12'), { from: '2026-12-01', to: '2027-01-01' })
    assert.deepEqual(monthBounds('2026-02'), { from: '2026-02-01', to: '2026-03-01' })
    assert.equal(monthLabel('2026-12'), 'December 2026')
  })
})

describe('each reseller’s month', () => {
  const resellers = [
    { id: BO, name: 'Bo Reseller' },
    { id: DI, name: 'Di Reseller' },
    { id: 'c7c00000-0000-4000-8000-0000000000f1', name: 'Fay Reseller' },
  ]

  test('every reseller is listed (one with no sale says none); the biggest first; totals add up', () => {
    const sales = parseSales([row({ subtotal: 100000, discount: 0, paid: 100000 }), row({ subtotal: 305000 }), row({ reseller_id: DI, reseller_name: 'Di Reseller', subtotal: 500000, discount: 0, paid: null })])
    const groups = groupByReseller(sales, resellers)
    assert.deepEqual(groups.map((g) => [g.name, g.sales.length, g.subtotal, g.discount, g.paid]), [
      ['Di Reseller', 1, 500000, 0, 500000],
      ['Bo Reseller', 2, 405000, 10000, 395000],
      ['Fay Reseller', 0, 0, 0, 0],
    ])
  })

  test('a sale recorded under someone no longer marked as a reseller is still theirs on the list', () => {
    const groups = groupByReseller(parseSales([row({ reseller_id: 'c7c00000-0000-4000-8000-0000000000aa', reseller_name: 'Gone Reseller' })]), resellers)
    assert.ok(groups.some((g) => g.name === 'Gone Reseller' && g.sales.length === 1))
    assert.equal(groups.length, 4)
  })

  test('no reseller and no sale: an empty list', () => {
    assert.deepEqual(groupByReseller([], []), [])
  })
})

describe('the file the owner keeps', () => {
  test('the day is the business’s own: 23:30 UTC is already the next day at Douala', () => {
    assert.equal(localStamp('2026-11-30T23:30:00Z', 'Africa/Douala'), '2026-12-01 00:30')
    assert.equal(localStamp('2026-11-30T23:30:00Z', 'UTC'), '2026-11-30 23:30')
  })

  test('a value that has a comma, a quote or a line break is quoted; a name that would be read as a formula is made plain text', () => {
    assert.equal(csvCell('Ada'), 'Ada')
    assert.equal(csvCell('Mouse, wireless'), '"Mouse, wireless"')
    assert.equal(csvCell('The "big" one'), '"The ""big"" one"')
    assert.equal(csvCell('a\nb'), '"a\nb"')
    for (const risky of ['=HYPERLINK("http://evil.example")', '+1+1', '-2', '@SUM(A1)']) assert.ok(csvCell(risky).replace(/^"/, '').startsWith("'"), risky)
    assert.equal(csvCell(-5000), '-5000', 'a number is a number')
  })

  test('one line a sale, with a heading, for the resellers who sold', () => {
    const groups = groupByReseller(parseSales([row({ buyer_name: '=Ada', items: 'Laptop, 15"' }), row({ reseller_id: DI, reseller_name: 'Di Reseller', paid: null, subtotal: 1000 })]), [{ id: 'c7c00000-0000-4000-8000-0000000000f1', name: 'Fay' }])
    const lines = salesCsv(groups, 'Africa/Douala').trimEnd().split('\r\n')
    assert.equal(lines[0], 'Reseller,Date,Customer,Items,Total,Discount,Paid')
    assert.equal(lines.length, 3, 'a reseller with no sale has no line')
    assert.ok(lines.some((l) => l === `Bo Reseller,2026-12-15 10:30,'=Ada,"Laptop, 15""",305000,10000,295000`), lines.join(' | '))
    assert.ok(lines.some((l) => l.startsWith('Di Reseller,') && l.endsWith(',1000,10000,')), 'not paid yet: an empty cell')
  })
})

describe('the loader and the page’s view', () => {
  let data
  let view
  before(async () => {
    data = await import('@/lib/data/resellers')
    view = await import('@/app/(app)/resellers/_components/reseller-month')
  })
  beforeEach(reset)

  test('the month is asked of the database as its first day and the next month’s', async () => {
    let asked = null
    state.rpc.reseller_sales = (args) => ((asked = args), { data: [row()], error: null })
    const sales = await data.listResellerSales(client, '2026-12')
    assert.deepEqual(asked, { p_from: '2026-12-01', p_to: '2027-01-01' })
    assert.equal(sales.length, 1)
    state.rpc.reseller_sales = () => ({ data: null, error: { message: 'down' } })
    await assert.rejects(data.listResellerSales(client, '2026-12'), /Could not load the resellers' sales/)
  })

  test('the resellers are the customers marked as one, by name', async () => {
    state.tables.contacts = (op) => {
      assert.deepEqual(op.filters, [['eq', 'is_reseller', true]])
      return { data: [{ id: BO, full_name: 'Bo Reseller', whatsapp_profile_name: null, phone_e164: '+237670000001', whatsapp_username: null }], error: null }
    }
    assert.deepEqual(await data.listResellers(client), [{ id: BO, name: 'Bo Reseller' }])
  })

  const render = (groups, month = '2026-12', thisMonth = '2026-12') => renderToStaticMarkup(h(view.ResellerMonthView, { month, thisMonth, groups, timeZone: 'Africa/Douala' }))

  test('the month, its sales by reseller, the totals, and the way to move through the months', () => {
    const groups = groupByReseller(parseSales([row(), row({ subtotal: 100000, discount: 0, paid: 100000 })]), [{ id: DI, name: 'Di Reseller' }])
    const html = render(groups)
    assert.match(html, /December 2026/)
    assert.match(html, /2 sales<\/div>|2 sales in December 2026/)
    assert.match(html, /405,000 XAF sold/)
    assert.match(html, /Bo Reseller/)
    assert.match(html, /2 sales · 405,000 XAF sold \(10,000 XAF of discounts\) · 395,000 XAF paid/)
    assert.match(html, /No sale this month\./, 'Di sold nothing')
    assert.match(html, /ThinkPad T480 x2, Mouse/)
    assert.match(html, /to Ada/)
    assert.match(html, /href="\/resellers\?month=2026-11"/, 'the month before')
    assert.match(html, /href="\/resellers\?month=2027-01"/, 'the month after')
    assert.doesNotMatch(html, /This month/, 'already on it')
  })

  test('another month offers the way back; a month with nothing says how to record a sale', () => {
    const html = render([], '2026-10', '2026-12')
    assert.match(html, /No sale recorded in October 2026/)
    assert.match(html, /Sold by/)
    assert.match(html, /href="\/resellers"[^>]*>This month</)
    assert.match(html, /No reseller yet/)
  })

  test('the downloaded file is only offered when there is something in it', () => {
    assert.match(render(groupByReseller(parseSales([row()]), [])), /Download the list/)
    assert.match(render([]), /disabled[^>]*>[^<]*(<svg[^>]*>.*?<\/svg>)?Download the list/s)
  })
})
