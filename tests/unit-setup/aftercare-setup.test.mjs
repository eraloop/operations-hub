// The standard templates asked for by name (the aftercare message, the waitlist's offer) are put to use where none
// is, also for a business that reconnected WhatsApp (whose set-up keeps no first-time state); never over a choice.
// The real lib/server/whatsapp-setup.ts with doubles around it (npm run test:unit). From the 9d-2 app review's probe.
import assert from 'node:assert/strict'
import { beforeEach, describe, test } from 'node:test'

import { reset, state } from '../mocks/state.mjs'

const BIZ = '0b000000-0000-4000-8000-0000000000b1'

function given(whatsappSetup) {
  reset()
  state.tables.business_settings = () => ({
    data: [
      {
        business_id: BIZ,
        whatsapp_setup: whatsappSetup,
        whatsapp_on_business_app: false,
        whatsapp_connected_at: '2026-12-01T09:00:00Z',
        business_name: 'Salon E',
        customer_language: 'en',
      },
    ],
    error: null,
  })
  // The template is already with Meta (submitted on a first toggle, or at the reconnection's set-up).
  state.tables.whatsapp_templates = (op) =>
    op.filters.some((f) => f[0] === 'eq' && f[1] === 'status' && f[2] === 'deleted')
      ? { data: [], error: null }
      : { data: [{ id: op.filters.some((f) => f[1] === 'name' && f[2] === 'hub_waitlist_offer') ? 'tpl-waitlist' : 'tpl-aftercare' }], error: null }
  state.tables.automation_routines = () => ({ data: null, error: null })
  state.tables.appointment_messages = () => ({ data: null, error: null })
  state.rpc.note_whatsapp_setup = () => ({ data: true, error: null })
}

const updates = (table) => state.calls.filter((c) => c.table === table && c.action === 'update')

describe('templates asked for by name', () => {
  let setup
  beforeEach(async () => {
    setup ??= await import('@/lib/server/whatsapp-setup')
  })

  test('connected once: the automation about products gets the aftercare template, and stays off', async () => {
    given({ automations: true, used: ['hub_appointment_reminder', 'hub_review_request'], subscribe: 'done', register: 'done', templates: 'done' })
    await setup.submitAftercareTemplate(BIZ)
    const [update, ...more] = updates('automation_routines')
    assert.equal(more.length, 0)
    assert.equal(update.values.template_id, 'tpl-aftercare')
    assert.equal(update.values.variable_mapping.body[4].field, 'aftercare_products')
    assert.ok(!('is_active' in update.values), 'not turned on')
    assert.ok(update.filters.some((f) => f[1] === 'followup_config->>with_products' && f[2] === 'true'))
    assert.ok(update.filters.some((f) => f[0] === 'is' && f[1] === 'template_id' && f[2] === null), 'only where none is')
  })

  test('reconnected after its templates were done (no first-time state): put to use all the same', async () => {
    given({ subscribe: 'done', register: 'done', templates: 'done' })
    await setup.submitAftercareTemplate(BIZ)
    const [update] = updates('automation_routines')
    assert.equal(update?.values.template_id, 'tpl-aftercare')
    assert.ok(update.filters.some((f) => f[0] === 'is' && f[1] === 'template_id' && f[2] === null))
  })

  test('the waitlist’s offer template too, switched on with the waitlist', async () => {
    given({ subscribe: 'done', register: 'done', templates: 'done' })
    await setup.submitWaitlistTemplate(BIZ)
    const [update] = updates('appointment_messages')
    assert.equal(update?.values.template_id, 'tpl-waitlist')
    assert.equal(update.values.is_active, true)
    assert.ok(update.filters.some((f) => f[0] === 'is' && f[1] === 'template_id' && f[2] === null))
  })
})
