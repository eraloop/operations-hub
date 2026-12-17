import 'server-only'

import { customerLanguage } from '@/lib/customer-language.mjs'
import { paymentRequestText, type PaymentRow } from '@/lib/checkout-payments/format'
import { serviceWindow } from '@/lib/format'
import { messages } from '@/lib/meta/whatsapp'
import { FapshiError } from '@/supabase/functions/_shared/fapshi'

import { askFapshi, depositAccount, fapshiForDeposits, siteOrigin, type DepositAccount } from './deposits'
import { businessDb } from './business-db'
import { supabaseAdmin } from './supabase-admin'
import { sendAndRecord } from './whatsapp-outbox'

/**
 * Mobile Money payments taken at checkout with the business's own Fapshi account (the one deposits use): a payment page for the bill, which the
 * customer pays on their own phone; what Fapshi says afterwards. The money goes to the business's Fapshi account. Nothing counts as paid until
 * Fapshi's own answer says so, with the amount asked; a payment made with sandbox keys is a test and never finishes a visit (the database checks).
 */

export type CheckoutPaymentRow = PaymentRow & {
  business_id: string
  account_ref: string
  created_at: string
  asked_at: string | null
}

export type PaymentRequest = { ok: true; payment: CheckoutPaymentRow } | { ok: false; reason: 'not_connected' | 'too_many' | 'bad_amount' | 'no_customer' | 'fapshi'; message: string }

const refused = (error: unknown) => error instanceof FapshiError && (error.status === 401 || error.status === 403)

const KEYS_PROBLEM = 'Fapshi refused the keys: they may have been changed at Fapshi. Connect the current keys again.'

/** Asks for a payment: the request still waiting for the same bill if there is one, else a new one with its Fapshi page. */
export async function requestCheckoutPayment(businessId: string, input: { contactId: string | null; amount: number; createdBy: string | null }): Promise<PaymentRequest> {
  const account = await depositAccount(businessId)
  if (!account?.canAsk) {
    return { ok: false, reason: 'not_connected', message: 'Connect your Fapshi account first (Appointments → Deposits) to take Mobile Money payments here.' }
  }
  const admin = supabaseAdmin()
  const { data: begun, error } = await admin
    .rpc('begin_checkout_payment', {
      p_business_id: businessId,
      p_contact_id: input.contactId,
      p_amount: input.amount,
      p_created_by: input.createdBy,
      p_mode: account.mode,
      p_account_ref: account.accountRef,
    })
    .single()
  if (error) {
    if (error.hint === 'bad_amount') return { ok: false, reason: 'bad_amount', message: 'A Mobile Money payment is from 100 to 10,000,000 XAF.' }
    if (error.hint === 'too_many') return { ok: false, reason: 'too_many', message: 'Too many Mobile Money payments are waiting: cancel the ones nobody will pay.' }
    if (error.hint === 'no_customer') return { ok: false, reason: 'no_customer', message: 'Customer not found.' }
    throw new Error(`Could not start the payment: ${error.message}`)
  }
  const payment = begun as CheckoutPaymentRow
  if (payment.link) return { ok: true, payment }

  const [{ data: settings }, origin] = await Promise.all([businessDb(businessId).from('business_settings').select('business_name, customer_language').maybeSingle(), siteOrigin().catch(() => null)])
  const fr = customerLanguage(settings?.customer_language) === 'fr'
  const fapshi = fapshiForDeposits(account)
  let page: { link: string; transId: string }
  try {
    page = await fapshi.initiatePay({
      amount: payment.amount,
      externalId: `co-${payment.id}`,
      ...(origin ? { redirectUrl: `${origin}/pay/${payment.id}` } : {}),
      message: `${fr ? 'Paiement' : 'Payment'}${settings?.business_name ? ` – ${settings.business_name}` : ''}`,
    })
  } catch (problem) {
    const message = problem instanceof Error ? problem.message : String(problem)
    console.error('[checkout-payments] Fapshi gave no payment page', { paymentId: payment.id, error: message })
    await admin.rpc('checkout_payment_failed', { p_id: payment.id, p_error: message })
    if (refused(problem)) await admin.rpc('note_deposit_keys_problem', { p_business_id: businessId, p_problem: KEYS_PROBLEM })
    return {
      ok: false,
      reason: 'fapshi',
      message: problem instanceof FapshiError && problem.retryable ? 'Fapshi did not answer: no payment page this time. Try again.' : 'Fapshi could not make a payment page.',
    }
  }
  const { data: attached, error: attachError } = await admin.rpc('attach_checkout_page', { p_id: payment.id, p_trans_id: page.transId, p_link: page.link }).single()
  if (attachError) {
    // Another tap attached its own page first, or the request ended: this page is closed again, and the one that stands is shown.
    await fapshi.expirePay(page.transId).catch(() => undefined)
    const now = await loadPayment(payment.id)
    if (now?.status === 'pending' && now.link) return { ok: true, payment: now }
    return { ok: false, reason: 'fapshi', message: 'The payment request ended meanwhile. Try again.' }
  }
  return { ok: true, payment: attached as CheckoutPaymentRow }
}

/** A payment's row (service role). */
export async function loadPayment(id: string): Promise<CheckoutPaymentRow | null> {
  const { data, error } = await supabaseAdmin().from('checkout_payments').select('*').eq('id', id).maybeSingle()
  if (error) throw new Error(`Could not load the payment: ${error.message}`)
  return data as CheckoutPaymentRow | null
}

/** A page that may still take a payment (or took one after the team closed it): worth asking Fapshi about. */
export const worthAsking = (payment: Pick<CheckoutPaymentRow, 'status' | 'fapshi_trans_id' | 'created_at'>) =>
  Boolean(payment.fapshi_trans_id) && ['pending', 'cancelled', 'expired'].includes(payment.status) && Date.now() - Date.parse(payment.created_at) < 26 * 3_600_000

/** Records what Fapshi said (or that it could not be asked). Returns the payment as it is now. */
async function record(payment: CheckoutPaymentRow, answer: Awaited<ReturnType<typeof askFapshi>>): Promise<CheckoutPaymentRow> {
  const admin = supabaseAdmin()
  if (answer.kind === 'answered') {
    const { data, error } = await admin
      .rpc('settle_checkout_payment', { p_id: payment.id, p_status: answer.status, p_amount: answer.amount ?? undefined, p_medium: answer.medium ?? undefined })
      .single()
    if (error) throw new Error(`Could not record what Fapshi said: ${error.message}`)
    return data as CheckoutPaymentRow
  }
  if (answer.kind === 'unreachable' && answer.keysRefused) await admin.rpc('note_deposit_keys_problem', { p_business_id: payment.business_id, p_problem: KEYS_PROBLEM })
  return (await loadPayment(payment.id)) ?? payment
}

/**
 * What Fapshi says about a payment now, for the screen at the counter, the customer's page, the webhook and the sweep: asked at most once every
 * few seconds (whoever asks). Returns the payment as it is now. `businessId` (the screen's): a payment of another business is nobody's here.
 */
export async function checkCheckoutPayment(
  paymentId: string,
  { businessId, minSeconds = 11, force = false }: { businessId?: string; minSeconds?: number; force?: boolean } = {},
): Promise<CheckoutPaymentRow | null> {
  const payment = await loadPayment(paymentId)
  if (!payment || (businessId && payment.business_id !== businessId)) return null
  if (!worthAsking(payment)) return payment
  // (`force`: Fapshi's notice says it was paid, and it sends a notice once: the question is asked now whatever was asked a moment ago)
  const { data: claimed } = await supabaseAdmin().rpc('claim_checkout_check', { p_id: payment.id, p_min_seconds: force ? 1 : minSeconds })
  if (!claimed) return payment
  return record(payment, await askFapshi(payment, await depositAccount(payment.business_id)))
}

export type Cancelled = { ok: true; payment: CheckoutPaymentRow } | { ok: false; message: string; payment: CheckoutPaymentRow | null }

const JUST_PAID = 'The customer has just paid: the payment is in.'

/**
 * The team gives up on a request: Fapshi is asked first (a payment made a moment ago is not lost: it is shown as paid), the page is closed at
 * Fapshi, and Fapshi asked once more. Fapshi not answering leaves the request as it was, to try again.
 */
export async function cancelCheckoutPayment(businessId: string, paymentId: string): Promise<Cancelled> {
  const payment = await loadPayment(paymentId)
  if (!payment || payment.business_id !== businessId) return { ok: false, message: 'Payment not found.', payment: null }
  if (payment.status !== 'pending') return { ok: true, payment }
  const admin = supabaseAdmin()
  if (payment.fapshi_trans_id) {
    const account = await depositAccount(businessId)
    if (account && account.accountRef === payment.account_ref) {
      const before = await record(payment, await askFapshi(payment, account))
      if (before.status === 'paid') return { ok: false, message: JUST_PAID, payment: before }
      if (before.status === 'pending') {
        const closed = await closePage(payment.fapshi_trans_id, account)
        if (closed === 'retry') return { ok: false, message: 'Fapshi did not answer: the payment page could not be closed. Try again.', payment }
        if (closed === 'closed') {
          const after = await record(payment, await askFapshi(payment, account))
          if (after.status === 'paid') return { ok: false, message: JUST_PAID, payment: after }
        }
      }
    }
  }
  const { data, error } = await admin.rpc('cancel_checkout_payment', { p_id: payment.id }).single()
  if (error) throw new Error(`Could not cancel the payment: ${error.message}`)
  const now = data as CheckoutPaymentRow
  return now.status === 'paid' ? { ok: false, message: JUST_PAID, payment: now } : { ok: true, payment: now }
}

/**
 * Closes a payment page at Fapshi: 'closed' (or over already: Fapshi says a page it does not take any more is a 400 or 404, whatever the words),
 * 'retry' (Fapshi did not answer), or 'unreachable' (the keys are refused: it cannot be closed from here).
 */
export async function closePage(transId: string, account: DepositAccount): Promise<'closed' | 'retry' | 'unreachable'> {
  try {
    await fapshiForDeposits(account).expirePay(transId)
    return 'closed'
  } catch (error) {
    if (refused(error)) return 'unreachable'
    if (error instanceof FapshiError && !error.retryable && error.status >= 400 && error.status < 500) return 'closed'
    console.warn('[checkout-payments] could not close a payment page', { error: error instanceof Error ? error.message : error })
    return 'retry'
  }
}

/**
 * Every other request of this customer still waiting is closed (the visit was finished another way, or for another bill): a link that stays
 * alive could be paid a second time. A request that turns out to be paid at that moment is said so. Best effort: what cannot be closed now is
 * closed by the sweep.
 */
export async function cancelOtherRequests(businessId: string, contactId: string, exceptId: string | null): Promise<{ paidNow: boolean }> {
  const { data } = await supabaseAdmin()
    .from('checkout_payments')
    .select('id')
    .eq('business_id', businessId)
    .eq('contact_id', contactId)
    .eq('status', 'pending')
    .is('visit_id', null)
    .gt('created_at', new Date(Date.now() - 24 * 3_600_000).toISOString())
    .limit(10)
  let paidNow = false
  for (const row of data ?? []) {
    if (row.id === exceptId) continue
    try {
      const cancelled = await cancelCheckoutPayment(businessId, row.id)
      if (!cancelled.ok && cancelled.payment?.status === 'paid') paidNow = true
    } catch (error) {
      console.warn('[checkout-payments] could not close another request of the customer', { paymentId: row.id, error: error instanceof Error ? error.message : error })
    }
  }
  return { paidNow }
}

/** Before the Fapshi keys change or are removed: the pages of the old account still out are closed while its keys work (best effort). */
export async function closeOpenCheckoutPages(businessId: string, account: DepositAccount, { withinMs = 15_000 }: { withinMs?: number } = {}): Promise<void> {
  const admin = supabaseAdmin()
  const { data: open } = await admin
    .from('checkout_payments')
    .select('id, fapshi_trans_id')
    .eq('business_id', businessId)
    .eq('account_ref', account.accountRef)
    .eq('status', 'pending')
    .limit(50)
  const work = Promise.all(
    (open ?? []).map(async (payment) => {
      if (payment.fapshi_trans_id) await closePage(payment.fapshi_trans_id, account).catch(() => 'retry')
      await admin.rpc('cancel_checkout_payment', { p_id: payment.id })
    }),
  )
  await Promise.race([work, new Promise((resolve) => setTimeout(resolve, withinMs))])
}

/**
 * A customer's own request still open (waiting, within the page's day) or a payment that came in and is on no visit (the last 30 days): what the
 * checkout window finds when it is opened again.
 */
export async function openCheckoutPayment(businessId: string, contactId: string): Promise<CheckoutPaymentRow | null> {
  const { data, error } = await supabaseAdmin()
    .from('checkout_payments')
    .select('*')
    .eq('business_id', businessId)
    .eq('contact_id', contactId)
    .in('status', ['pending', 'paid'])
    .is('visit_id', null)
    .is('sorted_at', null)
    .gt('created_at', new Date(Date.now() - 30 * 24 * 3_600_000).toISOString())
    .order('created_at', { ascending: false })
    .limit(10)
  if (error) throw new Error(`Could not look for a payment: ${error.message}`)
  const rows = (data ?? []) as CheckoutPaymentRow[]
  // What came in first (live money only: a test one finishes nothing); else what is waiting, with its page, while the page lasts.
  return (
    rows.find((row) => row.status === 'paid' && row.mode === 'live') ??
    rows.find((row) => row.status === 'pending' && row.link && Date.now() - Date.parse(row.created_at) < 24 * 3_600_000) ??
    null
  )
}

export type LinkSent = 'sent' | 'window_closed' | 'no_phone' | 'failed'

/** The payment link on WhatsApp, in the customer's language, while the 24-hour window is open (else the team copies it). */
export async function sendPaymentLink(businessId: string, payment: Pick<CheckoutPaymentRow, 'id' | 'amount' | 'link' | 'contact_id'>): Promise<LinkSent> {
  if (!payment.link || !payment.contact_id) return 'no_phone'
  const db = businessDb(businessId)
  const [{ data: contact }, { data: settings }] = await Promise.all([
    db.from('contacts').select('id, phone_e164, whatsapp_user_id, last_customer_message_at').eq('id', payment.contact_id).maybeSingle(),
    db.from('business_settings').select('business_name, customer_language').maybeSingle(),
  ])
  if (!contact || (!contact.phone_e164 && !contact.whatsapp_user_id)) return 'no_phone'
  if (!serviceWindow(contact.last_customer_message_at, Date.now()).open) return 'window_closed'
  const { data: conversationId } = await db.rpc('ensure_conversation', { p_contact_id: contact.id })
  if (!conversationId) return 'failed'
  const text = paymentRequestText({ businessName: settings?.business_name ?? null, amount: payment.amount, link: payment.link, language: customerLanguage(settings?.customer_language) })
  try {
    const sent = await sendAndRecord({
      businessId,
      conversationId,
      recipient: { phone: contact.phone_e164, userId: contact.whatsapp_user_id },
      message: messages.text(text),
      type: 'text',
      content: text,
      dedupeKey: `checkout-pay:${payment.id}:${crypto.randomUUID()}`,
    })
    return sent.ok ? 'sent' : 'failed'
  } catch (error) {
    console.warn('[checkout-payments] the payment link could not be sent on WhatsApp', { paymentId: payment.id, error: error instanceof Error ? error.message : error })
    return 'failed'
  }
}

const PENDING_GRACE_MS = 90 * 60_000

/**
 * The sweep of a request nobody finished: Fapshi is asked first (a customer may have paid by the link on WhatsApp), a customer approving on
 * their phone right now is given time, then the page is closed and Fapshi asked once more. Over only when Fapshi says the page ended or failed;
 * a page that still takes payments, or no answer, is looked at again at the next sweep. Over, it is cancelled (it is looked at once more later).
 */
export async function sweepStale(payment: CheckoutPaymentRow, account: DepositAccount | null): Promise<'paid' | 'closed' | 'retry'> {
  const admin = supabaseAdmin()
  if (!payment.fapshi_trans_id) {
    await admin.rpc('checkout_payment_failed', { p_id: payment.id, p_error: 'No payment page was made' })
    return 'closed'
  }
  if (!account || account.accountRef !== payment.account_ref) {
    await admin.rpc('cancel_checkout_payment', { p_id: payment.id })
    return 'closed'
  }
  const first = await askFapshi(payment, account)
  const seen = await record(payment, first)
  if (seen.status === 'paid') return 'paid'
  if (first.kind === 'unreachable') {
    await admin.rpc('cancel_checkout_payment', { p_id: payment.id })
    return 'closed'
  }
  if (first.kind !== 'answered') return 'retry'
  if (seen.status !== 'pending') return 'closed'
  if (first.status === 'PENDING' && Date.now() - Date.parse(payment.created_at) < PENDING_GRACE_MS) return 'retry'
  const closed = await closePage(payment.fapshi_trans_id, account)
  if (closed === 'retry') return 'retry'
  if (closed === 'unreachable') {
    await admin.rpc('cancel_checkout_payment', { p_id: payment.id })
    return 'closed'
  }
  const second = await askFapshi(payment, account)
  const settled = await record(payment, second)
  if (settled.status === 'paid') return 'paid'
  // Over only when Fapshi says it ended; CREATED or PENDING after the close: the close did not take, or someone is paying: again at the next sweep.
  if (second.kind !== 'answered' || second.status === 'CREATED' || second.status === 'PENDING') return 'retry'
  if (settled.status === 'pending') await admin.rpc('cancel_checkout_payment', { p_id: payment.id })
  return 'closed'
}

/** The second look at a request that ended: a customer who paid as it ended is not lost. */
export async function lookAgain(payment: CheckoutPaymentRow, account: DepositAccount | null): Promise<'paid' | 'closed' | 'retry'> {
  const admin = supabaseAdmin()
  if (!payment.fapshi_trans_id || !account || account.accountRef !== payment.account_ref) {
    await admin.rpc('checkout_second_look_done', { p_id: payment.id })
    return 'closed'
  }
  const answer = await askFapshi(payment, account)
  const settled = await record(payment, answer)
  if (settled.status === 'paid') return 'paid'
  if (answer.kind === 'answered' || (answer.kind === 'unreachable' && !answer.keysRefused)) {
    await admin.rpc('checkout_second_look_done', { p_id: payment.id })
    return 'closed'
  }
  return 'retry'
}
