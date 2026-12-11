#!/usr/bin/env node
// `npm run test:sql`: a throwaway Postgres with a stand-in for Supabase (shim.sql), every migration, then the
// suites in order (01_…, 02_…: each builds on the fixtures of the ones before).
//
// With PGHOST set (GitHub): a scratch database on that server, dropped afterwards. Otherwise a server of its
// own from the Postgres programs on this computer (Postgres.app, or PG_BIN, or the PATH), removed afterwards.
// With --keep: both stay up, and how to connect is printed.
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = fileURLToPath(new URL('.', import.meta.url))
const migrations = path.resolve(here, '..', '..', 'supabase', 'migrations')
const keep = process.argv.includes('--keep')
const external = Boolean(process.env.PGHOST)

/** The folder of the Postgres programs; '' for the PATH. */
function programs(needed) {
  const linux = existsSync('/usr/lib/postgresql')
    ? readdirSync('/usr/lib/postgresql')
        .sort((a, b) => Number(b) - Number(a))
        .map((version) => `/usr/lib/postgresql/${version}/bin`)
    : []
  for (const dir of [process.env.PG_BIN, '/Applications/Postgres.app/Contents/Versions/latest/bin', ...linux]) {
    if (dir && needed.every((name) => existsSync(path.join(dir, name)))) return dir
  }
  if (needed.every((name) => spawnSync(name, ['--version']).status === 0)) return ''
  throw new Error(`Postgres was not found (${needed.join(', ')}). Install it (on a Mac: Postgres.app), or set PG_BIN to its bin folder.`)
}

function run(command, args, options = {}) {
  return spawnSync(command, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, ...options })
}

function must(result, what) {
  if (result.status === 0) return result
  const output = [result.stdout, result.stderr, result.error?.message].filter(Boolean).join('\n').trim().split('\n').slice(-40).join('\n')
  throw new Error(`${what} failed:\n${output}`)
}

const freePort = () =>
  new Promise((resolve, reject) => {
    const server = createServer()
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address()
      server.close(() => resolve(port))
    })
  })

const bin = programs(external ? ['psql'] : ['psql', 'initdb', 'pg_ctl'])
const program = (name) => (bin ? path.join(bin, name) : name)
const database = external ? `hub_test_${process.pid}` : 'postgres'
const env = { ...process.env }
let folder = null

const psql = (db, args, options) => run(program('psql'), ['-X', '-q', '-v', 'ON_ERROR_STOP=1', '-d', db, ...args], { env, ...options })

// Ctrl-C or a stop: still clean up. (The work is synchronous: a stop is noticed between steps.)
let stopped = false
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => (stopped = true))
async function stillWanted() {
  await new Promise((resolve) => setImmediate(resolve))
  if (stopped) throw new Error('Stopped.')
}

try {
  if (external) {
    must(psql('postgres', ['-c', `create database ${database} template template0 encoding 'UTF8'`]), 'Creating the test database')
    must(psql('postgres', ['-c', `alter database ${database} set timezone = 'UTC'`]), 'Setting the time zone')
  } else {
    folder = mkdtempSync(path.join(tmpdir(), 'hub-test-'))
    const data = path.join(folder, 'data')
    must(run(program('initdb'), ['-D', data, '-U', 'postgres', '--auth=trust', '-E', 'UTF8', '--locale=en_US.UTF-8']), 'Preparing a database server')
    const port = await freePort()
    // Not piped: the server keeps the pipe open, and this would wait for it.
    const started = run(
      program('pg_ctl'),
      ['-D', data, '-l', path.join(folder, 'server.log'), '-w', '-o', `-p ${port} -c listen_addresses=127.0.0.1 -c unix_socket_directories='' -c timezone=UTC`, 'start'],
      { stdio: 'ignore' },
    )
    if (started.status !== 0) {
      const log = path.join(folder, 'server.log')
      throw new Error(`Starting the database server failed:\n${existsSync(log) ? readFileSync(log, 'utf8').slice(-2000) : 'no log'}`)
    }
    Object.assign(env, { PGHOST: '127.0.0.1', PGPORT: String(port), PGUSER: 'postgres' })
  }

  must(psql(database, ['-f', path.join(here, 'shim.sql')]), 'The Supabase stand-in (shim.sql)')
  const files = readdirSync(migrations).filter((name) => name.endsWith('.sql')).sort()
  for (const name of files) {
    await stillWanted()
    // Extensions Supabase has and a plain Postgres does not: the stand-in provides what is used of them.
    const sql = readFileSync(path.join(migrations, name), 'utf8').replace(/^create extension if not exists (pg_cron|pg_net|supabase_vault) .*$/gm, '')
    must(psql(database, ['-1', '-f', '-'], { input: sql }), `Migration ${name}`)
  }
  console.log(`${files.length} migrations applied`)

  const suites = readdirSync(here).filter((name) => /^\d\d_.+\.sql$/.test(name)).sort()
  const unnumbered = readdirSync(here).filter((name) => name.endsWith('.sql') && name !== 'shim.sql' && !suites.includes(name))
  if (suites.length === 0 || unnumbered.length) {
    throw new Error(unnumbered.length ? `Not run (name them NN_name.sql): ${unnumbered.join(', ')}` : 'No database suites were found.')
  }
  for (const name of suites) {
    await stillWanted()
    const started = Date.now()
    const result = must(psql(database, ['-f', path.join(here, name)]), `Suite ${name}`)
    // Each suite ends by saying so: one that stops early must not pass.
    if (!/all passed/.test(result.stdout)) throw new Error(`Suite ${name} ended without "all passed":\n${result.stdout.slice(-2000)}`)
    console.log(`ok ${name} (${((Date.now() - started) / 1000).toFixed(1)} s)`)
  }
  console.log(`\n${suites.length} database suites passed`)
} catch (error) {
  console.error(`\n${error.message}`)
  process.exitCode = 1
} finally {
  if (keep) {
    console.log(`\nLeft running: psql -h ${env.PGHOST} -p ${env.PGPORT ?? 5432} -U ${env.PGUSER ?? 'postgres'} -d ${database}`)
    if (folder) console.log(`Stop it with: "${program('pg_ctl')}" -D "${path.join(folder, 'data')}" stop`)
  } else if (external) {
    psql('postgres', ['-c', `drop database if exists ${database} with (force)`])
  } else if (folder) {
    run(program('pg_ctl'), ['-D', path.join(folder, 'data'), '-m', 'immediate', 'stop'], { stdio: 'ignore' })
    rmSync(folder, { recursive: true, force: true })
  }
}
