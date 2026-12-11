// Emits a Supabase-style `Database` type for the `public` schema from a live catalog.
// Usage: node gen-types.mjs <psql binary> [psql connection args...] > database.types.ts
import { execFileSync } from 'node:child_process'

const [psql, ...connection] = process.argv.slice(2)
const query = (sql) => JSON.parse(execFileSync(psql, [...connection, '-At', '-c', sql], { encoding: 'utf8' }).trim() || 'null')

const enums = query(`
  select coalesce(json_agg(json_build_object(
    'name', t.typname,
    'values', (select json_agg(e.enumlabel order by e.enumsortorder) from pg_enum e where e.enumtypid = t.oid)
  ) order by t.typname), '[]')
  from pg_type t join pg_namespace n on n.oid = t.typnamespace
  where n.nspname = 'public' and t.typtype = 'e'`)

const tables = query(`
  select coalesce(json_agg(json_build_object(
    'name', c.relname,
    'columns', (
      select json_agg(json_build_object(
        'name', a.attname, 'typname', ty.typname, 'typtype', ty.typtype,
        'elemtypname', et.typname, 'elemtyptype', et.typtype,
        'notnull', a.attnotnull, 'hasdefault', a.atthasdef,
        'identity', a.attidentity <> '', 'generated', a.attgenerated <> ''
      ) order by a.attnum)
      from pg_attribute a
      join pg_type ty on ty.oid = a.atttypid
      left join pg_type et on et.oid = ty.typelem and ty.typcategory = 'A'
      where a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped),
    'fks', (
      select coalesce(json_agg(json_build_object(
        'name', con.conname,
        'columns', (select json_agg(att.attname order by k.ord) from unnest(con.conkey) with ordinality k(attnum, ord)
                     join pg_attribute att on att.attrelid = con.conrelid and att.attnum = k.attnum),
        'refTable', rc.relname,
        'refColumns', (select json_agg(att.attname order by k.ord) from unnest(con.confkey) with ordinality k(attnum, ord)
                        join pg_attribute att on att.attrelid = con.confrelid and att.attnum = k.attnum),
        'oneToOne', exists (
          select 1 from pg_index i
          where i.indrelid = con.conrelid and i.indisunique and i.indpred is null
            and (select array_agg(x order by x) from unnest(i.indkey::int2[]) x)
              = (select array_agg(x order by x) from unnest(con.conkey) x))
      ) order by con.conname), '[]')
      from pg_constraint con join pg_class rc on rc.oid = con.confrelid
      where con.conrelid = c.oid and con.contype = 'f')
  ) order by c.relname), '[]')
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relkind in ('r', 'p')`)

const functions = query(`
  select coalesce(json_agg(f order by f->>'name'), '[]') from (
    select json_build_object(
      'name', p.proname,
      'retset', p.proretset,
      'rettypname', rt.typname, 'rettyptype', rt.typtype,
      'retelemtypname', (select e.typname from pg_type e where e.oid = rt.typelem and rt.typcategory = 'A'), 'retelemtyptype', (select e.typtype from pg_type e where e.oid = rt.typelem and rt.typcategory = 'A'),
      'nargdefaults', p.pronargdefaults,
      'args', coalesce((
        select json_agg(json_build_object(
          'name', a.name, 'mode', a.mode, 'typname', t.typname, 'typtype', t.typtype,
          'elemtypname', et.typname, 'elemtyptype', et.typtype
        ) order by a.ord)
        from unnest(coalesce(p.proallargtypes, p.proargtypes::oid[]),
                    coalesce(p.proargmodes, array_fill('i'::"char", array[p.pronargs])),
                    p.proargnames) with ordinality as a(typ, mode, name, ord)
        join pg_type t on t.oid = a.typ
        left join pg_type et on et.oid = t.typelem and t.typcategory = 'A'), '[]')
    ) as f
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    join pg_type rt on rt.oid = p.prorettype
    where n.nspname = 'public' and p.prokind = 'f' and rt.typname <> 'trigger'
  ) s`)

function tsType({ typname, typtype, elemtypname, elemtyptype }) {
  if (elemtypname) return `${tsType({ typname: elemtypname, typtype: elemtyptype })}[]`
  if (typtype === 'e') return `Database["public"]["Enums"]["${typname}"]`
  switch (typname) {
    case 'bool': return 'boolean'
    case 'int2': case 'int4': case 'int8': case 'float4': case 'float8': case 'numeric': return 'number'
    case 'json': case 'jsonb': return 'Json'
    case 'void': return 'undefined'
    case 'record': return 'Record<string, unknown>'
    case 'text': case 'varchar': case 'bpchar': case 'uuid': case 'date': case 'time': case 'timetz':
    case 'timestamp': case 'timestamptz': case 'interval': case 'bytea': case 'inet': case 'citext': case 'name':
      return 'string'
    default: return 'unknown'
  }
}

const ind = (n) => '  '.repeat(n)
const out = []
const line = (depth, text) => out.push(ind(depth) + text)

out.push(
  '// Generated from the SQL in supabase/migrations (catalog of a local Postgres with the',
  '// migrations applied). Once the Supabase CLI is set up, regenerate with:',
  '//   npx supabase gen types typescript --local > lib/supabase/database.types.ts',
  '',
  'export type Json =',
  '  | string',
  '  | number',
  '  | boolean',
  '  | null',
  '  | { [key: string]: Json | undefined }',
  '  | Json[]',
  '',
  'export type Database = {',
  '  // Allows to automatically instantiate createClient with right options',
  "  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)",
  '  __InternalSupabase: {',
  '    PostgrestVersion: "12"',
  '  }',
  '  public: {',
  '    Tables: {',
)

for (const table of tables) {
  line(3, `${table.name}: {`)
  for (const [section, mode] of [['Row', 'row'], ['Insert', 'insert'], ['Update', 'update']]) {
    line(4, `${section}: {`)
    for (const col of table.columns) {
      const type = tsType(col) + (col.notnull ? '' : ' | null')
      if (mode === 'row') line(5, `${col.name}: ${type}`)
      else if (col.generated) line(5, `${col.name}?: never`)
      else if (mode === 'update' || !col.notnull || col.hasdefault || col.identity) line(5, `${col.name}?: ${type}`)
      else line(5, `${col.name}: ${type}`)
    }
    line(4, '}')
  }
  if (table.fks.length === 0) {
    line(4, 'Relationships: []')
  } else {
    line(4, 'Relationships: [')
    for (const fk of table.fks) {
      line(5, '{')
      line(6, `foreignKeyName: "${fk.name}"`)
      line(6, `columns: [${fk.columns.map((c) => `"${c}"`).join(', ')}]`)
      line(6, `isOneToOne: ${fk.oneToOne}`)
      line(6, `referencedRelation: "${fk.refTable}"`)
      line(6, `referencedColumns: [${fk.refColumns.map((c) => `"${c}"`).join(', ')}]`)
      line(5, '},')
    }
    line(4, ']')
  }
  line(3, '}')
}

out.push('    }', '    Views: {', '      [_ in never]: never', '    }', '    Functions: {')

for (const fn of functions) {
  const inArgs = fn.args.filter((a) => ['i', 'b', 'v'].includes(a.mode))
  const tableCols = fn.args.filter((a) => ['o', 'b', 't'].includes(a.mode))
  const firstDefault = inArgs.length - fn.nargdefaults
  line(3, `${fn.name}: {`)
  if (inArgs.length === 0) {
    line(4, 'Args: never')
  } else {
    line(4, 'Args: {')
    inArgs.forEach((a, i) => line(5, `${a.name}${i >= firstDefault ? '?' : ''}: ${tsType(a)}`))
    line(4, '}')
  }
  if (tableCols.length > 0) {
    line(4, 'Returns: {')
    for (const c of tableCols) line(5, `${c.name}: ${tsType(c)}`)
    line(4, `}${fn.retset ? '[]' : ''}`)
  } else {
    const t = tsType({ typname: fn.rettypname, typtype: fn.rettyptype, elemtypname: fn.retelemtypname, elemtyptype: fn.retelemtyptype })
    line(4, `Returns: ${t}${fn.retset ? '[]' : ''}`)
    if (fn.rettyptype === 'c') {
      // Like `supabase gen types`: rows of a table, so related tables can be embedded.
      line(4, 'SetofOptions: {')
      line(5, 'from: "*"')
      line(5, `to: "${fn.rettypname}"`)
      line(5, `isOneToOne: ${!fn.retset}`)
      line(5, `isSetofReturn: ${fn.retset}`)
      line(4, '}')
    }
  }
  line(3, '}')
}

out.push('    }', '    Enums: {')
for (const e of enums) {
  line(3, `${e.name}:`)
  e.values.forEach((v) => line(4, `| "${v}"`))
}
out.push(
  '    }',
  '    CompositeTypes: {',
  '      [_ in never]: never',
  '    }',
  '  }',
  '}',
  '',
  'type PublicSchema = Omit<Database, "__InternalSupabase">["public"]',
  '',
  'export type Tables<T extends keyof PublicSchema["Tables"]> = PublicSchema["Tables"][T]["Row"]',
  'export type TablesInsert<T extends keyof PublicSchema["Tables"]> = PublicSchema["Tables"][T]["Insert"]',
  'export type TablesUpdate<T extends keyof PublicSchema["Tables"]> = PublicSchema["Tables"][T]["Update"]',
  'export type Enums<T extends keyof PublicSchema["Enums"]> = PublicSchema["Enums"][T]',
  '',
  'export const Constants = {',
  '  public: {',
  '    Enums: {',
)
for (const e of enums) line(3, `${e.name}: [${e.values.map((v) => `"${v}"`).join(', ')}],`)
out.push('    },', '  },', '} as const', '')

process.stdout.write(out.join('\n'))
