import { test } from 'node:test'
import assert from 'node:assert/strict'
import { costUsd } from '@/lib/assistant/models'
test('loader works', () => {
  assert.equal(costUsd('claude-opus-5-5', { input: 1_000_000, output: 0, cacheWrite: 0, cacheRead: 0 }), 4)
})
