// What the team sees of reward rules: the list of rules as sentences, who is close, what was earned, and a
// customer's own panel (npm run test:unit).
import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

import { ContactRewards } from '@/app/(app)/contacts/_components/contact-rewards'
import { EarnedRewards, WhoIsClose } from '@/app/(app)/rewards/_components/rewards-board'
import { RewardsManager } from '@/app/(app)/rewards/_components/rewards-manager'
import { parseBoard } from '@/lib/rewards/format'

const rule = (over = {}) => ({
  id: 'r1',
  active: true,
  startsOn: '2026-12-01',
  validDays: 60,
  terms: { audience: 'customers', kind: 'visits', target: 'Hair', needed: 3, windowKind: 'from_first', windowMonths: 3, calendarPeriod: null, reward: { kind: 'free_item', percent: null, amount: null, item: 'Nails', text: null } },
  ids: { categoryId: 'c1', itemId: null, rewardItemId: 'i1' },
  ...over,
})
const html = (element) => renderToStaticMarkup(element)

describe('the rules', () => {
  test('each rule as a sentence, on or off, with its reward’s life; the owner can add, change and delete', () => {
    const out = html(h(RewardsManager, { rules: [rule(), rule({ id: 'r2', active: false, startsOn: null, terms: { ...rule().terms, audience: 'resellers', kind: 'items', target: 'Laptops', needed: 5, windowKind: 'none', windowMonths: null, reward: { kind: 'percent', percent: 10, amount: null, item: null, text: null } } })], categories: [], items: [], canEdit: true }))
    assert.match(out, /A customer who has 3 Hair visits within 3 months of the first earns a free Nails\./)
    assert.match(out, /A reseller who buys 5 Laptops earns 10% off their next visit\./)
    assert.match(out, /On since 1 Dec 2026/)
    assert.match(out, /Off/)
    assert.match(out, /Reward valid 60 days/)
    assert.match(out, /New rule/)
    assert.match(out, /Edit this rule/)
    assert.match(out, /Delete this rule/)
  })

  test('staff read them and cannot change them', () => {
    const out = html(h(RewardsManager, { rules: [rule()], categories: [], items: [], canEdit: false }))
    assert.match(out, /A customer who has 3 Hair visits/)
    assert.doesNotMatch(out, /New rule|Edit this rule|Delete this rule/)
    assert.match(out, /role="switch"[^>]*(disabled|data-disabled)/)
  })

  test('no rules: an example to start from', () => {
    assert.match(html(h(RewardsManager, { rules: [], categories: [], items: [], canEdit: true })), /No rules yet\. Try: “3 hair visits within 3 months earn a free nails job”/)
  })
})

describe('who is close and what was earned', () => {
  const board = parseBoard({
    close: [{ contact_id: 'c1', name: 'Ada Lovelace', rule_id: 'r1', counted: 2, needed: 3, window_end: '2027-01-31' }, { contact_id: 'c2', name: null, rule_id: 'gone', counted: 1, needed: 4, window_end: null }, { name: 'broken' }],
    earned: [
      { id: 'g1', contact_id: 'c1', name: 'Ada Lovelace', rule_id: 'r1', code: 'RW1A2B3C', status: 'available', earned_at: '2026-12-10T23:30:00Z', earned_on: '2026-12-11', valid_until: '2027-02-08', reward_kind: 'free_item', reward_item_name: 'Nails' },
      { id: 'g2', contact_id: 'c2', name: 'Bo', rule_id: 'r1', code: 'RW000000', status: 'used', earned_at: '2026-11-01T09:00:00Z', valid_until: '2026-12-30', used_at: '2026-11-20T09:00:00Z', reward_kind: 'percent', reward_percent: 15 },
      { id: 'g3', contact_id: 'c2', name: 'Bo', code: 'RW111111', status: 'withdrawn', earned_at: '2026-10-01T09:00:00Z', valid_until: '2026-11-30', withdrawn_reason: 'Given by mistake', reward_kind: 'other', reward_text: 'A coffee' },
      { id: 'g4', status: 'weird' },
    ],
  })

  test('a card with no time limit has no end date (the database says so with null, never "infinity")', () => {
    const odd = parseBoard({ close: [{ contact_id: 'c1', rule_id: 'r1', counted: 1, needed: 3, window_end: 'infinity' }, { contact_id: 'c2', rule_id: 'r1', counted: 1, needed: 3, window_end: '2027-01-31T00:00:00Z' }], earned: [] })
    assert.deepEqual(odd.close.map((row) => row.windowEnd), [null, null])
    assert.equal(board.earned[0].earnedOn, '2026-12-11', 'the day in the business\'s own time zone, not the UTC one')
  })

  test('the board is read defensively', () => {
    assert.equal(board.close.length, 2)
    assert.equal(board.earned.length, 3)
    assert.deepEqual(parseBoard(null), { close: [], earned: [] })
  })

  test('the customers on the way, with the goal and the time left', () => {
    const out = html(h(WhoIsClose, { close: board.close, rules: [rule()] }))
    assert.match(out, /Ada Lovelace/)
    assert.match(out, /3 Hair visits within 3 months of the first/)
    assert.match(out, /2 of 3/)
    assert.match(out, /until 31 Jan 2027/)
    assert.match(out, /href="\/contacts\/c1"/)
    assert.match(html(h(WhoIsClose, { close: [], rules: [] })), /Nobody is on the way yet/)
  })

  test('the rewards earned: waiting ones can be taken back, used and taken-back ones cannot', () => {
    const out = html(h(EarnedRewards, { earned: board.earned }))
    assert.match(out, /A free Nails/)
    assert.match(out, /RW1A2B3C/)
    assert.match(out, /valid until 8 Feb 2027/)
    assert.match(out, /15% off their next visit/)
    assert.match(out, /Taken back/)
    assert.match(out, /Given by mistake/)
    assert.equal((out.match(/>Take back</g) ?? []).length, 1, 'only the waiting reward has the button')
    assert.match(html(h(EarnedRewards, { earned: [] })), /No reward has been earned yet/)
  })
})

describe('a customer’s own panel', () => {
  const grant = (over = {}) => ({ id: 'g1', code: 'RW1A2B3C', status: 'available', earnedOn: '2026-12-10', validUntil: '2027-02-08', usedAt: null, withdrawnReason: null, reward: { kind: 'percent', percent: 10, amount: null, item: null, text: null }, ...over })

  test('where they stand, what they earned, and whether they are a reseller', () => {
    const out = html(
      h(ContactRewards, {
        contactId: 'c1',
        isReseller: true,
        rules: [rule()],
        progress: [{ ruleId: 'r1', state: 'counting', counted: 2, needed: 3, windowEnd: '2027-01-31' }, { ruleId: 'gone', state: 'idle', counted: 0, needed: 1, windowEnd: null }],
        grants: [grant()],
      }),
    )
    assert.match(out, /2 of 3, until 31 Jan 2027/)
    assert.match(out, /A reseller/)
    assert.match(out, /role="switch"[^>]*aria-checked="true"/)
    assert.match(out, /10% off their next visit/)
    assert.match(out, /Take back/)
    assert.doesNotMatch(out, /gone/, 'a rule that is not there any more is not shown')
  })

  test('nothing yet', () => {
    assert.match(html(h(ContactRewards, { contactId: 'c1', isReseller: false, rules: [], progress: [], grants: [] })), /No reward rule applies to them yet/)
  })
})
