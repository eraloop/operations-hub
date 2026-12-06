import 'server-only'

import { createClient, type SupabaseClient } from '@supabase/supabase-js'

import type { Database } from '@/lib/supabase/database.types'

import { requiredEnv, supabaseUrl } from './env'

export type AdminClient = SupabaseClient<Database>

let client: AdminClient | undefined

/**
 * Service-role Supabase client. It bypasses RLS and is the only role allowed to
 * read Meta credentials, so it must never reach the browser. Use it only after
 * the caller has been authorised (or for system work such as webhooks).
 */
export function supabaseAdmin(): AdminClient {
  client ??= createClient<Database>(supabaseUrl(), requiredEnv('SUPABASE_SERVICE_ROLE_KEY'), {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  })
  return client
}
