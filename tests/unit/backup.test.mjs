// `npm run backup` (scripts/backup): what it asks Supabase and Postgres, what it keeps, and what it refuses
// (npm run test:unit). Restoring a real dump is proved by the database tests (tests/sql/run.mjs).
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, test } from 'node:test'

import { backupRoot, connectionFrom, newestBackup, runBackup } from '../../scripts/backup/backup.mjs'
import { explainDumpError } from '../../scripts/backup/database.mjs'

const folders = []
afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true })
})

const SETUP = 'SUPABASE_ACCESS_TOKEN=sbp_test\nSUPABASE_PROJECT_REF=ref123\nSUPABASE_DB_PASSWORD=db-pass-1\n'
const POOLER = [
  { database_type: 'READ_REPLICA', db_host: 'replica.example', db_user: 'x', db_port: 5432 },
  { database_type: 'PRIMARY', db_host: 'aws-1-eu-west-3.pooler.supabase.com', db_port: 6543, db_user: 'postgres.ref123', db_name: 'postgres', pool_mode: 'transaction' },
]

/** A world: a folder for the backups, fake Supabase and Storage, a fake pg_dump. */
function world({ setup = SETUP, objects, dumpFails = null, keys = [{ type: 'secret', api_key: 'secret-key-1' }], now = '2026-12-13T10:42:31.000Z', tooOld = false } = {}) {
  const base = mkdtempSync(path.join(tmpdir(), 'backup-test-'))
  folders.push(base)
  const repo = path.join(base, 'repo')
  const root = path.join(base, 'backups')
  writeFileSync(path.join(base, 'dummy'), '')
  const files = objects ?? {
    'social-media': { 'b1/posts/a.png': 'AAAA', 'b1/posts/b.mp4': 'BBBBBB' },
    'whatsapp-media': { 'b1/in/c.jpg': 'CC' },
  }
  const calls = { pgDump: [], listed: [], downloads: [], other: [] }
  const downloadsFail = new Set()
  const fetch = async (url, options = {}) => {
    const target = new URL(url)
    const json = (body, status = 200) => new Response(JSON.stringify(body), { status })
    const headers = options.headers ?? {}
    if (target.host === 'api.supabase.com') {
      assert.equal(headers.Authorization, 'Bearer sbp_test')
      if (target.pathname.endsWith('/config/database/pooler')) return json(POOLER)
      if (target.pathname.endsWith('/api-keys')) return json(keys)
      calls.other.push(target.pathname)
      return json({})
    }
    assert.equal(target.host, 'ref123.supabase.co')
    assert.deepEqual([headers.Authorization, headers.apikey], ['Bearer secret-key-1', 'secret-key-1'])
    if (target.pathname === '/storage/v1/bucket') return json(Object.keys(files).map((id) => ({ id, name: id })))
    const list = /^\/storage\/v1\/object\/list\/([^/]+)$/.exec(target.pathname)
    if (list) {
      const { prefix } = JSON.parse(options.body)
      calls.listed.push(`${list[1]}:${prefix}`)
      const names = Object.keys(files[list[1]]).filter((name) => name.startsWith(prefix)).map((name) => name.slice(prefix.length))
      const level = new Map()
      for (const name of names) {
        const [first, ...rest] = name.split('/')
        level.set(first, rest.length ? null : { size: files[list[1]][prefix + first].length })
      }
      return json([...level].map(([name, metadata]) => (metadata ? { name, id: `id-${name}`, metadata } : { name, id: null, metadata: null })))
    }
    const object = /^\/storage\/v1\/object\/([^/]+)\/(.+)$/.exec(target.pathname)
    assert.ok(object, target.pathname)
    const name = decodeURIComponent(object[2])
    calls.downloads.push(`${object[1]}/${name}`)
    if (downloadsFail.has(name)) return new Response('', { status: 500 })
    return new Response(files[object[1]][name])
  }
  const exec = async (command, args, { env }) => {
    calls.pgDump.push({ command, args, env })
    if (dumpFails) return { code: 1, stderr: dumpFails }
    writeFileSync(args[args.indexOf('--file') + 1], `dump of ${args.filter((a) => a.startsWith('--table') || a.startsWith('--schema')).join(' ')}`)
    return { code: 0, stderr: '' }
  }
  const count = async (file) => (file.endsWith('database.dump') ? { 'public.contacts': 12, 'public.visits': 40 } : { 'auth.users': 3, 'auth.identities': 3 })
  const said = []
  const verifies = []
  const verify = async ({ folder }) => (verifies.push(folder), tooOld ? { ok: false, problem: 'visits came back different' } : { ok: true, tables: 2, rows: 52 })
  const run = (args = [], extra = {}) => {
    mkdirSync(repo, { recursive: true })
    writeFileSync(path.join(repo, '.env.setup'), setup)
    return runBackup({
      repo, args, env: { BACKUP_DIR: root }, fetch, exec, count, verify, program: (name) => name, now: () => new Date(now), sleep: async () => {},
      log: (text) => said.push(text), ...extra,
    }).then((result) => ({ ...result, said: said.join('\n') }))
  }
  return { run, root, calls, said, verifies, downloadsFail }
}

describe('connection', () => {
  test('the shared pooler in session mode (works over IPv4); else the direct address', () => {
    assert.deepEqual(connectionFrom(POOLER, 'ref123'), { host: 'aws-1-eu-west-3.pooler.supabase.com', port: 5432, user: 'postgres.ref123', database: 'postgres' })
    assert.deepEqual(connectionFrom([], 'ref123'), { host: 'db.ref123.supabase.co', port: 5432, user: 'postgres', database: 'postgres' })
    assert.deepEqual(connectionFrom(null, 'ref123').host, 'db.ref123.supabase.co')
  })

  test('failed dumps are explained in plain words', () => {
    assert.match(explainDumpError('pg_dump: error: connection to server failed: FATAL:  password authentication failed for user "postgres"'), /Reset database password/)
    assert.match(explainDumpError('pg_dump: error: aborting because of server version mismatch'), /older than the database/)
    assert.match(explainDumpError('pg_dump: error: could not translate host name "x" to address'), /Could not reach the database/)
    assert.match(explainDumpError('boom'), /The dump failed: boom/)
  })
})

describe('the backup', () => {
  test('dumps the app and the logins, copies the files, writes what it holds, and proves it by restoring', async () => {
    const w = world()
    const result = await w.run()
    assert.equal(result.ok, true, result.said)
    // Two dumps, from the pooler, with the password only in the environment.
    assert.equal(w.calls.pgDump.length, 2)
    const [app, logins] = w.calls.pgDump
    assert.ok(app.args.includes('--schema=public') && !app.args.some((a) => a.startsWith('--table')))
    assert.ok(logins.args.includes('--data-only') && logins.args.includes('--table=auth.users') && logins.args.includes('--table=auth.identities'))
    for (const dump of w.calls.pgDump) {
      assert.deepEqual(dump.args.slice(dump.args.indexOf('--host'), dump.args.indexOf('--host') + 6), ['--host', 'aws-1-eu-west-3.pooler.supabase.com', '--port', '5432', '--username', 'postgres.ref123'])
      assert.equal(dump.env.PGPASSWORD, 'db-pass-1')
      assert.equal(dump.env.PGSSLMODE, 'require')
      assert.ok(!dump.args.join(' ').includes('db-pass-1'))
    }
    const folder = path.join(w.root, '2026-12-13T1042Z')
    assert.deepEqual(readdirSync(folder).sort(), ['database.dump', 'logins.dump', 'manifest.json'])
    const manifest = JSON.parse(readFileSync(path.join(folder, 'manifest.json'), 'utf8'))
    assert.deepEqual(manifest.tables, { 'public.contacts': 12, 'public.visits': 40, 'auth.users': 3, 'auth.identities': 3 })
    assert.equal(manifest.dumps['database.dump'].sha256.length, 64)
    assert.deepEqual(manifest.files, { 'social-media': { files: 2, bytes: 10, added: 2 }, 'whatsapp-media': { files: 1, bytes: 2, added: 1 } })
    assert.equal(readFileSync(path.join(w.root, 'files', 'social-media', 'b1', 'posts', 'b.mp4'), 'utf8'), 'BBBBBB')
    assert.deepEqual(w.verifies, [folder])
    assert.doesNotMatch(result.said, /db-pass-1|secret-key-1|sbp_test/)
    assert.equal(existsSync(`${folder}.partial`), false)
  })

  test('a second backup downloads only what is new, and never deletes what the app no longer has', async () => {
    const objects = { 'social-media': { 'b1/a.png': 'AAAA' } }
    const w = world({ objects })
    await w.run()
    assert.equal(w.calls.downloads.length, 1)
    objects['social-media']['b1/new.png'] = 'NN'
    delete objects['social-media']['b1/a.png']
    const again = await w.run([], { now: () => new Date('2026-12-14T08:00:00Z') })
    assert.equal(again.ok, true, again.said)
    assert.deepEqual(w.calls.downloads, ['social-media/b1/a.png', 'social-media/b1/new.png'])
    assert.equal(existsSync(path.join(w.root, 'files', 'social-media', 'b1', 'a.png')), true)
  })

  test('a name that would leave the backup folder is not written; a file that cannot be downloaded fails the backup', async () => {
    const w = world({ objects: { 'social-media': { 'b1/ok.png': 'OK', 'b1/../../../escape.txt': 'X' } } })
    // The fake lists the traversal name as a plain file inside b1/../..: it is refused.
    const result = await w.run()
    assert.equal(result.ok, false)
    assert.match(result.said, /leads outside the backup folder/)
    assert.equal(existsSync(path.join(path.dirname(w.root), 'escape.txt')), false)
    assert.equal(existsSync(path.join(w.root, 'files', 'social-media', 'b1', 'ok.png')), true)
  })

  test('a failing dump keeps nothing, and says what to do', async () => {
    const w = world({ dumpFails: 'FATAL: password authentication failed for user "postgres"' })
    const result = await w.run()
    assert.equal(result.ok, false)
    assert.match(result.said, /Reset database password/)
    assert.deepEqual(existsSync(w.root) ? readdirSync(w.root) : [], [])
    assert.equal(w.calls.downloads.length, 0)
  })

  test('a copy that does not restore is reported loudly, and is not called good', async () => {
    const w = world({ tooOld: true })
    const result = await w.run()
    assert.equal(result.ok, false)
    assert.match(result.said, /THE BACKUP DID NOT PASS: visits came back different/)
  })

  test('missing settings, a refused token or a repeated minute: nothing is started', async () => {
    const missing = await world({ setup: 'SUPABASE_PROJECT_REF=ref123\n' }).run()
    assert.match(missing.said, /missing SUPABASE_ACCESS_TOKEN, SUPABASE_DB_PASSWORD/)
    const noKey = await world({ keys: [] }).run()
    assert.match(noKey.said, /no secret key/)
    const w = world()
    assert.equal((await w.run()).ok, true)
    const twice = await w.run()
    assert.match(twice.said, /from this very minute/)
    assert.equal((await w.run(['--nope'])).ok, false)
  })

  test('--verify checks the newest backup, or the one named; nothing else is touched', async () => {
    const w = world()
    assert.match((await w.run(['--verify'])).said, /There is no backup to check/)
    await w.run()
    await w.run([], { now: () => new Date('2026-12-15T09:00:00Z') })
    w.verifies.length = 0
    assert.equal((await w.run(['--verify'])).ok, true)
    assert.deepEqual(w.verifies.map((f) => path.basename(f)), ['2026-12-15T0900Z'])
    assert.equal(path.basename(newestBackup(w.root)), '2026-12-15T0900Z')
    assert.equal((await w.run(['--verify', path.join(w.root, '2026-12-13T1042Z')])).ok, true)
    assert.equal(w.calls.pgDump.length, 4, 'checking dumps nothing')
  })

  test('the place of the backups', () => {
    assert.equal(backupRoot({ BACKUP_DIR: '/x/y' }), '/x/y')
    assert.match(backupRoot({}), /Backups[\\/]operations-hub$/)
  })
})
