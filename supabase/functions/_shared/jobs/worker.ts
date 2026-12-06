/**
 * HTTP entry of the process-scheduled-jobs Edge Function, written against Web
 * Request/Response so it runs (and is tested) outside Deno too.
 *
 * pg_cron -> private.invoke_worker(job) -> POST {"job": ...} with the
 * x-worker-secret header (see the first migration).
 */
import { isRecord, timingSafeEqual } from '../meta/graph.ts'

import { runAutomations } from './automations.ts'
import { runCampaigns } from './campaigns.ts'
import { runCommentReplies } from './comment-replies.ts'
import { createJobContext, jsonLogger, type JobContext, type Logger } from './context.ts'
import { runFileRemovals } from './file-removals.ts'
import { runPayments } from './payments.ts'
import { runSocialPosts } from './social-posts.ts'
import type { JobStore } from './store.ts'

export const JOBS = {
  campaigns: runCampaigns,
  automations: runAutomations,
  social_posts: runSocialPosts,
  file_removals: runFileRemovals,
  payments: runPayments,
  comment_replies: runCommentReplies,
} satisfies Record<string, (ctx: JobContext) => Promise<object>>

export type JobName = keyof typeof JOBS

/** Inside pg_net's 55 s request timeout and far inside the Edge Function wall clock. */
export const DEFAULT_BUDGET_MS = 45_000

export interface WorkerOptions {
  store: JobStore
  workerSecret: string | undefined
  graphApiVersion?: string
  budgetMs?: number
  fetch?: typeof fetch
  now?: () => number
  log?: Logger
}

export async function handleWorkerRequest(request: Request, options: WorkerOptions): Promise<Response> {
  if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405)
  if (!options.workerSecret) return json({ error: 'WORKER_SECRET is not set for this function' }, 500)
  if (!(await secretMatches(request.headers.get('x-worker-secret'), options.workerSecret))) {
    return json({ error: 'Unauthorized' }, 401)
  }

  const body: unknown = await request.json().catch(() => null)
  const job = isRecord(body) && typeof body.job === 'string' && Object.hasOwn(JOBS, body.job) ? (body.job as JobName) : null
  if (!job) return json({ error: `Expected {"job": ${Object.keys(JOBS).map((name) => `"${name}"`).join(' | ')}}` }, 400)

  const now = options.now ?? Date.now
  const log = options.log ?? jsonLogger
  const startedAt = now()
  try {
    const ctx = createJobContext({
      store: options.store,
      deadline: startedAt + (options.budgetMs ?? DEFAULT_BUDGET_MS),
      now,
      graphApiVersion: options.graphApiVersion,
      fetch: options.fetch,
      log,
    })
    const result = { job, ok: true, durationMs: 0, ...(await JOBS[job](ctx)) }
    result.durationMs = now() - startedAt
    log('job_finished', result)
    return json(result)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    log('job_failed', { job, error: message })
    return json({ job, ok: false, error: message }, 500)
  }
}

/** Compares digests so neither the secret's content nor its length leaks through timing. */
async function secretMatches(provided: string | null, expected: string): Promise<boolean> {
  if (!provided) return false
  const [a, b] = await Promise.all([sha256Hex(provided), sha256Hex(expected)])
  return timingSafeEqual(a, b)
}

async function sha256Hex(value: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)))
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('')
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}
