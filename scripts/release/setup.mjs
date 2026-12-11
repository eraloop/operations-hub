#!/usr/bin/env node
// `npm run release:setup`: run once so that a push to master releases the database, the worker and the app
// together, through GitHub (scripts/release/release.mjs). Safe to run again (also to renew an expired token).
//
// It uses the answers `npm run setup` kept in .env.setup and asks for a Vercel token. It checks that the live
// site uses the same database, tells the scheduled jobs where the app is, walks you through giving GitHub its two
// keys, and writes the two files to commit: vercel.json and scripts/release/target.json. Nothing changes before
// you agree.
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { vaultSql } from '../db/migrate.mjs'
import { supabaseManagement, vercelApi } from '../setup/clients.mjs'
import { readEnvFile, updateEnvFile } from '../setup/env-file.mjs'
import { createHttp, HttpError } from '../setup/http.mjs'
import { createPrompter } from '../setup/prompt.mjs'
import { TARGET_FILE } from './release.mjs'

class Problem extends Error {}

/** Secrets of the live system that preview copies of the site must not get. */
const LIVE_ONLY = ['SUPABASE_SERVICE_ROLE_KEY', 'WORKER_SECRET', 'GMAIL_APP_PASSWORD']

const domainsOf = (project) => [...(project.alias ?? []).map((a) => a.domain), ...(project.targets?.production?.alias ?? [])]

/**
 * @param {object} deps
 * @param {string} deps.cwd
 * @param {typeof fetch} deps.fetch
 * @param {ReturnType<typeof createPrompter>} deps.prompt
 * @param {{ step(t: string): void, info(t: string): void, ok(t: string): void, warn(t: string): void }} deps.log
 * @param {(text: string) => boolean} deps.copy  puts text on the clipboard; false when it cannot
 * @param {string} deps.remote  git's address of the repository
 * @param {(ms: number) => Promise<void>} [deps.sleep]
 */
export async function runReleaseSetup({ cwd, fetch, prompt, log, copy, remote, sleep }) {
  const setupFile = path.join(cwd, '.env.setup')
  const config = readEnvFile(setupFile)
  const get = (key) => config.get(key) || null
  const save = (updates) => {
    for (const [key, value] of Object.entries(updates)) config.set(key, value)
    updateEnvFile(setupFile, updates)
  }
  /** Never print a secret, even inside a service's error message. */
  const scrub = (text) =>
    ['SUPABASE_ACCESS_TOKEN', 'VERCEL_TOKEN', 'WORKER_SECRET', 'GMAIL_APP_PASSWORD', 'SUPABASE_DB_PASSWORD']
      .flatMap((key) => [get(key), get(key)?.replace(/\s+/g, '')])
      .filter((secret) => secret && secret.length >= 6)
      .reduce((out, secret) => out.split(secret).join('***'), String(text))
  try {
    if (!prompt.interactive) throw new Problem('Run this in a terminal: it asks questions.')
    const absent = ['SUPABASE_ACCESS_TOKEN', 'SUPABASE_PROJECT_REF', 'WORKER_SECRET'].filter((key) => !get(key))
    if (absent.length) throw new Problem(`.env.setup is missing ${absent.join(', ')}. Run npm run setup -- --supabase-only first.`)
    const repository = /github\.com[:/]([^/]+\/[^/]+?)(?:\.git)?\/?$/.exec(remote ?? '')?.[1]
    if (!repository) throw new Problem('This folder is not linked to a GitHub repository.')

    log.step('Your live site')
    let siteUrl = get('SITE_URL')
    if (!siteUrl) {
      siteUrl = await prompt.ask('SITE_URL', 'Address of your live site (https://…):', {
        validate: (v) => (/^https:\/\/[^/\s]+\/?$/.test(v) ? null : 'Like https://your-app.vercel.app'),
      })
    }
    siteUrl = siteUrl.replace(/\/+$/, '')
    const request = createHttp({ fetch, ...(sleep ? { sleep } : {}) })
    const token = await acceptedVercelToken({ request, saved: get('VERCEL_TOKEN'), prompt, log })
    // Kept only once Vercel accepts it.
    save({ VERCEL_TOKEN: token })
    const { vercel, project } = await findProject({ request, token, siteUrl })
    save({ SITE_URL: siteUrl })
    log.ok(`Vercel project: ${project.name}, which serves ${siteUrl}`)
    const ref = get('SUPABASE_PROJECT_REF')
    const databaseUrl = `https://${ref}.supabase.co`
    const { envs = [] } = (await vercel.env(project.id)) ?? {}
    const live = envs.filter((e) => [e.target].flat().includes('production'))
    const used = live.find((e) => e.key === 'NEXT_PUBLIC_SUPABASE_URL')
    if (!used) throw new Problem('The live site has no NEXT_PUBLIC_SUPABASE_URL in Vercel, so it is not the app set up here.')
    if (/^https:\/\//.test(used.value ?? '')) {
      if (used.value.replace(/\/+$/, '') !== databaseUrl) {
        throw new Problem(
          `The live site uses another database (${used.value}) than the one in .env.setup (${databaseUrl}). Releasing would update the wrong one. Correct SUPABASE_PROJECT_REF in .env.setup, then run this again.`,
        )
      }
    } else if (!(await prompt.confirm('SAME_DATABASE', `Vercel does not show which database the site uses. Check its NEXT_PUBLIC_SUPABASE_URL: is it ${databaseUrl}?`, false))) {
      throw new Problem('Nothing was changed.')
    }
    log.ok(`It uses the database ${databaseUrl}`)
    if (!live.some((e) => e.key === 'SUPABASE_SERVICE_ROLE_KEY')) log.warn('Vercel has no SUPABASE_SERVICE_ROLE_KEY: the app needs it.')
    const supabase = supabaseManagement({ request, token: get('SUPABASE_ACCESS_TOKEN') })
    try {
      if (!(await supabase.project(ref))) throw new Problem(`There is no Supabase project ${ref}. Nothing was changed.`)
    } catch (error) {
      if (error instanceof HttpError && [401, 403].includes(error.status)) {
        throw new Problem('Supabase did not accept SUPABASE_ACCESS_TOKEN. Create a new one (supabase.com/dashboard/account/tokens), replace it in .env.setup, and run this again. Nothing was changed.')
      }
      throw error
    }

    const exposed = live.filter((e) => LIVE_ONLY.includes(e.key) && [e.target].flat().some((t) => t !== 'production'))
    const email = get('GMAIL_USER') && get('GMAIL_APP_PASSWORD') && !live.some((e) => e.key === 'GMAIL_USER')
    log.step('What will change')
    log.info('Vercel: the live site gets WORKER_SECRET and SITE_URL, so scheduled jobs are accepted.')
    if (email) log.info('Vercel: the email sender (GMAIL_USER, GMAIL_APP_PASSWORD), which the site does not have yet.')
    if (exposed.length) log.info(`Vercel: ${exposed.map((e) => e.key).join(', ')} for the live site only, no longer for preview copies.`)
    log.info('Database: the scheduled jobs are told the site’s address and the shared secret.')
    log.info(`GitHub (${repository}): you add two keys. Files: vercel.json and ${TARGET_FILE}.`)
    if (!(await prompt.confirm('CONTINUE', 'Go ahead?', true))) throw new Problem('Nothing was changed.')

    log.step('Vercel')
    for (const entry of exposed) await vercel.editEnv(project.id, entry.id, { target: ['production'] })
    const set = async (key, value, type) => {
      const existing = live.find((e) => e.key === key)
      if (existing) await vercel.editEnv(project.id, existing.id, { value, target: ['production'] })
      else await vercel.upsertEnv(project.id, [{ key, value, type, target: ['production'] }])
    }
    await set('WORKER_SECRET', get('WORKER_SECRET'), 'encrypted')
    await set('SITE_URL', siteUrl, 'plain')
    if (email) {
      await set('GMAIL_USER', get('GMAIL_USER'), 'plain')
      await set('GMAIL_APP_PASSWORD', get('GMAIL_APP_PASSWORD').replace(/\s+/g, ''), 'encrypted')
    }
    log.ok('Variables set (the next release uses them)')

    log.step('Database')
    await supabase.query(ref, vaultSql({ site_url: siteUrl, project_url: databaseUrl, worker_secret: get('WORKER_SECRET') }))
    await supabase.setSecrets(ref, [{ name: 'WORKER_SECRET', value: get('WORKER_SECRET') }])
    log.ok('Scheduled jobs know where the app is')

    log.step('GitHub: two keys')
    log.info(`Open https://github.com/${repository}/settings/secrets/actions`)
    try {
      for (const name of ['SUPABASE_ACCESS_TOKEN', 'VERCEL_TOKEN']) {
        const copied = copy(get(name))
        log.info(`Click "New repository secret" (or the pencil beside ${name} if it is there). Name: ${name}`)
        log.info(copied ? 'Secret: paste (it is on your clipboard now). Click "Add secret".' : `Secret: copy the value after ${name}= in .env.setup. Click "Add secret".`)
        // Enter alone means no: saying yes without adding it would stop deploys.
        if (!(await prompt.confirm(`ADDED_${name}`, `Added ${name}?`, false))) {
          throw new Problem('The files were not written, so pushes still deploy as before. Run this again when you can add the keys.')
        }
      }
    } finally {
      // Also when stopped with Ctrl+C: no key stays on the clipboard.
      copy('')
    }

    log.step('Files to commit')
    const vercelFile = path.join(cwd, 'vercel.json')
    const targetFile = path.join(cwd, TARGET_FILE)
    const before = [vercelFile, targetFile].map((file) => (existsSync(file) ? readFileSync(file, 'utf8') : null))
    const vercelConfig = before[0] ? JSON.parse(before[0]) : { $schema: 'https://openapi.vercel.sh/vercel.json' }
    const deploymentEnabled = typeof vercelConfig.git?.deploymentEnabled === 'object' ? vercelConfig.git.deploymentEnabled : {}
    vercelConfig.git = { ...vercelConfig.git, deploymentEnabled: { ...deploymentEnabled, master: false } }
    const after = [
      `${JSON.stringify(vercelConfig, null, 2)}\n`,
      `${JSON.stringify({ siteUrl, supabaseProjectRef: ref, vercelOrgId: project.accountId, vercelProjectId: project.id }, null, 2)}\n`,
    ]
    writeFileSync(vercelFile, after[0])
    mkdirSync(path.dirname(targetFile), { recursive: true })
    writeFileSync(targetFile, after[1])
    if (before[0] === after[0] && before[1] === after[1]) {
      log.ok('The files were already right')
      log.info('For changed settings to take effect, release again: on GitHub, Actions, open the latest run, "Re-run all jobs".')
    } else {
      log.ok(`vercel.json and ${TARGET_FILE} written (no secrets in them)`)
      log.info('Now commit and push everything, both files included. GitHub checks it, then releases it: see the Actions tab.')
    }
    return { ok: true }
  } catch (error) {
    const message = scrub(error instanceof Problem ? error.message : `Stopped: ${error.message}`)
    log.warn(message)
    return { ok: false, error: message }
  }
}

/** A Vercel token Vercel accepts: the saved one, or asked for (again when it is refused). */
async function acceptedVercelToken({ request, saved, prompt, log }) {
  let token = saved
  for (let attempt = 0; attempt < 3; attempt++) {
    token ??= await prompt.ask(
      'VERCEL_TOKEN',
      'Vercel token (vercel.com/account/tokens, Create; scope: Full Account; expiration: 1 year). The typing stays hidden:',
      { secret: true },
    )
    try {
      await vercelApi({ request, token }).user()
      return token
    } catch (error) {
      if (!(error instanceof HttpError) || ![401, 403].includes(error.status)) throw error
      // A token limited to one team or project is refused here too.
      log.warn('Vercel did not accept that token (mistyped, expired, or its scope is not Full Account).')
      token = null
    }
  }
  throw new Problem('Create a new token at vercel.com/account/tokens (scope: Full Account), then run this again.')
}

/**
 * The Vercel project serving the site, in the account or any team: by the
 * deployment behind the address, else by the projects' domains. Never a guess:
 * releasing to another project would leave the site as it was.
 */
async function findProject({ request, token, siteUrl }) {
  const account = vercelApi({ request, token })
  const { user } = await account.user()
  const { teams = [] } = (await account.teams()) ?? {}
  // Newer accounts keep their projects in a team; older ones may have personal ones too.
  const scopes = new Set([user.defaultTeamId ?? null, ...teams.map((team) => team.id)])
  const host = new URL(siteUrl).host
  const all = []
  for (const teamId of scopes) {
    const vercel = vercelApi({ request, token, teamId })
    let from
    for (let page = 0; page < 20; page++) {
      const body = await vercel.projects(from)
      const list = Array.isArray(body) ? body : (body?.projects ?? [])
      for (const project of list) all.push({ vercel, project })
      from = body?.pagination?.next
      if (!from) break
    }
  }
  // What serves the address now says which project it is.
  for (const vercel of new Set(all.map((found) => found.vercel))) {
    let deployment = null
    try {
      deployment = await vercel.deployment(host)
    } catch (error) {
      if (!(error instanceof HttpError) || ![400, 403, 404].includes(error.status)) throw error
    }
    const found = all.find((candidate) => candidate.project.id === deployment?.projectId)
    if (found) return found
  }
  const listed = all.find((found) => domainsOf(found.project).includes(host))
  if (listed) return listed
  for (const found of all.slice(0, 60)) {
    const { domains = [] } = (await found.vercel.productionDomains(found.project.id)) ?? {}
    if (domains.some((d) => d.name === host)) return found
  }
  throw new Problem(
    `No Vercel project this token can see serves ${host}. Check that the token belongs to the Vercel account that has the site (replace VERCEL_TOKEN in .env.setup), or correct SITE_URL there. Nothing was changed.`,
  )
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const cwd = fileURLToPath(new URL('../../', import.meta.url))
  const color = (code) => (text) => (process.stdout.isTTY ? `\u001b[${code}m${text}\u001b[0m` : text)
  const log = {
    step: (t) => process.stdout.write(`\n${color('1')(t)}\n`),
    info: (t) => process.stdout.write(`  ${t}\n`),
    ok: (t) => process.stdout.write(`  ${color('32')('✓')} ${t}\n`),
    warn: (t) => process.stdout.write(`  ${color('33')('!')} ${t}\n`),
  }
  const clipboard = process.platform === 'darwin' ? ['pbcopy', []] : process.platform === 'win32' ? ['clip', []] : ['xclip', ['-selection', 'clipboard']]
  const copy = (text) => spawnSync(clipboard[0], clipboard[1], { input: text }).status === 0
  const remote = spawnSync('git', ['remote', 'get-url', 'origin'], { cwd, encoding: 'utf8' }).stdout?.trim()
  process.stdout.write(`${color('1')('Release setup')}\nOne time, so that a push updates the database and the app together.\n`)
  const result = await runReleaseSetup({ cwd, fetch: globalThis.fetch, prompt: createPrompter(), log, copy, remote })
  process.exit(result.ok ? 0 : 1)
}
