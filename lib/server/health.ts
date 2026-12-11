import 'server-only'

import { createHash } from 'node:crypto'

import { supabaseAdmin } from './supabase-admin'

export interface Health {
  /** current: the database has every migration this build was made with. */
  database: 'current' | 'behind' | 'unreachable'
  /** ready: the scheduled jobs know the app's address and the app accepts their secret. */
  jobs: 'ready' | 'not_set_up' | 'unknown'
  /** The latest migration this build was made with. */
  schema: string
  /** The commit this build was made from ('' when unknown): the release checks that its own build is the one live. */
  commit: string
}

/** Whether the live app and its database agree (/api/health, and the administrator's notice). Never throws. */
export async function releaseHealth(): Promise<Health> {
  // Set when the app is built (next.config.ts).
  const schema = process.env.HUB_SCHEMA_VERSION ?? ''
  const commit = process.env.HUB_COMMIT ?? ''
  const secret = process.env.WORKER_SECRET
  try {
    const { data, error } = await supabaseAdmin().rpc('release_health', secret ? { p_worker_secret_sha256: createHash('sha256').update(secret).digest('hex') } : {})
    if (error) {
      // The function itself is not there yet: the database is behind.
      if (error.code === 'PGRST202' || error.code === '42883') return { database: 'behind', jobs: 'unknown', schema, commit }
      console.error('[health] the database did not answer', { code: error.code, message: error.message })
      return { database: 'unreachable', jobs: 'unknown', schema, commit }
    }
    const found = data as { latest_migration: string | null; site_url_set: boolean; worker_configured: boolean; secret_matches: boolean | null }
    // A database ahead of the app is fine (an earlier version of the app was put back).
    const database = found.latest_migration && found.latest_migration >= schema ? 'current' : 'behind'
    const ready = Boolean(secret) && found.site_url_set && found.worker_configured && found.secret_matches === true
    return { database, jobs: ready ? 'ready' : 'not_set_up', schema, commit }
  } catch (problem) {
    console.error('[health] the check failed', problem instanceof Error ? problem.message : problem)
    return { database: 'unreachable', jobs: 'unknown', schema, commit }
  }
}
