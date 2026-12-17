// The owner's morning email: what is read, the words, who is written to and when, the switch (npm run test:unit).
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { after, before, beforeEach, describe, test } from 'node:test'

import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

import { DailySummaryCard } from '@/components/daily-summary-card'
import { isQuiet, parseSummary, summaryEmail } from '@/lib/summary/format'

import { reset, state } from '../mocks/state.mjs'
import { authState } from './review-mocks/review-auth.mjs'
import { refreshed } from './review-mocks/review-next-cache.mjs'

const BIZ = '0b000000-0000-4000-8000-0000000000b1'
const NOW = Date.parse('2026-12-14T08:00:00Z')
const raw = (over = {}) => ({
  day: '2026-12-13', visits: 12, paid: 85000, new_customers: 3, packages_sold: 0, packages_amount: 0, no_shows: 1, today_bookings: 5, first_booking_at: '2026-12-14T08:30:00Z', to_confirm: 2,
  unanswered: 4, oldest_unanswered_at: '2026-12-14T03:00:00Z', bad_reviews: 1, failed_posts: 0, rewards_waiting: 2, low_stock: 0, whatsapp_problem: false, ...over,
})
const noChat = { number: null, on: false, verified: false, connected: true, businessNumber: '+237 6 70 00 00 01', template: 'none', word: 'MY SUMMARY', mirrored: false }
const options = { businessName: 'Salon Ama', timeZone: 'Africa/Douala', site: 'https://hub.example/', signature: 'Operations Hub', now: NOW }

describe('what the summary says', () => {
  test('read as the email uses it; junk is nothing, and a bad number is zero', () => {
    const s = parseSummary(raw())
    assert.deepEqual([s.visits, s.paid, s.newCustomers, s.noShows, s.todayBookings, s.toConfirm, s.unanswered, s.badReviews, s.rewardsWaiting], [12, 85000, 3, 1, 5, 2, 4, 1, 2])
    assert.equal(s.whatsappProblem, false)
    for (const bad of [null, undefined, 'x', [], {}, { day: 'yesterday' }, { visits: 3 }]) assert.equal(parseSummary(bad), null, JSON.stringify(bad))
    const odd = parseSummary(raw({ visits: -4, paid: 'lots', unanswered: 2.9, first_booking_at: 'soon', whatsapp_problem: 'yes' }))
    assert.deepEqual([odd.visits, odd.paid, odd.unanswered, odd.firstBookingAt, odd.whatsappProblem], [0, 0, 2, null, false])
  })

  test('a quiet day has nothing to say; anything that needs the owner is something', () => {
    const quiet = parseSummary(raw({ visits: 0, paid: 0, new_customers: 0, no_shows: 0, today_bookings: 0, to_confirm: 0, unanswered: 0, bad_reviews: 0, rewards_waiting: 0, first_booking_at: null, oldest_unanswered_at: null }))
    assert.equal(isQuiet(quiet), true)
    for (const need of [{ visits: 1 }, { new_customers: 1 }, { no_shows: 1 }, { today_bookings: 1 }, { to_confirm: 1 }, { unanswered: 1 }, { bad_reviews: 1 }, { failed_posts: 1 }, { rewards_waiting: 1 }, { low_stock: 1 }, { whatsapp_problem: true }]) {
      assert.equal(isQuiet(parseSummary(raw({ visits: 0, paid: 0, new_customers: 0, no_shows: 0, today_bookings: 0, to_confirm: 0, unanswered: 0, bad_reviews: 0, rewards_waiting: 0, ...need }))), false, JSON.stringify(need))
    }
  })
})

describe('the email', () => {
  test('a subject that already says the day; the body in short lines, in the business’s own hours', () => {
    const { subject, text } = summaryEmail(parseSummary(raw()), options)
    assert.equal(subject, 'Salon Ama: yesterday 12 visits, 85,000 XAF, today 5 bookings')
    assert.match(text, /^Good morning,/)
    assert.match(text, /Yesterday at Salon Ama \(Sunday 13 December\):/)
    assert.match(text, /- 12 visits completed, 85,000 XAF paid/)
    assert.match(text, /- 3 customers came for the first time/)
    assert.match(text, /- 1 no-show\n/)
    assert.match(text, /- 5 bookings, the next at 09:30/, 'Douala is an hour ahead of UTC')
    assert.match(text, /- 2 bookings wait for you to confirm/)
    assert.match(text, /Needs you:\n- 4 customers are waiting for an answer \(the oldest for 5 hours\)\n- 2 rewards wait for your approval\n- 1 review of three stars or fewer is still open/)
    assert.match(text, /Open Today: https:\/\/hub\.example\/today\n/)
    assert.match(text, /turn it off in Settings: https:\/\/hub\.example\/settings/)
    assert.match(text, /Operations Hub$/)
  })

  test('singular and plural; what is zero is not said; nothing needs them: no such section', () => {
    const { subject, text } = summaryEmail(parseSummary(raw({ visits: 1, paid: 5000, new_customers: 1, no_shows: 0, today_bookings: 1, to_confirm: 1, unanswered: 1, oldest_unanswered_at: '2026-12-14T07:50:00Z', bad_reviews: 0, rewards_waiting: 1 })), options)
    assert.equal(subject, 'Salon Ama: yesterday 1 visit, 5,000 XAF, today 1 booking')
    assert.match(text, /- 1 visit completed, 5,000 XAF paid/)
    assert.match(text, /- 1 customer came for the first time\n/)
    assert.doesNotMatch(text, /no-show/)
    assert.match(text, /- 1 booking waits for you to confirm/)
    assert.match(text, /- 1 customer is waiting for an answer \(the oldest just now\)/)
    assert.match(text, /- 1 reward waits for your approval/)
    const calm = summaryEmail(parseSummary(raw({ unanswered: 0, oldest_unanswered_at: null, bad_reviews: 0, rewards_waiting: 0 })), options).text
    assert.doesNotMatch(calm, /Needs you/)
  })

  test('a day with no visits and nothing booked still reads well; days are said when it is long', () => {
    const { subject, text } = summaryEmail(parseSummary(raw({ visits: 0, paid: 0, new_customers: 0, today_bookings: 0, first_booking_at: null, no_shows: 0, to_confirm: 0, oldest_unanswered_at: '2026-12-10T08:00:00Z' })), options)
    assert.equal(subject, 'Salon Ama: no visits yesterday, nothing booked yet today')
    assert.match(text, /- No visits completed/)
    assert.match(text, /- Nothing booked yet/)
    assert.match(text, /\(the oldest for 4 days\)/)
    const problems = summaryEmail(parseSummary(raw({ failed_posts: 2, low_stock: 3, whatsapp_problem: true })), options).text
    assert.match(problems, /- 2 social posts could not be published/)
    assert.match(problems, /- 3 products are low or out of stock/)
    assert.match(problems, /- your WhatsApp connection needs attention \(Settings\)/)
  })

  test('packages sold are money in: said in the body and counted in the subject; a day of only a package sale is not quiet', () => {
    const { subject, text } = summaryEmail(parseSummary(raw({ visits: 0, paid: 0, new_customers: 0, packages_sold: 2, packages_amount: 90000 })), options)
    assert.match(text, /- 2 packages sold, 90,000 XAF/)
    assert.match(text, /- No visits completed/)
    assert.equal(subject, 'Salon Ama: yesterday 0 visits, 90,000 XAF, today 5 bookings')
    const withVisits = summaryEmail(parseSummary(raw({ packages_sold: 1, packages_amount: 15000 })), options)
    assert.equal(withVisits.subject, 'Salon Ama: yesterday 12 visits, 100,000 XAF, today 5 bookings', 'visits and packages together')
    assert.match(withVisits.text, /- 1 package sold, 15,000 XAF/)
    const quiet = { visits: 0, paid: 0, new_customers: 0, no_shows: 0, today_bookings: 0, to_confirm: 0, unanswered: 0, bad_reviews: 0, rewards_waiting: 0, first_booking_at: null, oldest_unanswered_at: null, packages_sold: 0, packages_amount: 0 }
    assert.equal(isQuiet(parseSummary(raw(quiet))), true)
    assert.equal(isQuiet(parseSummary(raw({ ...quiet, packages_sold: 1, packages_amount: 5000 }))), false)
  })

  test('the subject is never longer than a mail program shows', () => {
    const { subject } = summaryEmail(parseSummary(raw()), { ...options, businessName: 'A'.repeat(300) })
    assert.ok(subject.length <= 150)
  })
})

describe('who is written to', () => {
  let run
  let outbox
  let folder
  before(async () => {
    folder = mkdtempSync(path.join(tmpdir(), 'summary-'))
    outbox = path.join(folder, 'outbox.jsonl')
    process.env.MAIL_OUTBOX_FILE = outbox
    ;({ sendDailySummaries: run } = await import('@/lib/server/daily-summary'))
  })
  after(() => {
    delete process.env.MAIL_OUTBOX_FILE
    rmSync(folder, { recursive: true, force: true })
  })
  beforeEach(() => {
    reset()
    rmSync(outbox, { force: true })
  })
  const sent = () => (existsSync(outbox) ? readFileSync(outbox, 'utf8').trim().split('\n').filter(Boolean).map((line) => JSON.parse(line)) : [])
  const due = (over = {}) => ({ business_id: BIZ, business_name: 'Salon Ama', time_zone: 'Africa/Douala', local_date: '2026-12-14', owner_emails: ['ada@example.com', 'bo@example.com'], email_enabled: true, whatsapp_to: null, whatsapp_language: 'en', ...over })
  const go = () => run({ site: 'https://hub.example', signature: 'Operations Hub', now: NOW, deadline: Date.now() + 10_000 })
  const claimed = []
  const given = []
  const wire = ({ businesses = [due()], summary = raw(), taken = [] } = {}) => {
    claimed.length = 0
    given.length = 0
    state.rpc.daily_summaries_due = () => ({ data: businesses, error: null })
    state.rpc.daily_summary = () => ({ data: summary, error: null })
    state.rpc.claim_daily_summary = (args) => (claimed.push(args), { data: !taken.includes(args.p_business_id), error: null })
    state.rpc.unclaim_daily_summary = (args) => (given.push(args), { data: true, error: null })
  }

  test('each owner of a business with something to say, once; the day is taken first so that tomorrow is another', async () => {
    wire()
    const result = await go()
    assert.deepEqual(result, { due: 1, sent: 2, whatsapp: 0, quiet: 0, failed: 0 })
    assert.deepEqual(sent().map((m) => m.to), ['ada@example.com', 'bo@example.com'])
    assert.match(sent()[0].subject, /^Salon Ama: yesterday 12 visits/)
    assert.deepEqual(claimed, [{ p_business_id: BIZ, p_on: '2026-12-14' }])
    assert.deepEqual(given, [], 'nothing given back: the owners have it')
  })

  test('a day already taken (another run at the same moment) sends nothing', async () => {
    wire({ taken: [BIZ] })
    state.rpc.daily_summary = () => assert.fail('read')
    assert.deepEqual(await go(), { due: 1, sent: 0, whatsapp: 0, quiet: 0, failed: 0 })
    assert.deepEqual(sent(), [])
    assert.deepEqual(given, [])
  })

  test('a quiet day sends nothing, and the day stays taken (not asked again every hour)', async () => {
    wire({ summary: raw({ visits: 0, paid: 0, new_customers: 0, no_shows: 0, today_bookings: 0, to_confirm: 0, unanswered: 0, bad_reviews: 0, rewards_waiting: 0 }) })
    assert.deepEqual(await go(), { due: 1, sent: 0, whatsapp: 0, quiet: 1, failed: 0 })
    assert.deepEqual(sent(), [])
    assert.equal(claimed.length, 1)
    assert.deepEqual(given, [])
  })

  test('nobody could be reached: the day is given back, so the next hour tries again; one reached is enough', async () => {
    wire()
    const log = console.error
    console.error = () => {}
    process.env.MAIL_OUTBOX_FILE = path.join(folder, 'no-such-folder', 'outbox.jsonl')
    try {
      assert.deepEqual(await go(), { due: 1, sent: 0, whatsapp: 0, quiet: 0, failed: 1 })
      assert.deepEqual(given, [{ p_business_id: BIZ, p_on: '2026-12-14' }])
    } finally {
      process.env.MAIL_OUTBOX_FILE = outbox
      console.error = log
    }
  })

  test('a business whose summary cannot be read gives its day back; the others go on', async () => {
    const other = '0b000000-0000-4000-8000-0000000000b2'
    wire({ businesses: [due({ business_id: other }), due()] })
    let asked = 0
    state.rpc.daily_summary = () => (++asked === 1 ? { data: null, error: { message: 'down' } } : { data: raw(), error: null })
    const log = console.error
    console.error = () => {}
    try {
      const result = await go()
      assert.deepEqual(result, { due: 2, sent: 2, whatsapp: 0, quiet: 0, failed: 1 })
      assert.deepEqual(given.map((n) => n.p_business_id), [other])
      assert.deepEqual(claimed.map((n) => n.p_business_id), [other, BIZ])
    } finally {
      console.error = log
    }
  })

  test('a summary that says nothing usable gives the day back; a day that cannot be taken is a failure, not a send; the list failing is an error for the job to report', async () => {
    wire({ summary: { nonsense: true } })
    assert.deepEqual(await go(), { due: 1, sent: 0, whatsapp: 0, quiet: 0, failed: 0 })
    assert.deepEqual(given, [{ p_business_id: BIZ, p_on: '2026-12-14' }])
    wire()
    state.rpc.claim_daily_summary = () => ({ data: null, error: { message: 'down' } })
    const log = console.error
    console.error = () => {}
    try {
      assert.deepEqual(await go(), { due: 1, sent: 0, whatsapp: 0, quiet: 0, failed: 1 })
      assert.deepEqual(sent(), [])
    } finally {
      console.error = log
    }
    state.rpc.daily_summaries_due = () => ({ data: null, error: { message: 'down' } })
    await assert.rejects(go(), /Could not list the summaries: down/)
  })

  test('time is up: no new business is begun', async () => {
    wire({ businesses: [due(), due({ business_id: '0b000000-0000-4000-8000-0000000000b2' })] })
    const result = await run({ site: 'https://hub.example', signature: 'x', now: NOW, deadline: Date.now() - 1 })
    assert.deepEqual(result, { due: 2, sent: 0, whatsapp: 0, quiet: 0, failed: 0 })
    assert.deepEqual(claimed, [])
  })
})

describe('the owner’s switch', () => {
  test('on or off, with what it does said; only owners (the action)', async () => {
    const html = renderToStaticMarkup(h(DailySummaryCard, { enabled: true, canEdit: true, save: async () => ({ ok: true }), whatsapp: noChat, saveWhatsapp: async () => ({ ok: true }) }))
    assert.match(html, /Morning summary/)
    assert.match(html, /Send the owners an email every morning/)
    assert.match(html, /A quiet day sends nothing/)
    assert.match(html, /role="switch"[^>]*aria-checked="true"/)
    assert.match(renderToStaticMarkup(h(DailySummaryCard, { enabled: false, canEdit: true, save: async () => ({ ok: true }), whatsapp: noChat, saveWhatsapp: async () => ({ ok: true }) })), /role="switch"[^>]*aria-checked="false"/)
    const mirrored = renderToStaticMarkup(h(DailySummaryCard, { enabled: true, canEdit: true, save: async () => ({ ok: true }), whatsapp: { ...noChat, number: '+237670000001', mirrored: true }, saveWhatsapp: async () => ({ ok: true }) }))
    assert.match(mirrored, /also used in the WhatsApp Business app/, 'warned when the chat shows on the shop’s phone too')
    assert.doesNotMatch(html, /also used in the WhatsApp Business app/)
    const unproved = renderToStaticMarkup(h(DailySummaryCard, { enabled: true, canEdit: true, save: async () => ({ ok: true }), whatsapp: { ...noChat, number: '+237670000001' }, saveWhatsapp: async () => ({ ok: true }) }))
    assert.match(unproved, /Not verified yet\. From that phone, send <strong>MY SUMMARY<\/strong>/)
    assert.match(unproved, /wa\.me\/237670000001\?text=MY%20SUMMARY/)
    const proved = renderToStaticMarkup(h(DailySummaryCard, { enabled: true, canEdit: true, save: async () => ({ ok: true }), whatsapp: { ...noChat, number: '+237670000001', verified: true }, saveWhatsapp: async () => ({ ok: true }) }))
    assert.match(proved, /Verified: a message from \+237670000001/)
    const actions = await import('@/app/(app)/settings/actions')
    reset()
    refreshed.count = 0
    authState.role = 'staff'
    state.tables.business_settings = () => assert.fail('written')
    assert.equal((await actions.saveDailySummary(false)).ok, false, 'staff')
    authState.role = 'owner'
    assert.equal((await actions.saveDailySummary('off')).ok, false, 'not a yes or a no')
    state.tables.business_settings = () => ({ data: [{ business_id: BIZ }], error: null })
    assert.equal((await actions.saveDailySummary(false)).ok, true)
    const written = state.calls.find((c) => c.table === 'business_settings' && c.action === 'update')
    assert.deepEqual(written.values, { daily_summary_enabled: false })
  })
})

describe('the hourly job', () => {
  let route
  before(async () => {
    route = await import('@/app/api/jobs/daily-summary/route')
  })
  beforeEach(() => {
    reset()
    process.env.WORKER_SECRET = 'secret'
    delete process.env.GMAIL_USER
    delete process.env.GMAIL_APP_PASSWORD
    delete process.env.MAIL_OUTBOX_FILE
  })
  const call = (secret) => route.POST(new Request('https://hub.example/api/jobs/daily-summary', { method: 'POST', headers: secret === undefined ? {} : { 'x-worker-secret': secret } }))

  test('only the database’s scheduler (it holds the worker secret); nothing is asked without it', async () => {
    state.rpc.daily_summaries_due = () => assert.fail('asked')
    assert.equal((await call()).status, 401)
    assert.equal((await call('wrong')).status, 401)
    delete process.env.WORKER_SECRET
    assert.equal((await call('secret')).status, 503)
  })

  test('with no email sender set up, only WhatsApp is sent and it says so; with one, it runs', async () => {
    state.rpc.daily_summaries_due = () => ({ data: [], error: null })
    const skipped = await (await call('secret')).json()
    assert.equal(skipped.sent, 0)
    assert.match(skipped.skipped, /No email sender/)
    const folder = mkdtempSync(path.join(tmpdir(), 'summary-route-'))
    process.env.MAIL_OUTBOX_FILE = path.join(folder, 'o.jsonl')
    try {
      assert.deepEqual(await (await call('secret')).json(), { due: 0, sent: 0, whatsapp: 0, quiet: 0, failed: 0 })
      const log = console.error
      console.error = () => {}
      try {
        state.rpc.daily_summaries_due = () => ({ data: null, error: { message: 'down' } })
        const failed = await call('secret')
        assert.equal(failed.status, 500)
        assert.match(await failed.text(), /Could not send the summaries/)
      } finally {
        console.error = log
      }
    } finally {
      rmSync(folder, { recursive: true, force: true })
      delete process.env.MAIL_OUTBOX_FILE
    }
  })
})
