import { checkCheckoutPayment } from '@/lib/server/checkout-payments'
import { checkDeposit } from '@/lib/server/deposits'
import { supabaseAdmin } from '@/lib/server/supabase-admin'
import { readFapshiWebhook } from '@/supabase/functions/_shared/fapshi'

const TOKEN = /^[0-9a-f]{64}$/

/**
 * Fapshi's notice about a deposit paid to a salon's own Fapshi service (the
 * owner pasted this address, with its token, in Fapshi's dashboard). What it
 * says is not trusted: it only makes the server ask Fapshi, with the salon's
 * keys, about a payment page this salon made (a deposit's, or a payment asked at checkout), at most once every 10 seconds
 * per page. Fapshi does not send a notice twice: the minute job asks about
 * waiting deposits anyway.
 */
export async function POST(request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  if (!TOKEN.test(token)) return text('Not found', 404)
  const admin = supabaseAdmin()
  const { data: account, error } = await admin.from('deposit_accounts').select('business_id').eq('webhook_token', token).maybeSingle()
  if (error) {
    console.error('[webhooks/fapshi/deposits] could not look up the account', error.message)
    return text('Could not check', 500)
  }
  if (!account) return text('Not found', 404)

  const body = await request.json().catch(() => null)
  const { transId, externalId } = readFapshiWebhook(body)
  // (a notice that says paid is not trusted, but it comes once: it is asked about now, whatever was asked a moment ago)
  const said = body && typeof body === 'object' && 'status' in body && typeof body.status === 'string' ? body.status.toUpperCase() : ''
  if (!transId && !externalId) return Response.json({ received: true, known: false })
  let query = admin.from('appointment_deposits').select('id').eq('business_id', account.business_id)
  query = transId ? query.eq('fapshi_trans_id', transId) : query.eq('id', /^[0-9a-f-]{36}$/i.test(externalId ?? '') ? externalId! : '00000000-0000-0000-0000-000000000000')
  const { data: deposit } = await query.maybeSingle()
  if (!deposit) {
    // The same Fapshi service takes the payments asked at checkout ("co-<id>" is the reference they were made with).
    let payments = admin.from('checkout_payments').select('id').eq('business_id', account.business_id)
    const own = /^co-([0-9a-f-]{36})$/i.exec(externalId ?? '')
    payments = transId ? payments.eq('fapshi_trans_id', transId) : payments.eq('id', own ? own[1] : '00000000-0000-0000-0000-000000000000')
    const { data: payment } = await payments.maybeSingle()
    if (!payment) return Response.json({ received: true, known: false })
    try {
      const now = await checkCheckoutPayment(payment.id, { businessId: account.business_id, minSeconds: 5, force: said === 'SUCCESSFUL' })
      return Response.json({ received: true, status: now?.status ?? null })
    } catch (problem) {
      console.error('[webhooks/fapshi/deposits] could not check the payment', { paymentId: payment.id, error: problem instanceof Error ? problem.message : problem })
      return text('Could not check the payment', 500)
    }
  }
  try {
    const { deposit: now } = await checkDeposit(deposit.id, { minSeconds: 10 })
    return Response.json({ received: true, status: now?.status ?? null })
  } catch (problem) {
    console.error('[webhooks/fapshi/deposits] could not check the deposit', { depositId: deposit.id, error: problem instanceof Error ? problem.message : problem })
    return text('Could not check the deposit', 500)
  }
}

function text(body: string, status: number): Response {
  return new Response(body, { status, headers: { 'Content-Type': 'text/plain; charset=utf-8' } })
}
