// The loyalty card on the receipt, and the after-a-visit automation's settings and words.
import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { daysText, DEFAULT_FOLLOWUP_CONFIG, followupConfigSchema, readFollowupConfig, storedFollowupConfig } from '@/lib/campaigns/followup'
import { ROUTINE_TYPES, routineTrigger } from '@/lib/campaigns/format'
import { routineFields } from '@/lib/campaigns/mapping'
import { buildVisitReceiptText, loyaltyLine } from '@/lib/visits/format'

const CAT = '11111111-1111-4111-8111-111111111111'

describe('the loyalty card on the receipt', () => {
  const card = { enabled: true, every: 6, discount_percent: 20, visits: 3, reward_code: null, reward_valid_until: null }
  test('how far the customer is, or the reward waiting', () => {
    assert.equal(loyaltyLine(card, false), 'Loyalty card: 3/5 visits. Your 6th visit: 20% off.')
    assert.equal(loyaltyLine(card, true), 'Carte de fidélité : 3/5 visites. Votre 6e visite : -20 %.')
    const waiting = { ...card, visits: null, reward_code: 'FIDA1B2C', reward_valid_until: '2027-01-12' }
    assert.equal(loyaltyLine(waiting, false), '🎁 Your next visit: 20% off (code FIDA1B2C, until 12 January).')
    assert.equal(loyaltyLine(waiting, true), '🎁 Votre prochaine visite : -20 % (code FIDA1B2C, jusqu’au 12 janvier).')
    assert.equal(loyaltyLine({ ...card, enabled: false }, false), null, 'the card off: nothing')
    assert.equal(loyaltyLine({ ...waiting, enabled: false }, false)?.startsWith('🎁'), true, 'a reward earned before it was switched off still shows')
    // Full without its reward yet (it was off, N was lowered, or the reward expired): given at the next check-in.
    assert.equal(loyaltyLine({ ...card, visits: 5 }, false), 'Loyalty card full: your next visit gets 20% off.')
    assert.equal(loyaltyLine({ ...card, every: 3, visits: 7 }, true), 'Carte de fidélité complète : votre prochaine visite, -20 %.')
    assert.equal(loyaltyLine({ ...card, visits: 4 }, false), 'Loyalty card: 4/5 visits. Your 6th visit: 20% off.')
  })
  test('ordinals', () => {
    const nth = (every) => loyaltyLine({ ...card, every, visits: 0 }, false).match(/Your (\S+) visit/)[1]
    assert.deepEqual([2, 3, 4, 11, 12, 13, 21, 22, 23].map(nth), ['2nd', '3rd', '4th', '11th', '12th', '13th', '21st', '22nd', '23rd'])
    assert.match(loyaltyLine({ ...card, every: 2, visits: 0 }, true), /Votre 2e visite/)
  })
  test('in the receipt, after the aftercare tips', () => {
    const text = buildVisitReceiptText({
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
      loyalty: card,
      language: 'en',
    })
    assert.ok(text.indexOf('Sleep with a satin scarf.') < text.indexOf('Loyalty card: 3/5 visits.'), text)
    assert.ok(text.trimEnd().endsWith('Thank you for visiting us!'))
    const without = buildVisitReceiptText({ ...{ businessName: 'S', customerName: 'A', completedAt: '2026-12-09T10:00:00Z', timeZone: 'UTC', items: [], subtotalAmount: null, discountAmount: 0, amountPaid: null, paymentMethod: null }, loyalty: null })
    assert.doesNotMatch(without, /Loyalty/)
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
