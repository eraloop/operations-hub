import { checkPayment, findPayment, getPaymentCredentials } from '@/lib/server/payments'
import { timingSafeEqual } from '@/supabase/functions/_shared/meta/graph'
import { readFapshiWebhook } from '@/supabase/functions/_shared/fapshi'

/**
 * Fapshi's notice that a payment changed (SUCCESSFUL, FAILED, EXPIRED). It
 * carries the x-wh-secret set in Fapshi's dashboard; even so, it only makes the
 * server ask Fapshi about the payment, which is what counts. Fapshi does not send
 * a notice twice: the worker asks about waiting payments anyway.
 */
export async function POST(request: Request) {
  const credentials = await getPaymentCredentials().catch((error: unknown) => {
    console.error('[webhooks/fapshi] could not load the payment credentials', error)
    return null
  })
  if (!credentials?.webhookSecret) return text('The Fapshi webhook secret is not set', 503)
  const secret = request.headers.get('x-wh-secret') ?? ''
  if (!(await sameSecret(secret, credentials.webhookSecret))) return text('Forbidden', 401)

  const body: unknown = await request.json().catch(() => null)
  const reference = readFapshiWebhook(body)
  try {
    const payment = await findPayment(reference)
    if (!payment) return Response.json({ received: true, known: false })
    const now = await checkPayment(payment.id)
    return Response.json({ received: true, status: now?.status ?? payment.status })
  } catch (error) {
    console.error('[webhooks/fapshi] could not check the payment', { reference, error })
    return text('Could not check the payment', 500)
  }
}

/** Compares digests, so neither the secret nor its length shows through timing. */
async function sameSecret(given: string, expected: string): Promise<boolean> {
  const digest = async (value: string) =>
    Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))), (b) => b.toString(16).padStart(2, '0')).join('')
  const [a, b] = await Promise.all([digest(given), digest(expected)])
  return given.length > 0 && timingSafeEqual(a, b)
}

function text(body: string, status: number): Response {
  return new Response(body, { status, headers: { 'Content-Type': 'text/plain; charset=utf-8' } })
}
