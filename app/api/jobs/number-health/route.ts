import { runNumberHealth } from '@/lib/server/number-health'
import { timingSafeEqual } from '@/supabase/functions/_shared/meta/graph'

/** pg_net waits 55 seconds; no new number is asked about after 45. */
export const maxDuration = 60

const DEADLINE_MS = 45_000

/**
 * pg_cron calls this every hour (private.invoke_app, with the worker secret): Meta is asked how it rates each connected WhatsApp number
 * (quality, status, daily limit), and the answer kept. While a number is RED, flagged or restricted, its business's offers wait.
 */
export async function POST(request: Request) {
  const secret = process.env.WORKER_SECRET
  if (!secret) return text('WORKER_SECRET is not set for the app', 503)
  if (!(await sameSecret(request.headers.get('x-worker-secret') ?? '', secret))) return text('Unauthorized', 401)
  try {
    return Response.json(await runNumberHealth(Date.now() + DEADLINE_MS))
  } catch (problem) {
    console.error('[jobs/number-health] the run failed', { error: problem instanceof Error ? problem.message : problem })
    return text('The number check failed', 500)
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
