// The rewards on the receipt, and the after-a-visit automation's settings and words.
import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { daysText, DEFAULT_FOLLOWUP_CONFIG, followupConfigSchema, readFollowupConfig, storedFollowupConfig } from '@/lib/campaigns/followup'
import { ROUTINE_TYPES, routineTrigger } from '@/lib/campaigns/format'
import { routineFields } from '@/lib/campaigns/mapping'
import { rewardReceiptLines } from '@/lib/rewards/receipt'
import { buildVisitReceiptText } from '@/lib/visits/format'

const CAT = '11111111-1111-4111-8111-111111111111'

describe('the rewards on the receipt', () => {
  const percent = { kind: 'percent', percent: 20, amount: null, item: null, text: null }
  const nails = { kind: 'free_item', percent: null, amount: null, item: 'Gel nails', text: null }
  const goal = { kind: 'visits', target: 'Hair', needed: 3, windowKind: 'from_first', windowMonths: 3, calendarPeriod: null }
  test('a reward waiting, with the code to show and its last day', () => {
    assert.deepEqual(rewardReceiptLines({ waiting: [{ code: 'RWA1B2C3', validUntil: '2027-01-12', terms: percent }], cards: [] }, 'en'), [
      '🎁 20% off your next visit (code RWA1B2C3, until 12 January).',
    ])
    assert.deepEqual(rewardReceiptLines({ waiting: [{ code: 'RWA1B2C3', validUntil: '2027-01-12', terms: nails }], cards: [] }, 'fr'), [
      '🎁 Offert : Gel nails (code RWA1B2C3, jusqu’au 12 janvier).',
    ])
    const three = ['A', 'B', 'C'].map((code) => ({ code, validUntil: '2027-01-12', terms: percent }))
    assert.equal(rewardReceiptLines({ waiting: three, cards: [] }, 'en').length, 2, 'two lines at most')
  })
  test('else the card closest to done, when one is under way', () => {
    const cards = [
      { counted: 1, needed: 3, goal, reward: nails },
      { counted: 4, needed: 5, goal: { ...goal, target: 'Nails', needed: 5, windowKind: 'none', windowMonths: null }, reward: percent },
      { counted: 0, needed: 2, goal, reward: nails },
    ]
    assert.deepEqual(rewardReceiptLines({ waiting: [], cards }, 'en'), ['Reward card: 4/5 (5 Nails visits). Reward: 20% off your next visit.'])
    assert.deepEqual(rewardReceiptLines({ waiting: [], cards: [cards[0]] }, 'fr'), [
      'Carte de récompense : 1/3 (3 visites (Hair) en 3 mois à partir de la première). Récompense : Offert : Gel nails.',
    ])
    assert.deepEqual(rewardReceiptLines({ waiting: [], cards: [cards[2]] }, 'en'), [], 'nothing counted yet: nothing said')
    assert.deepEqual(rewardReceiptLines({ waiting: [], cards: [] }, 'en'), [])
  })
  test('in the receipt, after the aftercare tips', () => {
    const base = {
      businessName: 'Salon Ama',
      customerName: 'Ada',
      completedAt: '2026-12-09T10:00:00Z',
      timeZone: 'Africa/Douala',
      items: [{ item_name: 'Knotless braids', quantity: 1, unit_price: 15000 }],
      subtotalAmount: 15000,
      discountAmount: 0,
      amountPaid: 15000,
      paymentMethod: 'cash',
      aftercareNotes: ['Sleep with a satin scarf.'],
      language: 'en',
    }
    const text = buildVisitReceiptText({ ...base, rewardLines: ['Reward card: 4/5 (5 Nails visits). Reward: 20% off your next visit.'] })
    assert.ok(text.indexOf('Sleep with a satin scarf.') < text.indexOf('Reward card: 4/5'), text)
    assert.ok(text.trimEnd().endsWith('Thank you for visiting us!'))
    assert.doesNotMatch(buildVisitReceiptText({ ...base, rewardLines: [] }), /Reward/)
    assert.doesNotMatch(buildVisitReceiptText(base), /Reward/)
  })
  test('the reward used on the visit is on its discount line', () => {
    const text = buildVisitReceiptText({
      businessName: 'S', customerName: 'A', completedAt: '2026-12-09T10:00:00Z', timeZone: 'UTC',
      items: [{ item_name: 'Braids', quantity: 1, unit_price: 10000 }], subtotalAmount: 10000, discountAmount: 2000, offerCode: 'RWA1B2C3', amountPaid: 8000, paymentMethod: 'cash',
    })
    assert.match(text, /Discount \(RWA1B2C3\): -/)
  })
})

describe('the after-a-visit automation', () => {
  test('settings: read, checked, stored without empty lists', () => {
    assert.deepEqual(readFollowupConfig(null), DEFAULT_FOLLOWUP_CONFIG)
    assert.deepEqual(readFollowupConfig({ days: 42, category_ids: [CAT, 3], skip_if_back: false }), { days: 42, category_ids: [CAT], item_ids: [], skip_if_back: false, with_products: false })
    assert.deepEqual(storedFollowupConfig({ days: 1, category_ids: [], item_ids: [], skip_if_back: true }), { days: 1, skip_if_back: true })
    assert.deepEqual(storedFollowupConfig({ days: 7, category_ids: [CAT, CAT], item_ids: [], skip_if_back: true }), { days: 7, category_ids: [CAT], skip_if_back: true })
    assert.ok(followupConfigSchema.safeParse({ days: 42, category_ids: [CAT], item_ids: [], skip_if_back: true }).success)
    for (const days of [0, 366, 1.5]) assert.ok(!followupConfigSchema.safeParse({ ...DEFAULT_FOLLOWUP_CONFIG, days }).success, String(days))
    assert.ok(!followupConfigSchema.safeParse({ ...DEFAULT_FOLLOWUP_CONFIG, item_ids: ['nope'] }).success)
  })
  test('in words', () => {
    assert.deepEqual([1, 7, 14, 42, 45, 100].map(daysText), ['1 day', '7 days', '2 weeks', '6 weeks', '45 days', '100 days'])
    assert.equal(ROUTINE_TYPES.visit_followup.label, 'After a visit')
    const routine = { type: 'visit_followup', send_time: '10:00:00', offset_hours: null, followup_config: { days: 42, category_ids: [CAT], skip_if_back: true } }
    assert.equal(
      routineTrigger(routine, 'Africa/Douala', 'Braids'),
      'Every day at 10:00 (Africa/Douala), 6 weeks after a visit with Braids, once per visit (not if they came back or have a booking coming up)',
    )
    assert.equal(
      routineTrigger({ ...routine, followup_config: { days: 1, skip_if_back: false } }, 'UTC'),
      'Every day at 10:00 (UTC), 1 day after a visit with a service, once per visit',
    )
  })
  test('what its template can use', () => {
    const fields = routineFields('visit_followup').map((f) => f.field)
    for (const field of ['visit_services', 'visit_date', 'aftercare_notes', 'first_name', 'business_name']) assert.ok(fields.includes(field), field)
    assert.ok(!routineFields('birthday').some((f) => f.field === 'aftercare_notes'))
  })
})
