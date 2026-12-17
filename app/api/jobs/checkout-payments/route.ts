import { lookAgain, sweepStale, type CheckoutPaymentRow } from '@/lib/server/checkout-payments'
import { depositAccount, type DepositAccount } from '@/lib/server/deposits'
import { supabaseAdmin } from '@/lib/server/supabase-admin'
import { timingSafeEqual } from '@/supabase/functions/_shared/meta/graph'

/** pg_net waits 55 seconds; the work stops taking new rows after 40. */
export const maxDuration = 60

const BUDGET_MS = 40_000
const LIMIT = 20

/**
 * pg_cron calls this every five minutes while a Mobile Money payment asked at checkout has been waiting over half an hour, or one ended ten
 * minutes ago and was not looked at again (private.invoke_app, with the worker secret). A request nobody finished is asked about, closed at
 * Fapshi and asked again; one that ended is looked at once more. A customer who paid late is not lost: the payment shows as money that came
 * in and is on no visit. The database leases the rows: two runs never take the same one.
 */
export async function POST(request: Request) {
  const secret = process.env.WORKER_SECRET
  if (!secret) return text('WORKER_SECRET is not set for the app', 503)
  if (!(await sameSecret(request.headers.get('x-worker-secret') ?? '', secret))) return text('Unauthorized', 401)

  const started = Date.now()
  const { data, error } = await supabaseAdmin().rpc('claim_checkout_stale', { p_limit: LIMIT })
  if (error) return text(`Could not claim the payments: ${error.message}`, 500)
  const summary = { claimed: 0, paid: 0, closed: 0, retry: 0, failed: 0, left: 0 }
  const accounts = new Map<string, Promise<DepositAccount | null>>()
  for (const payment of (data ?? []) as CheckoutPaymentRow[]) {
    summary.claimed++
    if (Date.now() - started > BUDGET_MS) {
      summary.left++
      continue
    }
    try {
      if (!accounts.has(payment.business_id)) accounts.set(payment.business_id, depositAccount(payment.business_id))
      const account = await accounts.get(payment.business_id)!
      // A request that ended is looked at once more; one nobody finished is closed at Fapshi and asked about.
      summary[payment.status === 'pending' ? await sweepStale(payment, account) : await lookAgain(payment, account)]++
    } catch (problem) {
      summary.failed++
      console.error('[jobs/checkout-payments] a payment could not be swept', { paymentId: payment.id, error: problem instanceof Error ? problem.message : problem })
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
