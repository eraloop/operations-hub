#!/usr/bin/env node
// The release GitHub runs on a push to master once the checks have passed: the database, then the background
// worker, then the app, then a look at the live app. It stops at the first failure: until the app step has
// succeeded, the live site stays as it was. Only the latest version of master is ever released, and nothing is
// changed unless both keys are accepted.
//
// What is released to is in scripts/release/target.json (written by `npm run release:setup`; no secrets).
// GitHub holds the two keys: SUPABASE_ACCESS_TOKEN and VERCEL_TOKEN.
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { applyMigrations, migrationFiles } from '../db/migrate.mjs'
import { supabaseManagement, vercelApi } from '../setup/clients.mjs'
import { createHttp } from '../setup/http.mjs'

export const TARGET_FILE = 'scripts/release/target.json'
/** Vercel's command line, held to one major version: it runs with the live keys. */
const VERCEL_CLI = 'vercel@69'

/** Whether vercel.json stops Vercel's own deploy of pushes to master. */
export function vercelDeploysOnItsOwn(cwd) {
  const file = path.join(cwd, 'vercel.json')
  if (!existsSync(file)) return true
  const setting = JSON.parse(readFileSync(file, 'utf8')).git?.deploymentEnabled
  return !(setting === false || setting?.master === false)
}

/**
 * @param {object} deps
 * @param {string} deps.cwd
 * @param {Record<string, string|undefined>} deps.env
 * @param {typeof fetch} deps.fetch
 * @param {(command: string, args: string[], options: { cwd: string, env: object }) => Promise<{ code: number }>} deps.exec
 * @param {() => string | null | Promise<string | null>} deps.latestCommit  the commit master is at on GitHub now (null: cannot tell)
 * @param {(text: string) => void} deps.log
 * @param {(ms: number) => Promise<void>} [deps.sleep]
 * @returns {Promise<{ ok: boolean, skipped?: boolean }>}
 */
export async function release({ cwd, env, fetch, exec, latestCommit, log, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
  /** Shown on the run's summary page too, not only in the log. */
  const flag = (text) => log(env.GITHUB_ACTIONS ? `::warning::${text}` : `Warning: ${text}`)
  const stop = (text) => {
    log(`Nothing was released. ${text}`)
    return { ok: false }
  }

  const targetFile = path.join(cwd, TARGET_FILE)
  if (!existsSync(targetFile)) {
    if (!vercelDeploysOnItsOwn(cwd)) {
      return stop(`vercel.json turns Vercel's own deploy off, but ${TARGET_FILE} is missing: nothing would reach the live site. Run npm run release:setup and commit both files.`)
    }
    flag('The release is not set up yet (npm run release:setup): Vercel deploys this push on its own, without the database.')
    return { ok: true, skipped: true }
  }
  if (vercelDeploysOnItsOwn(cwd)) {
    return stop('vercel.json is missing or lets Vercel deploy on its own, possibly before the database is updated. Run npm run release:setup and commit vercel.json too.')
  }
  const target = JSON.parse(readFileSync(targetFile, 'utf8'))
  const missing = [
    ...['siteUrl', 'supabaseProjectRef', 'vercelOrgId', 'vercelProjectId'].filter((key) => !target[key]).map((key) => `${key} in ${TARGET_FILE}`),
    ...['SUPABASE_ACCESS_TOKEN', 'VERCEL_TOKEN'].filter((key) => !env[key]).map((key) => `the secret ${key} (GitHub: Settings, Secrets and variables, Actions)`),
  ]
  if (missing.length) return stop(`Missing: ${missing.join('; ')}.`)

  const commit = env.GITHUB_SHA ?? ''
  if (commit) {
    const latest = await latestCommit()
    if (!latest) return stop('Could not ask GitHub whether this is still the latest version. Run it again.')
    if (latest !== commit) {
      // Run again by hand: red, so nobody believes it was released. Overtaken by a newer push: that one's run releases.
      if (Number(env.GITHUB_RUN_ATTEMPT ?? 1) > 1) return stop('This is an older version: releasing it again would put old code live. Re-run the latest run instead.')
      flag('A newer version has been pushed since: its own run releases it. Nothing was released here.')
      return { ok: true, skipped: true }
    }
  }

  const request = createHttp({ fetch, sleep })
  try {
    await vercelApi({ request, token: env.VERCEL_TOKEN, teamId: target.vercelOrgId.startsWith('team_') ? target.vercelOrgId : null })
      .project(target.vercelProjectId)
      .then((project) => {
        if (!project) throw new Error('the project was not found')
      })
  } catch (error) {
    return stop(`Vercel did not accept the key VERCEL_TOKEN (expired?), or the project is gone: ${error.message}. Run npm run release:setup to renew it.`)
  }

  log('1/4 Database')
  // A change is sent once: sending it again when the answer is slow would run it twice.
  const api = supabaseManagement({ request: createHttp({ fetch, sleep, attempts: 1, timeoutMs: 300_000 }), token: env.SUPABASE_ACCESS_TOKEN })
  const execute = (sql) => api.query(target.supabaseProjectRef, sql)
  const rows = async (sql) => {
    const result = await execute(sql)
    return Array.isArray(result) ? result : (result?.result ?? result?.rows ?? [])
  }
  const folder = path.join(cwd, 'supabase', 'migrations')
  const applied = await applyMigrations({ execute, rows, folder, applied: (file) => log(`  applied ${file}`), refuseIfAhead: true })
  if (!applied.length) log('  nothing new to apply')

  const run = async (what, args, extra = {}) => {
    const result = await exec('npx', args, { cwd, env: { ...env, ...extra } })
    if (result.code !== 0) throw new Error(`${what} failed (see above).`)
  }
  log('2/4 Background worker')
  await run('Deploying the background worker', [
    '--yes', 'supabase@2', 'functions', 'deploy', 'process-scheduled-jobs', '--project-ref', target.supabaseProjectRef, '--use-api', '--no-verify-jwt',
  ])
  log('3/4 App')
  const stamp = commit ? ['--build-env', `HUB_COMMIT=${commit}`] : []
  await run('Deploying the app', ['--yes', VERCEL_CLI, 'deploy', '--prod', '--yes', ...stamp, '--token', env.VERCEL_TOKEN], {
    VERCEL_ORG_ID: target.vercelOrgId,
    VERCEL_PROJECT_ID: target.vercelProjectId,
  })

  log('4/4 Checking the live app')
  const schema = migrationFiles(folder).at(-1).split('_')[0]
  const health = await liveHealth({ url: `${target.siteUrl}/api/health`, schema, commit, fetch, sleep })
  if (!health.ok) {
    log(`The new version was deployed, but the live site does not answer as it should: ${health.problem}`)
    return { ok: false }
  }
  log(`  ${target.siteUrl} runs this version, with the database up to date`)
  if (health.jobs !== 'ready') flag('The scheduled jobs cannot reach the app yet. Run npm run release:setup, then re-run this release.')
  return { ok: true }
}

/** Asks the live site until it is this build with an up-to-date database, for about two minutes. */
async function liveHealth({ url, schema, commit, fetch, sleep }) {
  let problem = 'no answer'
  for (let attempt = 0; attempt < 12; attempt++) {
    if (attempt) await sleep(10_000)
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(20_000) })
      const body = await response.json()
      if (body.schema !== schema || (commit && body.commit !== commit)) {
        problem = 'it still serves another version (after a rollback in Vercel, promote the new deployment there)'
      } else if (body.database === 'behind') {
        problem = 'its database is behind: the app may be connected to another Supabase project than the one released to'
      } else if (body.database !== 'current') {
        problem = 'its database does not answer (check SUPABASE_SERVICE_ROLE_KEY and the Supabase address in Vercel)'
      } else {
        return { ok: true, jobs: body.jobs }
      }
    } catch (error) {
      problem = `no answer (${error.message})`
    }
  }
  return { ok: false, problem }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const cwd = fileURLToPath(new URL('../../', import.meta.url))
  const exec = (command, args, options) =>
    new Promise((resolve) => {
      const child = spawn(command, args, { ...options, stdio: 'inherit' })
      child.on('error', () => resolve({ code: 127 }))
      child.on('close', (code) => resolve({ code: code ?? 1 }))
    })
  const latestCommit = () => {
    const asked = spawnSync('git', ['ls-remote', 'origin', 'refs/heads/master'], { cwd, encoding: 'utf8' })
    return asked.status === 0 ? (asked.stdout.split(/\s/)[0] || null) : null
  }
  try {
    const result = await release({ cwd, env: process.env, fetch: globalThis.fetch, exec, latestCommit, log: (text) => console.log(text) })
    process.exit(result.ok ? 0 : 1)
  } catch (error) {
    console.error(`Release stopped: ${error.message}`)
    process.exit(1)
  }
}
