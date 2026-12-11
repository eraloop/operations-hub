import { runDueAssistantTurns } from '@/lib/server/assistant/run'
import { timingSafeEqual } from '@/supabase/functions/_shared/meta/graph'

/** Room for a few answers (each up to 100 s with Claude and the tools). */
export const maxDuration = 300

/**
 * pg_cron calls this every minute, only when an answer of the WhatsApp
 * assistant was left behind (private.invoke_app, with the worker secret): the
 * webhook's own follow-up stopped, or Anthropic asked to try again later.
 */
export async function POST(request: Request) {
  const secret = process.env.WORKER_SECRET
  if (!secret) return text('WORKER_SECRET is not set for the app', 503)
  if (!(await sameSecret(request.headers.get('x-worker-secret') ?? '', secret))) return text('Unauthorized', 401)
  try {
    const { answered } = await runDueAssistantTurns(Date.now() + (maxDuration - 20) * 1000)
    return Response.json({ answered })
  } catch (error) {
    console.error('[jobs/assistant] failed', error)
    return text('Could not run the assistant', 500)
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
