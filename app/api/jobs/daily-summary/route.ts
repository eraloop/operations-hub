import { getPlatformSettings } from '@/lib/data/platform'
import { sendDailySummaries } from '@/lib/server/daily-summary'
import { mailerConfigured } from '@/lib/server/mailer'
import { supabaseAdmin } from '@/lib/server/supabase-admin'
import { timingSafeEqual } from '@/supabase/functions/_shared/meta/graph'

/** pg_net waits 55 seconds; no new business is begun after 40. */
export const maxDuration = 60

/**
 * pg_cron calls this every hour (private.invoke_app, with the worker secret): the owners of each business whose morning has come get
 * an email with yesterday's money and visits, today's bookings and what needs them, once a day, unless the business has nothing to say.
 */
export async function POST(request: Request) {
  const secret = process.env.WORKER_SECRET
  if (!secret) return text('WORKER_SECRET is not set for the app', 503)
  if (!(await sameSecret(request.headers.get('x-worker-secret') ?? '', secret))) return text('Unauthorized', 401)

  const site = (process.env.SITE_URL ?? new URL(request.url).origin).replace(/\/+$/, '')
  const platform = await getPlatformSettings(supabaseAdmin()).catch(() => null)
  try {
    const run = await sendDailySummaries({ site, signature: platform?.operator_name ?? 'Operations Hub', now: Date.now(), deadline: Date.now() + 40_000 })
    // (without an email sender only the businesses that have WhatsApp are written to)
    return Response.json(mailerConfigured() ? run : { ...run, skipped: 'No email sender (GMAIL_USER and GMAIL_APP_PASSWORD): emails are not sent' })
  } catch (problem) {
    console.error('[jobs/daily-summary] a run failed', { error: problem instanceof Error ? problem.message : problem })
    return text(`Could not send the summaries: ${problem instanceof Error ? problem.message : 'unknown'}`, 500)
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
