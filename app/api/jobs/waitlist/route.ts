import { supabaseAdmin } from '@/lib/server/supabase-admin'
import { checkWaitlistDay, type DayOutcome } from '@/lib/server/waitlist'
import { timingSafeEqual } from '@/supabase/functions/_shared/meta/graph'

/** pg_net waits 55 seconds; the work stops taking new days after 30 and makes no new offer after 50. */
export const maxDuration = 60

const BUDGET_MS = 30_000
const DEADLINE_MS = 50_000
const LIMIT = 30

/**
 * pg_cron calls this every minute while waitlist days are due (private.invoke_app,
 * with the worker secret): a time may have opened up, someone new waits, or an
 * offer ended. Claiming lets lapsed offers pass on and ends the days that are
 * over; each claimed day is then looked at once (checkWaitlistDay). A day that
 * fails comes back when its two-minute hold ends.
 */
export async function POST(request: Request) {
  const secret = process.env.WORKER_SECRET
  if (!secret) return text('WORKER_SECRET is not set for the app', 503)
  if (!(await sameSecret(request.headers.get('x-worker-secret') ?? '', secret))) return text('Unauthorized', 401)

  const started = Date.now()
  const { data, error } = await supabaseAdmin().rpc('claim_waitlist_days', { p_limit: LIMIT })
  if (error) return text(`Could not claim the waitlist days: ${error.message}`, 500)
  const summary: Record<DayOutcome | 'failed' | 'left', number> = { offered: 0, offer_out: 0, nothing: 0, off: 0, failed: 0, left: 0 }

  for (const { business_id: businessId, day, lease } of data ?? []) {
    if (Date.now() - started > BUDGET_MS) {
      summary.left++
      continue
    }
    try {
      summary[await checkWaitlistDay(businessId, day, lease, started + DEADLINE_MS)]++
    } catch (problem) {
      summary.failed++
      console.error('[jobs/waitlist] a day could not be checked', { businessId, day, error: problem instanceof Error ? problem.message : problem })
    }
  }
  return Response.json(summary)
}

async function sameSecret(given: string, expected: string): Promise<boolean> {
  const digest = async (value: string) =>
    Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))), (b) => b.toString(16).padStart(2, '0')).join('')
  const [a, b] = await Promise.all([digest(given), digest(expected)])
  return given.length > 0 && timingSafeEqual(a, b)
}

function text(body: string, status: number): Response {
  return new Response(body, { status, headers: { 'Content-Type': 'text/plain; charset=utf-8' } })
}
