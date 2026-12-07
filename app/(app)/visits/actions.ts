'use server'

import { refresh } from 'next/cache'
import { z } from 'zod'

import { customerLanguage } from '@/lib/customer-language.mjs'
import { contactDisplayName } from '@/lib/data/contacts'
import { serviceWindow } from '@/lib/format'
import { fail, invalid, ok, type ActionResult } from '@/lib/forms'
import { messages } from '@/lib/meta/whatsapp'
import { businessDb } from '@/lib/server/business-db'
import { BusinessSuspendedError, getWhatsAppApi, MetaNotConfiguredError } from '@/lib/server/meta'
import { sendAndRecord } from '@/lib/server/whatsapp-outbox'
import type { Json } from '@/lib/supabase/database.types'
import { staffClient } from '@/lib/supabase/server'
import { buildVisitReceiptText, VISIT_PAYMENT_METHODS, type VisitPaymentMethod, type VisitStatus } from '@/lib/visits/format'

const uuid = z.uuid()

const visitItemInputSchema = z.object({
  catalog_item_id: z.uuid().nullable().optional(),
  category_id: z.uuid().nullable().optional(),
  item_type: z.enum(['service', 'product']),
  item_name: z.string().trim().min(1, 'Name required').max(120),
  category_name: z.string().trim().max(120).nullable().optional(),
  quantity: z.number().int().min(1).max(100),
  unit_price: z.number().int().min(0).max(100_000_000).nullable().optional(),
  duration_mins: z.number().int().min(5).max(480).nullable().optional(),
})

const paymentMethodEnum = z.enum(['cash', 'mtn_momo', 'orange_money', 'card', 'bank_transfer', 'other'])

const saveVisitSchema = z.object({
  visitId: z.uuid().nullable().optional(),
  contactId: z.uuid({ message: 'Choose a customer' }),
  status: z.enum(['checked_in', 'in_progress', 'completed', 'cancelled']),
  items: z.array(visitItemInputSchema).max(30, 'At most 30 items per visit'),
  requestNotes: z.string().trim().max(2000),
  staffNotes: z.string().trim().max(2000),
  redeemOfferId: z.uuid().nullable().optional(),
  servedBy: z.uuid().nullable().optional(),
  paymentMethod: paymentMethodEnum.nullable().optional(),
  amountPaid: z.number().int().min(0).max(1_000_000_000).nullable().optional(),
  discountAmount: z.number().int().min(0).max(1_000_000_000).nullable().optional(),
  paymentReference: z.string().trim().max(120).nullable().optional(),
  sendReceipt: z.boolean().optional(),
})

export type SaveVisitInput = z.input<typeof saveVisitSchema>

export interface ReceiptDeliveryResult {
  deliveredViaApi: boolean
  receiptText: string
  waUrl: string
}

async function deliverVisitReceipt(businessId: string, visitId: string): Promise<ReceiptDeliveryResult | null> {
  const db = businessDb(businessId)
  const [visitRes, settingsRes] = await Promise.all([
    db
      .from('visits')
      .select(
        '*, contact:contacts(id, full_name, whatsapp_profile_name, phone_e164, whatsapp_user_id, whatsapp_username, last_customer_message_at), items:visit_items(*)',
      )
      .eq('id', visitId)
      .maybeSingle(),
    db.from('business_settings').select('business_name, timezone, customer_language').single(),
  ])
  const visit = visitRes.data
  if (!visit || !visit.contact) return null

  const itemCatalogIds = (visit.items ?? [])
    .map((i) => i.catalog_item_id)
    .filter((id): id is string => Boolean(id))

  const [offerRes, catalogRes] = await Promise.all([
    db.from('winback_offers').select('code').eq('redeemed_visit_id', visitId).maybeSingle(),
    itemCatalogIds.length > 0
      ? db.from('catalog_items').select('id, aftercare_notes').in('id', itemCatalogIds)
      : Promise.resolve({ data: [] as { id: string; aftercare_notes: string | null }[] }),
  ])

  const aftercareNotes = [
    ...new Set((catalogRes.data ?? []).map((c) => c.aftercare_notes?.trim() ?? '').filter(Boolean)),
  ]
  const businessName = settingsRes.data?.business_name ?? 'Our business'
  const timeZone = settingsRes.data?.timezone ?? 'UTC'
  const language = customerLanguage(settingsRes.data?.customer_language)

  const receiptText = buildVisitReceiptText({
    businessName,
    customerName: contactDisplayName(visit.contact),
    completedAt: visit.completed_at ?? visit.checked_in_at,
    timeZone,
    items: (visit.items ?? []).map((i) => ({
      item_name: i.item_name,
      quantity: i.quantity,
      unit_price: i.unit_price,
    })),
    subtotalAmount: visit.subtotal_amount,
    discountAmount: visit.discount_amount ?? 0,
    offerCode: offerRes.data?.code ?? null,
    amountPaid: visit.amount_paid,
    paymentMethod: visit.payment_method,
    aftercareNotes,
    language,
  })

  const digits = (visit.contact.phone_e164 ?? '').replace(/\D/g, '')
  const waUrl = `${digits ? `https://wa.me/${digits}` : 'https://wa.me/'}?text=${encodeURIComponent(receiptText)}`

  let deliveredViaApi = false
  if (serviceWindow(visit.contact.last_customer_message_at, Date.now()).open) {
    try {
      await getWhatsAppApi(businessId)
      const { data: conversationId } = await db.rpc('ensure_conversation', { p_contact_id: visit.contact.id })
      if (conversationId) {
        const sent = await sendAndRecord({
          businessId,
          conversationId,
          recipient: { phone: visit.contact.phone_e164, userId: visit.contact.whatsapp_user_id },
          message: messages.text(receiptText),
          type: 'text',
          content: receiptText,
          dedupeKey: `receipt:${visitId}:${Date.now()}`,
        })
        if (sent.ok) {
          deliveredViaApi = true
          await db.from('visits').update({ receipt_sent_at: new Date().toISOString() }).eq('id', visitId)
        }
      }
    } catch (err) {
      if (!(err instanceof MetaNotConfiguredError) && !(err instanceof BusinessSuspendedError)) {
        console.warn('[visits] could not deliver receipt via WhatsApp API', err)
      }
    }
  }

  return { deliveredViaApi, receiptText, waUrl }
}

export async function saveVisit(
  input: SaveVisitInput,
): Promise<ActionResult<{ id: string; receipt: ReceiptDeliveryResult | null }>> {
  const supabase = await staffClient()
  if ('ok' in supabase) return supabase
  const parsed = saveVisitSchema.safeParse(input)
  if (!parsed.success) return invalid(parsed.error)

  const { data, error } = await supabase.rpc('save_staff_visit', {
    p_visit_id: parsed.data.visitId ?? null,
    p_contact_id: parsed.data.contactId,
    p_status: parsed.data.status,
    p_items: parsed.data.items as unknown as Json,
    p_request_notes: parsed.data.requestNotes || null,
    p_staff_notes: parsed.data.staffNotes || null,
    p_redeem_offer_id: parsed.data.redeemOfferId ?? null,
    p_served_by: parsed.data.servedBy ?? null,
    p_payment_method: (parsed.data.paymentMethod as VisitPaymentMethod | null | undefined) ?? null,
    p_amount_paid: parsed.data.amountPaid ?? null,
    p_discount_amount: parsed.data.discountAmount ?? null,
    p_payment_reference: parsed.data.paymentReference || null,
  })
  if (error) return fail(error.message)

  let receipt: ReceiptDeliveryResult | null = null
  if (parsed.data.status === 'completed' && parsed.data.sendReceipt) {
    receipt = await deliverVisitReceipt(supabase.businessId, data)
  }

  refresh()
  const message =
    parsed.data.status === 'completed'
      ? receipt?.deliveredViaApi
        ? 'Visit completed & receipt sent on WhatsApp.'
        : parsed.data.redeemOfferId
          ? 'Visit honored and win-back discount redeemed.'
          : 'Visit completed & checked out.'
      : parsed.data.visitId
        ? 'Visit updated.'
        : 'Client checked in.'
  return ok(message, { id: data, receipt })
}

export async function sendVisitReceiptAction(visitId: string): Promise<ActionResult<ReceiptDeliveryResult>> {
  const supabase = await staffClient()
  if ('ok' in supabase) return supabase
  const id = uuid.safeParse(visitId)
  if (!id.success) return fail('Visit not found.')

  const receipt = await deliverVisitReceipt(supabase.businessId, id.data)
  if (!receipt) return fail('Visit not found.')
  refresh()
  return ok(
    receipt.deliveredViaApi
      ? 'Receipt sent to customer on WhatsApp.'
      : '24-hour WhatsApp session is closed — opening WhatsApp with the receipt ready to send.',
    receipt,
  )
}

export async function transitionVisitStatus(
  visitId: string,
  status: VisitStatus,
  redeemOfferId?: string | null,
): Promise<ActionResult> {
  const supabase = await staffClient()
  if ('ok' in supabase) return supabase
  const id = uuid.safeParse(visitId)
  if (!id.success) return fail('Visit not found.')

  const patch: { status: VisitStatus; payment_method?: VisitPaymentMethod } = { status }
  if (status === 'completed' && !VISIT_PAYMENT_METHODS.includes('cash')) {
    // type guard no-op
  }
  const { error } = await supabase.from('visits').update(patch).eq('id', id.data)
  if (error) return fail(error.message)

  if (status === 'completed' && redeemOfferId) {
    const offer = uuid.safeParse(redeemOfferId)
    if (offer.success) {
      await supabase.rpc('redeem_winback_offer', { p_offer_id: offer.data, p_visit_id: id.data })
    }
  }

  refresh()
  const label: Record<VisitStatus, string> = {
    checked_in: 'Marked as checked in.',
    in_progress: 'Service started (in progress).',
    completed: redeemOfferId ? 'Visit completed and discount redeemed.' : 'Visit marked as completed.',
    cancelled: 'Visit cancelled (not counted).',
  }
  return ok(label[status])
}

export async function redeemWinbackOfferAction(offerId: string, visitId?: string | null): Promise<ActionResult> {
  const supabase = await staffClient()
  if ('ok' in supabase) return supabase
  const id = uuid.safeParse(offerId)
  if (!id.success) return fail('Offer not found.')
  const vId = visitId ? uuid.safeParse(visitId) : null
  const { data, error } = await supabase.rpc('redeem_winback_offer', {
    p_offer_id: id.data,
    p_visit_id: vId?.success ? vId.data : null,
  })
  if (error) return fail(error.message)
  if (!data) return fail('This offer is already redeemed or has expired.')
  refresh()
  return ok('Win-back discount marked as redeemed.')
}


