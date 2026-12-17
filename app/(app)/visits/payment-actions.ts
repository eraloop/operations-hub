'use server'

import { z } from 'zod'

import { authorize, isActionResult } from '@/lib/auth'
import { paymentView, type PaymentView } from '@/lib/checkout-payments/format'
import { fail, ok, type ActionResult } from '@/lib/forms'
import { cancelCheckoutPayment, checkCheckoutPayment, loadPayment, openCheckoutPayment, requestCheckoutPayment, sendPaymentLink } from '@/lib/server/checkout-payments'
import { createSupabaseServerClient } from '@/lib/supabase/server'

/**
 * Mobile Money payment at checkout, for the team at the counter (any member): ask the customer to pay the bill through the business's own Fapshi
 * account, see whether it came in, close the request, send the link on WhatsApp. What was paid is confirmed by Fapshi itself; the visit uses the
 * payment when it is saved (see saveVisit).
 */

const uuid = z.uuid()

const askSchema = z.object({
  contactId: z.uuid(),
  /** What is to be collected now: the bill, less a deposit the customer paid ahead. */
  amount: z.number().int().min(100, 'Mobile Money payments start at 100 XAF').max(10_000_000, 'At most 10,000,000 XAF'),
})

/** The customer is asked to pay: the payment still waiting for this bill, or a new request with its Fapshi page. */
export async function startMobileMoneyPayment(input: z.input<typeof askSchema>): Promise<ActionResult<{ payment: PaymentView }>> {
  const user = await authorize()
  if (isActionResult(user)) return user
  const parsed = askSchema.safeParse(input)
  if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? 'Check the amount.')
  // The member's own view decides that the customer is theirs.
  const member = await createSupabaseServerClient(user.business.id)
  const { data: contact, error } = await member.from('contacts').select('id').eq('id', parsed.data.contactId).maybeSingle()
  if (error) return fail(error.message)
  if (!contact) return fail('Customer not found.')
  try {
    const asked = await requestCheckoutPayment(user.business.id, { contactId: contact.id, amount: parsed.data.amount, createdBy: user.id })
    if (!asked.ok) return fail(asked.message)
    return ok(undefined, { payment: paymentView(asked.payment) })
  } catch (problem) {
    console.error('[checkout-payments] a payment could not be asked', { error: problem instanceof Error ? problem.message : problem })
    return fail('The payment could not be asked just now. Try again.')
  }
}

/** What Fapshi says now about a payment of this business (asked at most every few seconds, whoever asks). */
export async function checkMobileMoneyPayment(paymentId: string): Promise<ActionResult<{ payment: PaymentView }>> {
  const user = await authorize()
  if (isActionResult(user)) return user
  if (!uuid.safeParse(paymentId).success) return fail('Payment not found.')
  const payment = await checkCheckoutPayment(paymentId, { businessId: user.business.id }).catch(() => null)
  if (!payment) return fail('Payment not found.')
  return ok(undefined, { payment: paymentView(payment) })
}

/** The request is given up: its page is closed at Fapshi (a payment made just now is not lost: it is shown as paid). */
export async function cancelMobileMoneyPayment(paymentId: string): Promise<ActionResult<{ payment: PaymentView | null }>> {
  const user = await authorize()
  if (isActionResult(user)) return user
  if (!uuid.safeParse(paymentId).success) return fail('Payment not found.')
  try {
    const cancelled = await cancelCheckoutPayment(user.business.id, paymentId)
    if (!cancelled.ok) return { ok: false, message: cancelled.message }
    return ok('Payment request cancelled.', { payment: paymentView(cancelled.payment) })
  } catch (problem) {
    console.error('[checkout-payments] a payment could not be cancelled', { error: problem instanceof Error ? problem.message : problem })
    return fail('The request could not be cancelled just now. Try again.')
  }
}

/** The payment link on WhatsApp (while the customer's 24 hours are open); otherwise the team copies it. */
export async function sendMobileMoneyLink(paymentId: string): Promise<ActionResult<{ sent: boolean }>> {
  const user = await authorize()
  if (isActionResult(user)) return user
  if (!uuid.safeParse(paymentId).success) return fail('Payment not found.')
  const payment = await loadPayment(paymentId)
  if (!payment || payment.business_id !== user.business.id) return fail('Payment not found.')
  if (payment.status !== 'pending' || !payment.link) return fail('This payment request has ended: ask again.')
  const sent = await sendPaymentLink(user.business.id, payment)
  if (sent === 'sent') return ok('The payment link was sent on WhatsApp.', { sent: true })
  if (sent === 'window_closed') return ok('The customer has not written in the last 24 hours: copy the link and send it to them yourself.', { sent: false })
  if (sent === 'no_phone') return ok('This customer has no WhatsApp number: copy the link and send it to them yourself.', { sent: false })
  return fail('The link could not be sent on WhatsApp: copy it and send it yourself.')
}

/** What the checkout window finds for this customer when it opens (a request still waiting, or a payment that came in and is on no visit yet). */
export async function openMobileMoneyPayment(contactId: string): Promise<ActionResult<{ payment: PaymentView | null }>> {
  const user = await authorize()
  if (isActionResult(user)) return user
  if (!uuid.safeParse(contactId).success) return fail('Customer not found.')
  let found
  try {
    found = await openCheckoutPayment(user.business.id, contactId)
  } catch (problem) {
    console.error('[checkout-payments] could not look for a payment', { error: problem instanceof Error ? problem.message : problem })
    return fail('Could not look for a payment just now.')
  }
  if (!found) return ok(undefined, { payment: null })
  // A request still waiting is asked about now (it may have been paid since the window was closed).
  const payment = found.status === 'pending' ? ((await checkCheckoutPayment(found.id, { businessId: user.business.id }).catch(() => null)) ?? found) : found
  return ok(undefined, { payment: paymentView(payment) })
}
