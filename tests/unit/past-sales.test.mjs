// A sale from an earlier day is the owner's to change: when that is, what the team is told, and that the sales list shows it locked
// (npm run test:unit). The rule itself is the database's: tests/sql/41_past_sales.sql.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { beforeEach, describe, test } from 'node:test'

import { makeTranslator } from '@/lib/i18n'
import { fr } from '@/lib/i18n/fr'
import { owedRefusal } from '@/lib/owes/format'
import { PAST_SALE_REFUSAL, saleIsOver } from '@/lib/visits/format'

import { authState } from './review-mocks/review-auth.mjs'
import { reset, state } from '../mocks/state.mjs'

const VISIT = '7e000000-0000-4000-8000-000000000001'
const BOOKING = '7e000000-0000-4000-8000-000000000002'
const CONTACT = 'c7c00000-0000-4000-8000-000000000001'
const refused = { code: '42501', hint: 'owner_changes_past_sales', message: 'raw words' }

describe('when a sale is the owner’s to change', () => {
  const at = (iso) => Date.parse(iso)

  test('a visit that was never finished is nobody’s past sale', () => {
    assert.equal(saleIsOver(null, 'UTC', at('2026-12-16T12:00:00Z')), false)
    assert.equal(saleIsOver('soon', 'UTC', at('2026-12-16T12:00:00Z')), false)
  })

  test('today’s is the team’s, however early; yesterday’s is not', () => {
    const noon = at('2026-12-16T12:00:00Z')
    assert.equal(saleIsOver('2026-12-16T00:00:01Z', 'UTC', noon), false)
    assert.equal(saleIsOver('2026-12-16T11:59:00Z', 'UTC', noon), false)
    assert.equal(saleIsOver('2026-12-15T23:59:59Z', 'UTC', noon), true)
    assert.equal(saleIsOver('2026-11-06T10:00:00Z', 'UTC', noon), true)
  })

  test('a sale just before midnight stays the team’s for an hour', () => {
    assert.equal(saleIsOver('2026-12-15T23:55:00Z', 'UTC', at('2026-12-16T00:05:00Z')), false)
    assert.equal(saleIsOver('2026-12-15T23:55:00Z', 'UTC', at('2026-12-16T00:54:59Z')), false)
    assert.equal(saleIsOver('2026-12-15T23:55:00Z', 'UTC', at('2026-12-16T00:55:01Z')), true)
  })

  test('the day is the business’s own', () => {
    // 23:30 UTC is already the next day in Douala (UTC+1)
    assert.equal(saleIsOver('2026-12-15T23:30:00Z', 'Africa/Douala', at('2026-12-16T09:00:00Z')), false)
    assert.equal(saleIsOver('2026-12-15T23:30:00Z', 'UTC', at('2026-12-16T09:00:00Z')), true)
    assert.equal(saleIsOver('2026-12-15T22:30:00Z', 'Africa/Douala', at('2026-12-16T09:00:00Z')), true)
  })
})

describe('what the team is told', () => {
  let visits, appointments
  beforeEach(async () => {
    visits ??= await import('@/app/(app)/visits/actions')
    appointments ??= await import('@/app/(app)/appointments/actions')
    reset()
    authState.role = 'staff'
    state.tables.checkout_payments = () => ({ data: [], error: null })
  })

  test('saving the checkout of an old sale', async () => {
    state.rpc.save_staff_visit = () => ({ data: null, error: refused })
    const result = await visits.saveVisit({ visitId: VISIT, contactId: CONTACT, status: 'completed', items: [], requestNotes: '', staffNotes: '' })
    assert.deepEqual([result.ok, result.message], [false, PAST_SALE_REFUSAL])
  })

  test('cancelling it, or opening it again', async () => {
    for (const status of ['cancelled', 'in_progress', 'checked_in']) {
      state.tables.visits = () => ({ data: null, error: refused })
      const result = await visits.transitionVisitStatus(VISIT, status)
      assert.deepEqual([result.ok, result.message], [false, PAST_SALE_REFUSAL], status)
    }
  })

  test('cancelling the booking behind it, a no-show, or "Reopen as confirmed"', async () => {
    for (const status of ['cancelled', 'no_show', 'confirmed']) {
      state.tables.appointments = (op) => (op.action === 'update' ? { data: null, error: refused } : { data: [{ status: 'completed' }], error: null })
      const result = await appointments.setAppointmentStatus(BOOKING, status, false)
      assert.deepEqual([result.ok, result.message], [false, PAST_SALE_REFUSAL], status)
    }
  })

  test('changing its deposit on the booking', async () => {
    state.tables.business_settings = () => ({ data: [{ timezone: 'UTC' }], error: null })
    state.tables.appointments = (op) => (op.action === 'update' ? { data: null, error: refused } : { data: [{ status: 'in_progress', start_time: '2026-11-06T10:00:00Z' }], error: null })
    const result = await appointments.saveAppointment({ id: BOOKING, contactId: CONTACT, serviceName: 'Braids', depositAmount: 5000, depositPaid: false, depositWas: { amount: 5000, paid: true }, startLocal: '2026-11-06T10:00', durationMins: 60, notes: '', notify: false })
    assert.deepEqual([result.ok, result.message], [false, PAST_SALE_REFUSAL])
  })

  test('changing what it left owing', () => {
    assert.equal(owedRefusal(refused, 'fallback'), PAST_SALE_REFUSAL)
  })

  test('putting a Mobile Money payment on it', async () => {
    state.rpc.save_staff_visit = () => ({ data: VISIT, error: null })
    state.rpc.check_checkout_payment_use = () => ({ data: null, error: null })
    state.rpc.attach_checkout_payment = () => ({ data: null, error: refused })
    const result = await visits.saveVisit({ visitId: VISIT, contactId: CONTACT, status: 'completed', items: [], requestNotes: '', staffNotes: '', amountPaid: 15000, checkoutPaymentId: '9a000000-0000-4000-8000-000000000009' })
    assert.equal(result.ok, true, result.message)
    assert.ok(result.data.warning.includes(PAST_SALE_REFUSAL), result.data.warning)
    assert.doesNotMatch(result.data.warning, /raw words/)
  })

  test('in French on a French screen', () => {
    assert.equal(makeTranslator('fr', fr).t(PAST_SALE_REFUSAL), 'Cette vente date d’un jour précédent : seul le propriétaire peut la modifier.')
  })
})

describe('the list of finished sales', () => {
  const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8')

  test('knows which sales are from an earlier day, by when they were first finished', () => {
    assert.match(read('lib/data/visits.ts'), /pastSale: saleIsOver\(row\.first_completed_at \?\? row\.completed_at, timeZone, Date\.now\(\)\)/)
  })

  test('shows a lock in place of the pencil, except to the owner', () => {
    assert.match(read('app/(app)/visits/page.tsx'), /isOwner=\{user\.role === 'owner'\}/)
    const board = read('app/(app)/visits/_components/floor-board.tsx')
    assert.match(board, /\{visit\.pastSale && !isOwner \? \([\s\S]{0,600}<LockIcon \/>[\s\S]{0,300}\) : \([\s\S]{0,300}<PencilIcon \/>/)
  })

  test('an old sale the owner opened again has no checkout button for the team', () => {
    const board = read('app/(app)/visits/_components/floor-board.tsx')
    const card = board.slice(board.indexOf('function VisitCard'))
    const lock = card.indexOf('{visit.pastSale && !isOwner ? (')
    assert.ok(lock > 0 && lock < card.indexOf("t('Complete & checkout')"), 'the lock stands in place of the buttons')
    assert.equal(board.match(/<VisitCard\n\s+key=\{visit\.id\}\n\s+visit=\{visit\}\n\s+isOwner=\{isOwner\}/g)?.length, 2, 'both lists of open visits')
  })
})
