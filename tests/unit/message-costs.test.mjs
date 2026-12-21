// What the messages cost: Meta's pricing read from status webhooks, the report read safely and put together (npm run test:unit).
import assert from 'node:assert/strict'
import { beforeEach, describe, test } from 'node:test'

import { costGroup, summarizeMessageCosts, timesCost } from '@/lib/analytics/message-costs'
import { loadMessageCosts } from '@/lib/data/message-costs'
import { extractWebhookEvents } from '@/supabase/functions/_shared/meta/webhook'

import { client, reset, state } from '../mocks/state.mjs'

const statusPayload = (status) => ({
  object: 'whatsapp_business_account',
  entry: [{ id: 'waba', changes: [{ field: 'messages', value: { metadata: { phone_number_id: 'pn1' }, statuses: [status] } }] }],
})

describe('Meta’s pricing on a status', () => {
  test('per-message pricing is read: charged or not, the category and the type', () => {
    const [event] = extractWebhookEvents(
      statusPayload({
        id: 'wamid.1',
        status: 'delivered',
        timestamp: '1766300000',
        recipient_id: '237699000001',
        pricing: { billable: true, pricing_model: 'PMP', category: 'marketing', type: 'regular' },
      }),
    )
    assert.equal(event.kind, 'status')
    assert.deepEqual(event.pricing, { billable: true, category: 'marketing', type: 'regular' })
  })

  test('a free one says so; a status without pricing has none; odd values are not taken', () => {
    const [free] = extractWebhookEvents(
      statusPayload({ id: 'wamid.2', status: 'sent', timestamp: '1766300000', pricing: { billable: false, category: 'service', type: 'free_customer_service' } }),
    )
    assert.deepEqual(free.pricing, { billable: false, category: 'service', type: 'free_customer_service' })
    const [none] = extractWebhookEvents(statusPayload({ id: 'wamid.3', status: 'read', timestamp: '1766300000' }))
    assert.equal(none.pricing, null)
    const [odd] = extractWebhookEvents(statusPayload({ id: 'wamid.4', status: 'sent', timestamp: '1766300000', pricing: { billable: 'yes', category: { name: 'marketing' } } }))
    assert.deepEqual(odd.pricing, { billable: null, category: null, type: null })
    const [long] = extractWebhookEvents(statusPayload({ id: 'wamid.5', status: 'sent', timestamp: '1766300000', pricing: { category: 'x'.repeat(80) } }))
    assert.equal(long.pricing.category.length, 40)
  })
})

describe('what the messages cost', () => {
  beforeEach(() => reset())

  test('Meta’s categories as the owner reads them', () => {
    assert.equal(costGroup('marketing'), 'offers')
    assert.equal(costGroup('marketing_lite'), 'offers')
    assert.equal(costGroup('something_new'), 'offers')
    assert.equal(costGroup('utility'), 'updates')
    assert.equal(costGroup('authentication_international'), 'updates')
    assert.equal(costGroup('Service'), 'replies')
  })

  test('totals, groups and each campaign’s and automation’s cost, rounded once at the end', () => {
    const costs = summarizeMessageCosts([
      { sourceKind: 'campaign', sourceId: 'c1', category: 'marketing', messages: 2, paid: 2, cost: 27.58 },
      { sourceKind: 'automation', sourceId: 'a1', category: 'marketing', messages: 1, paid: 1, cost: 13.79 },
      { sourceKind: 'automation', sourceId: 'a2', category: 'utility', messages: 2, paid: 1, cost: 2.45 },
      { sourceKind: 'other', sourceId: null, category: 'service', messages: 1003, paid: 2, cost: 4.9 },
    ])
    assert.equal(costs.total, 49)
    assert.equal(costs.messages, 1008)
    assert.equal(costs.paid, 6)
    assert.deepEqual(costs.groups, {
      offers: { messages: 3, paid: 3, cost: 41 },
      updates: { messages: 2, paid: 1, cost: 2 },
      replies: { messages: 1003, paid: 2, cost: 5 },
    })
    assert.deepEqual(costs.bySource, { 'campaign:c1': 28, 'automation:a1': 14, 'automation:a2': 2 })
  })

  test('nothing sent: nothing charged', () => {
    const costs = summarizeMessageCosts([])
    assert.equal(costs.total, 0)
    assert.equal(costs.paid, 0)
    assert.deepEqual(costs.bySource, {})
  })

  test('how many times what came back covers the cost', () => {
    assert.equal(timesCost(85000, 4120), 21)
    assert.equal(timesCost(9000, 4000), 2.3)
    assert.equal(timesCost(0, 4000), null)
    assert.equal(timesCost(5000, 0), null)
  })

  test('the period asked for; rows read; a row that is not one left out; a failure is no figure at all', async () => {
    const asked = []
    state.rpc.message_cost_report = (args) => (
      asked.push(args),
      {
        data: [
          { source_kind: 'campaign', source_id: 'c1', category: 'marketing', messages: 2, paid: 2, cost: '27.58' },
          { source_kind: 'other', source_id: null, category: 'service', messages: '5', paid: '0', cost: 0 },
          { source_kind: 'nonsense', source_id: null, category: 'marketing', messages: 1, paid: 1, cost: 13.79 },
        ],
        error: null,
      }
    )
    const costs = await loadMessageCosts(client, new Date('2026-11-21T00:00:00Z'))
    assert.deepEqual(asked, [{ p_since: '2026-11-21T00:00:00.000Z' }])
    assert.equal(costs.total, 28)
    assert.equal(costs.messages, 7)
    assert.deepEqual(costs.bySource, { 'campaign:c1': 28 })

    state.rpc.message_cost_report = () => ({ data: null, error: { code: '42501', message: 'Only the owner and managers see what messages cost' } })
    const original = console.error
    console.error = () => {}
    try {
      assert.equal(await loadMessageCosts(client, new Date('2026-11-21T00:00:00Z')), null)
    } finally {
      console.error = original
    }
  })
})
