#!/usr/bin/env node
// `npm run backup`: a copy of the live data on this computer, proved by restoring it.
//
//   npm run backup                 database + files, then the restore rehearsal on the new copy
//   npm run backup -- --verify     only the rehearsal, on the newest copy (or the folder given)
//
// Copies go to ~/Backups/operations-hub/<date>/ (BACKUP_DIR changes the place), never inside the project, so they
// cannot be committed or uploaded. They hold your customers' data: keep that folder private.
// Needs, from .env.setup: SUPABASE_ACCESS_TOKEN, SUPABASE_PROJECT_REF, SUPABASE_DB_PASSWORD; and Postgres.app.
import { createHash } from 'node:crypto'
import { chmodSync, createReadStream, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { buildSchema, createScratch, programs } from '../db/scratch.mjs'
import { pickApiKeys, supabaseManagement } from '../setup/clients.mjs'
import { readEnvFile } from '../setup/env-file.mjs'
import { createHttp, HttpError } from '../setup/http.mjs'
import { countRows, DUMPS, dumpDatabase, restoreData, runProgram, tableCounts } from './database.mjs'

const STAMP = /^\d{4}-\d\d-\d\dT\d{4}Z$/
const PAGE = 100

export const backupRoot = (env) => env.BACKUP_DIR || path.join(homedir(), 'Backups', 'operations-hub')

/** Where to dump from. The shared pooler's session mode (port 5432) works over IPv4 and runs a whole dump; the direct address needs IPv6. */
export function connectionFrom(entries, ref) {
  const primary = (Array.isArray(entries) ? entries : []).find((entry) => entry.database_type === 'PRIMARY' && entry.db_host && entry.db_user)
  if (primary?.db_host.endsWith('.pooler.supabase.com')) {
    return { host: primary.db_host, port: 5432, user: primary.db_user, database: primary.db_name || 'postgres' }
  }
  return { host: `db.${ref}.supabase.co`, port: 5432, user: 'postgres', database: 'postgres' }
}

const sha256 = (file) =>
  new Promise((resolve, reject) => {
    const hash = createHash('sha256')
    createReadStream(file).on('data', (chunk) => hash.update(chunk)).on('error', reject).on('end', () => resolve(hash.digest('hex')))
  })

/** The newest finished copy in `root`, or null. */
export const newestBackup = (root) => {
  const found = existsSync(root) ? readdirSync(root).filter((name) => STAMP.test(name)).sort() : []
  return found.length ? path.join(root, found.at(-1)) : null
}

/**
 * Copies every file of every bucket into `folder/<bucket>/<path>`. Files already there with the same size are not
 * downloaded again, and nothing is ever deleted: a file removed from the app stays in the backup.
 */
export async function copyFiles({ projectUrl, key, folder, fetch, sleep, log }) {
  const headers = { Authorization: `Bearer ${key}`, apikey: key }
  const request = createHttp({ fetch, sleep })
  const storage = `${projectUrl}/storage/v1`
  const summary = {}
  const failed = []
  const root = path.resolve(folder)

  const download = async (url) => {
    for (let attempt = 1; ; attempt++) {
      try {
        const response = await fetch(url, { headers, signal: AbortSignal.timeout(120_000) })
        if (response.ok) return Buffer.from(await response.arrayBuffer())
        throw new Error(`HTTP ${response.status}`)
      } catch (error) {
        if (attempt >= 3) throw error
        await sleep(1000 * attempt)
      }
    }
  }

  const buckets = (await request('Storage', 'GET', `${storage}/bucket`, { headers })) ?? []
  for (const bucket of buckets) {
    const stats = (summary[bucket.id] = { files: 0, bytes: 0, added: 0 })
    const copyOne = async (name, size) => {
      const target = path.resolve(root, bucket.id, ...name.split('/'))
      const inside = path.relative(root, target)
      if (!inside || inside.startsWith('..') || path.isAbsolute(inside)) {
        failed.push(`${bucket.id}/${name} (a name that leads outside the backup folder)`)
        return
      }
      stats.files += 1
      const have = existsSync(target) ? statSync(target).size : -1
      if (have >= 0 && (size == null || size === have)) {
        stats.bytes += have
        return
      }
      try {
        const bytes = await download(`${storage}/object/${encodeURIComponent(bucket.id)}/${name.split('/').map(encodeURIComponent).join('/')}`)
        mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 })
        writeFileSync(`${target}.partial`, bytes, { mode: 0o600 })
        renameSync(`${target}.partial`, target)
        stats.bytes += bytes.length
        stats.added += 1
      } catch (error) {
        stats.files -= 1
        failed.push(`${bucket.id}/${name} (${error.message})`)
      }
    }
    const walk = async (prefix) => {
      for (let offset = 0; ; offset += PAGE) {
        const page =
          (await request('Storage', 'POST', `${storage}/object/list/${encodeURIComponent(bucket.id)}`, {
            headers,
            json: { prefix, limit: PAGE, offset, sortBy: { column: 'name', order: 'asc' } },
          })) ?? []
        for (const item of page) {
          // A folder has no id.
          if (item.id === null) await walk(`${prefix}${item.name}/`)
          else await copyOne(`${prefix}${item.name}`, item.metadata?.size)
        }
        if (page.length < PAGE) return
      }
    }
    await walk('')
    log(`  ${bucket.id}: ${stats.files} files, ${stats.added} new`)
  }
  return { summary, failed }
}

/** Restores a copy's data into a throwaway database on this computer and compares every table with what the copy says it holds. */
export async function verifyBackup({ folder, log }) {
  const manifest = JSON.parse(readFileSync(path.join(folder, 'manifest.json'), 'utf8'))
  for (const { file } of Object.values(DUMPS)) {
    if ((await sha256(path.join(folder, file))) !== manifest.dumps?.[file]?.sha256) {
      return { ok: false, problem: `${file} is not as it was when it was made (damaged?).` }
    }
  }
  log('  building an empty copy of the app, then restoring the backup into it')
  const scratch = await createScratch({ also: ['pg_restore'], local: true })
  let restored
  try {
    await buildSchema(scratch)
    restoreData(scratch, path.join(folder, DUMPS.app.file))
    restored = tableCounts(scratch)
  } finally {
    scratch.finish()
  }
  const expected = Object.fromEntries(Object.entries(manifest.tables).filter(([table]) => table.startsWith('public.')).map(([table, rows]) => [table.slice(7), rows]))
  const different = [...new Set([...Object.keys(expected), ...Object.keys(restored)])].filter((table) => expected[table] !== restored[table])
  if (different.length) {
    return { ok: false, problem: `These tables came back different: ${different.slice(0, 8).map((t) => `${t} (backup ${expected[t] ?? 'none'}, restored ${restored[t] ?? 'none'})`).join('; ')}.` }
  }
  const rows = Object.values(restored).reduce((sum, count) => sum + count, 0)
  return { ok: true, tables: Object.keys(restored).length, rows }
}

/**
 * @param {object} deps
 * @param {string} deps.repo
 * @param {string[]} [deps.args]
 * @param {Record<string, string|undefined>} deps.env
 * @param {typeof fetch} deps.fetch
 * @param {typeof runProgram} [deps.exec]
 * @param {(text: string) => void} deps.log
 * @param {() => Date} [deps.now]
 * @param {(ms: number) => Promise<void>} [deps.sleep]
 * @param {(name: string) => string} [deps.program]  the path of a Postgres program
 * @param {typeof countRows} [deps.count]
 * @param {typeof verifyBackup} [deps.verify]
 * @param {typeof connectionFrom} [deps.connectionFor]
 * @returns {Promise<{ ok: boolean }>}
 */
export async function runBackup({
  repo,
  args = [],
  env,
  fetch,
  exec = runProgram,
  log,
  now = () => new Date(),
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  program,
  count = countRows,
  verify = verifyBackup,
  connectionFor = connectionFrom,
}) {
  const stop = (text) => {
    log(`Nothing was backed up. ${text}`)
    return { ok: false }
  }
  const verifyOnly = args[0] === '--verify'
  if (args.length && (!verifyOnly || args.length > 2)) return stop(`Unknown option: ${args.join(' ')}`)
  const root = backupRoot(env)

  const prove = async (folder) => {
    log(`\nProving the backup by restoring it (${path.basename(folder)})`)
    const result = await verify({ folder, log })
    if (!result.ok) {
      log(`\nTHE BACKUP DID NOT PASS: ${result.problem}`)
      return { ok: false }
    }
    log(`  restored ${result.tables} tables and ${result.rows} rows: the same as the backup says. The backup works.`)
    return { ok: true }
  }

  if (verifyOnly) {
    const folder = args[1] ? path.resolve(args[1]) : newestBackup(root)
    if (!folder || !existsSync(path.join(folder, 'manifest.json'))) return stop(`There is no backup to check${args[1] ? ` at ${args[1]}` : ` in ${root}`}. Run npm run backup first.`)
    return prove(folder)
  }

  const config = readEnvFile(path.join(repo, '.env.setup'))
  const missing = ['SUPABASE_ACCESS_TOKEN', 'SUPABASE_PROJECT_REF', 'SUPABASE_DB_PASSWORD'].filter((key) => !config.get(key))
  if (missing.length) return stop(`.env.setup is missing ${missing.join(', ')}.`)
  const ref = config.get('SUPABASE_PROJECT_REF')
  const password = config.get('SUPABASE_DB_PASSWORD')
  let bin
  try {
    bin = program ?? ((name) => path.join(programs(['pg_dump', 'pg_restore', 'psql', 'initdb', 'pg_ctl']) || '.', name))
  } catch (error) {
    return stop(error.message)
  }

  const iso = now().toISOString()
  const folder = path.join(root, `${iso.slice(0, 10)}T${iso.slice(11, 13)}${iso.slice(14, 16)}Z`)
  if (existsSync(folder)) return stop('There is a backup from this very minute already. Wait a minute and run it again.')
  const partial = `${folder}.partial`
  mkdirSync(partial, { recursive: true, mode: 0o700 })
  try {
    const request = createHttp({ fetch, sleep })
    const api = supabaseManagement({ request, token: config.get('SUPABASE_ACCESS_TOKEN') })
    let pooler
    let keys
    try {
      pooler = await api.pooler(ref)
      keys = await api.apiKeys(ref)
    } catch (error) {
      if (error instanceof HttpError && [401, 403].includes(error.status)) {
        return stop('Supabase did not accept SUPABASE_ACCESS_TOKEN in .env.setup. Create a new one at supabase.com/dashboard/account/tokens and replace it there.')
      }
      throw error
    }
    const key = pickApiKeys(keys).secret
    if (!key) return stop('Supabase gave no secret key for the project, so the files cannot be copied.')

    log(`Backing up to ${root}`)
    log('\n1/2 Database')
    await dumpDatabase({ exec, program: bin, connection: connectionFor(pooler, ref), password, folder: partial })
    const tables = { ...(await count(path.join(partial, DUMPS.app.file), { program: bin })), ...(await count(path.join(partial, DUMPS.logins.file), { program: bin })) }
    const dumps = {}
    for (const { file } of Object.values(DUMPS)) {
      chmodSync(path.join(partial, file), 0o600)
      dumps[file] = { bytes: statSync(path.join(partial, file)).size, sha256: await sha256(path.join(partial, file)) }
    }
    log(`  ${Object.keys(tables).filter((t) => t.startsWith('public.')).length} tables, ${Object.values(tables).reduce((sum, rows) => sum + rows, 0)} rows`)

    log('\n2/2 Files')
    const { summary, failed } = await copyFiles({ projectUrl: `https://${ref}.supabase.co`, key, folder: path.join(root, 'files'), fetch, sleep, log })
    if (failed.length) log(`  ${failed.length} files could not be copied: ${failed.slice(0, 5).join('; ')}${failed.length > 5 ? '; …' : ''}`)

    writeFileSync(
      path.join(partial, 'manifest.json'),
      `${JSON.stringify({ createdAt: now().toISOString(), projectRef: ref, tables, dumps, files: summary, filesNotCopied: failed }, null, 2)}\n`,
      { mode: 0o600 },
    )
    renameSync(partial, folder)
    log(`\nSaved: ${folder}`)
    const proof = await prove(folder)
    return { ok: proof.ok && failed.length === 0 }
  } catch (error) {
    log(`Backup stopped: ${error.message}`)
    return { ok: false }
  } finally {
    // A copy that did not finish is not kept: it must never be mistaken for a backup.
    rmSync(partial, { recursive: true, force: true })
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const result = await runBackup({
    repo: fileURLToPath(new URL('../../', import.meta.url)),
    args: process.argv.slice(2),
    env: process.env,
    fetch: globalThis.fetch,
    log: (text) => console.log(text),
  })
  process.exit(result.ok ? 0 : 1)
}
