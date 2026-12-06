// Supabase Edge Function: process-scheduled-jobs
//
// pg_cron calls it every minute, once per queue ("campaigns", "automations",
// "social_posts"), through private.invoke_worker() with an x-worker-secret
// header. JWT verification is off in supabase/config.toml; the handler checks
// that header against the WORKER_SECRET secret instead.
//
// All logic lives in ../_shared/jobs (plain TypeScript shared with Next.js).
import { createClient } from '@supabase/supabase-js'

import type { Database } from '../_shared/database.types.ts'
import { createSupabaseJobStore } from '../_shared/jobs/store.ts'
import { handleWorkerRequest } from '../_shared/jobs/worker.ts'

const supabase = createClient<Database>(
  Deno.env.get('SUPABASE_URL') ?? '',
  Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
  { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } },
)
const store = createSupabaseJobStore(supabase)

Deno.serve((request) =>
  handleWorkerRequest(request, {
    store,
    workerSecret: Deno.env.get('WORKER_SECRET'),
    graphApiVersion: Deno.env.get('META_GRAPH_API_VERSION'),
  }),
)
