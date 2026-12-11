import { runWantedAlerts } from '@/lib/server/wanted'
import { timingSafeEqual } from '@/supabase/functions/_shared/meta/graph'

/** pg_net waits 55 seconds; no new message is started after 50. */
export const maxDuration = 60

const DEADLINE_MS = 50_000

/**
 * pg_cron calls this every 5 minutes while a business with the wanted list on
 * has an open search (private.invoke_app, with the worker secret): units for
 * sale that fit a customer's search are announced to them, one message per
 * search at a time (runWantedAlerts).
 */
export async function POST(request: Request) {
  const secret = process.env.WORKER_SECRET
  if (!secret) return text('WORKER_SECRET is not set for the app', 503)
  if (!(await sameSecret(request.headers.get('x-worker-secret') ?? '', secret))) return text('Unauthorized', 401)
  try {
    return Response.json(await runWantedAlerts(Date.now() + DEADLINE_MS))
  } catch (problem) {
    console.error('[jobs/wanted] the run failed', { error: problem instanceof Error ? problem.message : problem })
    return text('The wanted list run failed', 500)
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
