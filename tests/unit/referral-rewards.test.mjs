// Rewards for bringing friends: the list the owner decides from, the earned list and the customer's card (npm run test:unit).
import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

import { MySpace } from '@/components/app/my-space'
import { parseHome, parseRewards } from '@/lib/customers/home'
import { parseBoard, parsePending } from '@/lib/rewards/format'

const GRANT = 'b1a00000-0000-4000-8000-000000000001'
const ADA = 'c7c00000-0000-4000-8000-000000000001'
const pendingRow = (over = {}) => ({
  id: GRANT,
  contact_id: ADA,
  name: 'Ada Lovelace',
  rule_id: 'a1b00000-0000-4000-8000-000000000001',
  earned_at: '2026-12-14T10:00:00+00:00',
  source_count: 2,
  reward: { kind: 'percent', percent: 10, amount: null, item: null, text: null },
  friends: [
    { contact_id: 'c1', name: 'Friend A', at: '2026-12-13T09:00:00+00:00', via: 'booking', paid: 10000 },
    { contact_id: 'c2', name: 'Friend B', at: '2026-12-14T09:00:00+00:00', via: 'staff', paid: null },
  ],
  ...over,
})

describe('reading what waits for the owner', () => {
  test('a reward with its friends: who, how they came, what they paid and when', () => {
    const [reward] = parsePending([pendingRow()])
    assert.equal(reward.name, 'Ada Lovelace')
    assert.deepEqual(reward.reward, { kind: 'percent', percent: 10, amount: null, item: null, text: null })
    assert.deepEqual(reward.friends.map((f) => [f.name, f.via, f.paid]), [['Friend A', 'booking', 10000], ['Friend B', 'staff', null]])
  })

  test('what is not a reward is left out, and a bad answer is nothing waiting', () => {
    assert.deepEqual(parsePending([pendingRow({ id: '' }), pendingRow({ reward: { kind: 'wat' } }), null, 'x']), [])
    assert.deepEqual(parsePending(null), [])
    assert.deepEqual(parsePending({}), [])
    assert.equal(parsePending([pendingRow({ friends: 'no' })])[0].friends.length, 0)
    assert.equal(parsePending([pendingRow({ friends: [{ name: 'no id' }] })])[0].friends.length, 0)
  })

  test('the earned list knows a reward that waits for approval', () => {
    const board = parseBoard({ close: [], earned: [{ id: GRANT, contact_id: ADA, name: 'Ada', code: 'RWAAAAAA', status: 'pending', earned_on: '2026-12-14', valid_until: '2027-01-13', reward_kind: 'percent', reward_percent: 10 }] })
    assert.equal(board.earned[0].status, 'pending')
  })
})

describe('the list the owner decides from', () => {
  test('each reward with its friends and the two decisions; nothing to decide says so', async () => {
    const { PendingRewards } = await import('@/app/(app)/rewards/_components/pending-rewards')
    const html = renderToStaticMarkup(h(PendingRewards, { rewards: parsePending([pendingRow()]) }))
    assert.match(html, /To approve/)
    assert.match(html, /Ada Lovelace/)
    assert.match(html, /10% off their next visit/)
    assert.match(html, /The 2 friends/)
    assert.match(html, /Friend A/)
    assert.match(html, /by booking · first visit 13 Dec 2026 · paid 10,000 XAF/)
    assert.match(html, /Friend B[\s\S]*recorded by the team/)
    assert.match(html, />Approve</)
    assert.match(html, />Decline</)
    assert.match(renderToStaticMarkup(h(PendingRewards, { rewards: [] })), /Nothing waits for you\./)
  })
})

describe('the customer’s card while it is looked at', () => {
  const card = { state: 'pending', counted: 3, needed: 3, window_end: null, kind: 'friends', target: null, window_kind: 'none', reward: { kind: 'percent', percent: 10 } }
  const home = (rewards) => ({
    ...parseHome({ timezone: 'UTC', visits: { total: 0, recent: [] }, upcoming: [], offers: [], packages: [] }),
    rewards: parseRewards(rewards),
  })

  test('all counted, and told it is being checked; no code to show', () => {
    const html = renderToStaticMarkup(h(MySpace, { home: home({ cards: [card], available: [] }), language: 'en' }))
    assert.match(html, /3 friends brought → 10% off your next visit/)
    assert.match(html, /All counted: we are checking it, and it is yours once we have\./)
    assert.doesNotMatch(html, /Waiting for you/)
    const fr = renderToStaticMarkup(h(MySpace, { home: home({ cards: [card], available: [] }), language: 'fr' }))
    assert.match(fr, /3 amis amenés → 10 % de réduction sur votre prochaine visite/)
    assert.match(fr, /Tout est compté : nous le vérifions/)
  })

  test('the card is read with its state; a state we do not know is left out', () => {
    assert.equal(parseRewards({ cards: [card], available: [] }).cards[0].state, 'pending')
    assert.equal(parseRewards({ cards: [{ ...card, state: 'wat' }], available: [] }).cards.length, 0)
  })
})

describe('the owner sees who the friends really are, and a reward that waits shows no code', () => {
  test('numbers and business days come through; an event is named; a waiting reward needs no code', () => {
    const [reward] = parsePending([
      pendingRow({
        phone: '+237690000001',
        earned_on: '2026-12-14',
        friends: [
          { contact_id: 'c1', name: 'Friend A', phone: '+237690000002', at: '2026-12-13T23:30:00+00:00', on: '2026-12-14', via: 'booking', paid: 10000, event: null },
          { contact_id: 'c2', name: 'Friend B', phone: null, at: '2026-12-14T09:00:00+00:00', on: '2026-12-14', via: 'event', paid: null, event: 'Open evening' },
        ],
      }),
    ])
    assert.equal(reward.phone, '+237690000001')
    assert.equal(reward.earnedAt, '2026-12-14')
    assert.deepEqual(reward.friends.map((f) => [f.phone, f.at, f.event]), [['+237690000002', '2026-12-14', null], [null, '2026-12-14', 'Open evening']])
    const board = parseBoard({ close: [], earned: [{ id: GRANT, contact_id: ADA, name: 'Ada', code: null, status: 'pending', earned_on: '2026-12-14', valid_until: '2027-01-13', reward_kind: 'percent', reward_percent: 10 }] })
    assert.equal(board.earned.length, 1, 'a reward that waits is listed without a code')
    assert.equal(board.earned[0].code, '')
    const noCode = parseBoard({ close: [], earned: [{ id: GRANT, contact_id: ADA, name: 'Ada', code: null, status: 'available', earned_on: '2026-12-14', valid_until: '2027-01-13', reward_kind: 'percent', reward_percent: 10 }] })
    assert.equal(noCode.earned.length, 0, 'an available one without a code is not a reward')
  })

  test('the owner’s screen names the event a friend came to, and shows the numbers', async () => {
    const { PendingRewards } = await import('@/app/(app)/rewards/_components/pending-rewards')
    const html = renderToStaticMarkup(
      h(PendingRewards, {
        rewards: parsePending([
          pendingRow({ phone: '+237690000001', friends: [{ contact_id: 'c2', name: 'Friend B', phone: '+237690000009', at: '2026-12-14', on: '2026-12-14', via: 'event', paid: null, event: 'Open evening' }] }),
        ]),
      }),
    )
    assert.match(html, /\+237690000001/)
    assert.match(html, /\+237690000009/)
    assert.match(html, /by an event · came to “Open evening” 14 Dec 2026/)
  })

  test('the customer is told what a friend has to pay', () => {
    const r = parseRewards({ cards: [{ state: 'counting', counted: 1, needed: 3, kind: 'friends', min_spend: 5000, reward: { kind: 'percent', percent: 10 } }], available: [] })
    assert.equal(r.cards[0].goal.minSpend, 5000)
    const html = renderToStaticMarkup(h(MySpace, { home: { ...parseHome({ timezone: 'UTC', visits: { total: 0, recent: [] }, upcoming: [], offers: [], packages: [] }), rewards: r }, language: 'en' }))
    assert.match(html, /paying at least/)
  })
})
