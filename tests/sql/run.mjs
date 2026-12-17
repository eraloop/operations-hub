#!/usr/bin/env node
// `npm run test:sql`: a throwaway Postgres with a stand-in for Supabase (shim.sql), every migration, then the
// suites in order (01_…, 02_…: each builds on the fixtures of the ones before).
//
// With PGHOST set (GitHub): a scratch database on that server, dropped afterwards. Otherwise a server of its
// own from the Postgres programs on this computer (Postgres.app, or PG_BIN, or the PATH), removed afterwards.
// With --keep: both stay up, and how to connect is printed.
import assert from 'node:assert/strict'
import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { countRows, DUMPS, dumpDatabase, restoreData, runProgram, tableCounts } from '../../scripts/backup/database.mjs'
import { buildSchema, createScratch, must } from '../../scripts/db/scratch.mjs'

import { checkoutPaymentConcurrency, customerConcurrency, dayCloseConcurrency, deleteConcurrency, eventConcurrency, owesConcurrency, pushConcurrency, resellerConcurrency, rewardConcurrency } from './concurrency.mjs'

const here = fileURLToPath(new URL('.', import.meta.url))
const keep = process.argv.includes('--keep')

// Ctrl-C or a stop: still clean up. (The work is synchronous: a stop is noticed between steps.)
let stopped = false
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => (stopped = true))
async function stillWanted() {
  await new Promise((resolve) => setImmediate(resolve))
  if (stopped) throw new Error('Stopped.')
}

/**
 * The backup (scripts/backup) on the data the suites left: dumped, read, restored into a second database built
 * from the migrations, and every table has the same rows.
 */
async function backupRoundtrip(scratch) {
  const folder = mkdtempSync(path.join(tmpdir(), 'hub-backup-'))
  let copy
  try {
    await dumpDatabase({ exec: runProgram, program: scratch.program, connection: scratch.connection, password: scratch.env.PGPASSWORD, ssl: 'prefer', env: scratch.env, folder })
    const file = path.join(folder, DUMPS.app.file)
    const inArchive = await countRows(file, { program: scratch.program })
    const logins = await countRows(path.join(folder, DUMPS.logins.file), { program: scratch.program })
    copy = scratch.another(`hub_restore_${process.pid}`)
    await buildSchema(copy)
    restoreData(copy, file)
    const before = tableCounts(scratch)
    const rows = Object.values(before).reduce((sum, count) => sum + count, 0)
    assert.ok(rows > 0, 'The suites left no data to back up.')
    assert.deepEqual(tableCounts(copy), before, 'The restored database differs from the one that was backed up.')
    assert.deepEqual(
      Object.fromEntries(Object.entries(inArchive).filter(([table]) => table.startsWith('public.')).map(([table, count]) => [table.slice(7), count])),
      before,
      'The backup file holds other rows than the database had.',
    )
    const users = Number(must(scratch.psql(['-At', '-c', 'select count(*) from auth.users']), 'Counting the staff logins').stdout)
    assert.equal(logins['auth.users'], users, 'The staff logins are not in the backup.')
    console.log(`ok backup and restore (${Object.keys(before).length} tables, ${rows} rows, ${users} staff logins)`)
  } finally {
    copy?.drop()
    rmSync(folder, { recursive: true, force: true })
  }
}

let scratch
try {
  scratch = await createScratch({ also: ['pg_dump', 'pg_restore'] })
  console.log(`${await buildSchema(scratch, { stillWanted })} migrations applied`)

  const suites = readdirSync(here).filter((name) => /^\d\d_.+\.sql$/.test(name)).sort()
  const unnumbered = readdirSync(here).filter((name) => name.endsWith('.sql') && name !== 'shim.sql' && !suites.includes(name))
  if (suites.length === 0 || unnumbered.length) {
    throw new Error(unnumbered.length ? `Not run (name them NN_name.sql): ${unnumbered.join(', ')}` : 'No database suites were found.')
  }
  for (const name of suites) {
    await stillWanted()
    const started = Date.now()
    const result = must(scratch.psql(['-f', path.join(here, name)]), `Suite ${name}`)
    // Each suite ends by saying so: one that stops early must not pass.
    if (!/all passed/.test(result.stdout)) throw new Error(`Suite ${name} ended without "all passed":\n${result.stdout.slice(-2000)}`)
    console.log(`ok ${name} (${((Date.now() - started) / 1000).toFixed(1)} s)`)
  }
  await stillWanted()
  await customerConcurrency(scratch)
  await rewardConcurrency(scratch)
  await pushConcurrency(scratch)
  await resellerConcurrency(scratch)
  await eventConcurrency(scratch)
  await dayCloseConcurrency(scratch)
  await checkoutPaymentConcurrency(scratch)
  await owesConcurrency(scratch)
  await deleteConcurrency(scratch)
  await stillWanted()
  await backupRoundtrip(scratch)
  console.log(`\n${suites.length} database suites passed`)
} catch (error) {
  console.error(`\n${error.message}`)
  process.exitCode = 1
} finally {
  scratch?.finish({ keep })
}
