// "My space" (lib/customers/home.ts, lib/server/customer-home.ts, components/app/my-space.tsx): reading what the
// database gives, wording it in two languages and time zones, and showing nothing about money (npm run test:unit).
import assert from 'node:assert/strict'
import { beforeEach, describe, test } from 'node:test'

import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

import { MySpace } from '@/components/app/my-space'
import { dayText, HOME_TEXTS, parseHome, parseRewards, plainDateText, timeText } from '@/lib/customers/home'
import { loadHome } from '@/lib/server/customer-home'

import { reset, state } from '../mocks/state.mjs'

const BIZ = '0b000000-0000-4000-8000-0000000000b1'
const CONTACT = 'c7c00000-0000-4000-8000-000000000001'

const FULL = {
  timezone: 'Africa/Douala',
  visits: { total: 7, recent: [{ at: '2026-12-10T13:30:00Z', services: ['Knotless braids', 'Wash'] }, { at: '2026-11-20T09:00:00Z', services: [] }] },
  upcoming: [{ start_time: '2026-12-18T09:00:00Z', service: 'Twists', confirmed: true }, { start_time: '2026-12-24T14:00:00Z', service: null, confirmed: false }],
  offers: [{ code: 'WB-OK', discount_percent: 20, for: 'Braids', valid_until: '2026-12-31' }],
  packages: [{ name: 'Nails x3', uses_left: 2, uses_total: 3, expires_on: '2027-02-11' }],
}

describe('reading what the database gives', () => {
  test('everything, as the page uses it', () => {
    assert.deepEqual(parseHome(FULL), {
      timeZone: 'Africa/Douala',
      visits: { total: 7, recent: [{ at: '2026-12-10T13:30:00Z', services: ['Knotless braids', 'Wash'] }, { at: '2026-11-20T09:00:00Z', services: [] }] },
      upcoming: [{ startTime: '2026-12-18T09:00:00Z', service: 'Twists', confirmed: true }, { startTime: '2026-12-24T14:00:00Z', service: null, confirmed: false }],
      offers: [{ code: 'WB-OK', discountPercent: 20, forWhat: 'Braids', validUntil: '2026-12-31' }],
      packages: [{ name: 'Nails x3', usesLeft: 2, usesTotal: 3, expiresOn: '2027-02-11' }],
      // (set by the second function)
      rewards: { cards: [], available: [] },
    })
  })

  test('nothing booked, nothing else: empty lists, never an error', () => {
    const home = parseHome({ timezone: 'UTC', visits: { total: 0, recent: [] }, upcoming: [], offers: [], packages: [] })
    assert.deepEqual([home.upcoming, home.offers, home.packages, home.visits.total], [[], [], [], 0])
  })

  test('what is not an answer is no space; odd pieces are left out, not trusted', () => {
    for (const bad of [null, undefined, 'x', [], 7, {}, { timezone: '' }]) assert.equal(parseHome(bad), null, JSON.stringify(bad))
    const odd = parseHome({
      timezone: 'UTC',
      visits: { total: 'many', recent: [{ at: null, services: ['x'] }, { at: '2026-12-01T10:00:00Z', services: ['ok', 3, null, ''] }, 'junk'] },
      upcoming: [{ service: 'no time' }, 'junk'],
      offers: [{ code: 'A' }, { code: 'B', discount_percent: 10, valid_until: '2027-01-01' }],
      packages: [{ name: 'p', uses_left: 1 }, { name: 'q', uses_left: 0, uses_total: 2, expires_on: '2027-01-01' }],
    })
    assert.deepEqual(odd.visits, { total: 0, recent: [{ at: '2026-12-01T10:00:00Z', services: ['ok'] }] })
    assert.deepEqual(odd.upcoming, [])
    assert.deepEqual(odd.offers, [{ code: 'B', discountPercent: 10, forWhat: '', validUntil: '2027-01-01' }])
    assert.deepEqual(odd.packages, [{ name: 'q', usesLeft: 0, usesTotal: 2, expiresOn: '2027-01-01' }])
  })
})

describe('the words and the dates', () => {
  test('a moment in the business’s own time zone and language', () => {
    // 23:30 UTC is already the next day in Douala (UTC+1).
    assert.equal(dayText('2026-12-10T23:30:00Z', 'Africa/Douala', 'en'), 'Fri 11 Dec')
    assert.match(dayText('2026-12-10T23:30:00Z', 'Africa/Douala', 'fr'), /^ven\.? 11 déc\.?$/)
    assert.equal(dayText('2026-12-10T23:30:00Z', 'UTC', 'en'), 'Thu 10 Dec')
    assert.equal(timeText('2026-12-10T13:30:00Z', 'Africa/Douala', 'en'), '14:30')
    assert.equal(timeText('2026-12-10T13:30:00Z', 'Africa/Douala', 'fr'), '14h30')
    assert.equal(timeText('2026-12-10T23:05:00Z', 'UTC', 'fr'), '23h05')
    assert.equal(timeText('2026-12-10T00:05:00Z', 'UTC', 'en'), '00:05', 'midnight is 00, not 24')
  })

  test('a plain date does not move with the reader’s time zone', () => {
    assert.equal(plainDateText('2027-02-11', 'en'), '11 Feb 2027')
    assert.match(plainDateText('2027-02-11', 'fr'), /^11 févr\.? 2027$/)
    assert.equal(plainDateText('2026-12-31', 'en'), '31 Dec 2026')
  })

  test('both languages say the same things, with plurals', () => {
    assert.deepEqual(Object.keys(HOME_TEXTS.en).sort(), Object.keys(HOME_TEXTS.fr).sort())
    assert.equal(HOME_TEXTS.fr.packageLeft(1, 3), '1 sur 3 restant')
    assert.equal(HOME_TEXTS.fr.packageLeft(2, 3), '2 sur 3 restants')
    assert.equal(HOME_TEXTS.en.visitsCount(1), '1 visit with us')
    assert.equal(HOME_TEXTS.en.offer(20, ''), '20% off')
    assert.equal(HOME_TEXTS.fr.offer(20, 'Tresses'), '20 % de réduction sur Tresses')
  })
})

describe('a reseller’s card in their own app', () => {
  test('sales read as sales, with how many they have made', () => {
    const rewards = parseRewards({
      cards: [{ state: 'counting', counted: 3, needed: 5, window_end: '2026-12-31', kind: 'sales', target: 'Laptops', window_kind: 'calendar', window_months: null, calendar_period: 'year', reward: { kind: 'percent', percent: 10, amount: null, item: null, text: null } }],
      available: [],
    })
    assert.equal(rewards.cards[0].goal.kind, 'sales')
    const html = renderToStaticMarkup(h(MySpace, { home: { ...parseHome(FULL), rewards }, language: 'en' }))
    assert.match(html, /5 sales of Laptops in one calendar year/)
    assert.match(html, /3 of 5/)
    const fr = renderToStaticMarkup(h(MySpace, { home: { ...parseHome(FULL), rewards }, language: 'fr' }))
    assert.match(fr, /5 ventes de Laptops dans la même année/)
  })
})

describe('the news card', () => {
  const news = (over = {}) => ({ id: 'n1', body: 'Half price on braids\n\nThis Friday only', photoUrl: 'https://proj.supabase.co/storage/v1/object/public/social-media/a.jpg', at: '2026-12-14T09:00:00+00:00', ...over })
  const view = (items, language = 'en') => renderToStaticMarkup(h(MySpace, { home: parseHome(FULL), language, news: items }))

  test('the business’s own words and picture, above the customer’s own things, with the day it went out', () => {
    const html = view([news()])
    assert.match(html, /data-slot="card-title"[^>]*>News<\/div>/)
    assert.match(html, /Half price on braids\n\nThis Friday only/, 'line breaks kept')
    assert.match(html, /<img src="https:\/\/proj\.supabase\.co\/storage[^"]+" alt=""/)
    assert.match(html, /Mon 14 Dec/)
    assert.ok(html.indexOf('News') < html.indexOf('Your next visit'), 'first')
    assert.match(view([news()], 'fr'), /Nouveautés/)
  })

  test('no news, no card; text is never taken as markup', () => {
    assert.doesNotMatch(view([]), /News/)
    assert.doesNotMatch(renderToStaticMarkup(h(MySpace, { home: parseHome(FULL), language: 'en' })), /News/, 'the news is optional')
    const html = view([news({ body: '<script>alert(1)</script> <b>x</b>' })])
    assert.doesNotMatch(html, /<script>/)
    assert.match(html, /&lt;script&gt;/)
  })

  test('without a picture, just the words', () => {
    assert.doesNotMatch(view([news({ photoUrl: null })]), /<img/)
  })
})

describe('what the page shows', () => {
  const home = parseHome(FULL)
  const page = (data, language = 'en') => renderToStaticMarkup(h(MySpace, { home: parseHome(data), language }))

  test('the next visits, offers, packages and the latest visits', () => {
    const html = page(FULL)
    assert.match(html, /Your next visit/)
    assert.match(html, /Fri 18 Dec, 10:00/, 'in the business’s time zone')
    assert.match(html, /waiting for confirmation/, 'the one not yet confirmed says so')
    assert.match(html, /20% off Braids/)
    assert.match(html, /Nails x3/)
    assert.match(html, /2 of 3 left/)
    assert.match(html, /7 visits with us/)
    assert.match(html, /Knotless braids, Wash/)
  })

  test('French, and empty: honest empty states', () => {
    const html = page({ timezone: 'UTC', visits: { total: 0, recent: [] }, upcoming: [], offers: [], packages: [] }, 'fr')
    assert.match(html, /Rien n’est encore réservé/)
    assert.match(html, /Vos visites apparaîtront ici/)
    assert.doesNotMatch(html, /Vos forfaits|Offres pour vous/)
  })

  test('nothing about money, notes or photos is ever on the page', () => {
    const html = page(FULL)
    assert.doesNotMatch(html, /XAF|FCFA|price|prix|paid|payé|amount|montant|note|photo/i)
    assert.ok(home.visits.recent.length > 0)
  })
})

describe('asking for a space (doubles)', () => {
  beforeEach(reset)

  test('the business and the customer from the session, nothing else; the answer as the page uses it', async () => {
    state.rpc.customer_home = () => ({ data: FULL, error: null })
    const home = await loadHome(BIZ, CONTACT)
    assert.equal(home.visits.total, 7)
    assert.deepEqual(state.calls.find((call) => call.rpc === 'customer_home'), { rpc: 'customer_home', args: { p_business_id: BIZ, p_contact_id: CONTACT } })
  })

  test('no answer, an error, a throw: no space, never an error on the page', async () => {
    const log = console.error
    console.error = () => {}
    try {
      state.rpc.customer_home = () => ({ data: null, error: null })
      assert.equal(await loadHome(BIZ, CONTACT), null)
      state.rpc.customer_home = () => ({ data: null, error: { code: '57014', message: 'timeout' } })
      assert.equal(await loadHome(BIZ, CONTACT), null)
      state.rpc.customer_home = () => {
        throw new Error('boom')
      }
      assert.equal(await loadHome(BIZ, CONTACT), null)
    } finally {
      console.error = log
    }
  })
})

describe('the reward rules in their space', () => {
  const REWARDS = {
    cards: [
      { state: 'counting', counted: 2, needed: 3, window_end: '2027-01-31', kind: 'visits', target: 'Hair', window_kind: 'from_first', window_months: 3, calendar_period: null, reward: { kind: 'free_item', percent: null, amount: null, item: 'Nails', text: null } },
      { state: 'waiting', counted: 5, needed: 5, window_end: null, kind: 'items', target: 'Laptops', window_kind: 'none', window_months: null, calendar_period: null, reward: { kind: 'percent', percent: 10, amount: null, item: null, text: null } },
      { state: 'idle', counted: 0, needed: 4, window_end: null, kind: 'visits', target: null, window_kind: 'calendar', window_months: null, calendar_period: 'month', reward: { kind: 'other', percent: null, amount: null, item: null, text: 'A coffee' } },
    ],
    available: [{ code: 'RW1A2B3C', valid_until: '2027-02-10', reward: { kind: 'percent', percent: 10, amount: null, item: null, text: null } }],
  }
  const withRewards = (rewards) => ({ ...parseHome(FULL), rewards: parseRewards(rewards) })
  const view = (rewards, language = 'en') => renderToStaticMarkup(h(MySpace, { home: withRewards(rewards), language }))

  test('read as the page uses it; odd pieces left out', () => {
    const r = parseRewards(REWARDS)
    assert.deepEqual(r.cards.map((c) => [c.state, c.counted, c.needed]), [['counting', 2, 3], ['waiting', 5, 5], ['idle', 0, 4]])
    assert.deepEqual(r.cards[0].goal, { kind: 'visits', target: 'Hair', needed: 3, windowKind: 'from_first', windowMonths: 3, calendarPeriod: null, minSpend: null })
    assert.deepEqual(r.cards[0].reward, { kind: 'free_item', percent: null, amount: null, item: 'Nails', text: null })
    assert.deepEqual(r.available, [{ code: 'RW1A2B3C', validUntil: '2027-02-10', reward: { kind: 'percent', percent: 10, amount: null, item: null, text: null } }])
    for (const bad of [null, undefined, 'x', [], {}, { cards: 'no', available: 5 }]) assert.deepEqual(parseRewards(bad), { cards: [], available: [] }, JSON.stringify(bad))
    const odd = parseRewards({ cards: [{ state: 'nonsense', needed: 3, reward: { kind: 'percent', percent: 5 } }, { state: 'counting', needed: 0, reward: { kind: 'percent', percent: 5 } }, { state: 'counting', needed: 3, reward: { kind: 'unknown' } }], available: [{ code: 'X' }] })
    assert.deepEqual(odd, { cards: [], available: [] })
  })

  test('a reward waiting: its code, in front; the goals and where they are, with the time left', () => {
    const html = view(REWARDS)
    assert.match(html, /Your rewards/)
    assert.match(html, /Waiting for you/)
    assert.match(html, /RW1A2B3C/)
    assert.match(html, /10% off your next visit/)
    assert.match(html, /Valid until 10 Feb 2027/)
    assert.match(html, /3 Hair visits within 3 months of the first → A free Nails/)
    assert.match(html, /2 of 3 · Finish by 31 Jan 2027/)
    assert.match(html, /Starts with your next visit/)
    assert.doesNotMatch(html, /5 Laptops bought → 10% off/, 'the card whose reward waits is shown as the reward, not as progress')
  })

  test('in French', () => {
    const html = view(REWARDS, 'fr')
    assert.match(html, /Vos récompenses/)
    assert.match(html, /Une récompense vous attend/)
    assert.match(html, /3 visites \(Hair\) en 3 mois à partir de la première → Offert : Nails/)
    assert.match(html, /2 sur 3/)
    assert.match(html, /Commence à votre prochaine visite/)
  })

  test('a card with no time limit: no end date, and the page still shows (never "infinity")', () => {
    const noLimit = { cards: [{ ...REWARDS.cards[0], window_end: 'infinity', window_kind: 'none', window_months: null }], available: [] }
    assert.equal(parseRewards(noLimit).cards[0].windowEnd, null)
    const html = view(noLimit)
    assert.match(html, /2 of 3/)
    assert.doesNotMatch(html, /Finish by|Invalid/)
  })

  test('no rules: no rewards card at all', () => {
    assert.doesNotMatch(view({ cards: [], available: [] }), /Your rewards/)
  })

  test('asking for a space: the rewards come from their own function, and without them the rest still shows', async () => {
    reset()
    state.rpc.customer_home = () => ({ data: FULL, error: null })
    state.rpc.customer_rewards = () => ({ data: REWARDS, error: null })
    const home = await loadHome(BIZ, CONTACT)
    assert.equal(home.rewards.available.length, 1)
    assert.deepEqual(state.calls.filter((c) => c.rpc === 'customer_rewards').at(-1).args, { p_business_id: BIZ, p_contact_id: CONTACT })
    const log = console.error
    console.error = () => {}
    try {
      state.rpc.customer_rewards = () => ({ data: null, error: { code: '57014', message: 'timeout' } })
      const without = await loadHome(BIZ, CONTACT)
      assert.equal(without.visits.total, 7)
      assert.deepEqual(without.rewards, { cards: [], available: [] })
    } finally {
      console.error = log
    }
  })
})
