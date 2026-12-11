// `npm run setup -- --supabase-only` with a fake Supabase: the migrations still to run are applied, the worker
// is deployed, and a live site's address reaches the scheduled jobs (npm run test:unit).
import assert from 'node:assert/strict'
import { cpSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { after, test } from 'node:test'
import { fileURLToPath } from 'node:url'

import { runSetup } from '../../scripts/setup/setup.mjs'

const root = fileURLToPath(new URL('../../', import.meta.url))
const cwd = mkdtempSync(path.join(tmpdir(), 'setup-test-'))
after(() => rmSync(cwd, { recursive: true, force: true }))

test('the database-only run applies what is new, deploys the worker and records the live address', async () => {
  cpSync(path.join(root, 'supabase', 'migrations'), path.join(cwd, 'supabase', 'migrations'), { recursive: true })
  const migrations = readdirSync(path.join(cwd, 'supabase', 'migrations')).sort()
  writeFileSync(
    path.join(cwd, '.env.setup'),
    [
      'BUSINESS_NAME=Salon', 'OWNER_EMAIL=owner@example.com', 'OPERATOR_NAME=Salon', 'OPERATOR_ADDRESS="Street 1, Douala"',
      'CONTACT_EMAIL=owner@example.com', 'SUPABASE_ACCESS_TOKEN=sbp_abc', 'SUPABASE_PROJECT_REF=ref123', 'TIMEZONE=Africa/Douala',
      'BUSINESS_LANGUAGE=en', 'BUSINESS_COUNTRY=CM', 'PAYMENTS=later', 'AI=later', 'SITE_URL=https://app.example',
    ].join('\n'),
  )
  const queries = []
  const commands = []
  const fetch = async (url, options = {}) => {
    const target = new URL(url)
    const json = (value) => new Response(JSON.stringify(value), { status: 200 })
    if (target.pathname === '/v1/projects/ref123') return json({ status: 'ACTIVE_HEALTHY' })
    if (target.pathname.endsWith('/api-keys')) return json([{ type: 'publishable', api_key: 'sb_publishable_x' }, { type: 'secret', api_key: 'sb_secret_x' }])
    if (target.pathname.endsWith('/database/query')) {
      const { query } = JSON.parse(options.body)
      queries.push(query)
      // All but the latest migration have run.
      if (query.startsWith('select version')) return json(migrations.slice(0, -1).map((file) => ({ version: file.split('_')[0] })))
      if (query.startsWith('select id from auth.users')) return json([{ id: '00000000-0000-0000-0000-00000000000a' }])
      return json([])
    }
    return json({})
  }
  const said = []
  const log = Object.fromEntries(['step', 'info', 'ok', 'warn'].map((level) => [level, (text) => said.push(text)]))
  const prompt = { interactive: false, ask: async (key) => assert.fail(`asked ${key}`), confirm: async (key, q, fallback) => fallback, choose: async () => assert.fail('asked to choose') }
  const exec = async (command, args) => (commands.push(args), { code: 0, stdout: '', stderr: '' })
  const result = await runSetup({ cwd, env: {}, fetch, exec, prompt, log, sleep: async () => {}, only: 'supabase' })

  assert.equal(result.ok, true, said.join('\n'))
  const applied = queries.filter((query) => query.includes('insert into supabase_migrations.schema_migrations'))
  assert.equal(applied.length, 1)
  assert.ok(applied[0].includes(`values ('${migrations.at(-1).split('_')[0]}'`))
  assert.ok(said.includes(`Applied ${migrations.at(-1)}`))
  assert.ok(commands.some((args) => args.includes('process-scheduled-jobs')))
  assert.ok(queries.some((query) => query.includes("'https://app.example', 'site_url'")), 'the jobs learn the address')
  assert.ok(queries.some((query) => query.includes("'worker_secret'") && query.includes("'project_url'")))
})
