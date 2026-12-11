// The release GitHub runs and the migrations it applies (scripts/release/release.mjs, scripts/db/migrate.mjs),
// with a fake Supabase and live app and recorded commands (npm run test:unit).
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, test } from 'node:test'

import { applyMigrations, vaultSql } from '../../scripts/db/migrate.mjs'
import { release, vercelDeploysOnItsOwn } from '../../scripts/release/release.mjs'

const folders = []
afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true })
})

const TARGET = { siteUrl: 'https://app.example', supabaseProjectRef: 'ref123', vercelOrgId: 'team_1', vercelProjectId: 'prj_1' }
const KEYS = { SUPABASE_ACCESS_TOKEN: 'sbp_test', VERCEL_TOKEN: 'vc_test' }

function project({ target = TARGET, autoDeploy = false, migrations = ['20260101000000_a.sql', '20260102000000_b.sql'] } = {}) {
  const cwd = mkdtempSync(path.join(tmpdir(), 'release-test-'))
  folders.push(cwd)
  mkdirSync(path.join(cwd, 'supabase', 'migrations'), { recursive: true })
  for (const file of migrations) writeFileSync(path.join(cwd, 'supabase', 'migrations', file), `-- ${file}\nselect '${file}';`)
  mkdirSync(path.join(cwd, 'scripts', 'release'), { recursive: true })
  if (target) writeFileSync(path.join(cwd, 'scripts', 'release', 'target.json'), JSON.stringify(target))
  if (!autoDeploy) writeFileSync(path.join(cwd, 'vercel.json'), JSON.stringify({ git: { deploymentEnabled: { master: false } } }))
  return cwd
}

const CURRENT = { database: 'current', jobs: 'ready', schema: '20260102000000', commit: '' }

/** A fake Supabase (management API), Vercel (is the key good?) and live app. */
function services({ applied = ['20260101000000'], failOn = null, health = [CURRENT], vercelStatus = 200 } = {}) {
  const events = []
  const built = []
  const versions = [...applied]
  const answers = [...health]
  const fetch = async (url, options = {}) => {
    const target = new URL(url)
    const json = (body, status = 200) => new Response(JSON.stringify(body), { status })
    if (target.host === 'app.example') {
      events.push('health')
      return json(answers.length > 1 ? answers.shift() : answers[0])
    }
    if (target.host === 'api.vercel.com') {
      assert.deepEqual([target.pathname, target.searchParams.get('teamId'), options.headers.Authorization], ['/v9/projects/prj_1', 'team_1', 'Bearer vc_test'])
      return vercelStatus === 200 ? json({ id: 'prj_1' }) : json({ error: { message: 'Not authorized' } }, vercelStatus)
    }
    assert.equal(target.pathname, '/v1/projects/ref123/database/query')
    assert.equal(options.headers.Authorization, 'Bearer sbp_test')
    const { query } = JSON.parse(options.body)
    if (query.startsWith('select version')) return json(versions.map((version) => ({ version })))
    if (failOn && query.includes(failOn)) return json({ message: 'syntax error at or near "oops"' }, 400)
    const inserted = /values \('(\d+)'/.exec(query)?.[1]
    if (inserted) {
      events.push(`migrate ${inserted}`)
      versions.push(inserted)
    }
    return json([])
  }
  const exec = async (command, args, { env }) => {
    events.push(args.includes('supabase@2') ? 'worker' : 'app')
    if (!args.includes('supabase@2')) {
      // A fixed major version: it runs with the live keys.
      assert.deepEqual(args.slice(0, 5), ['--yes', 'vercel@69', 'deploy', '--prod', '--yes'])
      assert.deepEqual([env.VERCEL_ORG_ID, env.VERCEL_PROJECT_ID], ['team_1', 'prj_1'])
      assert.deepEqual(args.slice(-2), ['--token', 'vc_test'])
      built.push(args.includes('--build-env') ? args[args.indexOf('--build-env') + 1] : null)
    }
    return { code: services.failing === (args.includes('supabase@2') ? 'worker' : 'app') ? 1 : 0 }
  }
  return { fetch, exec, events, versions, built }
}

const run = (cwd, fakes, env = KEYS, latest = null) => {
  const said = []
  const deps = { cwd, env, fetch: fakes.fetch, exec: fakes.exec, latestCommit: () => latest, log: (text) => said.push(text), sleep: async () => {} }
  return release(deps).then((result) => ({ ...result, said: said.join('\n') }))
}

describe('the release', () => {
  afterEach(() => (services.failing = null))

  test('not set up: Vercel deploys on its own, nothing is touched; unless vercel.json already turned that off', async () => {
    const fakes = services()
    const first = await run(project({ target: null, autoDeploy: true }), fakes)
    assert.deepEqual([first.ok, first.skipped], [true, true])
    const second = await run(project({ target: null }), fakes)
    assert.equal(second.ok, false)
    assert.match(second.said, /nothing would reach the live site/)
    assert.deepEqual(fakes.events, [])
  })

  test('vercel.json missing or not turning Vercel’s own deploy off: nothing is released', async () => {
    const fakes = services()
    const result = await run(project({ autoDeploy: true }), fakes)
    assert.equal(result.ok, false)
    assert.match(result.said, /commit vercel\.json/)
    assert.deepEqual(fakes.events, [])
  })

  test('only the latest version is released: re-running an old run fails, an overtaken one steps aside', async () => {
    const fakes = services()
    const env = { ...KEYS, GITHUB_SHA: 'aaa', GITHUB_RUN_ATTEMPT: '1', GITHUB_ACTIONS: 'true' }
    const overtaken = await run(project(), fakes, env, 'bbb')
    assert.deepEqual([overtaken.ok, overtaken.skipped], [true, true])
    assert.match(overtaken.said, /::warning::A newer version/)
    const rerun = await run(project(), fakes, { ...env, GITHUB_RUN_ATTEMPT: '2' }, 'bbb')
    assert.equal(rerun.ok, false)
    assert.match(rerun.said, /put old code live/)
    const unknown = await run(project(), fakes, env, null)
    assert.equal(unknown.ok, false)
    assert.deepEqual(fakes.events, [])
  })

  test('a Vercel key that is refused is found before anything changes', async () => {
    const fakes = services({ vercelStatus: 403 })
    const result = await run(project(), fakes)
    assert.equal(result.ok, false)
    assert.match(result.said, /did not accept the key VERCEL_TOKEN/)
    assert.doesNotMatch(result.said, /vc_test/)
    assert.deepEqual(fakes.events, [])
  })

  test('a database newer than this code (an old version after a newer one): nothing is released', async () => {
    const fakes = services({ applied: ['20260101000000', '20260102000000', '20260103000000'] })
    await assert.rejects(run(project(), fakes), /newer/)
    assert.deepEqual(fakes.events, [])
  })

  test('the build is stamped with its commit, and the check waits for exactly that build', async () => {
    const env = { ...KEYS, GITHUB_SHA: 'aaa' }
    const fakes = services({ health: [{ ...CURRENT, commit: 'old' }, { ...CURRENT, commit: 'aaa' }] })
    const result = await run(project(), fakes, env, 'aaa')
    assert.equal(result.ok, true, result.said)
    assert.deepEqual(fakes.built, ['HUB_COMMIT=aaa'])
    assert.deepEqual(fakes.events.filter((e) => e === 'health').length, 2)
    const stale = await run(project(), services({ health: [{ ...CURRENT, commit: 'old' }] }), env, 'aaa')
    assert.equal(stale.ok, false)
    assert.match(stale.said, /still serves another version/)
  })

  test('set up but a key is missing: nothing released, and it says which', async () => {
    const fakes = services()
    const result = await run(project(), fakes, { SUPABASE_ACCESS_TOKEN: 'sbp_test' })
    assert.equal(result.ok, false)
    assert.match(result.said, /VERCEL_TOKEN/)
    assert.deepEqual(fakes.events, [])
  })

  test('database (only what is new), then worker, then app, then the live app is asked', async () => {
    const fakes = services()
    const result = await run(project(), fakes)
    assert.equal(result.ok, true, result.said)
    assert.deepEqual(fakes.events, ['migrate 20260102000000', 'worker', 'app', 'health'])
    assert.doesNotMatch(result.said, /sbp_test|vc_test/)
  })

  test('a migration that fails stops everything: the live app stays', async () => {
    const fakes = services({ applied: [], failOn: '20260102000000_b' })
    await assert.rejects(run(project(), fakes), /Migration 20260102000000_b\.sql failed: .*syntax error/)
    assert.deepEqual(fakes.events, ['migrate 20260101000000'])
  })

  test('a worker that does not deploy stops before the app', async () => {
    const fakes = services()
    services.failing = 'worker'
    await assert.rejects(run(project(), fakes), /background worker failed/)
    assert.deepEqual(fakes.events, ['migrate 20260102000000', 'worker'])
  })

  test('the check waits for the new version, and fails when its database is not the one released to', async () => {
    const old = { ...CURRENT, schema: '20260101000000' }
    const next = { ...CURRENT, jobs: 'not_set_up' }
    const waited = await run(project(), services({ health: [old, old, next] }))
    assert.equal(waited.ok, true)
    assert.match(waited.said, /scheduled jobs cannot reach the app/)
    const wrong = await run(project(), services({ health: [{ database: 'behind', schema: '20260102000000' }] }))
    assert.equal(wrong.ok, false)
    assert.match(wrong.said, /another Supabase project/)
    const silent = await run(project(), services({ health: [{ database: 'unreachable', schema: '20260102000000' }] }))
    assert.match(silent.said, /does not answer \(check SUPABASE_SERVICE_ROLE_KEY/)
  })

  test('which setting stops Vercel deploying on its own', () => {
    assert.equal(vercelDeploysOnItsOwn(project({ autoDeploy: true })), true)
    assert.equal(vercelDeploysOnItsOwn(project()), false)
  })
})

describe('shared database changes', () => {
  test('migrations apply in order, each with its bookkeeping row, and none twice', async () => {
    const cwd = project({ migrations: ['20260103000000_c.sql', '20260101000000_a.sql', 'notes.txt', '20260102000000_b.sql'] })
    const sent = []
    const done = await applyMigrations({
      execute: async (sql) => sent.push(sql),
      rows: async () => [{ version: '20260101000000' }],
      folder: path.join(cwd, 'supabase', 'migrations'),
    })
    assert.deepEqual(done, ['20260102000000_b.sql', '20260103000000_c.sql'])
    assert.match(sent.at(-1), /select '20260103000000_c\.sql';\n;\ninsert into supabase_migrations\.schema_migrations \(version, name, statements\) values \('20260103000000', 'c', '\{\}'\);$/)
  })

  test('a value to keep is only created when missing', () => {
    const kept = vaultSql({ site_url: 'https://a.example' }, { keep: true })
    assert.doesNotMatch(kept, /update_secret/)
    assert.match(kept, /create_secret/)
  })

  test('Vault values are quoted, and stored under their names', () => {
    const sql = vaultSql({ site_url: 'https://a.example', worker_secret: "it's" })
    assert.match(sql, /where s\.name = 'site_url'/)
    assert.match(sql, /vault\.create_secret\('it''s', 'worker_secret'\)/)
  })
})
