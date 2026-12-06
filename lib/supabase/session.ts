import 'server-only'

import { createServerClient } from '@supabase/ssr'
import { io } from 'next/cache'
import { cookies } from 'next/headers'

import { BUSINESS_HEADER } from '@/lib/business'
import { supabasePublishableKey, supabaseUrl } from '@/lib/server/env'
import type { Database } from '@/lib/supabase/database.types'

/**
 * Supabase client acting as the signed-in user (Row-Level Security applies).
 * Names `businessId` in every request; without one it is only good for the
 * session itself and the user's memberships. Create one per request; never
 * share it between requests. Pages and actions use createSupabaseServerClient().
 */
export async function createSessionClient(businessId?: string) {
  const cookieStore = await cookies()
  // supabase-js reads the clock (session expiry) and the network as soon as it is used. With
  // partialPrefetching, runtime prefetches render past cookies(), so mark the rest as request-time
  // work; during a real request, Server Action or Route Handler io() resolves immediately.
  await io()
  return createServerClient<Database>(supabaseUrl(), supabasePublishableKey(), {
    global: businessId ? { headers: { [BUSINESS_HEADER]: businessId } } : undefined,
    cookies: {
      getAll: () => cookieStore.getAll(),
      setAll(cookiesToSet) {
        try {
          for (const { name, value, options } of cookiesToSet) cookieStore.set(name, value, options)
        } catch {
          // Server Components cannot write cookies; proxy.ts refreshes the session on every request.
        }
      },
    },
  })
}

export type ServerClient = Awaited<ReturnType<typeof createSessionClient>>
