// The end-of-day count: reading what the database says, the sums the screen shows, the save action, and what the owner sees (npm run test:unit).
import assert from 'node:assert/strict'
import { before, beforeEach, describe, test } from 'node:test'

import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

import { DayList } from '@/app/(app)/end-of-day/_components/day-list'
import { DayView } from '@/app/(app)/end-of-day/_components/day-view'
import {
  breakdown,
  changedSince,
  capital,
  clockTime,
  countPieces,
  dayLabel,
  dayParam,
  dayStatus,
  expectedFor,
  order,
  parseAmount,
  parseDayTakings,
  parseOverview,
  shiftDay,
  stampText,
  verdictOf,
} from '@/lib/dayclose/format'

import { authState } from './review-mocks/review-auth.mjs'
import { refreshed } from './review-mocks/review-next-cache.mjs'
import { reset, state } from '../mocks/state.mjs'

const money = (n) => `${n} XAF`
const html = (element) => renderToStaticMarkup(element)

const methodRow = (over = {}) => ({ method: 'cash', visits: 2, visits_amount: 15000, packages: 1, packages_amount: 30000, refunds: 1, refunds_amount: 5000, takings: 40000, ...over })
const payment = (over = {}) => ({ kind: 'visit', at: '2026-12-15T11:00:00+00:00', method: 'mtn_momo', amount: 25000, who: 'Bo', what: 'Braids', reference: 'MP1', ...over })
const day = (over = {}) => ({
  day: '2026-12-15',
  time_zone: 'Africa/Douala',
  methods: [methodRow(), methodRow({ method: 'mtn_momo', visits: 1, visits_amount: 25000, packages: 0, packages_amount: 0, refunds: 0, refunds_amount: 0, takings: 25000 })],
  payments: [payment()],
  payments_total: 1,
  online_deposits: { count: 0, amount: 0 },
  suggested_opening: 20000,
  suggested_opening_day: '2026-12-14',
  current: null,
  versions: [],
  ...over,
})
const counted = (over = {}) => ({
  id: 'dc000000-0000-4000-8000-000000000001',
  version: 1,
  opening_cash: 20000,
  cash_paid_out: 2500,
  cash_left: 50000,
  note: 'A note',
  counted_by: 'u1',
  counted_at: '2026-12-15T17:40:00+00:00',
  lines: [
    { method: 'cash', takings: 40000, expected: 57500, counted: 60000 },
    { method: 'mtn_momo', takings: 25000, expected: 25000, counted: null },
  ],
  ...over,
})

describe('reading what the database says', () => {
  test('a day as day_takings gives it', () => {
    const d = parseDayTakings(day({ current: counted(), versions: [{ version: 1, counted_at: '2026-12-15T17:40:00+00:00', counted_by: 'u1', difference: 2500, off: 1, not_counted: 1 }], online_deposits: { count: 1, amount: 4000 } }))
    assert.equal(d.day, '2026-12-15')
    assert.equal(d.timeZone, 'Africa/Douala')
    assert.deepEqual(d.methods[0], { method: 'cash', visits: 2, visitsAmount: 15000, packages: 1, packagesAmount: 30000, owed: 0, owedAmount: 0, refunds: 1, refundsAmount: 5000, takings: 40000 })
    assert.deepEqual(d.payments[0], { kind: 'visit', at: '2026-12-15T11:00:00+00:00', method: 'mtn_momo', amount: 25000, who: 'Bo', what: 'Braids', reference: 'MP1' })
    assert.equal(d.suggestedOpening, 20000)
    assert.equal(d.suggestedOpeningDay, '2026-12-14')
    assert.deepEqual(d.onlineDeposits, { count: 1, amount: 4000 })
    assert.equal(d.current.version, 1)
    assert.equal(d.current.cashLeft, 50000)
    assert.equal(d.current.lines[1].counted, null, 'a way not counted stays not counted (not nought)')
    assert.deepEqual(d.versions, [{ version: 1, countedAt: '2026-12-15T17:40:00+00:00', countedBy: 'u1', difference: 2500, off: 1, notCounted: 1 }])
  })

  test('no count yet, nothing carried: nulls stay null', () => {
    const d = parseDayTakings(day({ suggested_opening: null, suggested_opening_day: null }))
    assert.equal(d.current, null)
    assert.equal(d.suggestedOpening, null)
    assert.equal(d.suggestedOpeningDay, null)
    assert.equal(parseDayTakings(day({ suggested_opening_day: 'yesterday' })).suggestedOpeningDay, null)
    assert.deepEqual(d.versions, [])
    const none = parseDayTakings(day({ current: counted({ cash_left: null, counted_by: null }) }))
    assert.equal(none.current.cashLeft, null, 'cash not counted: nothing was left to say')
    assert.equal(none.current.countedBy, null)
  })

  test('what is not a day is not one; a line that is not a line is left out; a bad number is nought', () => {
    for (const bad of [null, undefined, 'x', 4, [], {}, { day: 'soon' }]) assert.equal(parseDayTakings(bad), null, String(bad))
    const d = parseDayTakings(day({ methods: [methodRow(), { method: 'visa' }, null, 'x', methodRow({ method: 'orange_money', takings: 'lots' })], payments: [payment(), payment({ method: 'visa' }), payment({ at: 'never' }), payment({ kind: 'gift' }), 7], current: counted({ lines: [{ method: 'cash', takings: 1, expected: 2, counted: 3 }, { method: 'weird' }] }) }))
    assert.deepEqual(d.methods.map((m) => m.method), ['cash', 'orange_money'])
    assert.equal(d.methods[1].takings, 0)
    assert.equal(d.payments.length, 1)
    assert.equal(d.current.lines.length, 1)
    assert.equal(parseDayTakings(day({ current: { id: '', counted_at: 'x' } })).current, null)
  })

  test('the last days, as given; a row that is not one is left out; a day not counted has no difference', () => {
    const rows = parseOverview([
      { day: '2026-12-15', takings: 110500, payments: 14, version: 2, counted_at: '2026-12-15T18:00:00+00:00', counted_by: 'u1', difference: -500, off: 1, not_counted: 2, changed: true },
      { day: '2026-12-14', takings: 0, payments: 0, version: null, counted_at: null, counted_by: null, difference: null },
      { day: 'x' },
      null,
    ])
    assert.equal(rows.length, 2)
    assert.deepEqual([rows[0].version, rows[0].difference, rows[0].countedBy], [2, -500, 'u1'])
    assert.deepEqual([rows[0].off, rows[0].notCounted, rows[0].changed], [1, 2, true])
    assert.deepEqual([rows[1].off, rows[1].notCounted, rows[1].changed], [0, 0, false], 'not said: nothing')
    assert.deepEqual([rows[1].version, rows[1].difference, rows[1].countedAt], [null, null, null])
    assert.deepEqual(parseOverview(null), [])
    assert.deepEqual(parseOverview({}), [])
  })
})

describe('the sums the screen shows', () => {
  test('what should be there: the takings; for cash the morning’s drawer less what was paid out', () => {
    assert.equal(expectedFor('cash', 55500, { opening: 20000, paidOut: 2500 }), 73000)
    assert.equal(expectedFor('mtn_momo', 45000, { opening: 20000, paidOut: 2500 }), 45000)
    assert.equal(expectedFor('none', 3000, { opening: 20000, paidOut: 2500 }), 3000)
  })

  test('the difference in plain words', () => {
    assert.deepEqual(verdictOf(73000, 73000, money), { tone: 'right', text: 'Matches' })
    assert.deepEqual(verdictOf(72500, 73000, money), { tone: 'short', text: 'Short by 500 XAF' })
    assert.deepEqual(verdictOf(75000, 73000, money), { tone: 'over', text: '2000 XAF more than expected' })
  })

  test('how a count came out: never netted: one way out says how far, several say how many, ways not counted and takings that changed are said', () => {
    assert.deepEqual(countPieces({ off: 0, difference: 0, notCounted: 0 }, money), { tone: 'right', pieces: ['matches'] })
    assert.deepEqual(countPieces({ off: 1, difference: -500, notCounted: 0 }, money), { tone: 'short', pieces: ['short by 500 XAF'] })
    assert.deepEqual(countPieces({ off: 1, difference: 700, notCounted: 0 }, money), { tone: 'over', pieces: ['700 XAF more than expected'] })
    assert.deepEqual(countPieces({ off: 2, difference: 0, notCounted: 0 }, money), { tone: 'short', pieces: ['2 ways of paying are out'] }, 'cash short and Mobile Money over is not a match')
    assert.deepEqual(countPieces({ off: 0, difference: 0, notCounted: 1 }, money), { tone: 'open', pieces: ['1 way of paying not counted'] }, 'what matched is not all there was')
    assert.deepEqual(countPieces({ off: 0, difference: 0, notCounted: 3 }, money), { tone: 'open', pieces: ['3 ways of paying not counted'] })
    assert.deepEqual(countPieces({ off: 0, difference: 0, notCounted: 0, changed: true }, money), { tone: 'open', pieces: ['takings changed since'] })
    assert.deepEqual(countPieces({ off: 1, difference: -500, notCounted: 1, changed: true }, money), { tone: 'short', pieces: ['short by 500 XAF', '1 way of paying not counted', 'takings changed since'] })
    assert.equal(capital('short by 500 XAF'), 'Short by 500 XAF')
  })

  test('each day of the list in a phrase: not counted, nothing to count, counted and how it came out', () => {
    const row = (over) => ({ takings: 5000, payments: 2, version: 1, difference: 0, off: 0, notCounted: 0, changed: false, ...over })
    assert.deepEqual(dayStatus(row({ version: null, difference: null }), money), { tone: 'open', text: 'Not counted yet' })
    assert.deepEqual(dayStatus(row({ takings: 0, payments: 0, version: null, difference: null }), money), { tone: 'quiet', text: 'Nothing to count' })
    assert.deepEqual(dayStatus(row({ takings: 0, payments: 3, version: null, difference: null }), money), { tone: 'open', text: 'Not counted yet' }, 'payments that cancel out are still money to count')
    assert.deepEqual(dayStatus(row(), money), { tone: 'right', text: 'Counted: matches' })
    assert.deepEqual(dayStatus(row({ difference: -500, off: 1 }), money), { tone: 'short', text: 'Counted: short by 500 XAF' })
    assert.deepEqual(dayStatus(row({ difference: 700, off: 1, version: 3 }), money), { tone: 'over', text: 'Counted: 700 XAF more than expected' })
    assert.deepEqual(dayStatus(row({ difference: 0, off: 2 }), money), { tone: 'short', text: 'Counted: 2 ways of paying are out' }, 'a sum of nothing is not a match')
    assert.deepEqual(dayStatus(row({ notCounted: 2 }), money), { tone: 'open', text: 'Counted: 2 ways of paying not counted' }, 'counted, but not all of it')
    assert.deepEqual(dayStatus(row({ changed: true }), money), { tone: 'open', text: 'Counted: takings changed since' })
  })

  test('what made up the takings', () => {
    assert.equal(breakdown(parseDayTakings(day()).methods[0], money), '2 visits 15000 XAF · 1 package sold 30000 XAF · 1 package given back −5000 XAF')
    assert.equal(breakdown({ method: 'cash', visits: 1, visitsAmount: 10, packages: 0, packagesAmount: 0, refunds: 0, refundsAmount: 0, takings: 10 }, money), '1 visit 10 XAF')
    assert.equal(breakdown({ method: 'cash', visits: 0, visitsAmount: 0, packages: 0, packagesAmount: 0, refunds: 0, refundsAmount: 0, takings: 0 }, money), '')
  })

  test('takings that changed after the count: which way, was and now (the usual order)', () => {
    const d = parseDayTakings(day({ current: counted() }))
    assert.deepEqual(changedSince(d.current, d.methods), [], 'nothing changed')
    const later = [...d.methods.map((m) => (m.method === 'cash' ? { ...m, takings: 35000 } : m)), { ...d.methods[0], method: 'orange_money', takings: 7000 }, { ...d.methods[0], method: 'none', takings: 3000 }]
    assert.deepEqual(changedSince(d.current, later), [
      { method: 'cash', was: 40000, now: 35000 },
      { method: 'orange_money', was: 0, now: 7000 },
      { method: 'none', was: 0, now: 3000 },
    ])
    assert.deepEqual(changedSince(d.current, d.methods.slice(1)), [{ method: 'cash', was: 40000, now: 0 }], 'a way that took nothing any more')
    assert.deepEqual(changedSince(null, later), [], 'not counted: nothing to have changed')
    assert.ok(order('cash') < order('mtn_momo') && order('other') < order('none'))
  })

  test('an amount typed: whole numbers, thousands separated by a space or comma; empty is nothing typed; anything else is wrong', () => {
    assert.equal(parseAmount('12500'), 12500)
    assert.equal(parseAmount(' 12 500 '), 12500)
    assert.equal(parseAmount('12,500'), 12500)
    assert.equal(parseAmount('12 500'), 12500)
    assert.equal(parseAmount('0'), 0)
    assert.equal(parseAmount(''), null)
    assert.equal(parseAmount('   '), null)
    for (const bad of ['12.5', '-5', '12k', 'abc', '1e5', '100000000001', '1234567890123']) assert.equal(parseAmount(bad), 'bad', bad)
  })

  test('the day in the address: a real day, not after today, not long past; else today', () => {
    assert.equal(dayParam('2026-12-14', '2026-12-15'), '2026-12-14')
    assert.equal(dayParam('2026-12-15', '2026-12-15'), '2026-12-15')
    for (const bad of [undefined, '', 'x', '2026-12-16', '2026-13-01', '2026-02-30', '26-12-14', '2024-12-14', '2026-12-14T10:00']) assert.equal(dayParam(bad, '2026-12-15'), '2026-12-15', String(bad))
    assert.equal(dayParam('2024-12-16', '2026-12-15'), '2024-12-16', 'two years back is still there')
  })

  test('the day before and after, across a month and a year', () => {
    assert.equal(shiftDay('2026-12-31', 1), '2027-01-01')
    assert.equal(shiftDay('2027-01-01', -1), '2026-12-31')
    assert.equal(shiftDay('2028-03-01', -1), '2028-02-29')
    assert.match(dayLabel('2026-12-15'), /^Tuesday,? 15 December 2026$/)
  })

  test('times in the business’s own time zone', () => {
    assert.equal(clockTime('2026-12-15T23:30:00Z', 'Africa/Douala'), '00:30')
    assert.equal(clockTime('2026-12-15T23:30:00Z', 'UTC'), '23:30')
    assert.match(stampText('2026-12-15T17:40:00Z', 'Africa/Douala'), /^15 Dec,? 18:40$/)
  })
})

describe('keeping a count', () => {
  let actions
  before(async () => {
    actions = await import('@/app/(app)/end-of-day/actions')
  })
  beforeEach(() => {
    reset()
    authState.role = 'owner'
    refreshed.count = 0
  })
  const input = (over = {}) => ({ day: '2026-12-15', opening: 20000, paidOut: 2500, left: 50000, counted: { cash: 75000, mtn_momo: 45000, orange_money: null }, note: '  End of day  ', ...over })
  const asked = []
  const answer = (data = { id: 'x', version: 1, difference: 1500 }, error = null) => {
    asked.length = 0
    state.rpc.save_day_count = (args) => (asked.push(args), { data, error })
  }

  test('the owner and a manager: the database is asked with the figures typed (a way left out or null is not counted), and the page refreshes', async () => {
    answer()
    for (const role of ['owner', 'manager']) {
      authState.role = role
      const result = await actions.saveDayCount(input())
      assert.equal(result.ok, true, result.message)
    }
    assert.deepEqual(asked[0], { p_day: '2026-12-15', p_opening: 20000, p_other_out: 2500, p_left: 50000, p_counted: { cash: 75000, mtn_momo: 45000 }, p_note: 'End of day' })
    assert.equal(refreshed.count, 2)
    answer({ id: 'x', version: 3, difference: -500 })
    const again = await actions.saveDayCount(input({ left: null, note: '' }))
    assert.equal(again.message, 'Counted again (count 3). The earlier counts are kept.')
    assert.deepEqual(again.data, { version: 3, difference: -500 })
    assert.equal(asked[0].p_left, null, 'all of it stays unless said')
    assert.equal(asked[0].p_note, null)
    answer()
    assert.equal((await actions.saveDayCount(input())).message, 'Count kept.')
  })

  test('staff are refused before the database is asked', async () => {
    state.rpc.save_day_count = () => assert.fail('asked')
    authState.role = 'staff'
    const result = await actions.saveDayCount(input())
    assert.equal(result.ok, false)
    assert.equal(refreshed.count, 0)
  })

  test('what is wrong is said, field by field, and never reaches the database', async () => {
    state.rpc.save_day_count = () => assert.fail('asked')
    for (const bad of [
      input({ day: 'yesterday' }),
      input({ day: '2026-02-30' }),
      input({ opening: -1 }),
      input({ paidOut: 1.5 }),
      input({ left: -1 }),
      input({ counted: { cash: -5 } }),
      input({ counted: { cash: 10.5 } }),
      input({ counted: { cash: 100_000_000_001 } }),
      input({ counted: { visa: 5 } }),
      input({ note: 'x'.repeat(501) }),
    ]) {
      const result = await actions.saveDayCount(bad)
      assert.equal(result.ok, false, JSON.stringify(bad))
    }
    const fields = await actions.saveDayCount(input({ opening: -1, counted: { cash: 10.5 } }))
    assert.ok(fields.fieldErrors.opening && fields.fieldErrors['counted.cash'], JSON.stringify(fields.fieldErrors))
  })

  test('nothing counted is said, and nothing is kept', async () => {
    state.rpc.save_day_count = () => assert.fail('asked')
    assert.equal((await actions.saveDayCount(input({ counted: {} }))).message, 'Count at least one way of paying first.')
    assert.equal((await actions.saveDayCount(input({ counted: { cash: null, mtn_momo: null } }))).message, 'Count at least one way of paying first.')
    assert.equal(refreshed.count, 0)
  })

  test('what the database refuses is said in plain words; its own words never reach the screen', async () => {
    const refusal = async (error) => {
      answer(null, error)
      return actions.saveDayCount(input())
    }
    assert.match((await refusal({ code: '22023', hint: 'bad_day', message: 'raw words' })).message, /last 90 days/)
    assert.match((await refusal({ code: '22023', hint: 'nothing_counted', message: 'raw words' })).message, /Count at least one way/)
    const left = await refusal({ code: '22023', hint: 'left_too_much', message: 'raw words' })
    assert.match(left.message, /more in the drawer than you counted/)
    assert.ok(left.fieldErrors.left)
    assert.match((await refusal({ code: '22023', hint: 'bad_amount', message: 'raw words' })).message, /whole numbers from 0/)
    assert.match((await refusal({ code: '22023', hint: 'bad_method', message: 'raw words' })).message, /whole numbers from 0/)
    assert.match((await refusal({ code: '42501', message: 'raw words' })).message, /owner or a manager/)
    const odd = await refusal({ code: 'XX000', message: 'connection to server lost: secret details' })
    assert.equal(odd.ok, false)
    assert.doesNotMatch(odd.message, /secret|connection/)
    assert.equal(refreshed.count, 0, 'nothing kept, nothing to refresh')
  })

  test('an answer that is not shaped as expected still ends well', async () => {
    answer(null)
    const result = await actions.saveDayCount(input())
    assert.equal(result.ok, true)
    assert.deepEqual(result.data, { version: 1, difference: 0 })
  })
})

describe('what the owner sees', () => {
  const view = (data, extra = {}) => html(h(DayView, { data: parseDayTakings(data), today: '2026-12-15', team: { u1: 'owner@salon.example' }, ...extra }))

  test('a day not counted: what should be there for each way of paying, with what made it up; the drawer’s morning figure carried; nothing to say yet', () => {
    const out = view(day())
    assert.match(out, /Tuesday,? 15 December 2026/)
    assert.match(out, /Not counted yet/)
    assert.match(out, /Cash/)
    assert.match(out, /MTN Mobile Money/)
    assert.match(out, /Orange Money/, 'the three usual ways are always there')
    assert.match(out, /2 visits 15,000 XAF · 1 package sold 30,000 XAF · 1 package given back −5,000 XAF/)
    // Cash should be 40,000 + 20,000 carried - 0 paid out: the carried figure is in the box.
    assert.match(out, /Should be in the drawer[\s\S]*?60,000 XAF/)
    assert.match(out, /value="20000"/)
    assert.match(out, /Should be on the statement<\/span><span class="[^"]*">25,000 XAF</)
    assert.match(out, /What the count of Mon,? 14 Dec left in the drawer\.</, 'the carried figure says which day it came from')
    assert.doesNotMatch(out, /not the day before/)
    assert.match(out, /<form /)
    assert.match(out, /type="submit"/)
    assert.match(out, /Keep this count/)
    assert.match(out, /Type what you counted to see if it matches/)
    assert.doesNotMatch(out, /Count again/)
    assert.doesNotMatch(out, /id="dc-card"|id="dc-bank_transfer"|id="dc-other"|id="dc-fapshi"/, 'a way nobody used has no box…')
    assert.match(out, /Count another way of paying/, '…but can be added')
    assert.match(out, /How “should be there” is worked out/)
    assert.match(out, /deposits ticked as received by hand/)
  })

  test('a day counted: what was typed comes back, who counted and when, and how far out each way was', () => {
    const out = view(day({ current: counted(), versions: [{ version: 1, counted_at: '2026-12-15T17:40:00+00:00', counted_by: 'u1', difference: 2500, off: 1, not_counted: 1 }] }))
    assert.match(out, />Counted</, 'a first count is just "Counted"')
    assert.doesNotMatch(out, /Counted · count 1/)
    assert.match(out, /Count 1[\s\S]*?2,500 XAF more than expected · 1 way of paying not counted/, 'the list of counts says how it came out, and what was not counted')
    assert.match(out, /value="60000"/)
    assert.match(out, /value="50000"/, 'what was left for tomorrow')
    assert.match(out, /font-medium [^"]*">2,500 XAF more than expected<\/p>/, 'cash was 2,500 over (60,000 counted, 57,500 expected): said under the cash box')
    assert.match(out, /2 ways of paying are out|short by|more than expected/, 'and how the count came out is said once, in all')
    assert.match(out, /As it was when this day was counted\./)
    assert.match(out, /Count again/)
    assert.match(out, /Last counted 15 Dec,? 18:40 by owner@salon\.example/)
    assert.match(out, /Counts of this day \(1\)/)
    assert.match(out, /Every count is kept as it was/)
    assert.match(out, /A note/)
  })

  test('a count whose takings changed since: the day says so', () => {
    const out = view(day({ current: counted({ lines: [{ method: 'cash', takings: 30000, expected: 47500, counted: 47500 }, { method: 'mtn_momo', takings: 25000, expected: 25000, counted: 25000 }] }) }))
    assert.match(out, /The day’s takings changed after it was counted/)
    assert.match(out, /Cash was 30,000 XAF, now 40,000 XAF/)
  })

  test('money with no way of paying recorded is said, and sent to Visits', () => {
    const out = view(day({ methods: [methodRow(), methodRow({ method: 'none', visits: 2, visits_amount: 3000, packages: 0, packages_amount: 0, refunds: 0, refunds_amount: 0, takings: 3000 })] }))
    assert.match(out, /3,000 XAF has no way of paying recorded/)
    assert.match(out, /2 visits were finished without saying how it was paid/)
    assert.doesNotMatch(out, /No way of paying recorded<\/(h|div)/, 'it is not a row to count')
  })

  test('deposits paid online are said to be elsewhere; payments listed one by one with their reference; a long day says how many are shown', () => {
    const out = view(day({ online_deposits: { count: 2, amount: 9000 }, payments: [payment(), payment({ kind: 'package', method: 'mtn_momo', amount: 20000, what: 'Five braids', reference: '', who: 'Ada' }), payment({ kind: 'refund', method: 'cash', amount: 5000, who: 'Ada', what: 'Five braids', reference: '' })], payments_total: 450 }))
    assert.match(out, /2 deposits were paid online this day \(9,000 XAF\)\. They went to your\s+Fapshi account, so they are not in the drawer or on a Mobile Money statement/)
    assert.match(out, /The day’s payments, one by one/)
    assert.match(out, /MTN Mobile Money \(2\)/)
    assert.match(out, /Cash \(1\)/)
    assert.match(out, /MP1/)
    assert.match(out, /12:00/, 'in the business’s time (Douala is an hour ahead)')
    assert.match(out, /Package sold/)
    assert.match(out, /−5,000 XAF/)
    assert.match(out, /The first 3 of 450 payments are shown/)
  })

  test('counting again: what was left for tomorrow shows only when it was less than all the cash; corrected cash does not keep an old figure', () => {
    const all = view(day({ current: counted({ cash_left: 60000 }) }))
    assert.doesNotMatch(all, /id="dc-left"[^>]*value="60000"/, 'all of it stays: blank (the placeholder is the cash counted)')
    assert.match(all, /id="dc-left"[^>]*placeholder="60000"/)
    const less = view(day({ current: counted({ cash_left: 50000 }) }))
    assert.match(less, /id="dc-left"[^>]*value="50000"/, 'less than all: said, so shown')
    const none = view(day({ current: counted({ cash_left: null, lines: [{ method: 'mtn_momo', takings: 25000, expected: 25000, counted: 25000 }] }) }))
    assert.doesNotMatch(none, /id="dc-left"/, 'the cash was not counted: nothing to leave')
  })

  test('the carried opening says when it comes from an older day', () => {
    const old = view(day({ suggested_opening_day: '2026-12-10' }))
    assert.match(old, /What the count of Thu,? 10 Dec left in the drawer\. That was not the day before: check the drawer\./)
    assert.match(view(day({ suggested_opening: null, suggested_opening_day: null })), /The first count: type what was in the drawer this morning, or 0\./)
  })

  test('a day too far back to count can be looked at but not counted', () => {
    const out = view(day({ day: '2026-08-01' }))
    assert.match(out, /This day is too far back to count/)
    assert.match(out, /A count can be kept for the last 90 days/)
    assert.doesNotMatch(out, /Keep this count|Count again/)
    assert.doesNotMatch(out, /Count another way of paying/)
    assert.match(out, /id="dc-cash"[^>]*disabled/)
    assert.match(out, /Should be in the drawer/, 'what was recorded is still there to read')
    const edge = view(day({ day: '2026-09-16' }))
    assert.doesNotMatch(edge, /too far back/, 'the 90th day back is still countable')
    assert.match(view(day({ day: '2026-09-15' })), /too far back/)
  })

  test('the counts of a day say how each came out, never as one sum', () => {
    const out = view(day({ current: counted(), versions: [
      { version: 2, counted_at: '2026-12-15T18:00:00+00:00', counted_by: 'u1', difference: 0, off: 2, not_counted: 0 },
      { version: 1, counted_at: '2026-12-15T17:40:00+00:00', counted_by: 'u1', difference: 0, off: 0, not_counted: 0 },
    ] }))
    assert.match(out, /Count 2[\s\S]*?2 ways of paying are out/)
    assert.match(out, /Count 1[\s\S]*?Matches/)
  })

  test('today cannot go further; a past day can go back to today', () => {
    const today = view(day())
    assert.match(today, /<button[^>]*aria-label="The day after"[^>]*disabled|<button[^>]*disabled[^>]*aria-label="The day after"/)
    assert.doesNotMatch(today, /href="\/end-of-day\?day=2026-12-16"/, 'no link to a day that has not come')
    assert.doesNotMatch(today, />Today<\/a>/)
    const past = view(day({ day: '2026-12-10' }))
    assert.match(past, /href="\/end-of-day\?day=2026-12-09"/)
    assert.match(past, /href="\/end-of-day\?day=2026-12-11"/)
    assert.match(past, /href="\/end-of-day"/)
  })

  test('the last days: each a link, how it ended, and how many are waiting', () => {
    const days = parseOverview([
      { day: '2026-12-15', takings: 110500, payments: 14, version: 1, counted_at: '2026-12-15T18:00:00+00:00', counted_by: 'u1', difference: -500, off: 1 },
      { day: '2026-12-14', takings: 21000, payments: 3, version: null, counted_at: null, counted_by: null, difference: null },
      { day: '2026-12-13', takings: 0, payments: 0, version: null, counted_at: null, counted_by: null, difference: null },
      { day: '2026-12-12', takings: 8000, payments: 1, version: 2, counted_at: '2026-12-12T18:00:00+00:00', counted_by: 'u1', difference: 0 },
    ])
    const out = html(h(DayList, { days, current: '2026-12-15' }))
    assert.match(out, /The last 4 days/)
    assert.match(out, /1 day was not counted; 1 day was counted but needs another look\./)
    assert.match(out, /href="\/end-of-day\?day=2026-12-14"/)
    assert.match(out, /Counted: short by 500 XAF/)
    assert.match(out, /Not counted yet/)
    assert.match(out, /Nothing to count/)
    assert.match(out, /Counted: matches/)
    assert.match(out, /count 2/, 'a day counted again says so')
    assert.match(out, /aria-current="page"/)
    assert.match(html(h(DayList, { days: days.filter((d) => d.version !== null && d.off === 0 || d.takings === 0), current: '2026-12-15' })), /Every day with takings was counted, and matched\./)
    const odd = html(h(DayList, { days: parseOverview([
      { day: '2026-12-15', takings: 9000, payments: 3, version: 1, counted_at: '2026-12-15T18:00:00+00:00', counted_by: 'u1', difference: 0, off: 2 },
      { day: '2026-12-14', takings: 9000, payments: 3, version: 1, counted_at: '2026-12-14T18:00:00+00:00', counted_by: 'u1', difference: 0, not_counted: 1 },
      { day: '2026-12-13', takings: 9000, payments: 3, version: 1, counted_at: '2026-12-13T18:00:00+00:00', counted_by: 'u1', difference: 0, changed: true },
    ]), current: '2026-12-15' }))
    assert.match(odd, /2 ways of paying are out/)
    assert.match(odd, /Counted: 1 way of paying not counted/)
    assert.match(odd, /Counted: takings changed since/)
    assert.match(odd, /3 days were counted but need another look\./)
    assert.doesNotMatch(odd, /Counted: matches/, 'a sum of nothing is not a match')
  })
})

describe('loading a day', () => {
  let loadDay
  before(async () => {
    ;({ loadDay } = await import('@/lib/data/dayclose'))
  })
  const fake = (answers) => {
    const asked = []
    return { asked, client: { rpc: async (name, args) => (asked.push([name, args.p_day]), answers.shift()) } }
  }

  test('the day asked for, read as the database gives it', async () => {
    const { client, asked } = fake([{ data: day(), error: null }])
    const loaded = await loadDay(client, '2026-12-15')
    assert.equal(loaded.day, '2026-12-15')
    assert.deepEqual(asked, [['day_takings', '2026-12-15']])
  })

  test('this server’s clock a little ahead of the database’s at midnight: the day before is shown', async () => {
    const { client, asked } = fake([{ data: null, error: { hint: 'bad_day', message: 'x' } }, { data: day({ day: '2026-12-14' }), error: null }])
    const loaded = await loadDay(client, '2026-12-15')
    assert.equal(loaded.day, '2026-12-14')
    assert.deepEqual(asked.map((a) => a[1]), ['2026-12-15', '2026-12-14'])
  })

  test('once only; another trouble, or an answer that is not a day, is a real error', async () => {
    await assert.rejects(loadDay(fake([{ data: null, error: { hint: 'bad_day', message: 'x' } }, { data: null, error: { hint: 'bad_day', message: 'y' } }]).client, '2026-12-15'), /Could not load the day/)
    await assert.rejects(loadDay(fake([{ data: null, error: { code: '42501', message: 'No business' } }]).client, '2026-12-15'), /No business/)
    await assert.rejects(loadDay(fake([{ data: { nothing: true }, error: null }]).client, '2026-12-15'), /Could not read the day/)
  })
})

describe('what Fapshi took has a way of its own', () => {
  const view = (data) => html(h(DayView, { data: parseDayTakings(data), today: '2026-12-15', team: {} }))
  const fapshi = methodRow({ method: 'fapshi', visits: 2, visits_amount: 20000, packages: 0, packages_amount: 0, refunds: 0, refunds_amount: 0, takings: 20000 })

  test('a box of its own, counted against the Fapshi dashboard, with the visits it paid; the payments listed with Fapshi’s reference', () => {
    const out = view(day({ methods: [methodRow(), fapshi], payments: [payment({ method: 'fapshi', reference: 'trans-77', amount: 12000 })], payments_total: 1 }))
    assert.match(out, /Fapshi \(customers paid on their phones\)/)
    assert.match(out, /id="dc-fapshi"/)
    assert.match(out, /Should be on the statement<\/span><span class="[^"]*">20,000 XAF</)
    assert.match(out, /successful payments on your Fapshi dashboard for the visits of this day, before Fapshi’s fee and without online deposits/)
    assert.match(out, /trans-77/)
    assert.match(out, /Visits paid by Mobile Money through Fapshi/)
  })

  test('the way of paying is one the count can keep: counted and saved like the others', async () => {
    const { COUNT_METHODS } = await import('@/lib/dayclose/format')
    assert.ok(COUNT_METHODS.includes('fapshi'))
    assert.ok(COUNT_METHODS.indexOf('fapshi') > COUNT_METHODS.indexOf('orange_money'), 'after the other Mobile Money')
    state.rpc.save_day_count = (args) => ((state.lastCount = args), { data: { id: 'x', version: 1, difference: 0 }, error: null })
    authState.role = 'owner'
    const actions = await import('@/app/(app)/end-of-day/actions')
    const result = await actions.saveDayCount({ day: '2026-12-15', opening: 0, paidOut: 0, left: null, counted: { fapshi: 20000 }, note: '' })
    assert.equal(result.ok, true, result.message)
    assert.deepEqual(state.lastCount.p_counted, { fapshi: 20000 })
  })
})
