'use server'

import { refresh } from 'next/cache'
import { z } from 'zod'

import { customerLanguage } from '@/lib/customer-language.mjs'
import { localTime } from '@/lib/appointments/calendar'
import { getBusinessTimeZone } from '@/lib/data/campaigns'
import { contactDisplayName } from '@/lib/data/contacts'
import { serviceWindow } from '@/lib/format'
import { fail, invalid, ok, type ActionResult } from '@/lib/forms'
import { messages } from '@/lib/meta/whatsapp'
import { contactPackages } from '@/lib/data/packages'
import { rewardsForReceipt } from '@/lib/data/rewards'
import { AFTERCARE_TEXTS, productList } from '@/lib/aftercare/format'
import type { PriceDisplay } from '@/lib/catalog/format'
import { PACKAGE_REFUSALS, packageReceiptLine, type CustomerPackage } from '@/lib/packages/format'
import { REWARD_REFUSALS } from '@/lib/rewards/checkout'
import { rewardReceiptLines } from '@/lib/rewards/receipt'
import { businessDb } from '@/lib/server/business-db'
import { BusinessSuspendedError, getWhatsAppApi, MetaNotConfiguredError } from '@/lib/server/meta'
import { sendAndRecord } from '@/lib/server/whatsapp-outbox'
import type { Json } from '@/lib/supabase/database.types'
import { staffClient, type ServerClient } from '@/lib/supabase/server'
import { UNIT_REFUSALS, unitReceiptLine } from '@/lib/units/format'
import { buildVisitReceiptText, type VisitPaymentMethod, type VisitStatus } from '@/lib/visits/format'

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
  customer_package_id: z.uuid().nullable().optional(),
  /** The unit this line sells (a product tracked by unit). */
  product_unit_id: z.uuid().nullable().optional(),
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
  /** A reward the customer earned, used on this visit (not together with an offer). */
  rewardId: z.uuid().nullable().optional(),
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

async function deliverVisitReceipt(member: ServerClient, businessId: string, visitId: string): Promise<ReceiptDeliveryResult | null> {
  const db = businessDb(businessId)
  const [visitRes, settingsRes] = await Promise.all([
    db
      .from('visits')
      .select(
        '*, contact:contacts(id, full_name, whatsapp_profile_name, phone_e164, whatsapp_user_id, whatsapp_username, last_customer_message_at, marketing_opt_in, marketing_stopped_at), items:visit_items(*)',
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

  const usedPackages = new Set((visit.items ?? []).map((i) => i.customer_package_id).filter((id): id is string => Boolean(id)))
  const unitIds = (visit.items ?? []).map((i) => i.product_unit_id).filter((id): id is string => Boolean(id))
  const businessName = settingsRes.data?.business_name ?? 'Our business'
  const timeZone = settingsRes.data?.timezone ?? 'UTC'
  const language = customerLanguage(settingsRes.data?.customer_language)
  const [offerRes, rewardRes, catalogRes, rewardsRes, packagesRes, suggestionsRes, unitsRes] = await Promise.all([
    db.from('winback_offers').select('code').eq('redeemed_visit_id', visitId).maybeSingle(),
    // The reward used on the visit, if any (its code goes on the discount line).
    db.from('reward_grants').select('code').eq('used_visit_id', visitId).eq('status', 'used').maybeSingle(),
    itemCatalogIds.length > 0
      ? db.from('catalog_items').select('id, aftercare_notes').in('id', itemCatalogIds)
      : Promise.resolve({ data: [] as { id: string; aftercare_notes: string | null }[] }),
    // Where they stand on the rewards after this visit, as the member sees it (Row-Level Security keeps it to this business).
    // A receipt does not wait on it: without it the receipt just has no rewards line.
    rewardsForReceipt(member, visit.contact.id, localTime(Date.now(), timeZone).date).catch((err: unknown) => {
      console.warn('[visits] could not load the rewards for a receipt', err)
      return { waiting: [], cards: [] }
    }),
    usedPackages.size > 0
      ? member.rpc('contact_packages', { p_contact_id: visit.contact.id })
      : Promise.resolve({ data: [] as { id: string; name: string; uses_left: number; uses_total: number; expires_on: string; state: string }[] }),
    // What goes well with the visit's services and was not bought (on sale): an offer, for customers who agreed to offers.
    visit.contact.marketing_opt_in && !visit.contact.marketing_stopped_at
      ? member.rpc('visit_product_suggestions', { p_visit_id: visitId })
      : Promise.resolve({ data: [] as { name: string; price_amount: number | null; price_display: PriceDisplay }[] }),
    // The units sold: their serial numbers and warranties.
    unitIds.length > 0
      ? db.from('product_units').select('id, serial, warranty_until').in('id', unitIds)
      : Promise.resolve({ data: [] as { id: string; serial: string | null; warranty_until: string | null }[] }),
  ])
  const unitDetails = new Map((unitsRes.data ?? []).map((u) => [u.id, u]))

  const aftercareNotes = [
    ...new Set((catalogRes.data ?? []).map((c) => c.aftercare_notes?.trim() ?? '').filter(Boolean)),
  ]

  const receiptText = buildVisitReceiptText({
    businessName,
    customerName: contactDisplayName(visit.contact),
    completedAt: visit.completed_at ?? visit.checked_in_at,
    timeZone,
    items: (visit.items ?? []).map((i) => {
      const unit = i.product_unit_id ? unitDetails.get(i.product_unit_id) : undefined
      return {
        item_name: i.item_name,
        quantity: i.quantity,
        unit_price: i.unit_price,
        detail: unit ? unitReceiptLine({ serial: unit.serial, warrantyUntil: unit.warranty_until }, language) : null,
      }
    }),
    subtotalAmount: visit.subtotal_amount,
    packageAmount: visit.package_amount ?? 0,
    // What is left of each package used on this visit.
    packageLines: (packagesRes.data ?? [])
      .filter((p) => usedPackages.has(p.id) && p.state !== 'cancelled')
      .map((p) => packageReceiptLine({ name: p.name, usesLeft: p.uses_left, usesTotal: p.uses_total, expiresOn: p.expires_on }, language)),
    discountAmount: visit.discount_amount ?? 0,
    offerCode: rewardRes.data?.code ?? offerRes.data?.code ?? null,
    amountPaid: visit.amount_paid,
    paymentMethod: visit.payment_method,
    aftercareNotes,
    suggestionLine:
      suggestionsRes.data && suggestionsRes.data.length > 0
        ? AFTERCARE_TEXTS[language].receipt(
            productList(suggestionsRes.data.map((p) => ({ name: p.name, priceAmount: p.price_amount, priceDisplay: p.price_display })), language),
          )
        : null,
    rewardLines: rewardReceiptLines(rewardsRes, language),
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

  // A reward is used by completing the visit with it. A visit that used one keeps it when it is edited: to give it back,
  // the visit is cancelled or reopened.
  let rewardId = parsed.data.status === 'completed' ? (parsed.data.rewardId ?? null) : null
  if (!rewardId && parsed.data.status === 'completed' && parsed.data.visitId) {
    const { data: used, error: usedError } = await supabase
      .from('reward_grants')
      .select('id')
      .eq('used_visit_id', parsed.data.visitId)
      .eq('status', 'used')
      .maybeSingle()
    if (usedError) return fail(usedError.message)
    rewardId = used?.id ?? null
  }

  // One benefit on a visit: a reward or an offer, not both.
  if (rewardId && parsed.data.redeemOfferId) return fail(REWARD_REFUSALS.one_benefit)

  // An offer shown when the window opened may have been used since (on another visit, or by someone else).
  if (parsed.data.status === 'completed' && parsed.data.redeemOfferId) {
    const [{ data: offer, error: offerError }, timeZone] = await Promise.all([
      supabase.from('winback_offers').select('contact_id, status, valid_until, redeemed_visit_id').eq('id', parsed.data.redeemOfferId).maybeSingle(),
      getBusinessTimeZone(supabase),
    ])
    if (offerError) return fail(offerError.message)
    const usable =
      offer &&
      offer.contact_id === parsed.data.contactId &&
      ((parsed.data.visitId && offer.redeemed_visit_id === parsed.data.visitId) ||
        (offer.status === 'issued' && offer.valid_until >= localTime(Date.now(), timeZone).date))
    if (!usable) return fail('This offer was used or expired in the meantime. Close this window and open it again.')
  }

  const visit = {
    p_visit_id: parsed.data.visitId ?? null,
    p_contact_id: parsed.data.contactId,
    p_status: parsed.data.status,
    p_items: parsed.data.items as unknown as Json,
    p_request_notes: parsed.data.requestNotes || null,
    p_staff_notes: parsed.data.staffNotes || null,
    p_served_by: parsed.data.servedBy ?? null,
    p_payment_method: (parsed.data.paymentMethod as VisitPaymentMethod | null | undefined) ?? null,
    p_amount_paid: parsed.data.amountPaid ?? null,
    p_discount_amount: parsed.data.discountAmount ?? null,
    p_payment_reference: parsed.data.paymentReference || null,
  }
  const { data, error } = rewardId
    ? await supabase.rpc('save_visit_with_reward', { ...visit, p_reward_grant_id: rewardId })
    : await supabase.rpc('save_staff_visit', { ...visit, p_redeem_offer_id: parsed.data.redeemOfferId ?? null })
  if (error) {
    const refusal = error.hint ? (PACKAGE_REFUSALS[error.hint] ?? UNIT_REFUSALS[error.hint] ?? REWARD_REFUSALS[error.hint]) : undefined
    // A package or a unit sold or changed elsewhere meanwhile: the floor loads them again.
    if (refusal) refresh()
    return fail(refusal || error.message)
  }

  let receipt: ReceiptDeliveryResult | null = null
  if (parsed.data.status === 'completed' && parsed.data.sendReceipt) {
    receipt = await deliverVisitReceipt(supabase, supabase.businessId, data)
  }

  refresh()
  const message =
    parsed.data.status === 'completed'
      ? receipt?.deliveredViaApi
        ? 'Visit completed & receipt sent on WhatsApp.'
        : rewardId
          ? 'Visit completed with the reward.'
          : parsed.data.redeemOfferId
            ? 'Visit honored and the discount redeemed.'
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

  const receipt = await deliverVisitReceipt(supabase, supabase.businessId, id.data)
  if (!receipt) return fail('Visit not found.')
  refresh()
  return ok(
    receipt.deliveredViaApi
      ? 'Receipt sent to customer on WhatsApp.'
      : '24-hour WhatsApp session is closed — opening WhatsApp with the receipt ready to send.',
    receipt,
  )
}

/** Moves a visit along the floor (offers are used at checkout, in saveVisit). */
export async function transitionVisitStatus(visitId: string, status: VisitStatus): Promise<ActionResult> {
  const supabase = await staffClient()
  if ('ok' in supabase) return supabase
  const id = uuid.safeParse(visitId)
  if (!id.success) return fail('Visit not found.')

  const { error } = await supabase.from('visits').update({ status }).eq('id', id.data)
  if (error) {
    const refusal = error.hint ? (PACKAGE_REFUSALS[error.hint] ?? UNIT_REFUSALS[error.hint]) : undefined
    if (refusal) {
      refresh()
      return fail(`${refusal} Open the checkout to complete this visit.`)
    }
    return fail(error.message)
  }

  refresh()
  const label: Record<VisitStatus, string> = {
    checked_in: 'Marked as checked in.',
    in_progress: 'Service started (in progress).',
    completed: 'Visit marked as completed.',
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
  if (!data) return fail('This offer is already used or has expired.')
  refresh()
  return ok('Offer marked as used.')
}



/** A customer's packages they can pay with, for a visit recorded at once (no visit loaded yet). */
export async function customerPackagesAction(contactId: string): Promise<ActionResult<CustomerPackage[]>> {
  const supabase = await staffClient()
  if ('ok' in supabase) return supabase
  if (!uuid.safeParse(contactId).success) return fail('Customer not found.')
  try {
    const list = await contactPackages(supabase, contactId)
    return ok('', list.filter((p) => p.state === 'active'))
  } catch (error) {
    return fail(error instanceof Error ? error.message : 'Could not load the packages.')
  }
}
