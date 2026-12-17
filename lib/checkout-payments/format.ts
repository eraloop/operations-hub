import { customerAmount } from '@/lib/aftercare/format'
import type { CustomerLanguage } from '@/lib/customer-language.mjs'

/**
 * A Mobile Money payment asked at checkout (through the business's own Fapshi account), as the screens show it, and the words the
 * customer reads. Plain code: client-safe.
 */

/** The row of checkout_payments, as far as the screens need it. */
export interface PaymentRow {
  id: string
  contact_id: string | null
  visit_id: string | null
  amount: number
  status: string
  mode: string
  link: string | null
  method: string | null
  fapshi_trans_id: string | null
  fapshi_status: string | null
  last_error: string | null
}

/**
 * waiting: the page is out; paid; closed: cancelled, or Fapshi's page ended; failed: Fapshi gave no page.
 */
export type PaymentState = 'waiting' | 'paid' | 'closed' | 'failed'

export interface PaymentView {
  id: string
  amount: number
  state: PaymentState
  /** A sandbox page: no real money, and it can never finish a visit. */
  test: boolean
  /** The page to pay on, while it takes a payment. */
  link: string | null
  /** How it was paid, once it was (mtn_momo, orange_money, other). */
  method: 'mtn_momo' | 'orange_money' | 'other' | null
  /** Fapshi's reference. */
  reference: string | null
  /** Already on a visit. */
  used: boolean
  /** The customer it was asked of. */
  contactId: string | null
  /** The last try of the customer failed (they can try again on the same page). */
  tryFailed: boolean
  /** Something to tell the team (Fapshi said another amount, did not answer…). */
  problem: string | null
}

export function paymentView(row: PaymentRow): PaymentView {
  const state: PaymentState = row.status === 'paid' ? 'paid' : row.status === 'pending' ? 'waiting' : row.status === 'failed' ? 'failed' : 'closed'
  return {
    id: row.id,
    amount: row.amount,
    state,
    test: row.mode === 'sandbox',
    link: state === 'waiting' ? row.link : null,
    method: row.method === 'mtn_momo' || row.method === 'orange_money' || row.method === 'other' ? row.method : null,
    reference: row.fapshi_trans_id,
    used: row.visit_id !== null,
    contactId: row.contact_id,
    tryFailed: state === 'waiting' && row.fapshi_status === 'FAILED',
    // (what the database wrote for a failed try is said by tryFailed)
    problem: row.last_error && !row.last_error.startsWith('A payment attempt failed') ? row.last_error : null,
  }
}

/** The message with the link, in the customer's language: they pay on their own phone. */
export function paymentRequestText(input: { businessName: string | null; amount: number; link: string; language: CustomerLanguage }): string {
  const amount = customerAmount(input.amount, input.language)
  const name = input.businessName?.trim()
  return input.language === 'fr'
    ? `${name ? `${name} : ` : ''}pour payer ${amount} par Mobile Money (MTN ou Orange), ouvrez ce lien : ${input.link}`
    : `${name ? `${name}: ` : ''}to pay ${amount} by Mobile Money (MTN or Orange), open this link: ${input.link}`
}

/** Why a payment cannot finish a visit, in words (the database's reasons). */
export const USE_REFUSALS: Record<string, string> = {
  payment_gone: 'This Mobile Money payment cannot be found any more. Ask again, or choose how the customer paid.',
  payment_not_paid: 'This Mobile Money payment has not come in yet.',
  test_payment: 'This was a test payment (Fapshi sandbox): no real money came in. Choose how the customer really paid.',
  already_used: 'This Mobile Money payment already paid another visit.',
  visit_has_payment: 'This visit is already paid by another Mobile Money payment.',
  not_theirs: 'This Mobile Money payment was asked of another customer.',
  visit_gone: 'The visit could not be found. Reload the page.',
  visit_not_completed: 'The visit is not finished, so the payment could not be put on it.',
  amount_differs: 'The bill is not the amount the customer paid by Mobile Money. Change “Amount paid in all” so that it matches, or give the money back from Fapshi.',
  payment_old: 'This Mobile Money payment came in over 30 days ago, so it is not put on a new visit. Give the money back from Fapshi, or choose how the customer paid.',
}

/** What is to be collected now: "Amount paid in all" less a deposit the customer paid ahead (never below nothing); null when the bill has no total yet. */
export const toCollect = (paidInAll: number | null, depositAhead: number): number | null => (paidInAll === null ? null : Math.max(paidInAll - depositAhead, 0))

/**
 * The payment that can finish this bill: it came in (real money: a test never counts), it is not on a visit already, and it is for exactly what is
 * to be collected now. Anything else is shown for what it is and fixes nothing.
 */
export function usablePayment(view: PaymentView | null, collectNow: number | null): PaymentView | null {
  return view && view.state === 'paid' && !view.test && !view.used && collectNow !== null && view.amount === collectNow ? view : null
}
