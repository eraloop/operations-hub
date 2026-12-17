import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { noShowBadgeText, noShowRuleSummary } from '../../lib/appointments/no-show.ts'

describe('no-show protection helpers', () => {
  it('formats no-show badge labels', () => {
    assert.equal(noShowBadgeText(0), null)
    assert.equal(noShowBadgeText(-1), null)
    assert.equal(noShowBadgeText(1), '1 no-show')
    assert.equal(noShowBadgeText(3), '3 no-shows')
  })

  it('summarizes active no-show rules', () => {
    assert.equal(
      noShowRuleSummary({ autoMinutes: null, depositAfter: null, depositAmount: null }),
      'No automatic no-show rules enabled.',
    )
    const both = noShowRuleSummary({ autoMinutes: 30, depositAfter: 2, depositAmount: 5000 })
    assert.ok(both.includes('30 min'))
    assert.ok(both.includes('5,000 XAF'))
    assert.ok(both.includes('2 no-shows'))
  })
})

