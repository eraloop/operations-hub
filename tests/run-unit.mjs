#!/usr/bin/env node
// `npm run test:unit`: the app's server code with doubles (no database, no outside services; the Claude calls
// go to a fake Messages API on this computer). With file names: only those.
//
// Two suites, because they replace different modules: tests/unit (doubles around the features) and
// tests/unit-setup (the real WhatsApp set-up, with doubles around Meta).
import { spawnSync } from 'node:child_process'
import { readdirSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const tests = fileURLToPath(new URL('.', import.meta.url))
const at = (...parts) => path.join(tests, ...parts)
const url = (...parts) => pathToFileURL(at(...parts)).href

const SUITES = {
  unit: {
    'server-only': at('mocks', 'server-only.mjs'),
    'lib/server/supabase-admin.ts': at('mocks', 'supabase-admin.mjs'),
    'lib/server/business-db.ts': at('mocks', 'business-db.mjs'),
    'lib/server/whatsapp-outbox.ts': at('mocks', 'whatsapp-outbox.mjs'),
    'lib/server/meta.ts': at('mocks', 'meta.mjs'),
    'lib/server/assistant/context.ts': at('mocks', 'context.mjs'),
    'lib/attempt.ts': at('mocks', 'attempt.mjs'),
    'lib/auth.ts': at('unit', 'review-mocks', 'review-auth.mjs'),
    'lib/server/origin.ts': at('unit', 'review-mocks', 'review-origin.mjs'),
    'lib/supabase/server.ts': at('unit', 'review-mocks', 'review-supabase-server.mjs'),
    'lib/server/whatsapp-setup.ts': at('unit', 'review-mocks', 'review-whatsapp-setup.mjs'),
  },
  'unit-setup': {
    'server-only': at('mocks', 'server-only.mjs'),
    'lib/server/supabase-admin.ts': at('mocks', 'supabase-admin.mjs'),
    'lib/server/business-db.ts': at('unit-setup', 'mocks', 'setup-business-db.mjs'),
    'lib/server/meta.ts': at('unit-setup', 'mocks', 'setup-meta.mjs'),
    'lib/server/template-sync.ts': at('unit-setup', 'mocks', 'setup-template-sync.mjs'),
    'lib/server/standard-templates.ts': at('unit-setup', 'mocks', 'setup-standard-templates.mjs'),
    'lib/server/connection-health.ts': at('unit-setup', 'mocks', 'setup-connection-health.mjs'),
    'lib/meta/signup.ts': at('unit-setup', 'mocks', 'setup-signup.mjs'),
  },
}

const asked = process.argv.slice(2).map((file) => path.resolve(file))
const found = new Set()
let failed = false

for (const [suite, mocks] of Object.entries(SUITES)) {
  const all = readdirSync(at(suite)).filter((name) => name.endsWith('.test.mjs')).sort().map((name) => at(suite, name))
  const files = asked.length ? all.filter((file) => asked.includes(file)) : all
  for (const file of files) found.add(file)
  if (files.length === 0) continue
  console.log(`\n== ${suite} (${files.length} files)`)
  const result = spawnSync(
    process.execPath,
    ['--import', url('ts-loader.mjs'), '--import', url('unit', 'review-mocks', 'review-loader.mjs'), '--test', '--test-concurrency=1', ...files],
    // As the server runs (Vercel): UTC, whatever this computer's time zone.
    { stdio: 'inherit', env: { ...process.env, TZ: 'UTC', TEST_MOCKS: JSON.stringify(mocks) } },
  )
  if (result.status !== 0) failed = true
}

const missing = asked.filter((file) => !found.has(file))
if (missing.length || found.size === 0) {
  console.error(missing.length ? `No such test file: ${missing.join(', ')}` : 'No test files were found.')
  failed = true
}

process.exit(failed ? 1 : 0)
