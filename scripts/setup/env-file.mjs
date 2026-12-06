// Reads and updates KEY=value files (.env.setup, .env.local) in place: existing
// lines and comments stay where they are, new keys are appended, and the file
// is readable by its owner only.
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs'

const LINE = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=(.*)$/

function unquote(raw) {
  const value = raw.trim()
  if (value.length >= 2 && value[0] === '"' && value.at(-1) === '"') {
    return value.slice(1, -1).replace(/\\n/g, '\n').replace(/\\"/g, '"').replace(/\\\\/g, '\\')
  }
  if (value.length >= 2 && value[0] === "'" && value.at(-1) === "'") return value.slice(1, -1)
  // Unquoted: a " #" starts a comment.
  return value.replace(/\s+#.*$/, '')
}

function quote(value) {
  return /^[A-Za-z0-9_./:@+,=-]*$/.test(value) ? value : `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n')}"`
}

/** The file's values (empty when it does not exist). */
export function readEnvFile(path) {
  const values = new Map()
  if (!existsSync(path)) return values
  for (const line of readFileSync(path, 'utf8').split(/\r?\n/)) {
    const match = line.match(LINE)
    if (match) values.set(match[1], unquote(match[2]))
  }
  return values
}

/**
 * Sets keys in the file: replaces the line of a key that is already there,
 * appends the others under `heading`. Null/undefined values are skipped.
 */
export function updateEnvFile(path, updates, heading = '# Written by npm run setup') {
  const lines = existsSync(path) ? readFileSync(path, 'utf8').replace(/\n+$/, '').split(/\r?\n/) : []
  const pending = new Map(Object.entries(updates).filter(([, value]) => value !== null && value !== undefined).map(([k, v]) => [k, String(v)]))
  const next = lines.map((line) => {
    const match = line.match(LINE)
    if (!match || !pending.has(match[1])) return line
    const value = pending.get(match[1])
    pending.delete(match[1])
    return `${match[1]}=${quote(value)}`
  })
  if (pending.size) {
    if (!next.some((line) => line === heading)) next.push(...(next.length ? [''] : []), heading)
    for (const [key, value] of pending) next.push(`${key}=${quote(value)}`)
  }
  writeFileSync(path, `${next.join('\n')}\n`, { mode: 0o600 })
  chmodSync(path, 0o600)
}
