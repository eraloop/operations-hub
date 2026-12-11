// Stock by unit: the words, the receipt, the team's actions, the checkout's lines and refusals, the loaders, with doubles (npm run test:unit).
import assert from 'node:assert/strict'
import { before, beforeEach, describe, test } from 'node:test'

import { buildVisitReceiptText } from '@/lib/visits/format'
import { UNIT_REFUSALS, underWarranty, unitOption, unitReceiptLine, unitSummary } from '@/lib/units/format'

import { reset, state } from '../mocks/state.mjs'

process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://proj.supabase.co'
const BIZ = '0b000000-0000-4000-8000-0000000000b1'
const PHOTO = `https://proj.supabase.co/storage/v1/object/public/social-media/${BIZ}/catalog/x.jpg`
const PRODUCT = 'c7c00000-0000-4000-8000-0000000000a1'
const UNIT = 'c7c00000-0000-4000-8000-0000000000d1'
const CONTACT = 'c7c00000-0000-4000-8000-000000000001'

describe('the words', () => {
  test('a unit in a line, and as an option to sell', () => {
    const unit = { grade: 'a', batteryHealth: 92, specs: 'i7 · 16 GB · 512 GB', serial: '5CG1234XYZ' }
    assert.equal(unitSummary(unit), 'Grade A · battery 92% · i7 · 16 GB · 512 GB · S/N 5CG1234XYZ')
    assert.equal(unitSummary({ grade: 'new', batteryHealth: null, specs: null, serial: null }), 'New')
    assert.equal(unitOption({ ...unit, productName: 'HP EliteBook 840 G5', price: 185000 }), 'HP EliteBook 840 G5 · Grade A · battery 92% · i7 · 16 GB · 512 GB · S/N 5CG1234XYZ · 185,000 XAF')
    assert.equal(unitOption({ ...unit, productName: 'HP', price: null }), 'HP · Grade A · battery 92% · i7 · 16 GB · 512 GB · S/N 5CG1234XYZ')
  })

  test('warranty: its last day included', () => {
    assert.equal(underWarranty('2027-03-10', '2027-03-10'), true)
    assert.equal(underWarranty('2027-03-09', '2027-03-10'), false)
    assert.equal(underWarranty(null, '2027-03-10'), false)
  })

  test('the receipt: serial number and warranty under the item, in English and French', () => {
    assert.equal(unitReceiptLine({ serial: '5CG1234XYZ', warrantyUntil: '2027-03-10' }, 'en'), 'S/N 5CG1234XYZ · warranty until Wednesday 10 March 2027')
    assert.equal(unitReceiptLine({ serial: '5CG1234XYZ', warrantyUntil: '2027-03-10' }, 'fr'), 'N° de série 5CG1234XYZ · garantie jusqu’au mercredi 10 mars 2027')
    assert.equal(unitReceiptLine({ serial: null, warrantyUntil: null }, 'en'), null)
    const text = buildVisitReceiptText({
      businessName: 'Laptops L',
      customerName: 'Kofi',
      completedAt: '2026-12-10T10:00:00Z',
      timeZone: 'UTC',
      items: [
        { item_name: 'HP EliteBook 840 G5', quantity: 1, unit_price: 185000, detail: 'S/N 5CG1234XYZ · warranty until Wednesday 10 March 2027' },
        { item_name: 'Laptop bag', quantity: 1, unit_price: 8000 },
      ],
      subtotalAmount: 193000,
      discountAmount: 0,
      amountPaid: 193000,
      paymentMethod: 'cash',
      language: 'en',
    })
    assert.match(text, /• HP EliteBook 840 G5 — 185,000 XAF\n {2}S\/N 5CG1234XYZ · warranty until Wednesday 10 March 2027\n• Laptop bag — 8,000 XAF\n/)
  })

  test('every refusal of the checkout has words for the team', () => {
    for (const hint of ['unit_sold', 'unit_withdrawn', 'unit_mismatch', 'unit_twice', 'unit_required']) assert.ok(UNIT_REFUSALS[hint], hint)
  })
})

describe('the team (doubles)', () => {
  let units
  let catalog
  let visits
  let data
  let authState
  before(async () => {
    units = await import('@/app/(app)/catalog/unit-actions')
    catalog = await import('@/app/(app)/catalog/actions')
    visits = await import('@/app/(app)/visits/actions')
    data = await import('@/lib/data/units')
    ;({ authState } = await import('./review-mocks/review-auth.mjs'))
  })
  beforeEach(() => {
    reset()
    authState.role = 'staff'
  })

  const unitInput = (patch = {}) => ({
    productId: PRODUCT,
    serial: ' 5CG1234XYZ ',
    grade: 'a',
    batteryHealth: 92,
    specs: 'i7 · 16 GB',
    notes: '',
    priceAmount: null,
    imageUrls: [PHOTO],
    receivedOn: '2026-12-10',
    ...patch,
  })

  test('staff add a unit; blanks are none; refusals in words', async () => {
    let written = null
    state.tables.product_units = (op) => ((written = op), { data: [{ id: UNIT }], error: null })
    let result = await units.saveUnitAction(unitInput())
    assert.equal(result.ok, true, result.message)
    assert.equal(written.action, 'insert')
    assert.deepEqual(written.values, {
      catalog_item_id: PRODUCT,
      serial: '5CG1234XYZ',
      grade: 'a',
      battery_health: 92,
      specs: 'i7 · 16 GB',
      notes: null,
      price_amount: null,
      image_urls: unitInput().imageUrls,
      received_on: '2026-12-10',
    })
    state.tables.product_units = () => ({ data: null, error: { code: '23505', message: 'duplicate' } })
    result = await units.saveUnitAction(unitInput())
    assert.deepEqual([result.ok, result.fieldErrors], [false, { serial: 'Already in stock or sold' }])
    state.tables.product_units = () => ({ data: null, error: { code: '23514', hint: 'not_tracked', message: 'x' } })
    result = await units.saveUnitAction(unitInput())
    assert.match(result.message, /not tracked by unit/)
    for (const bad of [
      { grade: 'z' },
      { batteryHealth: 101 },
      { imageUrls: Array(7).fill(PHOTO) },
      { receivedOn: 'soon' },
      // Only photos of the business's own catalog folder.
      { imageUrls: ['https://tracker.example/pixel.jpg'] },
      { imageUrls: [PHOTO.replace(BIZ, 'c7000000-0000-4000-8000-000000000007')] },
      { imageUrls: ['javascript:alert(1)'] },
    ]) {
      assert.equal((await units.saveUnitAction(unitInput(bad))).ok, false, JSON.stringify(bad))
    }
    // An edit of one gone meanwhile.
    state.tables.product_units = () => ({ data: [], error: null })
    result = await units.saveUnitAction(unitInput({ id: UNIT }))
    assert.equal(result.message, 'Unit not found. Reload the page.')
  })

  test('kept back and back on sale; never one sold', async () => {
    let written = null
    state.tables.product_units = (op) => ((written = op), { data: [{ status: 'withdrawn' }], error: null })
    let result = await units.setUnitWithdrawnAction(UNIT, true)
    assert.deepEqual([result.ok, result.message, written.values], [true, 'Kept back: not offered for sale.', { withdrawn: true }])
    assert.ok(written.filters.some((f) => f[0] === 'is' && f[1] === 'sold_at' && f[2] === null), 'not a sold one')
    state.tables.product_units = () => ({ data: [], error: null })
    result = await units.setUnitWithdrawnAction(UNIT, true)
    assert.deepEqual([result.ok, result.message], [false, 'This unit was sold meanwhile, or is gone.'])
  })

  test('only the owner deletes; never one on a visit or sold', async () => {
    let result = await units.deleteUnitAction(UNIT)
    assert.equal(result.ok, false, 'staff')
    authState.role = 'owner'
    state.tables.product_units = () => ({ data: null, error: { code: '23001', message: 'restrict' } })
    result = await units.deleteUnitAction(UNIT)
    assert.match(result.message, /on a visit: keep it back/)
    // Nothing deleted: sold (still there), or gone already.
    state.tables.product_units = (op) => ({ data: op.action === 'delete' ? [] : [{ status: 'sold' }], error: null })
    result = await units.deleteUnitAction(UNIT)
    assert.deepEqual([result.ok, result.message], [false, 'A unit sold is kept with its sale.'])
    state.tables.product_units = () => ({ data: [], error: null })
    result = await units.deleteUnitAction(UNIT)
    assert.deepEqual([result.ok, result.message], [true, 'This unit was already deleted.'])
    state.tables.product_units = () => ({ data: [{ id: UNIT }], error: null })
    result = await units.deleteUnitAction(UNIT)
    assert.deepEqual([result.ok, result.message], [true, 'Unit deleted.'])
  })

  test('a product tracked by unit: no stock to set by hand, its warranty kept; untracked only without units unsold', async () => {
    authState.role = 'owner'
    let written = null
    state.tables.catalog_items = (op) => ((written = op), { data: [{ id: PRODUCT }], error: null })
    const item = {
      categoryId: PRODUCT,
      itemType: 'product',
      name: 'HP EliteBook 840 G5',
      description: '',
      imageUrls: [],
      priceDisplay: 'fixed',
      priceAmount: 180000,
      durationMins: null,
      bufferMins: 0,
      visibleOnCheckin: false,
      bookableOnWhatsapp: false,
      inStock: false,
      stockQuantity: 12,
      sortOrder: 0,
      isActive: true,
    }
    let result = await catalog.saveCatalogItem({ ...item, trackedByUnit: true, warrantyDays: 90 })
    assert.equal(result.ok, true, result.message)
    assert.equal(written.values.tracked_by_unit, true)
    assert.equal(written.values.stock_quantity, null)
    assert.equal(written.values.warranty_days, 90)
    result = await catalog.saveCatalogItem({ ...item, trackedByUnit: false, warrantyDays: 90 })
    assert.equal(written.values.warranty_days, null, 'no warranty kept without units')
    assert.equal(written.values.stock_quantity, 12)
    state.tables.catalog_items = () => ({ data: null, error: { code: '23514', hint: 'has_units', message: 'x' } })
    result = await catalog.saveCatalogItem({ ...item, id: PRODUCT, trackedByUnit: false })
    assert.deepEqual(result.fieldErrors, { trackedByUnit: 'Has units' })
  })

  test('checkout: each line’s unit goes to the database; its refusals come back in words', async () => {
    let asked = null
    state.rpc.save_staff_visit = (args) => ((asked = args), { data: 'v-1', error: null })
    const line = { catalog_item_id: PRODUCT, item_type: 'product', item_name: 'HP', quantity: 1, unit_price: 185000, product_unit_id: UNIT }
    let result = await visits.saveVisit({ contactId: CONTACT, status: 'completed', items: [line], requestNotes: '', staffNotes: '' })
    assert.equal(result.ok, true, result.message)
    assert.equal(asked.p_items[0].product_unit_id, UNIT)
    for (const hint of ['unit_sold', 'unit_required', 'unit_withdrawn']) {
      state.rpc.save_staff_visit = () => ({ data: null, error: { code: '23514', hint, message: 'x' } })
      result = await visits.saveVisit({ contactId: CONTACT, status: 'completed', items: [line], requestNotes: '', staffNotes: '' })
      assert.equal(result.message, UNIT_REFUSALS[hint])
    }
    state.tables.visits = () => ({ data: null, error: { code: '23514', hint: 'unit_required', message: 'x' } })
    result = await visits.transitionVisitStatus('7e000000-0000-4000-8000-000000000001', 'completed')
    assert.equal(result.message, `${UNIT_REFUSALS.unit_required} Open the checkout to complete this visit.`)
    // Completing an appointment completes its visit: the same words.
    const appointments = await import('@/app/(app)/appointments/actions')
    state.tables.appointments = (op) =>
      op.action === 'update' ? { data: null, error: { code: '23514', hint: 'unit_required', message: 'Choose which unit is sold' } } : { data: [{ status: 'in_progress' }], error: null }
    result = await appointments.setAppointmentStatus('7e000000-0000-4000-8000-000000000002', 'completed', false)
    assert.equal(result.message, `${UNIT_REFUSALS.unit_required} Open the visit's checkout (Visits) to complete it.`)
  })

  test('the loaders: a unit without its own price sells at the product’s; a customer’s units; by id', async () => {
    const { client } = await import('../mocks/state.mjs')
    const row = (patch) => ({
      id: UNIT,
      catalog_item_id: PRODUCT,
      serial: 'EB-001',
      grade: 'a',
      battery_health: 92,
      specs: 'i7',
      notes: null,
      price_amount: null,
      image_urls: [],
      withdrawn: false,
      status: 'available',
      received_on: '2026-12-01',
      sold_at: null,
      sold_price: null,
      sold_contact_id: null,
      sold_visit_id: null,
      warranty_until: null,
      product: { name: 'HP EliteBook', price_amount: 180000 },
      ...patch,
    })
    state.tables.product_units = (op) =>
      op.filters.some((f) => f[0] === 'eq' && f[1] === 'status' && f[2] === 'sold')
        ? { data: [row({ id: 'sold-1', status: 'sold', sold_at: '2026-12-05T10:00:00Z', sold_price: 175000 })], error: null }
        : { data: [row({}), row({ id: 'own', price_amount: 190000 })], error: null }
    const list = await data.listUnits(client)
    assert.deepEqual(list.map((u) => [u.id, u.price, u.status]), [[UNIT, 180000, 'available'], ['own', 190000, 'available'], ['sold-1', 180000, 'sold']])
    await data.contactUnits(client, CONTACT)
    const op = state.calls.filter((c) => c.table === 'product_units').at(-1)
    assert.deepEqual(op.filters, [['eq', 'sold_contact_id', CONTACT]])
    assert.equal((await data.unitsById(client, [])).size, 0)
  })
})
