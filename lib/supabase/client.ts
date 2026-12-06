'use client'

import { createBrowserClient } from '@supabase/ssr'

import type { Database } from '@/lib/supabase/database.types'

/**
 * Browser client (Realtime subscriptions, Storage uploads); createBrowserClient()
 * returns one shared instance. Its requests name the tab's business (see
 * lib/browser-business.ts).
 */
export function supabaseBrowser() {
  return createBrowserClient<Database>(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, {
    // Looked up at each request: supabase-js would otherwise keep the fetch of its creation.
    global: { fetch: (input, init) => fetch(input, init) },
  })
}
