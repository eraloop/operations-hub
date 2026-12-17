import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { formatSnapshotAge, isOfflineReadablePath, snapshotKey } from '../../lib/offline/snapshot.ts'

describe('light offline mode helpers', () => {
  it('allows only read-only staff pages for offline fallback', () => {
    assert.equal(isOfflineReadablePath('/today'), true)
    assert.equal(isOfflineReadablePath('/appointments'), true)
    assert.equal(isOfflineReadablePath('/appointments/stylists'), true)
    assert.equal(isOfflineReadablePath('/visits'), true)
    assert.equal(isOfflineReadablePath('/orders'), true)
    assert.equal(isOfflineReadablePath('/api/health'), false)
    assert.equal(isOfflineReadablePath('/pay/123'), false)
    assert.equal(isOfflineReadablePath('/billing'), false)
  })

  it('scopes snapshot keys by business and formats age cleanly', () => {
    assert.equal(snapshotKey('biz-1', 'today'), 'hub:offline:biz-1:today')
    const now = 1_700_000_000_000
    assert.equal(formatSnapshotAge(now - 10_000, now), 'just now')
    assert.equal(formatSnapshotAge(now - 12 * 60_000, now), '12 min ago')
    assert.equal(formatSnapshotAge(now - 3 * 3_600_000, now), '3 hr ago')
    assert.equal(formatSnapshotAge(now - 2 * 86_400_000, now), '2 days ago')
  })
})

