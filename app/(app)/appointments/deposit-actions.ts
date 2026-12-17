'use server'

import { refresh } from 'next/cache'
import { z } from 'zod'

import { authorize, isActionResult } from '@/lib/auth'
import { serviceWindow } from '@/lib/format'
import { fail, invalid, ok, type ActionResult } from '@/lib/forms'
import { businessDb } from '@/lib/server/business-db'
import { closeOpenCheckoutPages } from '@/lib/server/checkout-payments'
import { checkFapshiKeys, closeOpenPages, depositAccount, requestDeposit, sendDepositLink } from '@/lib/server/deposits'
import { BusinessSuspendedError, getWhatsAppApi, MetaNotConfiguredError } from '@/lib/server/meta'
import { supabaseAdmin } from '@/lib/server/supabase-admin'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { msg } from '@/lib/i18n'

const keysSchema = z.object({
  mode: z.enum(['sandbox', 'live']),
  apiUser: z.string().trim().min(1, 'Paste the API user').max(200),
  apiKey: z.string().trim().min(1, 'Paste the API key').max(500),
})

/**
 * The owner connects the business's own Fapshi service for deposits: Fapshi
 * checks the keys first (its balance call); they go to Vault, never back to
 * the browser. Another service than before: the old one's pages still out are
 * closed first (their bookings kept).
 */
export async function connectDepositAccount(input: z.input<typeof keysSchema>): Promise<ActionResult> {
  const user = await authorize('owner')
  if (isActionResult(user)) return user
  const parsed = keysSchema.safeParse(input)
  if (!parsed.success) return invalid(parsed.error)
  const checked = await checkFapshiKeys(parsed.data)
  if (!checked.ok) return fail(checked.message, { apiKey: 'Not accepted by Fapshi' })

  const before = await depositAccount(user.business.id)
  if (before && (before.mode !== parsed.data.mode || before.apiUser !== parsed.data.apiUser)) {
    await closeOpenPages(user.business.id, before, 'The Fapshi keys changed: send a new link if needed')
    // (and the Mobile Money payments asked at checkout with the old keys: their pages could not be closed once the keys are gone)
    await closeOpenCheckoutPages(user.business.id, before).catch(() => undefined)
  }
  const { error } = await supabaseAdmin().rpc('save_deposit_account', {
    p_business_id: user.business.id,
    p_mode: parsed.data.mode,
    p_api_user: parsed.data.apiUser,
    p_api_key: parsed.data.apiKey,
    p_service_name: checked.service ?? '',
    p_user_id: user.id,
  })
  if (error) return fail(`Could not save the keys: ${error.message}`)
  refresh()
  return ok(
    parsed.data.mode === 'live'
      ? `Fapshi live account connected${checked.service ? ` (${checked.service})` : ''}.`
      : msg('Fapshi sandbox connected: send yourself a payment link from an appointment to try it. Customers are asked online only with live keys.'),
  )
}

/**
 * Disconnects: online deposits stop, waiting requests end (their bookings
 * kept), the pages still out are closed; the keys go once those pages are over.
 */
export async function disconnectDepositAccount(): Promise<ActionResult> {
  const user = await authorize('owner')
  if (isActionResult(user)) return user
  // The Mobile Money payments asked at checkout are closed while the keys still work (the minute job closes the deposits' pages).
  const account = await depositAccount(user.business.id).catch(() => null)
  if (account) await closeOpenCheckoutPages(user.business.id, account).catch(() => undefined)
  // The keys stay until the pages already out are over: the minute job closes them.
  const { error } = await supabaseAdmin().rpc('disconnect_deposit_account', { p_business_id: user.business.id })
  if (error) return fail(`Could not disconnect: ${error.message}`)
  refresh()
  return ok(msg('Fapshi disconnected. Deposits are no longer asked online; the keys are deleted once the links already sent have ended.'))
}

const settingsSchema = z.object({
  online: z.boolean(),
  payMinutes: z.number().int().min(15).max(720),
  release: z.boolean(),
})

export async function saveDepositSettings(input: z.input<typeof settingsSchema>): Promise<ActionResult> {
  const user = await authorize('owner')
  if (isActionResult(user)) return user
  const parsed = settingsSchema.safeParse(input)
  if (!parsed.success) return invalid(parsed.error)
  const supabase = await createSupabaseServerClient(user.business.id)
  const { data, error } = await supabase
    .from('business_settings')
    .update({ deposits_online: parsed.data.online, deposit_pay_minutes: parsed.data.payMinutes, deposit_release: parsed.data.release })
    .eq('business_id', user.business.id)
    .select('business_id')
  if (error) return fail(error.code === '23514' ? msg('Connect a live Fapshi account first.') : error.message)
  if (!data?.length) return fail(msg('Only the business owner can change this.'))
  refresh()
  return ok(msg('Deposit settings saved.'))
}

const uuid = z.uuid()

/**
 * Staff send (or copy) the payment link of an appointment's deposit: on
 * WhatsApp when the customer wrote within 24 hours, otherwise the link comes
 * back to be sent another way.
 */
export async function sendAppointmentDepositLink(appointmentId: string): Promise<ActionResult<{ link: string; sent: boolean }>> {
  const user = await authorize()
  if (isActionResult(user)) return user
  const id = uuid.safeParse(appointmentId)
  if (!id.success) return fail(msg('Appointment not found.'))
  // The member's own view decides that the appointment is theirs to act on.
  const member = await createSupabaseServerClient(user.business.id)
  const { data: appointment, error } = await member
    .from('appointments')
    .select('id, contact:contacts(id, phone_e164, whatsapp_user_id, last_customer_message_at)')
    .eq('id', id.data)
    .maybeSingle()
  if (error) return fail(error.message)
  if (!appointment?.contact) return fail(msg('Appointment not found.'))

  const asked = await requestDeposit(user.business.id, appointment.id, { createdBy: user.id })
  if (!asked.ok) return fail(asked.message)

  const contact = appointment.contact
  if (!serviceWindow(contact.last_customer_message_at, Date.now()).open) {
    return ok(msg('The customer has not written in the last 24 hours: copy the link and send it to them yourself.'), { link: asked.link, sent: false })
  }
  let outcome: 'sent' | 'duplicate' | 'failed' = 'failed'
  try {
    await getWhatsAppApi(user.business.id)
    const { data: conversationId } = await businessDb(user.business.id).rpc('ensure_conversation', { p_contact_id: contact.id })
    if (conversationId) {
      outcome = await sendDepositLink({
        businessId: user.business.id,
        conversationId,
        recipient: { phone: contact.phone_e164, userId: contact.whatsapp_user_id },
        deposit: asked.deposit,
        link: asked.link,
        again: true,
      })
    }
  } catch (problem) {
    if (!(problem instanceof MetaNotConfiguredError) && !(problem instanceof BusinessSuspendedError)) {
      console.warn('[deposits] could not send the payment link on WhatsApp', problem)
    }
  }
  refresh()
  return outcome === 'failed'
    ? ok(msg('WhatsApp did not take the message: copy the link and send it to the customer yourself.'), { link: asked.link, sent: false })
    : ok(msg('Payment link sent on WhatsApp.'), { link: asked.link, sent: true })
}

/**
 * The team sorted out a late payment, or the paid deposit of a cancelled
 * booking: refunded in Fapshi, or kept (for another booking).
 */
export async function resolveDepositAction(depositId: string, refunded: boolean): Promise<ActionResult> {
  const user = await authorize()
  if (isActionResult(user)) return user
  const id = uuid.safeParse(depositId)
  if (!id.success) return fail(msg('Deposit not found.'))
  const member = await createSupabaseServerClient(user.business.id)
  const { data, error } = await member.rpc('resolve_deposit', { p_deposit_id: id.data, p_refunded: refunded })
  if (error) {
    if (error.code === 'P0002') return fail(msg('Deposit not found.'))
    if (error.code === '42501') return fail(msg('Only the business owner marks a deposit as refunded.'))
    return fail(error.message)
  }
  if (!data) return fail(msg('This deposit is sorted out already, or a booking still needs it.'))
  refresh()
  return ok(refunded ? msg('Noted as refunded.') : msg('Noted.'))
}
