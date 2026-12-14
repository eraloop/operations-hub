// A customer's deposit page must not tell the browser which business it is (the page needs the id only for the
// business's look) (npm run test:unit).
import assert from 'node:assert/strict'
import { beforeEach, describe, test } from 'node:test'

import { refreshDeposit } from '../../app/deposit/[id]/actions'
import { loadPublicDeposit } from '../../app/deposit/[id]/load'

import { reset, state } from '../mocks/state.mjs'

const BIZ = '0b000000-0000-4000-8000-0000000000b1'
const DEP = 'd1000000-0000-4000-8000-000000000001'

describe('the deposit page and the business id', () => {
  beforeEach(() => {
    reset()
    state.tables.appointment_deposits = () => ({
      data: [{ id: DEP, business_id: BIZ, appointment_id: null, status: 'paid', mode: 'live', amount: 2000, due_at: '2026-12-10T13:30:00Z', link: null }],
      error: null,
    })
    state.tables.business_settings = () => ({ data: [{ business_name: 'Salon Aroma', timezone: 'Africa/Douala', customer_language: 'en' }], error: null })
  })

  test('the server side has it, for the look', async () => {
    const deposit = await loadPublicDeposit(DEP, { check: false })
    assert.equal(deposit.businessId, BIZ)
    assert.equal(deposit.businessName, 'Salon Aroma')
  })

  test('what the browser can ask for again has not', async () => {
    const result = await refreshDeposit(DEP)
    assert.equal(result.ok, true)
    assert.equal('businessId' in result.data, false)
    assert.doesNotMatch(JSON.stringify(result), new RegExp(BIZ))
    assert.equal(result.data.state, 'paid')
  })
})
