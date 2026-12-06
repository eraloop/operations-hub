'use server'

import { refresh } from 'next/cache'
import { z } from 'zod'

import { authorize, isActionResult } from '@/lib/auth'
import { fail, ok, type ActionResult } from '@/lib/forms'
import { requestOrigin } from '@/lib/server/origin'
import type { CheckoutInput } from '@/lib/plans'
import { checkPayment, startCheckout } from '@/lib/server/payments'
import { createSupabaseServerClient } from '@/lib/supabase/server'

const CHECKOUT = z.discriminatedUnion('purpose', [
  z.object({ purpose: z.literal('plan'), planCode: z.enum(['standard', 'pro']), period: z.enum(['month', 'year']) }),
  z.object({ purpose: z.literal('messages'), packId: z.uuid() }),
  z.object({ purpose: z.literal('charge'), chargeId: z.uuid() }),
])

/** The owner goes to Fapshi's payment page for a plan, a pack of messages or a charge. */
export async function startPayment(input: CheckoutInput): Promise<ActionResult<{ url: string }>> {
  const user = await authorize('owner')
  if (isActionResult(user)) return user
  const parsed = CHECKOUT.safeParse(input)
  if (!parsed.success) return fail('That cannot be bought.')
  const supabase = await createSupabaseServerClient(user.business.id)
  return startCheckout(supabase, user.business.id, parsed.data, await requestOrigin())
}

export interface PaymentState {
  status: 'pending' | 'paid' | 'failed' | 'expired' | 'cancelled' | 'refunded'
  checkoutUrl: string | null
}

/** Asks Fapshi again about one of the business's payments (the return page waits on it). */
export async function refreshPayment(paymentId: string): Promise<ActionResult<PaymentState>> {
  const user = await authorize('owner')
  if (isActionResult(user)) return user
  if (!z.uuid().safeParse(paymentId).success) return fail('No such payment.')
  const supabase = await createSupabaseServerClient(user.business.id)
  // The owner's own: what they may read is theirs.
  const { data: mine, error } = await supabase.from('payments').select('id').eq('id', paymentId).eq('business_id', user.business.id).maybeSingle()
  if (error) return fail(error.message)
  if (!mine) return fail('No such payment.')
  try {
    const payment = await checkPayment(paymentId)
    if (!payment) return fail('No such payment.')
    if (payment.status === 'paid') refresh() // the plan, and the banner about its end
    return ok(undefined, { status: payment.status, checkoutUrl: payment.checkout_url })
  } catch (problem) {
    console.error('[payments] could not check a payment', { paymentId, error: problem })
    return fail('Fapshi could not be asked just now. Try again in a moment.')
  }
}
