// Changes to a Supabase database that the setup (`npm run setup`) and the release on GitHub both make.
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'

export const sqlText = (value) => `'${String(value).replace(/'/g, "''")}'`

export const migrationFiles = (folder) => readdirSync(folder).filter((file) => /^\d+_[\w-]+\.sql$/.test(file)).sort()

/**
 * Applies the migrations the database has not run yet, in order. Each goes with
 * its bookkeeping row in one request: both commit or neither does, and the first
 * failure stops the run (those before it stay applied).
 *
 * @param {object} deps
 * @param {(sql: string) => Promise<unknown>} deps.execute  statements in one transaction
 * @param {(sql: string) => Promise<{ version: unknown }[]>} deps.rows  one SELECT
 * @param {string} deps.folder  supabase/migrations
 * @param {(file: string) => void} [deps.applied]  told after each one
 * @param {boolean} [deps.refuseIfAhead]  stop when the database has migrations newer than this folder's
 * @returns {Promise<string[]>} the files applied
 */
export async function applyMigrations({ execute, rows, folder, applied = () => {}, refuseIfAhead = false }) {
  // The Supabase CLI's own bookkeeping table, so `supabase db push` agrees later.
  await execute(
    'create schema if not exists supabase_migrations;\ncreate table if not exists supabase_migrations.schema_migrations (version text primary key, statements text[], name text);',
  )
  const done = new Set((await rows('select version from supabase_migrations.schema_migrations')).map((row) => String(row.version)))
  const files = migrationFiles(folder)
  if (refuseIfAhead) {
    const latest = files.at(-1)?.split('_')[0] ?? ''
    const ahead = [...done].filter((version) => version > latest).sort()
    if (ahead.length) {
      throw new Error(`The database has migrations this version does not (${ahead.join(', ')}): releasing it would put older code on a newer database. Push the code that has them.`)
    }
  }
  const pending = files.filter((file) => !done.has(file.slice(0, file.indexOf('_'))))
  for (const file of pending) {
    const version = file.slice(0, file.indexOf('_'))
    const sql = readFileSync(path.join(folder, file), 'utf8')
    try {
      await execute(
        `${sql}\n;\ninsert into supabase_migrations.schema_migrations (version, name, statements) values (${sqlText(version)}, ${sqlText(file.slice(version.length + 1, -4))}, '{}');`,
      )
    } catch (error) {
      error.message = `Migration ${file} failed: ${error.message}`
      throw error
    }
    applied(file)
  }
  return pending
}

/** SQL that stores values in Supabase Vault under these names: created, or replaced (with `keep`, left as they are). */
export function vaultSql(values, { keep = false } = {}) {
  const upsert = ([name, value]) => `
  select s.id into v_id from vault.secrets s where s.name = ${sqlText(name)};
  if v_id is null then perform vault.create_secret(${sqlText(value)}, ${sqlText(name)});${keep ? '' : ` else perform vault.update_secret(v_id, ${sqlText(value)});`} end if;`
  return `do $setup$
declare v_id uuid;
begin${Object.entries(values).map(upsert).join('')}
end
$setup$;`
}
