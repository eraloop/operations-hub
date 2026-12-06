import 'server-only'

import { fail, ok, type ActionResult } from '@/lib/forms'
import { PAYMENTS_OFF_CODE, type CheckoutInput, type Payment } from '@/lib/plans'
import type { ServerClient } from '@/lib/supabase/server'
import { createFapshiClient, FapshiError, type FapshiClient, type FapshiMode } from '@/supabase/functions/_shared/fapshi'

import { supabaseAdmin } from './supabase-admin'

/**
 * Paying the platform: Fapshi's payment page, and what Fapshi says afterwards.
 * Nothing is paid until Fapshi's own answer says so (settle_payment applies it
 * once, whoever asks first: the return page, the webhook or the worker).
 */

export interface PaymentCredentials {
  mode: FapshiMode
  apiUser: string
  apiKey: string
  webhookSecret: string | null
}

let cache: { value: PaymentCredentials | null; loadedAt: number } | null = null

/** Fapshi's keys from Vault; null until both are set. Kept a minute. */
export async function getPaymentCredentials({ maxAgeMs = 60_000 }: { maxAgeMs?: number } = {}): Promise<PaymentCredentials | null> {
  if (cache && Date.now() - cache.loadedAt <= maxAgeMs) return cache.value
  const { data, error } = await supabaseAdmin().rpc('get_payment_credentials').maybeSingle()
  if (error) throw new Error(`Could not read the payment credentials: ${error.message}`)
  const value =
    data?.api_user && data.api_key
      ? { mode: data.mode === 'live' ? ('live' as const) : ('sandbox' as const), apiUser: data.api_user, apiKey: data.api_key, webhookSecret: data.webhook_secret ?? null }
      : null
  // Not kept while missing: keys set a moment ago work at once.
  cache = value ? { value, loadedAt: Date.now() } : null
  return value
}

export function forgetPaymentCredentials(): void {
  cache = null
}

/** Tests point Fapshi elsewhere (FAPSHI_BASE_URL); otherwise sandbox or live by the platform's mode. */
function fapshiFor(credentials: PaymentCredentials): FapshiClient {
  return createFapshiClient(credentials, { baseUrl: process.env.FAPSHI_BASE_URL || undefined })
}

export type { CheckoutInput }

/**
 * The owner's way to Fapshi's payment page for a plan, a pack or a charge, at
 * the price the database says. A page still open for the same thing is given
 * again.
 */
export async function startCheckout(supabase: ServerClient, businessId: string, input: CheckoutInput, origin: string): Promise<ActionResult<{ url: string }>> {
  const { data, error } = await supabase
    .rpc('begin_payment', {
      p_business_id: businessId,
      p_purpose: input.purpose,
      p_plan_code: input.purpose === 'plan' ? input.planCode : undefined,
      p_period: input.purpose === 'plan' ? input.period : undefined,
      p_pack_id: input.purpose === 'messages' ? input.packId : undefined,
      p_charge_id: input.purpose === 'charge' ? input.chargeId : undefined,
    })
    .single()
  if (error?.code === PAYMENTS_OFF_CODE) return fail('Payments are not open yet. Ask the platform to set them up.')
  if (error?.code === '42501') return fail('Only an owner of the business can pay.')
  if (error?.code === '22023') return fail(`${error.message}.`)
  if (error) return fail(`Could not start the payment: ${error.message}`)
  const payment = data as Payment
  if (payment.checkout_url) return ok(undefined, { url: payment.checkout_url })

  const credentials = await getPaymentCredentials({ maxAgeMs: 0 })
  if (!credentials) return fail('Payments are not open yet. Ask the platform to set them up.')
  const admin = supabaseAdmin()
  try {
    const page = await fapshiFor(credentials).initiatePay({
      amount: payment.amount,
      externalId: payment.provider_ref!,
      redirectUrl: `${origin}/billing/return?payment=${payment.id}`,
      message: payment.description,
    })
    const { error: attachError } = await admin.rpc('attach_checkout', { p_payment_id: payment.id, p_tx_id: page.transId, p_url: page.link })
    if (attachError) throw new Error(`Could not keep Fapshi's page: ${attachError.message}`)
    return ok(undefined, { url: page.link })
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    console.error('[payments] Fapshi gave no payment page', { paymentId: payment.id, error: message })
    await admin.rpc('cancel_checkout', { p_payment_id: payment.id, p_error: message })
    return fail(error instanceof FapshiError && error.retryable ? 'Fapshi did not answer. Try again in a moment.' : 'Fapshi could not open a payment page. Try again later.')
  }
}

/** Asked again so soon, Fapshi is not asked (it allows 6 questions a minute per payment). */
const MIN_CHECK_INTERVAL_MS = 10_000

/**
 * What Fapshi says about a payment, recorded (and applied when paid). Returns
 * the payment as it is now; a payment that is over is not asked about again.
 */
export async function checkPayment(paymentId: string): Promise<Payment | null> {
  const admin = supabaseAdmin()
  const { data: payment, error } = await admin.from('payments').select('*').eq('id', paymentId).maybeSingle()
  if (error) throw new Error(`Could not load the payment: ${error.message}`)
  if (!payment || payment.method !== 'fapshi' || !['pending', 'failed'].includes(payment.status) || !payment.provider_tx_id) return payment
  if (payment.checked_at && Date.now() - new Date(payment.checked_at).getTime() < MIN_CHECK_INTERVAL_MS) return payment

  const credentials = await getPaymentCredentials()
  if (!credentials) return payment
  let status: string
  let amount: number | null = null
  let problem: string | null = null
  try {
    const answer = await fapshiFor(credentials).paymentStatus(payment.provider_tx_id)
    status = answer.status
    amount = answer.amount
  } catch (error) {
    // Never a failure because Fapshi did not answer (nor for its 400/404): asked again later.
    status = 'UNKNOWN'
    problem = error instanceof Error ? error.message : String(error)
  }
  const { data: settled, error: settleError } = await admin
    .rpc('settle_payment', { p_payment_id: payment.id, p_fapshi_status: status, p_amount: amount ?? undefined, p_error: problem ?? undefined })
    .single()
  if (settleError) throw new Error(`Could not record what Fapshi said: ${settleError.message}`)
  return settled as Payment
}

/** A payment by Fapshi's transaction ID or our reference (a webhook names one or both). */
export async function findPayment({ transId, externalId }: { transId: string | null; externalId: string | null }): Promise<Payment | null> {
  if (!transId && !externalId) return null
  const admin = supabaseAdmin()
  const query = admin.from('payments').select('*').eq('method', 'fapshi')
  const { data, error } = transId ? await query.eq('provider_tx_id', transId).maybeSingle() : await query.eq('provider_ref', externalId!).maybeSingle()
  if (error) throw new Error(`Could not look up the payment: ${error.message}`)
  return data
}

/**
 * Closes the Fapshi pages of a charge that was cancelled or paid by hand (best
 * effort): waiting ones, and failed ones (their page still takes payments).
 */
export async function closeCheckoutPages(chargeId: string): Promise<void> {
  const credentials = await getPaymentCredentials().catch(() => null)
  if (!credentials) return
  const { data } = await supabaseAdmin()
    .from('payments')
    .select('provider_tx_id')
    .eq('charge_id', chargeId)
    .in('status', ['pending', 'failed'])
    .not('provider_tx_id', 'is', null)
  for (const { provider_tx_id: transId } of data ?? []) {
    await fapshiFor(credentials)
      .expirePay(transId!)
      .catch((error: unknown) => console.warn('[payments] could not close a payment page', { transId, error: error instanceof Error ? error.message : error }))
  }
}
