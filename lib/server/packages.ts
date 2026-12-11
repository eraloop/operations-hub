import 'server-only'

import { customerLanguage } from '@/lib/customer-language.mjs'
import { serviceWindow } from '@/lib/format'
import { messages } from '@/lib/meta/whatsapp'
import { packageSoldText } from '@/lib/packages/format'

import { businessDb } from './business-db'
import { BusinessSuspendedError, getWhatsAppApi, MetaNotConfiguredError } from './meta'
import { sendAndRecord } from './whatsapp-outbox'

export interface PackageMessage {
  /** Sent on WhatsApp (the customer wrote in the last 24 hours). */
  sent: boolean
  /** Otherwise the text, ready to send from the team's phone. */
  text: string
  waUrl: string | null
}

/**
 * Tells the customer about the package they bought: on WhatsApp within 24
 * hours of their last message, otherwise the text comes back to send by hand
 * (wa.me link), as receipts do. Never throws: the sale is made.
 */
export async function tellPackageSold(
  businessId: string,
  contactId: string,
  pkg: { id: string; name: string; uses_total: number; expires_on: string; price_paid: number },
): Promise<PackageMessage> {
  const db = businessDb(businessId)
  const [contactResult, settingsResult] = await Promise.all([
    db.from('contacts').select('id, phone_e164, whatsapp_user_id, last_customer_message_at').eq('id', contactId).maybeSingle(),
    db.from('business_settings').select('business_name, customer_language').maybeSingle(),
  ])
  const contact = contactResult.data
  const text = packageSoldText(
    { name: pkg.name, usesTotal: pkg.uses_total, expiresOn: pkg.expires_on, pricePaid: pkg.price_paid },
    settingsResult.data?.business_name ?? null,
    customerLanguage(settingsResult.data?.customer_language),
  )
  const digits = (contact?.phone_e164 ?? '').replace(/\D/g, '')
  const waUrl = digits ? `https://wa.me/${digits}?text=${encodeURIComponent(text)}` : null
  if (!contact || !serviceWindow(contact.last_customer_message_at, Date.now()).open) return { sent: false, text, waUrl }
  try {
    await getWhatsAppApi(businessId)
    const { data: conversationId } = await db.rpc('ensure_conversation', { p_contact_id: contact.id })
    if (!conversationId) return { sent: false, text, waUrl }
    const result = await sendAndRecord({
      businessId,
      conversationId,
      recipient: { phone: contact.phone_e164, userId: contact.whatsapp_user_id },
      message: messages.text(text),
      type: 'text',
      content: text,
      dedupeKey: `package:sold:${pkg.id}`,
    })
    return { sent: result.ok, text, waUrl }
  } catch (error) {
    if (!(error instanceof MetaNotConfiguredError) && !(error instanceof BusinessSuspendedError)) {
      console.warn('[packages] the confirmation was not sent', { contactId, error: error instanceof Error ? error.message : error })
    }
    return { sent: false, text, waUrl }
  }
}
