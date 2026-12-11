// `npm run release:setup` (scripts/release/setup.mjs) with a fake Vercel and Supabase and scripted answers
// (npm run test:unit).
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, test } from 'node:test'

import { readEnvFile } from '../../scripts/setup/env-file.mjs'
import { runReleaseSetup } from '../../scripts/release/setup.mjs'

const folders = []
afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true })
})

const ADDED = { ADDED_SUPABASE_ACCESS_TOKEN: true, ADDED_VERCEL_TOKEN: true }

function world({ databaseUrl = 'https://ref123.supabase.co', answers = {}, supabaseStatus = 200, site = 'https://app.example/', saved = '' } = {}) {
  const cwd = mkdtempSync(path.join(tmpdir(), 'release-setup-test-'))
  folders.push(cwd)
  writeFileSync(
    path.join(cwd, '.env.setup'),
    `SUPABASE_ACCESS_TOKEN=sbp_token123\nSUPABASE_PROJECT_REF=ref123\nWORKER_SECRET=worker-secret-1\nSITE_URL=${site}\nGMAIL_USER=a@example.com\nGMAIL_APP_PASSWORD="abcd efgh"\n${saved}`,
  )
  const changes = []
  const envs = [
    { id: 'e1', key: 'NEXT_PUBLIC_SUPABASE_URL', value: databaseUrl, type: 'plain', target: ['production', 'preview'] },
    { id: 'e2', key: 'SUPABASE_SERVICE_ROLE_KEY', value: 'unreadable', type: 'sensitive', target: ['production', 'preview'] },
    { id: 'e3', key: 'WORKER_SECRET', value: 'old', type: 'encrypted', target: ['production'] },
  ]
  const fetch = async (url, options = {}) => {
    const target = new URL(url)
    const method = options.method ?? 'GET'
    const body = options.body ? JSON.parse(options.body) : null
    const json = (value) => new Response(JSON.stringify(value), { status: 200 })
    if (target.host === 'api.vercel.com') {
      // Any other token is refused, as Vercel does.
      if (options.headers.Authorization !== 'Bearer vercel-token-1') return new Response(JSON.stringify({ error: { message: 'Not authorized' } }), { status: 403 })
      if (target.pathname === '/v2/user') return json({ user: { username: 'owner', defaultTeamId: 'team_1' } })
      if (target.pathname === '/v2/teams') return json({ teams: [{ id: 'team_1', name: 'Team' }] })
      if (target.pathname === '/v10/projects') {
        return json({
          projects: [
            { id: 'prj_other', name: 'other', accountId: 'team_1', alias: [{ domain: 'other.example' }] },
            { id: 'prj_1', name: 'operations-hub', accountId: 'team_1', targets: { production: { alias: ['app.example'] } } },
          ],
        })
      }
      if (target.pathname === '/v10/projects/prj_1/env' && method === 'GET') return json({ envs })
      if (target.pathname.startsWith('/v13/deployments/')) {
        return target.pathname.endsWith('/app.example') ? json({ projectId: 'prj_1' }) : new Response('{}', { status: 404 })
      }
      if (target.pathname.endsWith('/domains') && method === 'GET') return json({ domains: [] })
      changes.push(['vercel', method, target.pathname, body])
      return json({})
    }
    assert.equal(options.headers.Authorization, 'Bearer sbp_token123')
    if (method === 'GET') return new Response(JSON.stringify({ id: 'ref123', message: 'Unauthorized sbp_token123' }), { status: supabaseStatus })
    changes.push(['supabase', method, target.pathname, body])
    return json([])
  }
  const printed = []
  const clipboard = []
  const asked = { VERCEL_TOKEN: 'vercel-token-1', ...ADDED, ...answers }
  const questions = []
  const deps = {
    cwd,
    fetch,
    prompt: {
      interactive: true,
      // A list is answered one item at a time.
      ask: async (key) => (questions.push(key), Array.isArray(asked[key]) ? asked[key].shift() : asked[key]),
      // No answer is Enter: the default.
      confirm: async (key, question, fallback) => asked[key] ?? fallback,
    },
    log: Object.fromEntries(['step', 'info', 'ok', 'warn'].map((level) => [level, (text) => printed.push(text)])),
    copy: (text) => (clipboard.push(text), true),
    remote: 'git@github.com:someone/hub.git',
    sleep: async () => {},
  }
  const file = (name) => (existsSync(path.join(cwd, name)) ? JSON.parse(readFileSync(path.join(cwd, name), 'utf8')) : null)
  const env = () => readEnvFile(path.join(cwd, '.env.setup'))
  return { deps, changes, printed, clipboard, questions, cwd, file, env }
}

describe('release setup', () => {
  test('finds the project, sets what is missing, tells the jobs where the app is, writes the two files', async () => {
    const w = world()
    const result = await runReleaseSetup(w.deps)
    assert.equal(result.ok, true, result.error)
    const vercel = w.changes.filter((c) => c[0] === 'vercel').map(([, method, pathname, body]) => [method, pathname, body])
    assert.deepEqual(vercel, [
      // The live database key no longer reaches preview copies.
      ['PATCH', '/v9/projects/prj_1/env/e2', { target: ['production'] }],
      ['PATCH', '/v9/projects/prj_1/env/e3', { value: 'worker-secret-1', target: ['production'] }],
      ['POST', '/v10/projects/prj_1/env', [{ key: 'SITE_URL', value: 'https://app.example', type: 'plain', target: ['production'] }]],
      ['POST', '/v10/projects/prj_1/env', [{ key: 'GMAIL_USER', value: 'a@example.com', type: 'plain', target: ['production'] }]],
      ['POST', '/v10/projects/prj_1/env', [{ key: 'GMAIL_APP_PASSWORD', value: 'abcdefgh', type: 'encrypted', target: ['production'] }]],
    ])
    const [vault, secrets] = w.changes.filter((c) => c[0] === 'supabase')
    assert.match(vault[3].query, /'https:\/\/app\.example', 'site_url'/)
    assert.match(vault[3].query, /'worker-secret-1', 'worker_secret'/)
    assert.deepEqual(secrets[3], [{ name: 'WORKER_SECRET', value: 'worker-secret-1' }])
    assert.deepEqual(w.clipboard, ['sbp_token123', 'vercel-token-1', ''], 'both keys, then the clipboard is emptied')
    assert.deepEqual(w.file('vercel.json').git, { deploymentEnabled: { master: false } })
    assert.deepEqual(w.file('scripts/release/target.json'), { siteUrl: 'https://app.example', supabaseProjectRef: 'ref123', vercelOrgId: 'team_1', vercelProjectId: 'prj_1' })
    assert.equal(w.env().get('VERCEL_TOKEN'), 'vercel-token-1')
    assert.doesNotMatch(w.printed.join('\n'), /sbp_token123|vercel-token-1|worker-secret-1|abcd/)
  })

  test('the live site uses another database: nothing is changed', async () => {
    const w = world({ databaseUrl: 'https://someoneelse.supabase.co' })
    const result = await runReleaseSetup(w.deps)
    assert.equal(result.ok, false)
    assert.match(result.error, /another database/)
    assert.deepEqual(w.changes, [])
    assert.equal(w.file('vercel.json'), null)
  })

  test('not agreed: nothing is changed', async () => {
    const w = world({ answers: { CONTINUE: false } })
    assert.equal((await runReleaseSetup(w.deps)).ok, false)
    assert.deepEqual(w.changes, [])
    assert.equal(w.file('vercel.json'), null)
  })

  test('Enter at “Added?” means no: pushes keep deploying as before, and the clipboard is emptied', async () => {
    const w = world({ answers: { ADDED_VERCEL_TOKEN: undefined } })
    const result = await runReleaseSetup(w.deps)
    assert.equal(result.ok, false)
    assert.match(result.error, /files were not written/)
    assert.equal(w.file('vercel.json'), null)
    assert.equal(w.file('scripts/release/target.json'), null)
    assert.equal(w.clipboard.at(-1), '')
  })

  test('stopped with Ctrl+C at that question: the clipboard is emptied too', async () => {
    const w = world()
    w.deps.prompt.confirm = async (key, question, fallback) => {
      if (key.startsWith('ADDED_')) throw new Error('Setup cancelled.')
      return fallback
    }
    assert.equal((await runReleaseSetup(w.deps)).ok, false)
    assert.equal(w.clipboard.at(-1), '')
  })

  test('a refused Vercel token is asked for again, and only an accepted one is kept', async () => {
    const w = world({ saved: 'VERCEL_TOKEN=expired-token\n', answers: { VERCEL_TOKEN: ['mistyped', 'vercel-token-1'] } })
    const result = await runReleaseSetup(w.deps)
    assert.equal(result.ok, true, result.error)
    assert.deepEqual(w.questions, ['VERCEL_TOKEN', 'VERCEL_TOKEN'])
    assert.equal(w.env().get('VERCEL_TOKEN'), 'vercel-token-1')

    const never = world({ answers: { VERCEL_TOKEN: ['no-1', 'no-2', 'no-3'] } })
    assert.equal((await runReleaseSetup(never.deps)).ok, false)
    assert.equal(never.env().get('VERCEL_TOKEN') ?? '', '')
    assert.deepEqual(never.changes, [])
  })

  test('no project serves the address: stop, never offer another one', async () => {
    const w = world({ site: 'https://elsewhere.example' })
    const result = await runReleaseSetup(w.deps)
    assert.equal(result.ok, false)
    assert.match(result.error, /No Vercel project this token can see serves elsewhere\.example/)
    assert.deepEqual(w.changes, [])
    assert.equal(w.file('scripts/release/target.json'), null)
  })

  test('a refused Supabase token is found before anything changes, and no secret is printed', async () => {
    const w = world({ supabaseStatus: 401 })
    const result = await runReleaseSetup(w.deps)
    assert.equal(result.ok, false)
    assert.match(result.error, /did not accept SUPABASE_ACCESS_TOKEN/)
    assert.deepEqual(w.changes, [])
    const broken = world({ supabaseStatus: 400 })
    const other = await runReleaseSetup(broken.deps)
    assert.match(other.error, /Unauthorized \*\*\*/)
    assert.doesNotMatch(`${other.error}\n${broken.printed.join('\n')}`, /sbp_token123/)
  })

  test('run again with nothing changed: it says how to release again', async () => {
    const w = world()
    assert.equal((await runReleaseSetup(w.deps)).ok, true)
    w.printed.length = 0
    assert.equal((await runReleaseSetup(w.deps)).ok, true)
    assert.match(w.printed.join('\n'), /Re-run all jobs/)
  })
})
