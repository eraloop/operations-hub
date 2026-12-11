#!/usr/bin/env node
// `npm run test:migrations`: a database migration that has been committed is never changed, renamed or removed
// (the live database has run it and will not run it again), and a new one sorts after all that came before it.
//
// Each file is compared with the version in the commit that first added it, so a change stays refused however
// many commits follow. The one exception: a migration that never reached the live database (its release failed)
// may be corrected, by recording it in scripts/db/migration-corrections.json (the message gives the line).
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../../', import.meta.url))
const FOLDER = 'supabase/migrations'
const CORRECTIONS = 'scripts/db/migration-corrections.json'
const NAME = /^(\d{14})_[\w-]+\.sql$/

const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 })
const fingerprint = (text) => createHash('sha256').update(text).digest('hex')

if (git('rev-parse', '--is-shallow-repository').trim() === 'true') {
  console.error('Database migrations: this copy has only part of the git history, so they cannot be checked (on GitHub: fetch-depth: 0).')
  process.exit(1)
}

/** Each migration ever committed, with the commit that first added it. */
const added = new Map()
for (const chunk of git('log', '--reverse', '--no-renames', '--diff-filter=A', '--format=%x00%H', '--name-only', '--', FOLDER).split('\0')) {
  const [commit, ...files] = chunk.split('\n').filter(Boolean)
  for (const file of files) {
    const name = path.basename(file)
    if (name.endsWith('.sql') && !added.has(name)) added.set(name, commit)
  }
}

/** The highest migration number there was in a commit ('' for none, or no such commit). */
const latestIn = new Map()
function latest(commit) {
  if (!latestIn.has(commit)) {
    let names = []
    try {
      names = git('ls-tree', '--name-only', commit, `${FOLDER}/`).split('\n').map((file) => path.basename(file))
    } catch {
      // Before the first commit.
    }
    latestIn.set(commit, names.filter((name) => NAME.test(name)).map((name) => name.slice(0, 14)).sort().at(-1) ?? '')
  }
  return latestIn.get(commit)
}

const corrections = existsSync(path.join(root, CORRECTIONS)) ? JSON.parse(readFileSync(path.join(root, CORRECTIONS), 'utf8')) : {}
const now = readdirSync(path.join(root, FOLDER)).filter((name) => name.endsWith('.sql'))
const problems = []
const unlessUnrun = (name, value) => `If it has never run on the live database, record that in ${CORRECTIONS}: { "${name}": "${value}" }`

for (const [name, commit] of added) {
  if (!now.includes(name)) {
    if (corrections[name] !== 'removed') {
      problems.push(`${name} was removed or renamed. The live database has run it: put it back. (${unlessUnrun(name, 'removed')})`)
    }
    continue
  }
  const text = readFileSync(path.join(root, FOLDER, name), 'utf8')
  if (text !== git('show', `${commit}:${FOLDER}/${name}`) && corrections[name] !== fingerprint(text)) {
    problems.push(
      `${name} was changed. The live database will not run it again: undo the change and write a new migration. (${unlessUnrun(name, fingerprint(text))})`,
    )
  }
}

const versions = new Map()
for (const name of now) {
  const match = NAME.exec(name)
  if (!match) {
    problems.push(`${name} is not named like a migration (14 digits, an underscore, a name, .sql): it would be skipped or run in the wrong order.`)
    continue
  }
  if (versions.has(match[1])) problems.push(`${name} and ${versions.get(match[1])} have the same number: only one of them would run.`)
  versions.set(match[1], name)
  // After everything there was when it was added (not committed yet: after everything committed).
  const before = latest(added.has(name) ? `${added.get(name)}^` : 'HEAD')
  if (match[1] <= before) problems.push(`${name} must be numbered after ${before}, a migration that existed before it.`)
}

if (problems.length) {
  console.error(`Database migrations:\n- ${problems.join('\n- ')}`)
  process.exit(1)
}
console.log(`Migrations: ${added.size} committed and unchanged, ${now.filter((name) => !added.has(name)).length} new`)
