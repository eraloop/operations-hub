// A throwaway Postgres for tests and rehearsals (never a real project): the database tests (tests/sql/run.mjs)
// and the backup rehearsal (scripts/backup) both use it.
//
// With PGHOST set (GitHub): scratch databases on that server, dropped afterwards. Otherwise a server of its own,
// started from the Postgres programs on this computer (Postgres.app, or PG_BIN, or the PATH), removed afterwards.
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../../', import.meta.url))

/** The folder of the Postgres programs; '' for the PATH. */
export function programs(needed) {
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

/** The full path of one Postgres program, found as `programs` does. */
export function programPath(name, needed = [name]) {
  const bin = programs(needed)
  return bin ? path.join(bin, name) : name
}

export function run(command, args, options = {}) {
  return spawnSync(command, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, ...options })
}

export function must(result, what) {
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

/**
 * @param {{ also?: string[], local?: boolean }} [options]  further Postgres programs needed (pg_dump, pg_restore); `local`:
 *   always a server of its own, whatever PGHOST says (a rehearsal must never touch a server someone uses)
 */
export async function createScratch({ also = [], local = false } = {}) {
  const external = !local && Boolean(process.env.PGHOST)
  const bin = programs(['psql', ...also, ...(external ? [] : ['initdb', 'pg_ctl'])])
  const program = (name) => (bin ? path.join(bin, name) : name)
  const env = { ...process.env }
  let folder = null
  const psqlOn = (db, args, options) => run(program('psql'), ['-X', '-q', '-v', 'ON_ERROR_STOP=1', '-d', db, ...args], { env, ...options })

  const stop = () => {
    if (folder) {
      run(program('pg_ctl'), ['-D', path.join(folder, 'data'), '-m', 'immediate', 'stop'], { stdio: 'ignore' })
      rmSync(folder, { recursive: true, force: true })
    }
  }
  const create = (name) => {
    must(psqlOn('postgres', ['-c', `create database ${name} template template0 encoding 'UTF8'`]), 'Creating the test database')
    must(psqlOn('postgres', ['-c', `alter database ${name} set timezone = 'UTC'`]), 'Setting the time zone')
  }

  if (!external) {
    try {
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
    } catch (error) {
      stop()
      throw error
    }
  }

  const dropped = new Set()
  /** One database of the scratch server: the first one, or another made beside it. */
  const handle = (database) => ({
    database,
    env,
    program,
    connection: { host: env.PGHOST, port: Number(env.PGPORT ?? 5432), user: env.PGUSER ?? 'postgres', database },
    psql: (args, options) => psqlOn(database, args, options),
    drop() {
      if (external || database !== 'postgres') {
        dropped.add(database)
        psqlOn('postgres', ['-c', `drop database if exists ${database} with (force)`])
      }
    },
  })

  const first = external ? `hub_test_${process.pid}` : 'postgres'
  if (external) create(first)
  const main = handle(first)
  return {
    ...main,
    folder,
    /** Another empty database on the same server. */
    another(name) {
      create(name)
      return handle(name)
    },
    /** Done: dropped, or with `keep` left running and how to reach it printed. */
    finish({ keep = false } = {}) {
      if (keep) {
        console.log(`\nLeft running: psql -h ${env.PGHOST} -p ${env.PGPORT ?? 5432} -U ${env.PGUSER ?? 'postgres'} -d ${first}`)
        if (folder) console.log(`Stop it with: "${program('pg_ctl')}" -D "${path.join(folder, 'data')}" stop`)
      } else if (external) {
        main.drop()
      } else {
        stop()
      }
    },
  }
}

/** The Supabase stand-in, then every migration, into a scratch database. Returns how many migrations. */
export async function buildSchema(scratch, { stillWanted = async () => {} } = {}) {
  const migrations = path.join(root, 'supabase', 'migrations')
  must(scratch.psql(['-f', path.join(root, 'tests', 'sql', 'shim.sql')]), 'The Supabase stand-in (shim.sql)')
  const files = readdirSync(migrations).filter((name) => name.endsWith('.sql')).sort()
  for (const name of files) {
    await stillWanted()
    // Extensions Supabase has and a plain Postgres does not: the stand-in provides what is used of them.
    const sql = readFileSync(path.join(migrations, name), 'utf8').replace(/^create extension if not exists (pg_cron|pg_net|supabase_vault) .*$/gm, '')
    must(scratch.psql(['-1', '-f', '-'], { input: sql }), `Migration ${name}`)
  }
  return files.length
}
