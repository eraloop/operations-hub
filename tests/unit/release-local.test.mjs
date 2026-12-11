// `npm run release` (scripts/release/local.mjs) with recorded commands and a stand-in release (npm run test:unit).
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, test } from 'node:test'

import { CHECKS, releaseFromHere } from '../../scripts/release/local.mjs'

const folders = []
afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true })
})

const SETUP = 'SUPABASE_ACCESS_TOKEN=sbp_test\nVERCEL_TOKEN=vc_test\n'

async function run({ setup = SETUP, node = '22.5.0', args = [], failing = null, edited = '', released = { ok: true } } = {}) {
  const repo = mkdtempSync(path.join(tmpdir(), 'release-local-test-'))
  folders.push(repo)
  writeFileSync(path.join(repo, '.env.setup'), setup)
  const commands = []
  const releases = []
  const said = []
  const exec = async (command, commandArgs, { cwd, env, capture }) => {
    commands.push({ command, args: commandArgs, cwd, env, capture })
    const answers = { 'ls-remote': 'abc123\trefs/heads/master\n', 'rev-parse': 'abc123\n', status: edited, log: 'abc123 updates\n' }
    return { code: command === 'npm' && commandArgs.at(-1) === failing ? 1 : 0, stdout: command === 'git' ? (answers[commandArgs[0]] ?? '') : '' }
  }
  const release = async (deps) => {
    releases.push({ ...deps, latest: await deps.latestCommit() })
    return released
  }
  const result = await releaseFromHere({ repo, args, env: { PATH: '/bin', VERCEL_TOKEN: 'from-the-shell' }, node, exec, release, fetch: null, log: (text) => said.push(text) })
  const copy = commands.find((c) => c.args[0] === 'worktree' && c.args[1] === 'add')?.args.at(-2)
  const removed = commands.some((c) => c.args[0] === 'worktree' && c.args[1] === 'remove' && c.args.at(-1) === copy)
  return { ...result, commands, releases, said: said.join('\n'), repo, copy, removed, npm: commands.filter((c) => c.command === 'npm') }
}

describe('releasing from this computer', () => {
  test('a fresh copy of what GitHub has, every check, then the release with the keys; the copy is removed', async () => {
    const r = await run()
    assert.equal(r.ok, true, r.said)
    assert.deepEqual(r.npm.map((c) => c.args), CHECKS.map(([, args]) => args))
    // Never in the folder being edited, and with no keys.
    for (const check of r.npm) assert.deepEqual([check.cwd, check.env], [r.copy, { PATH: '/bin' }])
    const [release] = r.releases
    assert.equal(release.cwd, r.copy)
    assert.equal(release.latest, 'abc123')
    assert.deepEqual(release.env, { PATH: '/bin', SUPABASE_ACCESS_TOKEN: 'sbp_test', VERCEL_TOKEN: 'vc_test', GITHUB_SHA: 'abc123' })
    assert.equal(r.removed, true)
    assert.equal(existsSync(path.dirname(r.copy)), false)
    assert.doesNotMatch(r.said, /sbp_test|vc_test|not included/)
  })

  test('a failing check releases nothing', async () => {
    const r = await run({ failing: 'test:sql' })
    assert.equal(r.ok, false)
    assert.match(r.said, /Database tests failed/)
    assert.equal(r.releases.length, 0)
    assert.equal(r.npm.at(-1).args.at(-1), 'test:sql')
    assert.equal(r.removed, true)
  })

  test('--check stops after the checks, and needs neither the keys nor Node 22', async () => {
    const r = await run({ args: ['--check'], setup: '', node: '20.20.2', edited: ' M README.md\n' })
    assert.equal(r.ok, true, r.said)
    assert.equal(r.releases.length, 0)
    assert.equal(r.npm.length, CHECKS.length)
    assert.match(r.said, /not included/)
  })

  test('an older Node, a missing key or a mistyped option: nothing is even started', async () => {
    for (const [options, said] of [
      [{ node: '20.20.2' }, /nvm install 22 && npm run release/],
      [{ setup: 'SUPABASE_ACCESS_TOKEN=sbp_test\n' }, /missing VERCEL_TOKEN/],
      [{ args: ['--chek'] }, /Unknown option --chek/],
    ]) {
      const r = await run(options)
      assert.equal(r.ok, false)
      assert.match(r.said, said)
      assert.deepEqual(r.commands, [])
    }
  })

  test('a release that stepped aside or failed is not reported as done', async () => {
    assert.equal((await run({ released: { ok: true, skipped: true } })).ok, false)
    assert.equal((await run({ released: { ok: false } })).ok, false)
  })
})
