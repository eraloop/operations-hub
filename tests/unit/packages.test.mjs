// Prepaid packages: the words and rules, the team's actions and the floor's loader with doubles (npm run test:unit).
import assert from 'node:assert/strict'
import { before, beforeEach, describe, test } from 'node:test'

import { contextText } from '@/lib/assistant/instructions'
import {
  offerSummary,
  PACKAGE_REFUSALS,
  packageCovers,
  packageReceiptLine,
  packageSoldText,
  packageState,
  validity,
} from '@/lib/packages/format'
import { buildVisitReceiptText } from '@/lib/visits/format'

import { reset, state } from '../mocks/state.mjs'
import { forgetSent } from '../mocks/whatsapp-outbox.mjs'

const CONTACT = 'c1000000-0000-4000-8000-000000000001'
const PKG = 'f1000000-0000-4000-8000-000000000001'
const OFFER = 'f2000000-0000-4000-8000-000000000002'
const ITEM = 'a1000000-0000-4000-8000-000000000001'
const CATEGORY = 'ca000000-0000-4000-8000-000000000001'

describe('the rules and words', () => {
  test('state: cancelled, then used up, then expired, else active', () => {
    const base = { cancelledAt: null, usesUsed: 2, usesTotal: 5, expiresOn: '2026-12-20' }
    assert.equal(packageState(base, '2026-12-10'), 'active')
    assert.equal(packageState({ ...base, expiresOn: '2026-12-09' }, '2026-12-10'), 'expired')
    assert.equal(packageState({ ...base, expiresOn: '2026-12-10' }, '2026-12-10'), 'active', 'its last day still counts')
    assert.equal(packageState({ ...base, usesUsed: 5, expiresOn: '2026-12-01' }, '2026-12-10'), 'used_up')
    assert.equal(packageState({ ...base, cancelledAt: '2026-12-02T10:00:00Z' }, '2026-12-10'), 'cancelled')
  })

  test('what a package pays for: services only, its own one or one of its category', () => {
    const one = { catalogItemId: ITEM, categoryId: null }
    const any = { catalogItemId: null, categoryId: CATEGORY }
    assert.equal(packageCovers(one, { item_type: 'service', catalog_item_id: ITEM, category_id: CATEGORY }), true)
    assert.equal(packageCovers(one, { item_type: 'service', catalog_item_id: 'other', category_id: CATEGORY }), false)
    assert.equal(packageCovers(any, { item_type: 'service', catalog_item_id: 'other', category_id: CATEGORY }), true)
    assert.equal(packageCovers(any, { item_type: 'product', catalog_item_id: 'other', category_id: CATEGORY }), false)
    assert.equal(packageCovers(any, { item_type: 'service', catalog_item_id: null, category_id: null }), false, 'a custom line')
  })

  test('summaries for the team', () => {
    assert.equal(offerSummary({ uses: 5, priceAmount: 80000, validDays: 180 }), '5 uses · 80,000 XAF · 6 months')
    assert.equal(validity(365), '1 year')
    assert.equal(validity(730), '2 years')
    assert.equal(validity(45), '45 days')
    assert.equal(validity(30), '1 month')
  })

  test('the receipt line and the confirmation, in English and French', () => {
    const pkg = { name: '5 knotless', usesLeft: 3, usesTotal: 5, expiresOn: '2027-06-12' }
    assert.equal(packageReceiptLine(pkg, 'en'), 'Package “5 knotless”: 3 of 5 left, until 12 June 2027.')
    assert.equal(packageReceiptLine(pkg, 'fr'), 'Forfait « 5 knotless » : il vous reste 3 sur 5, jusqu’au 12 juin 2027.')
    assert.equal(packageReceiptLine({ ...pkg, usesLeft: 0 }, 'en'), 'Package “5 knotless”: all used. Thank you!')
    const sold = { name: '5 knotless', usesTotal: 5, expiresOn: '2027-06-12', pricePaid: 80000 }
    assert.equal(
      packageSoldText(sold, 'Salon Ama', 'en'),
      'Thank you! Your package “5 knotless” is ready: 5 visits, valid until 12 June 2027 (80,000 XAF paid). Those visits are already paid for. — Salon Ama',
    )
    assert.match(packageSoldText(sold, null, 'fr'), /^Merci ! Votre forfait « 5 knotless » est prêt : 5 séances, valable jusqu’au 12 juin 2027 \(80[\s ]000 FCFA payés\)/)
  })

  test('every refusal of the database has words for the team', () => {
    for (const hint of ['package_unusable', 'package_not_covering', 'package_expired', 'package_used_up']) assert.ok(PACKAGE_REFUSALS[hint], hint)
  })

  test('the receipt: what packages paid, and what is left', () => {
    const text = buildVisitReceiptText({
      businessName: 'Salon Ama',
      customerName: 'Ama',
      completedAt: '2026-12-10T10:00:00Z',
      timeZone: 'UTC',
      items: [
        { item_name: 'Knotless', quantity: 1, unit_price: 20000 },
        { item_name: 'Braid spray', quantity: 1, unit_price: 3500 },
      ],
      subtotalAmount: 23500,
      packageAmount: 20000,
      packageLines: ['Package “5 knotless”: 3 of 5 left, until 12 June 2027.'],
      discountAmount: 0,
      amountPaid: 3500,
      paymentMethod: 'cash',
      language: 'en',
    })
    assert.match(text, /Subtotal: 23,500 XAF\nPaid by package: -20,000 XAF\nTotal paid: 3,500 XAF \(Cash\)/)
    assert.match(text, /\n\nPackage “5 knotless”: 3 of 5 left, until 12 June 2027\.\n/)
    assert.doesNotMatch(text, /Discount/)
  })

  test('the assistant knows the customer’s packages', () => {
    const text = contextText({
      now: new Date('2026-12-10T10:00:00Z'),
      timeZone: 'UTC',
      language: 'en',
      hours: {},
      customer: {
        visits: 2,
        lastVisitAt: null,
        lastService: null,
        packages: [
          { name: '5 knotless', covers: 'Knotless', category: false, left: 3, total: 5, until: '2027-06-12' },
          { name: '3 any braids', covers: 'Braids', category: true, left: 1, total: 3, until: '2027-03-01' },
        ],
      },
      bookings: [],
      firstReply: false,
    })
    assert.match(text, /- Prepaid package "5 knotless" for "Knotless": 3 of 5 visits left, for visits up to Saturday 12 June 2027\./)
    assert.match(text, /- Prepaid package "3 any braids" for any service of the category "Braids": 1 of 3 visits left/)
  })
})

describe('the team’s actions (doubles)', () => {
  let contacts
  let catalog
  let visits
  let authState
  let refreshed
  before(async () => {
    contacts = await import('@/app/(app)/contacts/package-actions')
    catalog = await import('@/app/(app)/catalog/package-actions')
    visits = await import('@/app/(app)/visits/actions')
    ;({ authState } = await import('./review-mocks/review-auth.mjs'))
    ;({ refreshed } = await import('./review-mocks/review-next-cache.mjs'))
  })
  beforeEach(() => {
    reset()
    forgetSent()
    refreshed.count = 0
    authState.role = 'staff'
    state.tables.business_settings = () => ({ data: [{ business_name: 'Salon Ama', customer_language: 'en' }], error: null })
    state.rpc.ensure_conversation = () => ({ data: 'conv-1', error: null })
  })
  const soldRow = { id: PKG, name: '5 knotless', uses_total: 5, expires_on: '2027-06-12', price_paid: 80000 }
  const sell = (patch = {}) =>
    contacts.sellPackageAction({ contactId: CONTACT, packageId: OFFER, pricePaid: 80000, paymentMethod: 'mtn_momo', paymentReference: 'MP1', tellCustomer: true, ...patch })

  test('selling: the database makes it; a customer who wrote today gets the confirmation on WhatsApp, once', async () => {
    let asked = null
    state.rpc.sell_package = (args) => ((asked = args), { data: [soldRow], error: null })
    state.tables.contacts = () => ({ data: [{ id: CONTACT, phone_e164: '+237690000001', whatsapp_user_id: null, last_customer_message_at: new Date().toISOString() }], error: null })
    const result = await sell()
    assert.equal(result.ok, true, result.message)
    assert.deepEqual(asked, { p_contact_id: CONTACT, p_package_id: OFFER, p_price_paid: 80000, p_payment_method: 'mtn_momo', p_payment_reference: 'MP1' })
    assert.equal(result.data.message.sent, true)
    assert.equal(state.sent.length, 1)
    assert.equal(state.sent[0].dedupeKey, `package:sold:${PKG}`)
    assert.match(state.sent[0].content, /^Thank you! Your package “5 knotless” is ready/)
    assert.equal(refreshed.count, 1)
  })

  test('selling to a customer who has not written lately: the text comes back to send by hand', async () => {
    state.rpc.sell_package = () => ({ data: [soldRow], error: null })
    state.tables.contacts = () => ({ data: [{ id: CONTACT, phone_e164: '+237690000001', whatsapp_user_id: null, last_customer_message_at: null }], error: null })
    const result = await sell()
    assert.equal(result.data.message.sent, false)
    assert.ok(result.data.message.waUrl.startsWith('https://wa.me/237690000001?text=Thank%20you!'))
    assert.equal(state.sent.length, 0)
    const quiet = await sell({ tellCustomer: false })
    assert.equal(quiet.data.message, null)
  })

  test('selling refused: a package no longer sold, bad input', async () => {
    state.rpc.sell_package = () => ({ data: null, error: { code: 'P0002', message: 'Package not found' } })
    const gone = await sell()
    assert.equal(gone.ok, false)
    assert.match(gone.message, /not sold any more/)
    state.rpc.sell_package = () => assert.fail('invalid input sent')
    assert.equal((await sell({ pricePaid: -5 })).ok, false)
    assert.equal((await sell({ packageId: 'nope' })).ok, false)
    assert.equal((await sell({ paymentMethod: 'gold' })).ok, false)
  })

  test('cancelling and moving the last day: the owner only', async () => {
    state.rpc.cancel_customer_package = () => assert.fail('staff cancelled')
    assert.equal((await contacts.cancelPackageAction({ id: PKG, note: 'refund', refundedAmount: 0 })).ok, false)
    assert.equal((await contacts.setPackageExpiryAction({ id: PKG, expiresOn: '2027-12-01' })).ok, false)
    authState.role = 'owner'
    let asked = null
    state.rpc.cancel_customer_package = (args) => ((asked = args), { data: true, error: null })
    const cancelled = await contacts.cancelPackageAction({ id: PKG, note: '  refunded by MoMo ', refundedAmount: 48000 })
    assert.equal(cancelled.ok, true)
    assert.deepEqual(asked, { p_customer_package_id: PKG, p_refunded_amount: 48000, p_note: 'refunded by MoMo' })
    assert.equal((await contacts.cancelPackageAction({ id: PKG, note: 'x', refundedAmount: -1 })).ok, false)
    // How the refund was paid is kept by its own function (the end-of-day count follows it); nothing refunded, nothing to say.
    const methods = []
    state.rpc.set_package_refund_method = (args) => (methods.push(args), { data: true, error: null })
    const byMomo = await contacts.cancelPackageAction({ id: PKG, note: '', refundedAmount: 48000, refundMethod: 'mtn_momo' })
    assert.deepEqual([byMomo.ok, byMomo.data], [true, { warning: null }])
    assert.deepEqual(methods, [{ p_customer_package_id: PKG, p_method: 'mtn_momo' }])
    await contacts.cancelPackageAction({ id: PKG, note: '', refundedAmount: 0, refundMethod: 'mtn_momo' })
    await contacts.cancelPackageAction({ id: PKG, note: '', refundedAmount: 48000 })
    assert.equal(methods.length, 1, 'nothing refunded, or no way said: not asked')
    state.rpc.cancel_customer_package = () => ({ data: false, error: null })
    await contacts.cancelPackageAction({ id: PKG, note: '', refundedAmount: 48000, refundMethod: 'cash' })
    assert.equal(methods.length, 1, 'cancelled already: nothing more is said about it')
    state.rpc.cancel_customer_package = () => ({ data: true, error: null })
    state.rpc.set_package_refund_method = () => ({ data: null, error: { code: 'XX000', message: 'raw words' } })
    const lost = await contacts.cancelPackageAction({ id: PKG, note: '', refundedAmount: 48000, refundMethod: 'cash' })
    assert.equal(lost.ok, true, 'the cancellation stands')
    assert.match(lost.data.warning, /how the refund was paid could not be kept/)
    assert.doesNotMatch(lost.data.warning, /raw words/)
    assert.equal((await contacts.cancelPackageAction({ id: PKG, note: '', refundedAmount: 1, refundMethod: 'gold' })).ok, false, 'a way of paying that is not one')
    assert.equal((await contacts.setPackageExpiryAction({ id: PKG, expiresOn: '2027-02-30' })).ok, false, 'not a day')
    state.rpc.set_customer_package_expiry = () => ({ data: null, error: { code: '22023', message: 'out of range' } })
    const late = await contacts.setPackageExpiryAction({ id: PKG, expiresOn: '2031-01-01' })
    assert.equal(late.ok, false)
    assert.ok(late.fieldErrors?.expiresOn)
    assert.equal((await contacts.setPackageExpiryAction({ id: PKG, expiresOn: '1/12/2027' })).ok, false)
  })

  test('setting up packages: the owner; one service or one category', async () => {
    const input = { name: '5 knotless', covers: 'item', catalogItemId: ITEM, categoryId: CATEGORY, uses: 5, priceAmount: 80000, validDays: 180, isActive: true }
    state.tables.packages = () => assert.fail('staff saved a package')
    assert.equal((await catalog.savePackage(input)).ok, false)
    authState.role = 'owner'
    let saved = null
    state.tables.packages = (op) => ((saved = op.values), { data: [{ id: OFFER }], error: null })
    assert.equal((await catalog.savePackage(input)).ok, true)
    assert.deepEqual(saved, { name: '5 knotless', catalog_item_id: ITEM, category_id: null, uses: 5, price_amount: 80000, valid_days: 180, is_active: true })
    await catalog.savePackage({ ...input, covers: 'category' })
    assert.deepEqual([saved.catalog_item_id, saved.category_id], [null, CATEGORY])
    assert.equal((await catalog.savePackage({ ...input, covers: 'category', categoryId: null })).ok, false, 'nothing to pay for')
    assert.equal((await catalog.savePackage({ ...input, uses: 0 })).ok, false)
    assert.equal((await catalog.savePackage({ ...input, validDays: 2000 })).ok, false)
  })

  test('checkout: each line carries its package; a refusal is said in the team’s words', async () => {
    let lines = null
    state.rpc.save_staff_visit = (args) => ((lines = args.p_items), { data: null, error: { code: '23514', hint: 'package_used_up', message: 'The package has no uses left for this' } })
    const result = await visits.saveVisit({
      contactId: CONTACT,
      status: 'completed',
      items: [{ catalog_item_id: ITEM, item_type: 'service', item_name: 'Knotless', quantity: 1, unit_price: 20000, customer_package_id: PKG }],
      requestNotes: '',
      staffNotes: '',
    })
    assert.equal(result.ok, false)
    assert.equal(result.message, PACKAGE_REFUSALS.package_used_up)
    assert.equal(lines[0].customer_package_id, PKG)
  })
})

describe('the floor’s packages (doubles)', () => {
  let data
  before(async () => {
    data = await import('@/lib/data/packages')
  })
  beforeEach(() => reset())

  test('several customers at once, counted by the database, grouped by customer', async () => {
    const { client } = await import('../mocks/state.mjs')
    let asked = null
    state.rpc.contacts_packages = (args) => (
      (asked = args),
      {
        data: [
          { contact_id: CONTACT, id: 'p1', name: '5 knotless', catalog_item_id: ITEM, category_id: null, covers: 'Knotless', uses_total: 5, uses_used: 2, uses_left: 3, expires_on: '2027-01-01', state: 'active', price_paid: 80000, sold_at: '2026-12-01T10:00:00Z', cancelled_at: null },
          { contact_id: CONTACT, id: 'p2', name: 'Old', catalog_item_id: ITEM, category_id: null, covers: 'Knotless', uses_total: 2, uses_used: 0, uses_left: 2, expires_on: '2026-12-01', state: 'expired', price_paid: 1000, sold_at: '2026-10-01T10:00:00Z', cancelled_at: null },
        ],
        error: null,
      }
    )
    const byContact = await data.packagesForCustomers(client, [CONTACT, CONTACT])
    assert.deepEqual(asked, { p_contact_ids: [CONTACT] })
    const [p1, p2] = byContact.get(CONTACT)
    assert.deepEqual([p1.usesLeft, p1.state, p2.state], [3, 'active', 'expired'])
    assert.deepEqual(await data.packagesForCustomers(client, []), new Map())
  })
})
