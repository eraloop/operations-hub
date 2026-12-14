import { sendDuePushes } from '@/lib/server/push-jobs'
import { timingSafeEqual } from '@/supabase/functions/_shared/meta/graph'

/** pg_net waits 55 seconds; no new send is begun after 40. */
export const maxDuration = 60

const DEADLINE_MS = 40_000

/**
 * pg_cron calls this every minute while a notification is waiting (private.invoke_app, with the worker secret):
 * the reminders and rewards that are due go to the customers' phones. The database leases each message, so a call
 * that overlaps another sends nothing twice; a message that cannot be sent now comes back later.
 */
export async function POST(request: Request) {
  const secret = process.env.WORKER_SECRET
  if (!secret) return text('WORKER_SECRET is not set for the app', 503)
  if (!(await sameSecret(request.headers.get('x-worker-secret') ?? '', secret))) return text('Unauthorized', 401)

  // The push service sees this address (never an email): the app's own.
  const subject = (process.env.SITE_URL ?? new URL(request.url).origin).replace(/\/+$/, '')
  // A push service refuses an address that is not https: nothing could be sent, and no message should use up a try on it.
  if (!/^https:\/\/[^\s/]+$/.test(subject)) return text('SITE_URL must be the https address of the app (for example https://hub.example.com) for notifications to be sent', 503)
  try {
    return Response.json(await sendDuePushes({ subject, deadline: Date.now() + DEADLINE_MS }))
  } catch (problem) {
    console.error('[jobs/push] a run failed', { error: problem instanceof Error ? problem.message : problem })
    return text(`Could not send the notifications: ${problem instanceof Error ? problem.message : 'unknown'}`, 500)
  }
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
