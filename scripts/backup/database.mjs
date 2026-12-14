// The database part of a backup: dump it, read what a dump holds, restore it into a scratch database (never a
// real one) and count rows. Used by `npm run backup` and by the database tests, which prove it on every change.
import { spawn } from 'node:child_process'
import path from 'node:path'
import { createInterface } from 'node:readline'

import { must, run } from '../db/scratch.mjs'

/**
 * What is kept, in two files (pg_dump cannot mix a whole schema and single tables of another in one run: the tables
 * would silently replace the schema): everything of the app (public), and the staff logins. Not Vault (its key
 * stays with Supabase, so a copy could not be read: tokens are entered again) and not Storage (the backup copies
 * the files itself).
 */
export const DUMPS = {
  app: { file: 'database.dump', args: ['--schema=public'] },
  logins: { file: 'logins.dump', args: ['--data-only', '--table=auth.users', '--table=auth.identities'] },
}

/** Runs a program; resolves with its exit code and what it said (never rejects). */
export function runProgram(command, args, { env, cwd } = {}) {
  return new Promise((resolve) => {
    const child = spawn(command, args, { env, cwd, stdio: ['ignore', 'pipe', 'pipe'] })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (data) => (stdout += data))
    child.stderr.on('data', (data) => (stderr += data))
    child.on('error', (error) => resolve({ code: 127, stdout, stderr: error.message }))
    child.on('close', (code) => resolve({ code: code ?? 1, stdout, stderr }))
  })
}

/** In plain words what a failed dump means and what to do. */
export function explainDumpError(stderr) {
  const text = String(stderr ?? '').trim()
  if (/password authentication failed|no password supplied|SCRAM/i.test(text)) {
    return 'Supabase refused the database password in .env.setup (SUPABASE_DB_PASSWORD). In Supabase: Project Settings, Database, Reset database password. Put the new one in .env.setup and run this again.'
  }
  if (/server version mismatch|aborting because of server version/i.test(text)) {
    return 'The pg_dump on this computer is older than the database. Install the newest Postgres.app and run this again.'
  }
  if (/could not translate host name|could not connect|timeout|unreachable|refused|SSL/i.test(text)) {
    return `Could not reach the database. Check the internet connection and run this again. (${text.split('\n').pop()})`
  }
  return `The dump failed: ${text.split('\n').slice(-5).join(' | ') || 'no message'}`
}

/**
 * pg_dump into `folder`: one custom-format archive per entry of DUMPS.
 * @param {object} options
 * @param {typeof runProgram} options.exec
 * @param {(name: string) => string} options.program
 * @param {{ host: string, port: number, user: string, database: string }} options.connection
 * @param {string} [options.password]  given to pg_dump through its environment, never on the command line
 * @param {string} [options.ssl]
 * @param {Record<string, string|undefined>} [options.env]
 * @param {string} options.folder
 */
export async function dumpDatabase({ exec, program, connection, password, ssl = 'require', env = process.env, folder }) {
  for (const { file, args } of Object.values(DUMPS)) {
    const result = await exec(
      program('pg_dump'),
      [
        '--format=custom', '--no-owner', '--no-privileges', ...args,
        '--file', path.join(folder, file),
        '--host', connection.host, '--port', String(connection.port), '--username', connection.user, '--dbname', connection.database,
      ],
      { env: { ...env, ...(password ? { PGPASSWORD: password } : {}), PGSSLMODE: ssl } },
    )
    if (result.code !== 0) throw new Error(explainDumpError(result.stderr))
  }
}

/** The rows of every table in an archive, e.g. { 'public.contacts': 12, 'auth.users': 3 }, read without restoring it. */
export function countRows(file, { program }) {
  return new Promise((resolve, reject) => {
    const child = spawn(program('pg_restore'), ['--data-only', '--file', '-', file], { stdio: ['ignore', 'pipe', 'pipe'] })
    const counts = {}
    let table = null
    let stderr = ''
    child.stderr.on('data', (data) => (stderr += data))
    createInterface({ input: child.stdout }).on('line', (line) => {
      if (table) {
        if (line === '\\.') table = null
        else counts[table] += 1
        return
      }
      const start = /^COPY (.+?) \(.*\) FROM stdin;$/.exec(line)
      if (start) {
        table = start[1].replaceAll('"', '')
        counts[table] = 0
      }
    })
    child.on('error', reject)
    child.on('close', (code) => (code === 0 ? resolve(counts) : reject(new Error(`The backup file could not be read: ${stderr.trim().split('\n').pop()}`))))
  })
}

/** Rows per table of `public` in a scratch database, e.g. { contacts: 12 }. */
export function tableCounts(scratch) {
  const sql = `select table_name || '=' || (xpath('/row/c/text()', query_to_xml(format('select count(*) as c from public.%I', table_name), false, true, '')))[1]::text
    from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE' order by 1`
  const out = must(scratch.psql(['-At', '-c', sql]), 'Counting the rows').stdout
  return Object.fromEntries(out.split('\n').filter(Boolean).map((line) => [line.slice(0, line.lastIndexOf('=')), Number(line.slice(line.lastIndexOf('=') + 1))]))
}

/**
 * Puts the data of an archive's `public` tables into a scratch database that has the schema (every migration
 * applied): what the rows of the migrations' own starting data hold is replaced, triggers do not run.
 */
export function restoreData(scratch, file) {
  must(
    scratch.psql([
      '-c',
      `do $$ declare t text; begin
         for t in select format('%I.%I', schemaname, tablename) from pg_tables where schemaname = 'public'
         loop execute 'truncate table ' || t || ' restart identity cascade'; end loop;
       end $$`,
    ]),
    'Emptying the starting data',
  )
  const { host, port, user, database } = scratch.connection
  return must(
    run(
      scratch.program('pg_restore'),
      [
        '--data-only', '--schema=public', '--disable-triggers', '--no-owner', '--no-privileges', '--exit-on-error',
        '--host', host, '--port', String(port), '--username', user, '--dbname', database, file,
      ],
      { env: scratch.env },
    ),
    'Restoring the backup',
  )
}
