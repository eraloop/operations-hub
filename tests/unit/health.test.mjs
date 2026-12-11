// What /api/health and the administrator's notice say (lib/server/health.ts), with doubles (npm run test:unit).
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { afterEach, beforeEach, describe, test } from 'node:test'

import { reset, state } from '../mocks/state.mjs'

const found = (patch = {}) => ({ data: { latest_migration: '20261212090000', site_url_set: true, worker_configured: true, secret_matches: true, ...patch }, error: null })

describe('release health', () => {
  const saved = { schema: process.env.HUB_SCHEMA_VERSION, secret: process.env.WORKER_SECRET, commit: process.env.HUB_COMMIT }
  beforeEach(() => {
    reset()
    process.env.HUB_SCHEMA_VERSION = '20261212090000'
    process.env.WORKER_SECRET = 'worker-secret-1'
    process.env.HUB_COMMIT = 'abc123'
  })
  afterEach(() => {
    for (const [key, value] of [['HUB_SCHEMA_VERSION', saved.schema], ['WORKER_SECRET', saved.secret], ['HUB_COMMIT', saved.commit]]) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  })

  test('current and ready; the app sends only the secret’s fingerprint', async () => {
    let asked
    state.rpc.release_health = (args) => ((asked = args), found())
    const { releaseHealth } = await import('@/lib/server/health')
    assert.deepEqual(await releaseHealth(), { database: 'current', jobs: 'ready', schema: '20261212090000', commit: 'abc123' })
    assert.deepEqual(asked, { p_worker_secret_sha256: createHash('sha256').update('worker-secret-1').digest('hex') })
    state.rpc.release_health = () => found({ latest_migration: '20270101000000' })
    assert.equal((await releaseHealth()).database, 'current', 'a database ahead of the app is fine')
  })

  test('behind: an older database, one without the check, or one without a record of its migrations', async () => {
    const { releaseHealth } = await import('@/lib/server/health')
    for (const answer of [found({ latest_migration: '20261211120000' }), found({ latest_migration: null }), { data: null, error: { code: 'PGRST202', message: 'no function' } }]) {
      state.rpc.release_health = () => answer
      assert.equal((await releaseHealth()).database, 'behind')
    }
    state.rpc.release_health = () => ({ data: null, error: { code: '57014', message: 'timeout' } })
    assert.deepEqual(await releaseHealth(), { database: 'unreachable', jobs: 'unknown', schema: '20261212090000', commit: 'abc123' })
  })

  test('scheduled jobs not set up: no address, no worker, another secret, or none in the app', async () => {
    const { releaseHealth } = await import('@/lib/server/health')
    for (const patch of [{ site_url_set: false }, { worker_configured: false }, { secret_matches: false }]) {
      state.rpc.release_health = () => found(patch)
      assert.equal((await releaseHealth()).jobs, 'not_set_up', JSON.stringify(patch))
    }
    delete process.env.WORKER_SECRET
    state.rpc.release_health = () => found({ secret_matches: null })
    assert.equal((await releaseHealth()).jobs, 'not_set_up')
  })
})
