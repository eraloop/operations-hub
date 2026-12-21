// Money brought back: the report read safely, and named as the team knows each message (npm run test:unit).
import assert from 'node:assert/strict'
import { beforeEach, describe, test } from 'node:test'

import { broughtBackName, loadBroughtBack } from '@/lib/data/brought-back'

import { client, reset, state } from '../mocks/state.mjs'

describe('which messages brought customers back', () => {
  beforeEach(() => reset())

  test('the Today screen’s messages by the names the screen gives them; campaigns and automations by their own', () => {
    assert.equal(broughtBackName('today', 'due'), 'Today: Due to come back')
    assert.equal(broughtBackName('today', 'birthday'), 'Today: Birthdays')
    assert.equal(broughtBackName('today', 'other'), 'Today: other')
    assert.equal(broughtBackName('winback', 'winback'), 'Today: Due to come back (gone quiet)')
    assert.equal(broughtBackName('campaign', 'December offer'), 'December offer')
    assert.equal(broughtBackName('automation', 'Birthday wishes'), 'Birthday wishes')
  })

  test('the period asked for; each row read; no money for staff (the database leaves it out); a row that is not one is left out', async () => {
    const asked = []
    state.rpc.brought_back_report = (args) => (
      asked.push(args),
      {
        data: [
          { source_kind: 'campaign', source_id: 'c1', label: 'December offer', sent: 3, customers: 1, visits: 1, revenue: 10000 },
          { source_kind: 'today', source_id: null, label: 'due', sent: 1, customers: 1, visits: 1, revenue: null },
          { source_kind: 'automation', source_id: 'a1', label: 'Birthday wishes', sent: '2', customers: '0', visits: '0', revenue: '0' },
          { source_kind: 'nonsense', source_id: null, label: 'x', sent: 1, customers: 0, visits: 0, revenue: 0 },
          { source_kind: 'winback', source_id: null, label: null, sent: 1, customers: 0, visits: 0, revenue: 0 },
        ],
        error: null,
      }
    )
    const since = new Date('2026-11-20T00:00:00Z')
    const rows = await loadBroughtBack(client, since)
    assert.deepEqual(asked, [{ p_since: '2026-11-20T00:00:00.000Z' }])
    assert.deepEqual(rows, [
      { kind: 'campaign', sourceId: 'c1', name: 'December offer', sent: 3, customers: 1, visits: 1, revenue: 10000 },
      { kind: 'today', sourceId: null, name: 'Today: Due to come back', sent: 1, customers: 1, visits: 1, revenue: null },
      { kind: 'automation', sourceId: 'a1', name: 'Birthday wishes', sent: 2, customers: 0, visits: 0, revenue: 0 },
    ])
  })

  test('a failure: nothing to show, and it is logged', async () => {
    state.rpc.brought_back_report = () => ({ data: null, error: { code: 'XX', message: 'down' } })
    const log = console.error
    let logged = 0
    console.error = () => logged++
    try {
      assert.deepEqual(await loadBroughtBack(client, new Date()), [])
    } finally {
      console.error = log
    }
    assert.equal(logged, 1)
  })
})
