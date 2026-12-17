'use server'

import { refresh } from 'next/cache'
import { z } from 'zod'

import { authorize, isActionResult } from '@/lib/auth'
import { fail, ok, type ActionResult } from '@/lib/forms'
import { isServiceWindowOpen } from '@/lib/format'
import { issueLink } from '@/lib/server/customer-access'
import { sendCard } from '@/lib/server/customer-card'
import { requestOrigin } from '@/lib/server/origin'
import { showCode } from '@/lib/customers/texts'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { getT } from '@/lib/i18n/server'
import { msg } from '@/lib/i18n'

/** A customer's card: sent on WhatsApp, shown in the shop, or taken away. Any member of the team may. */

const customerId = z.uuid()

async function customerOf(contactId: string) {
  const user = await authorize()
  if (isActionResult(user)) return user
  if (!customerId.safeParse(contactId).success) return fail(msg('This customer does not exist any more.'))
  const supabase = await createSupabaseServerClient(user.business.id)
  const { data: contact } = await supabase
    .from('contacts')
    .select('id, phone_e164, whatsapp_user_id, last_customer_message_at')
    .eq('id', contactId)
    .maybeSingle()
  if (!contact) return fail(msg('This customer does not exist any more.'))
  return { user, supabase, contact }
}

const WHY: Record<string, string> = {
  off: msg('Turn on “Let customers sign in to their card” in Settings first.'),
  again: msg('Several links were made for this customer in the last hour. Wait a little, then try again.'),
  failed: msg('WhatsApp did not take the message. Check the connection under Settings, or show the code in the shop instead.'),
}

/** The link and code, in the customer's chat. Only while WhatsApp's 24-hour window is open (the customer wrote lately). */
export async function sendCardOnWhatsApp(contactId: string): Promise<ActionResult> {
  const found = await customerOf(contactId)
  if ('ok' in found) return found
  const { user, supabase, contact } = found
  if (!isServiceWindowOpen(contact.last_customer_message_at)) {
    return fail(msg('They have not written to you in the last 24 hours, so WhatsApp only lets you send a template. Show the code in the shop instead, or ask them to send MY CARD to you.'))
  }
  const { data: conversation } = await supabase.from('conversations').select('id').eq('contact_id', contact.id).maybeSingle()
  if (!conversation) return fail(msg('There is no chat with this customer yet.'))
  const result = await sendCard({
    businessId: user.business.id,
    contactId: contact.id,
    conversationId: conversation.id,
    recipient: { phone: contact.phone_e164, userId: contact.whatsapp_user_id },
    via: 'staff',
    by: user.id,
    dedupeKey: `card:staff:${crypto.randomUUID()}`,
  })
  if (result !== 'sent' && result !== 'duplicate') return fail(WHY[result] ?? WHY.failed)
  refresh()
  return ok(msg('Sent on WhatsApp.'))
}

export interface ShownCard {
  url: string
  /** As the customer types it: ABCD-EFGH. */
  code: string
  expiresAt: string
}

/** A link and code to show on this screen (a QR code to scan, a code to type): for a customer who is in the shop. */
export async function showCard(contactId: string): Promise<ActionResult<ShownCard>> {
  const found = await customerOf(contactId)
  if ('ok' in found) return found
  const { user, supabase, contact } = found
  const { data: settings } = await supabase.from('business_settings').select('app_key').maybeSingle()
  if (!settings) return fail(msg('Settings are not available.'))
  const made = await issueLink({ businessId: user.business.id, contactId: contact.id, via: 'staff', by: user.id, withCode: true })
  if (!made.ok) return fail(made.reason === 'off' || made.reason === 'slow_down' ? WHY[made.reason === 'off' ? 'off' : 'again'] : msg('The link could not be made. Try again in a minute.'))
  refresh()
  return ok(undefined, {
    url: `${await requestOrigin()}/c/${settings.app_key}/in/${made.secrets.token}`,
    code: showCode(made.secrets.code),
    expiresAt: made.expiresAt,
  })
}

/** Ends all the customer's access: unused links, and every phone signed in. */
export async function endCardAccess(contactId: string): Promise<ActionResult> {
  const found = await customerOf(contactId)
  if ('ok' in found) return found
  const { error, data } = await found.supabase.rpc('revoke_customer_access', { p_contact_id: found.contact.id })
  if (error) return fail(`Could not do it: ${error.message}`)
  refresh()
  const { tn } = await getT()
  return ok(data > 0 ? tn(data, 'Signed out of {n} phone. Their unused links stopped working too.', 'Signed out of {n} phones. Their unused links stopped working too.') : msg('Nothing was open. Their unused links stopped working.'))
}
