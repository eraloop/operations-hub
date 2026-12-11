#!/usr/bin/env node
// `npm run release`: the release GitHub runs (release.mjs), from this computer, for when GitHub cannot.
// It releases what is on GitHub's master, from a fresh copy of it (never the files being edited), after the same
// checks, with the two keys kept in .env.setup. `npm run release -- --check` stops after the checks.
import { spawn } from 'node:child_process'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { readEnvFile } from '../setup/env-file.mjs'
import { release as releaseCommit } from './release.mjs'

/** Vercel's command line (release.mjs) does not run on older Node. */
const NODE_NEEDED = 22
const KEYS = ['SUPABASE_ACCESS_TOKEN', 'VERCEL_TOKEN']
/** What .github/workflows/check.yml runs before releasing (with this computer's Postgres only). */
export const CHECKS = [
  ['Installing the packages', ['ci', '--prefer-offline', '--no-audit', '--no-fund']],
  ['Lint', ['run', 'lint']],
  ['Types', ['run', 'typecheck']],
  ['App tests', ['run', 'test:unit']],
  ['Migration rules', ['run', 'test:migrations']],
  ['Database tests', ['run', 'test:sql']],
  ['Build', ['run', 'build']],
]

/**
 * @param {object} deps
 * @param {string} deps.repo  this repository's folder
 * @param {string[]} [deps.args]
 * @param {Record<string, string|undefined>} deps.env
 * @param {string} deps.node  Node's version
 * @param {(command: string, args: string[], options: { cwd: string, env: object, capture?: boolean }) => Promise<{ code: number, stdout?: string, stderr?: string }>} deps.exec
 * @param {typeof releaseCommit} [deps.release]
 * @param {typeof fetch} deps.fetch
 * @param {(text: string) => void} deps.log
 * @returns {Promise<{ ok: boolean }>}
 */
export async function releaseFromHere({ repo, args = [], env, node, exec, release = releaseCommit, fetch, log }) {
  const stop = (text) => {
    log(`Nothing was released. ${text}`)
    return { ok: false }
  }
  const unknown = args.filter((arg) => arg !== '--check')
  if (unknown.length) return stop(`Unknown option ${unknown.join(' ')}.`)
  const checkOnly = args.includes('--check')

  const keys = {}
  if (!checkOnly) {
    if (Number(node.split('.')[0]) < NODE_NEEDED) {
      return stop(`This needs Node ${NODE_NEEDED} (this terminal has ${node}). Run:  nvm install ${NODE_NEEDED} && npm run release`)
    }
    const config = readEnvFile(path.join(repo, '.env.setup'))
    for (const key of KEYS) keys[key] = config.get(key)
    const missing = KEYS.filter((key) => !keys[key])
    if (missing.length) return stop(`.env.setup is missing ${missing.join(', ')}. Run npm run release:setup.`)
  }
  // The checks run the project's code and its packages: they get no keys.
  const bare = { ...env }
  for (const key of KEYS) delete bare[key]

  const git = (gitArgs) => exec('git', gitArgs, { cwd: repo, env: bare, capture: true })
  const latestCommit = async () => {
    const asked = await git(['ls-remote', 'origin', 'refs/heads/master'])
    return asked.code === 0 ? asked.stdout.split(/\s/)[0] || null : null
  }
  const latest = await latestCommit()
  if (!latest) return stop('Could not ask GitHub for the latest version. Check the internet connection, and that git push still works.')
  if ((await git(['fetch', '--quiet', 'origin', 'master'])).code !== 0) return stop('Could not download the latest version from GitHub.')
  const here = (await git(['rev-parse', 'HEAD'])).stdout.trim()
  const edited = (await git(['status', '--porcelain'])).stdout.trim()
  if (here !== latest || edited) log('Note: changes on this computer that are not pushed to GitHub are not included.')

  const folder = realpathSync(mkdtempSync(path.join(tmpdir(), 'hub-release-')))
  const copy = path.join(folder, 'app')
  try {
    const added = await git(['worktree', 'add', '--quiet', '--detach', copy, latest])
    if (added.code !== 0) return stop(`Could not make a copy of that version: ${added.stderr?.trim()}`)
    const name = (await git(['log', '-1', '--format=%h %s', latest])).stdout.trim()
    log(`${checkOnly ? 'Checking' : 'Releasing'} what is on GitHub now: ${name}`)
    for (const [check, npmArgs] of CHECKS) {
      log(`\n== ${check}`)
      if ((await exec('npm', npmArgs, { cwd: copy, env: bare })).code !== 0) return stop(`${check} failed (see above).`)
    }
    if (checkOnly) {
      log('\nAll checks pass. Nothing was released (--check).')
      return { ok: true }
    }
    log('\nAll checks pass. Releasing.')
    const result = await release({ cwd: copy, env: { ...env, ...keys, GITHUB_SHA: latest }, fetch, exec, latestCommit, log })
    // Skipped (a newer push meanwhile) is not a release; it has said why.
    return { ok: result.ok && !result.skipped }
  } catch (error) {
    log(`Release stopped: ${error.message}`)
    return { ok: false }
  } finally {
    await git(['worktree', 'remove', '--force', copy])
    rmSync(folder, { recursive: true, force: true })
    await git(['worktree', 'prune'])
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const exec = (command, args, { capture, ...options }) =>
    new Promise((resolve) => {
      const child = spawn(command, args, { ...options, stdio: capture ? ['ignore', 'pipe', 'pipe'] : 'inherit' })
      let stdout = ''
      let stderr = ''
      child.stdout?.on('data', (data) => (stdout += data))
      child.stderr?.on('data', (data) => (stderr += data))
      child.on('error', (error) => resolve({ code: 127, stdout, stderr: error.message }))
      child.on('close', (code) => resolve({ code: code ?? 1, stdout, stderr }))
    })
  // Ctrl-C stops the step that is running, and the copy is still removed; a second one stops at once.
  process.once('SIGINT', () => console.log('\nStopping…'))
  const result = await releaseFromHere({
    repo: fileURLToPath(new URL('../../', import.meta.url)),
    args: process.argv.slice(2),
    env: process.env,
    node: process.versions.node,
    exec,
    fetch: globalThis.fetch,
    log: (text) => console.log(text),
  })
  process.exit(result.ok ? 0 : 1)
}
