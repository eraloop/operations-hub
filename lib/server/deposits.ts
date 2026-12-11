import 'server-only'

import { depositReleasedText, depositRequestText } from '@/lib/appointments/deposits'
import { appointmentFields, describeAppointment } from '@/lib/appointments/messages'
import { customerLanguage } from '@/lib/customer-language.mjs'
import { serviceWindow } from '@/lib/format'
import { messages, type WhatsAppRecipient } from '@/lib/meta/whatsapp'
import type { Database } from '@/lib/supabase/database.types'
import { createFapshiClient, FapshiError, type FapshiClient, type FapshiMode } from '@/supabase/functions/_shared/fapshi'

import { notifyAppointment } from './appointment-notify'
import { businessDb } from './business-db'
import { supabaseAdmin } from './supabase-admin'
import { sendAndRecord } from './whatsapp-outbox'

/**
 * Deposits with the salon's own Fapshi account: its payment page for an
 * appointment's deposit, and what Fapshi says afterwards. The money goes to
 * the salon. Nothing counts as paid until Fapshi's own answer says so, and a
 * booking is only released once its page was closed at Fapshi and Fapshi then
 * answered that it is not paid (the database checks it too).
 */

export type DepositRow = Database['public']['Tables']['appointment_deposits']['Row']

export interface DepositAccount {
  mode: FapshiMode
  apiUser: string
  apiKey: string
  /** Which Fapshi service: pages made by another one cannot be checked with these keys. */
  accountRef: string
  webhookToken: string
  /** New pages can be made (the business is active and the account not being disconnected). */
  canAsk: boolean
}

/** The salon's keys (service role): also while suspended or disconnecting, to check and close pages already out. */
export async function depositAccount(businessId: string): Promise<DepositAccount | null> {
  const { data, error } = await supabaseAdmin().rpc('get_deposit_account', { p_business_id: businessId }).maybeSingle()
  if (error) throw new Error(`Could not read the Fapshi account: ${error.message}`)
  if (!data?.api_user || !data.api_key) return null
  return {
    mode: data.mode === 'live' ? 'live' : 'sandbox',
    apiUser: data.api_user,
    apiKey: data.api_key,
    accountRef: data.account_ref,
    webhookToken: data.webhook_token,
    canAsk: data.can_ask,
  }
}

/** Tests point Fapshi elsewhere (FAPSHI_BASE_URL, as for the platform's own payments). */
export function fapshiForDeposits(account: Pick<DepositAccount, 'mode' | 'apiUser' | 'apiKey'>): FapshiClient {
  return createFapshiClient(account, { baseUrl: process.env.FAPSHI_BASE_URL || undefined, timeoutMs: 12_000 })
}

const keysRefused = (error: unknown) => error instanceof FapshiError && (error.status === 401 || error.status === 403)

/** Whether Fapshi takes these keys (its balance call): the service's name, or why not. */
export async function checkFapshiKeys(account: Pick<DepositAccount, 'mode' | 'apiUser' | 'apiKey'>): Promise<{ ok: true; service: string | null } | { ok: false; message: string }> {
  try {
    const { service } = await fapshiForDeposits(account).balance()
    return { ok: true, service }
  } catch (error) {
    if (keysRefused(error) || (error instanceof FapshiError && error.status === 400)) {
      return { ok: false, message: `Fapshi did not accept these keys for ${account.mode === 'live' ? 'live' : 'sandbox'} (${(error as FapshiError).message}).` }
    }
    return { ok: false, message: error instanceof FapshiError && error.retryable ? 'Fapshi did not answer. Try again in a moment.' : `Fapshi could not check the keys: ${error instanceof Error ? error.message : String(error)}` }
  }
}

/** The app's public address, for Fapshi's way back: SITE_URL, else the one the platform set. */
export async function siteOrigin(): Promise<string | null> {
  const configured = process.env.SITE_URL
  if (configured) return configured.replace(/\/+$/, '')
  const { data } = await supabaseAdmin().rpc('get_platform_site_url')
  return typeof data === 'string' && /^https:\/\//.test(data) ? data.replace(/\/+$/, '') : null
}

export type DepositRequest =
  | { ok: true; deposit: DepositRow; link: string }
  | { ok: false; reason: 'off' | 'not_connected' | 'not_needed' | 'too_close' | 'paid' | 'busy' | 'fapshi'; message: string }

/**
 * Asks for an appointment's deposit with a Fapshi page of the salon's own
 * account: the open request if there is one (its page again), or a new one
 * with its deadline. For a customer's own booking (WhatsApp, the assistant,
 * the booking page) only when the owner turned online deposits on; the team
 * can always send one. Never throws for what the booking does not need.
 */
export async function requestDeposit(
  businessId: string,
  appointmentId: string,
  options: { createdBy?: string | null; customerBooking?: boolean } = {},
): Promise<DepositRequest> {
  if (options.customerBooking) {
    const { data: settings } = await businessDb(businessId).from('business_settings').select('deposits_online').maybeSingle()
    if (!settings?.deposits_online) return { ok: false, reason: 'off', message: 'Online deposits are off.' }
  }
  const account = await depositAccount(businessId)
  if (!account?.canAsk) return { ok: false, reason: 'not_connected', message: 'No Fapshi account is connected for deposits.' }
  const admin = supabaseAdmin()
  const { data: begun, error } = await admin
    .rpc('begin_deposit', { p_business_id: businessId, p_appointment_id: appointmentId, p_created_by: options.createdBy ?? undefined })
    .single()
  if (error) {
    if (error.code === '23514') {
      const reason = /too close/i.test(error.message) ? 'too_close' : /ends in a minute/i.test(error.message) ? 'busy' : 'not_needed'
      return { ok: false, reason, message: `${error.message}.` }
    }
    if (error.code === 'P0002') return { ok: false, reason: 'not_needed', message: 'Appointment not found.' }
    throw new Error(`Could not start the deposit: ${error.message}`)
  }
  const deposit = begun as DepositRow
  if (deposit.status === 'paid') return { ok: false, reason: 'paid', message: 'The deposit is already paid.' }
  if (deposit.link) return { ok: true, deposit, link: deposit.link }

  const { data: settings } = await businessDb(businessId).from('business_settings').select('business_name, customer_language').maybeSingle()
  const fr = customerLanguage(settings?.customer_language) === 'fr'
  const origin = await siteOrigin().catch(() => null)
  const fapshi = fapshiForDeposits(account)
  let page: { link: string; transId: string }
  try {
    page = await fapshi.initiatePay({
      amount: deposit.amount,
      externalId: deposit.id,
      ...(origin ? { redirectUrl: `${origin}/deposit/${deposit.id}` } : {}),
      message: `${fr ? 'Acompte' : 'Deposit'}${settings?.business_name ? ` – ${settings.business_name}` : ''}`,
    })
  } catch (problem) {
    const message = problem instanceof Error ? problem.message : String(problem)
    console.error('[deposits] Fapshi gave no payment page', { depositId: deposit.id, error: message })
    await admin.rpc('deposit_page_failed', { p_deposit_id: deposit.id, p_error: message })
    return {
      ok: false,
      reason: 'fapshi',
      message: problem instanceof FapshiError && problem.retryable ? 'Fapshi did not answer: no payment link this time.' : 'Fapshi could not make a payment link.',
    }
  }
  const { data: attached, error: attachError } = await admin.rpc('attach_deposit_page', { p_deposit_id: deposit.id, p_trans_id: page.transId, p_link: page.link }).single()
  if (attachError) {
    // The request ended meanwhile, or another flow attached its page first: this page is closed again.
    await fapshi.expirePay(page.transId).catch(() => undefined)
    const { data: now } = await admin.from('appointment_deposits').select('*').eq('id', deposit.id).maybeSingle()
    if (now?.status === 'pending' && now.link) return { ok: true, deposit: now, link: now.link }
    return { ok: false, reason: 'not_needed', message: 'The deposit request ended meanwhile.' }
  }
  return { ok: true, deposit: attached as DepositRow, link: page.link }
}

/** What asking Fapshi about a page gave. */
export type FapshiAnswer =
  | { kind: 'answered'; status: string; amount: number | null; medium: string | null }
  | { kind: 'unanswered'; error: string }
  | { kind: 'unreachable'; error: string; keysRefused: boolean }

/** Asks Fapshi about a deposit's page, with the keys of the service that made it. */
export async function askFapshi(deposit: Pick<DepositRow, 'fapshi_trans_id' | 'account_ref'>, account: DepositAccount | null): Promise<FapshiAnswer> {
  if (!deposit.fapshi_trans_id) return { kind: 'unreachable', error: 'There is no payment page.', keysRefused: false }
  if (!account) return { kind: 'unreachable', error: 'The Fapshi account is not connected any more: the payment cannot be checked.', keysRefused: false }
  if (account.accountRef !== deposit.account_ref) {
    return { kind: 'unreachable', error: 'This link was made with other Fapshi keys: check it in Fapshi.', keysRefused: false }
  }
  try {
    const answer = await fapshiForDeposits(account).paymentStatus(deposit.fapshi_trans_id)
    return { kind: 'answered', status: answer.status, amount: answer.amount, medium: answer.medium }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    if (keysRefused(error)) return { kind: 'unreachable', error: `Fapshi refused the keys: ${message}`, keysRefused: true }
    if (error instanceof FapshiError && error.status === 404) return { kind: 'unreachable', error: `Fapshi does not know this payment for these keys: ${message}`, keysRefused: false }
    // Never a failure of the payment because Fapshi did not answer: asked again later.
    return { kind: 'unanswered', error: message }
  }
}

const KEYS_PROBLEM = 'Fapshi refused the keys: they may have been changed at Fapshi. Connect the current keys again.'

/**
 * Records what asking gave: Fapshi's answer, or (for the job, `retry`) a later
 * try with a growing wait. Returns the deposit as it is now.
 */
export async function recordAnswer(deposit: Pick<DepositRow, 'id' | 'business_id'>, answer: FapshiAnswer, { retry = true }: { retry?: boolean } = {}): Promise<DepositRow | null> {
  const admin = supabaseAdmin()
  if (answer.kind === 'answered') {
    const { data, error } = await admin
      .rpc('settle_deposit', {
        p_deposit_id: deposit.id,
        p_status: answer.status,
        p_amount: answer.amount ?? undefined,
        p_medium: answer.medium ?? undefined,
      })
      .single()
    if (error) throw new Error(`Could not record what Fapshi said: ${error.message}`)
    return data as DepositRow
  }
  if (retry) await admin.rpc('deposit_retry_later', { p_deposit_id: deposit.id, p_error: answer.error })
  if (answer.kind === 'unreachable' && answer.keysRefused) {
    await admin.rpc('note_deposit_keys_problem', { p_business_id: deposit.business_id, p_problem: KEYS_PROBLEM })
  }
  const { data } = await admin.from('appointment_deposits').select('*').eq('id', deposit.id).maybeSingle()
  return data
}

/** A deposit the app no longer has to ask about. */
export const depositIsOver = (deposit: Pick<DepositRow, 'status' | 'done_at'>) =>
  deposit.done_at !== null || ['paid', 'late', 'failed', 'refunded'].includes(deposit.status)

/**
 * What Fapshi says about a deposit's page now, for the webhook and the page the
 * customer comes back to: asked at most once every few seconds (whoever asks).
 * Returns the deposit as it is now and Fapshi's status when it answered.
 */
export async function checkDeposit(depositId: string, { minSeconds = 15 }: { minSeconds?: number } = {}): Promise<{ deposit: DepositRow | null; answered: string | null }> {
  const admin = supabaseAdmin()
  const { data: deposit, error } = await admin.from('appointment_deposits').select('*').eq('id', depositId).maybeSingle()
  if (error) throw new Error(`Could not load the deposit: ${error.message}`)
  if (!deposit || !deposit.fapshi_trans_id || depositIsOver(deposit)) return { deposit, answered: null }
  const { data: claimed } = await admin.rpc('claim_deposit_check', { p_deposit_id: deposit.id, p_min_seconds: minSeconds })
  if (!claimed) return { deposit, answered: null }
  const answer = await askFapshi(deposit, await depositAccount(deposit.business_id))
  // A question that got no answer here leaves the job's own schedule as it is.
  const now = await recordAnswer(deposit, answer, { retry: false })
  return { deposit: now ?? deposit, answered: answer.kind === 'answered' ? answer.status : null }
}

/**
 * Closes a deposit's Fapshi page nobody should pay on any more: 'closed' (or
 * over already), 'retry' (Fapshi did not answer), or 'unreachable' (the keys
 * are gone, changed or refused: it cannot be closed from here).
 */
export async function closeDepositPage(
  deposit: Pick<DepositRow, 'id' | 'business_id' | 'fapshi_trans_id' | 'account_ref'>,
  account: DepositAccount | null,
): Promise<'closed' | 'retry' | 'unreachable'> {
  const admin = supabaseAdmin()
  if (!deposit.fapshi_trans_id) {
    await admin.rpc('deposit_page_closed', { p_deposit_id: deposit.id })
    return 'closed'
  }
  if (!account || account.accountRef !== deposit.account_ref) return 'unreachable'
  try {
    await fapshiForDeposits(account).expirePay(deposit.fapshi_trans_id)
  } catch (error) {
    if (keysRefused(error) || (error instanceof FapshiError && error.status === 404)) {
      if (keysRefused(error)) await admin.rpc('note_deposit_keys_problem', { p_business_id: deposit.business_id, p_problem: KEYS_PROBLEM })
      return 'unreachable'
    }
    // 400 "already expired" (also for a paid page: the next question tells); any other 400 is tried again.
    if (!(error instanceof FapshiError && error.status === 400 && /expired/i.test(error.message))) {
      console.warn('[deposits] could not close a payment page', { depositId: deposit.id, error: error instanceof Error ? error.message : error })
      return 'retry'
    }
  }
  await admin.rpc('deposit_page_closed', { p_deposit_id: deposit.id })
  return 'closed'
}

/**
 * Before keys change or the account is disconnected: the pages of the old
 * account still out are closed while its keys work (best effort; the job
 * finishes the rest), and its waiting requests end (their bookings kept).
 */
export async function closeOpenPages(businessId: string, account: DepositAccount, reason: string, { withinMs = 20_000 }: { withinMs?: number } = {}): Promise<void> {
  const admin = supabaseAdmin()
  const { data: open } = await admin
    .from('appointment_deposits')
    .select('id, business_id, fapshi_trans_id, account_ref, status')
    .eq('business_id', businessId)
    .eq('account_ref', account.accountRef)
    .is('done_at', null)
    .in('status', ['pending', 'unpaid', 'released', 'cancelled'])
    .limit(200)
  const work = Promise.all(
    (open ?? []).map(async (deposit) => {
      if (deposit.status === 'pending') await admin.rpc('end_deposit_request', { p_deposit_id: deposit.id, p_reason: reason })
      // Closed, then asked once more while these keys still work: a payment made just before is not missed.
      if ((await closeDepositPage(deposit, account).catch(() => 'retry')) === 'closed' && deposit.fapshi_trans_id) {
        await recordAnswer(deposit, await askFapshi(deposit, account), { retry: false }).catch(() => null)
      }
    }),
  )
  // Fapshi hanging does not hold the owner up for long: the rest is the job's (or given up after Fapshi's 24 hours).
  await Promise.race([work, new Promise((resolve) => setTimeout(resolve, withinMs))])
}

/** A short note in the chat for the team (not sent to the customer). */
export async function noteForTeam(businessId: string, conversationId: string, body: string): Promise<void> {
  const { error } = await businessDb(businessId).from('conversation_notes').insert({ conversation_id: conversationId, author_label: 'Deposits', body: body.slice(0, 2000) })
  if (error) console.warn('[deposits] could not leave a note for the team', { conversationId, error: error.message })
}

/**
 * The payment link on WhatsApp, in the customer's language (a free-form
 * message: the customer has just written, or the team checked the 24-hour
 * window): 'sent', 'duplicate' (sent before) or 'failed'.
 */
export async function sendDepositLink(input: {
  businessId: string
  conversationId: string
  recipient: WhatsAppRecipient
  deposit: Pick<DepositRow, 'id' | 'amount' | 'due_at' | 'appointment_id'>
  link: string
  assistantTurnId?: string
  /** The team sends it again on purpose (the booking flows send it once). */
  again?: boolean
}): Promise<'sent' | 'duplicate' | 'failed'> {
  const db = businessDb(input.businessId)
  const { data: settings } = await db.from('business_settings').select('timezone, customer_language, deposit_release').maybeSingle()
  const text = depositRequestText({
    amount: input.deposit.amount,
    dueAt: input.deposit.due_at,
    link: input.link,
    timeZone: settings?.timezone ?? 'UTC',
    releases: settings?.deposit_release ?? true,
    language: customerLanguage(settings?.customer_language),
  })
  try {
    const sent = await sendAndRecord({
      businessId: input.businessId,
      conversationId: input.conversationId,
      recipient: input.recipient,
      message: messages.text(text),
      type: 'text',
      content: text,
      dedupeKey: input.again ? `deposit:${input.deposit.id}:${crypto.randomUUID()}` : `deposit:${input.deposit.id}`,
      appointmentId: input.deposit.appointment_id,
      ...(input.assistantTurnId ? { assistantTurnId: input.assistantTurnId } : {}),
    })
    return sent.ok ? 'sent' : sent.duplicate ? 'duplicate' : 'failed'
  } catch (error) {
    // Not known to have gone out: treated as not delivered (the booking is then kept, never released for it).
    console.error('[deposits] the payment link could not be sent', { depositId: input.deposit.id, error: error instanceof Error ? error.message : error })
    return 'failed'
  }
}

/**
 * The link did not reach the customer: the request ends (the booking is kept,
 * never released for a link they did not get) and the team is told in the chat.
 */
export async function depositLinkNotDelivered(businessId: string, conversationId: string, deposit: Pick<DepositRow, 'id' | 'amount'>): Promise<void> {
  await supabaseAdmin().rpc('end_deposit_request', { p_deposit_id: deposit.id, p_reason: 'The payment link could not be sent on WhatsApp' })
  await noteForTeam(
    businessId,
    conversationId,
    `The link to pay the ${deposit.amount.toLocaleString('en-GB')} XAF deposit could not be sent on WhatsApp. The booking is kept: ask for the deposit yourself if needed.`,
  )
}

/**
 * The customer is told their booking was released: a short text saying why
 * while WhatsApp's 24-hour window is open, otherwise the business's
 * cancellation template (when it has one switched on).
 */
export async function notifyRelease(businessId: string, appointmentId: string): Promise<void> {
  try {
    const db = businessDb(businessId)
    const { data: appointment } = await db
      .from('appointments')
      .select('id, service_name, start_time, contact:contacts(id, phone_e164, whatsapp_user_id, last_customer_message_at)')
      .eq('id', appointmentId)
      .maybeSingle()
    const contact = appointment?.contact
    if (!appointment || !contact) return
    if (!serviceWindow(contact.last_customer_message_at, Date.now()).open) {
      await notifyAppointment(businessId, appointmentId, 'cancelled')
      return
    }
    const [{ data: settings }, { data: conversationId }] = await Promise.all([
      db.from('business_settings').select('timezone, business_name, customer_language').maybeSingle(),
      db.rpc('ensure_conversation', { p_contact_id: contact.id }),
    ])
    if (!conversationId) return
    const language = customerLanguage(settings?.customer_language)
    const what = describeAppointment(appointmentFields(appointment, settings?.timezone ?? 'UTC', settings?.business_name ?? null, language), language)
    const text = depositReleasedText(what, language)
    await sendAndRecord({
      businessId,
      conversationId,
      recipient: { phone: contact.phone_e164, userId: contact.whatsapp_user_id },
      message: messages.text(text),
      type: 'text',
      content: text,
      dedupeKey: `deposit-released:${appointmentId}`,
      appointmentId,
    })
  } catch (error) {
    console.warn('[deposits] the customer could not be told about the release', { appointmentId, error: error instanceof Error ? error.message : error })
  }
}
