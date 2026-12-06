import { createFapshiClient, FapshiError } from '../fapshi.ts'

import { errorText, forEachConcurrently, type JobContext } from './context.ts'

/** Payments asked about per run; Fapshi allows 6 questions a minute for each. */
const CHECK_LIMIT = 30
const CONCURRENCY = 3
const MIN_TIME_MS = 4_000

export interface PaymentCheckSummary {
  /** Fapshi is not set up: nothing to ask. */
  skipped?: string
  checked: number
  /** Fapshi could not be asked (asked again later). */
  unanswered: number
  failed: number
  left: number
}

/**
 * Asks Fapshi about payments that wait for an answer (a webhook may never come:
 * Fapshi does not send one twice), and records what it says; a paid payment
 * gives its plan, pack or charge, once (settle_payment).
 */
export async function runPayments(ctx: JobContext): Promise<PaymentCheckSummary> {
  const summary: PaymentCheckSummary = { checked: 0, unanswered: 0, failed: 0, left: 0 }
  const credentials = await ctx.store.getPaymentCredentials()
  if (!credentials) return { ...summary, skipped: 'Fapshi is not set up' }
  const fapshi = createFapshiClient(credentials, { fetch: ctx.fetch, timeoutMs: 10_000 })
  const due = await ctx.store.paymentsToCheck(CHECK_LIMIT)

  await forEachConcurrently(due, CONCURRENCY, async (payment) => {
    if (ctx.timeLeft() < MIN_TIME_MS) {
      summary.left++
      return
    }
    let status = 'UNKNOWN'
    let amount: number | null = null
    let problem: string | undefined
    try {
      const answer = await fapshi.paymentStatus(payment.transId)
      status = answer.status
      amount = answer.amount
      summary.checked++
    } catch (error) {
      // Not a failure of the payment: Fapshi is asked again later (its 400/404 included).
      problem = error instanceof FapshiError ? error.message : errorText(error)
      summary.unanswered++
    }
    try {
      await ctx.store.settlePayment(payment.id, status, amount, problem)
    } catch (error) {
      summary.failed++
      ctx.log('payment_not_recorded', { paymentId: payment.id, status, error: errorText(error) })
    }
  })
  return summary
}
