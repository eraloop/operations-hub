'use server'

import { refresh } from 'next/cache'
import { z } from 'zod'

import { customerLanguage } from '@/lib/customer-language.mjs'
import { localTime } from '@/lib/appointments/calendar'
import { stylistRefusal } from '@/lib/appointments/stylists'
import { getBusinessTimeZone } from '@/lib/data/campaigns'
import { contactDisplayName } from '@/lib/data/contacts'
import { serviceWindow } from '@/lib/format'
import { USE_REFUSALS } from '@/lib/checkout-payments/format'
import { owedByVisit } from '@/lib/data/owes'
import { OWED_REFUSALS, owedRefusal } from '@/lib/owes/format'
import { requestOrigin } from '@/lib/server/origin'
import { cancelOtherRequests } from '@/lib/server/checkout-payments'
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
import { buildVisitReceiptText, PAST_SALE_REFUSAL, type VisitPaymentMethod, type VisitStatus } from '@/lib/visits/format'
import { msg } from '@/lib/i18n'
import { getT } from '@/lib/i18n/server'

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

/** Why a sale cannot be recorded under someone (the database's reasons, in words). */
const SOLD_BY_REFUSALS: Record<string, string> = {
  self_sale: msg('A reseller cannot sell to themselves: leave “Sold by” empty for their own purchases.'),
  not_reseller: msg('Only a reseller can have sales under their name: mark them as a reseller on their page first.'),
}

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
  /** Who did the work (for stylist commission): a stylist id, null to clear, undefined to leave unchanged. */
  stylistId: z.uuid().nullable().optional(),
  paymentMethod: paymentMethodEnum.nullable().optional(),
  amountPaid: z.number().int().min(0).max(1_000_000_000).nullable().optional(),
  discountAmount: z.number().int().min(0).max(1_000_000_000).nullable().optional(),
  paymentReference: z.string().trim().max(120).nullable().optional(),
  sendReceipt: z.boolean().optional(),
  /** Who sold it, for the shop: a reseller, null to take it away, left out to leave it as it is (a completed visit only). */
  soldBy: z.uuid().nullable().optional(),
  /** A Mobile Money payment the customer made through the business's Fapshi account for this bill (a completed visit only). */
  checkoutPaymentId: z.uuid().nullable().optional(),
  /** The quote this sale was made from (a completed visit only): it is marked as become a sale. */
  quoteId: z.uuid().nullable().optional(),
  /** What the customer will pay later for this visit (0: nothing any more), left out to leave it as it is (a completed visit only). */
  owed: z
    .object({
      amount: z.number().int().min(0).max(1_000_000_000),
      dueOn: z
        .string()
        .regex(/^\d{4}-\d{2}-\d{2}$/)
        .nullable(),
    })
    .optional(),
})

export type SaveVisitInput = z.input<typeof saveVisitSchema>

export interface ReceiptDeliveryResult {
  deliveredViaApi: boolean
  receiptText: string
  waUrl: string
}

/** The address of a completed visit's receipt page (the database makes its key once, for this member's business); null when it cannot be had. */
async function receiptPageLink(member: ServerClient, visitId: string): Promise<string | null> {
  try {
    const { data, error } = await member.rpc('visit_receipt_link', { p_visit_id: visitId })
    if (error || !data) {
      if (error && error.hint !== 'visit_not_completed') console.warn('[visits] could not make the receipt page', { code: error.code, message: error.message })
      return null
    }
    return `${await requestOrigin()}/receipt/${data}`
  } catch (err) {
    console.warn('[visits] could not make the receipt page', err)
    return null
  }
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
  const [owedVisit, receiptLink, offerRes, rewardRes, catalogRes, rewardsRes, packagesRes, suggestionsRes, unitsRes] = await Promise.all([
    // What is still to pay for it, and the receipt as a page. A receipt waits on neither: without one it is sent without that line.
    owedByVisit(member, [visitId]).then((map) => map?.get(visitId) ?? null),
    receiptPageLink(member, visitId),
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
    leftToPay: owedVisit?.left ?? 0,
    receiptLink,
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
): Promise<ActionResult<{ id: string; receipt: ReceiptDeliveryResult | null; warning: string | null }>> {
  const { t } = await getT()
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

  // Who sold it, for the shop: a reseller, and not the buyer (checked before anything is saved).
  const soldBy = parsed.data.status === 'completed' ? parsed.data.soldBy : undefined
  if (soldBy) {
    if (soldBy === parsed.data.contactId) return fail(SOLD_BY_REFUSALS.self_sale, { soldBy: 'Not the buyer' })
    const { data: reseller, error: resellerError } = await supabase.from('contacts').select('is_reseller').eq('id', soldBy).maybeSingle()
    if (resellerError) return fail(resellerError.message)
    if (!reseller?.is_reseller) return fail(SOLD_BY_REFUSALS.not_reseller, { soldBy: 'Not a reseller' })
  }

  // One benefit on a visit: a reward or an offer, not both.
  if (rewardId && parsed.data.redeemOfferId) return fail(REWARD_REFUSALS.one_benefit)

  // A sale from a quote: not the second time (a colleague, or another tab, may have recorded it while this window was open).
  if (parsed.data.status === 'completed' && parsed.data.quoteId) {
    const { data: quoted, error: quotedError } = await supabase.from('quotes').select('visit_id, cancelled_at').eq('id', parsed.data.quoteId).maybeSingle()
    if (quotedError) return fail('The quote could not be checked. Please try again.')
    if (quoted?.visit_id) return fail('This quote has already been turned into a sale. Look under the recent visits before you record it again.')
    if (quoted?.cancelled_at) return fail('This quote was called off in the meantime. Record the sale as a walk-in if they are buying all the same.')
  }

  // What they will pay later: a visit that exists is asked about first (staff cannot lower it, nor anyone below what was paid of it), so that a
  // refusal comes before anything is saved.
  const owed = parsed.data.status === 'completed' ? parsed.data.owed : undefined
  if (owed && parsed.data.visitId) {
    const { error: owedCheckError } = await supabase.rpc('set_visit_owed', {
      p_visit_id: parsed.data.visitId,
      p_amount: owed.amount,
      p_due_on: owed.dueOn,
      p_check_only: true,
    })
    if (owedCheckError) return fail(owedRefusal(owedCheckError, 'What they owe could not be checked. Please try again.'))
  }

  // A Mobile Money payment taken at the counter: usable on this bill (checked now, and again once the visit is saved). A visit that already has
  // one keeps what it fixed whatever is sent: the database refuses to move it.
  const paymentId = parsed.data.status === 'completed' ? (parsed.data.checkoutPaymentId ?? null) : null
  if (paymentId) {
    const { error: useError } = await supabase.rpc('check_checkout_payment_use', {
      p_payment_id: paymentId,
      p_visit_id: parsed.data.visitId ?? null,
      p_contact_id: parsed.data.contactId,
      p_amount_paid: parsed.data.amountPaid ?? null,
    })
    if (useError) return fail(USE_REFUSALS[useError.hint ?? ''] ?? 'This Mobile Money payment cannot be used on this visit.', { amountPaid: 'Not what the customer paid' })
  }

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
    if (!usable) return fail(msg('This offer was used or expired in the meantime. Close this window and open it again.'))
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
    if (error.hint === 'owed_paid') return fail(OWED_REFUSALS.owed_paid)
    if (error.hint === 'owner_changes_past_sales') return fail(PAST_SALE_REFUSAL)
    const refusal = error.hint ? (PACKAGE_REFUSALS[error.hint] ?? UNIT_REFUSALS[error.hint] ?? REWARD_REFUSALS[error.hint] ?? USE_REFUSALS[error.hint]) : undefined
    // A package or a unit sold or changed elsewhere meanwhile: the floor loads them again.
    if (refusal) refresh()
    return fail(refusal || error.message)
  }

  // Who did the work (for stylist commission), saved via its own function once the visit is saved.
  let stylistProblem: string | null = null
  if (parsed.data.stylistId !== undefined) {
    const { error: stylistError } = await supabase.rpc('set_visit_stylist', { p_visit: data, p_stylist: parsed.data.stylistId })
    if (stylistError) {
      stylistProblem =
        stylistError.hint === 'owner_changes_past_sales'
          ? t(PAST_SALE_REFUSAL)
          : (stylistRefusal(stylistError.hint) ?? stylistError.message)
    }
  }

  // The sale is recorded under the reseller by its own function, once the visit is saved (the visit does not wait on it).
  let soldProblem: string | null = null
  if (soldBy !== undefined) {
    const { error: soldError } = await supabase.rpc('set_visit_sold_by', { p_visit_id: data, p_reseller_id: soldBy })
    if (soldError) soldProblem = SOLD_BY_REFUSALS[soldError.hint ?? ''] ?? soldError.message
  }

  // The payment pays the visit (the visit says how, with Fapshi's reference); the visit is saved either way, so a payment that cannot be linked is said loudly.
  let payProblem: string | null = null
  if (paymentId) {
    const { error: attachError } = await supabase.rpc('attach_checkout_payment', { p_payment_id: paymentId, p_visit_id: data })
    if (attachError) payProblem = attachError.hint === 'owner_changes_past_sales' ? t('This sale is from an earlier day, so only the owner can change it.') : (USE_REFUSALS[attachError.hint ?? ''] ?? attachError.message)
  }

  // What they will pay later, written down once the visit is completed (and before the receipt, which says it).
  let owedProblem: string | null = null
  if (owed) {
    const { error: owedError } = await supabase.rpc('set_visit_owed', { p_visit_id: data, p_amount: owed.amount, p_due_on: owed.dueOn })
    if (owedError) owedProblem = owedRefusal(owedError, 'Please try again.')
  }

  // The quote it came from is answered. The sale does not wait on it.
  let quoteProblem: string | null = null
  if (parsed.data.status === 'completed' && parsed.data.quoteId) {
    const { data: marked, error: quoteError } = await supabase.rpc('quote_sold', { p_id: parsed.data.quoteId, p_visit_id: data })
    if (quoteError) {
      console.warn('[visits] could not mark a quote as sold', { code: quoteError.code, message: quoteError.message })
      quoteProblem = 'The sale was saved, but its quote is still shown as open on the customer’s page. You can call the quote off there.'
    } else if (marked === false) {
      quoteProblem = 'The sale was saved, but this quote had just been turned into a sale already. Check the recent visits that it is not recorded twice.'
    }
  }

  // The visit is finished: any other link asked of this customer is closed (a link left alive could be paid a second time). One that was paid
  // as it closed is the money on End of day.
  let paidMeanwhile = false
  if (parsed.data.status === 'completed') {
    paidMeanwhile = (await cancelOtherRequests(supabase.businessId, parsed.data.contactId, paymentId).catch(() => ({ paidNow: false }))).paidNow
  }

  // A receipt is not sent while what they owe could not be written down: it would tell the customer that nothing is left to pay.
  const receiptHeld = Boolean(owedProblem && owed?.amount)
  let receipt: ReceiptDeliveryResult | null = null
  if (parsed.data.status === 'completed' && parsed.data.sendReceipt && !receiptHeld) {
    receipt = await deliverVisitReceipt(supabase, supabase.businessId, data)
  }

  refresh()
  const message =
    parsed.data.status === 'completed'
      ? receipt?.deliveredViaApi
        ? msg('Visit completed & receipt sent on WhatsApp.')
        : rewardId
          ? msg('Visit completed with the reward.')
          : parsed.data.redeemOfferId
            ? msg('Visit honored and the discount redeemed.')
            : msg('Visit completed & checked out.')
      : parsed.data.visitId
        ? msg('Visit updated.')
        : msg('Client checked in.')
  // The visit is saved either way. When the sale could not be recorded under the reseller, the window closes all the same (saving
  // again could make a second visit), so the screen is told to say it loudly: open the visit and choose "Sold by" again.
  const soldWarning = soldProblem ? t('The visit was saved, but who sold it could not be recorded: {problem} Open the visit from the list to try again.', { problem: t(soldProblem) }) : null
  const payWarning = payProblem
    ? `The visit was saved, but the Mobile Money payment could not be linked to it: ${payProblem} The money is in your Fapshi account: it is listed on End of day until it is on a visit. Open the visit and save it again to link it.`
    : null
  const paidWarning = paidMeanwhile
    ? 'The customer paid by Mobile Money while this visit was being finished: that money is in your Fapshi account and is listed on End of day, to give back or to put on a visit.'
    : null
  const owedWarning = owedProblem
    ? owed?.amount
      ? `The visit was saved, but what the customer owes was NOT written down: ${owedProblem}${parsed.data.sendReceipt ? ' No receipt was sent, because it would have said nothing is owed.' : ''} Open the visit from the list to try again.`
      : `The visit was saved, but what the customer owes was not changed: ${owedProblem}`
    : null
  const stylistWarning = stylistProblem
    ? t('The visit was saved, but the stylist could not be recorded: {problem} Open the visit from the list to try again.', { problem: t(stylistProblem) })
    : null
  const warning = [owedWarning, stylistWarning, soldWarning, payWarning, paidWarning, quoteProblem].filter(Boolean).join(' ') || null
  return ok(message, { id: data, receipt, warning })
}

export async function sendVisitReceiptAction(visitId: string): Promise<ActionResult<ReceiptDeliveryResult>> {
  const supabase = await staffClient()
  if ('ok' in supabase) return supabase
  const id = uuid.safeParse(visitId)
  if (!id.success) return fail(msg('Visit not found.'))

  const receipt = await deliverVisitReceipt(supabase, supabase.businessId, id.data)
  if (!receipt) return fail(msg('Visit not found.'))
  refresh()
  return ok(
    receipt.deliveredViaApi
      ? msg('Receipt sent to customer on WhatsApp.')
      : '24-hour WhatsApp session is closed — opening WhatsApp with the receipt ready to send.',
    receipt,
  )
}

/** Moves a visit along the floor (offers are used at checkout, in saveVisit). */
export async function transitionVisitStatus(visitId: string, status: VisitStatus): Promise<ActionResult> {
  const { t } = await getT()
  const supabase = await staffClient()
  if ('ok' in supabase) return supabase
  const id = uuid.safeParse(visitId)
  if (!id.success) return fail(msg('Visit not found.'))

  const { error } = await supabase.from('visits').update({ status }).eq('id', id.data)
  if (error) {
    if (error.hint === 'owed_paid') return fail(OWED_REFUSALS.owed_paid)
    if (error.hint === 'owner_changes_past_sales') return fail(PAST_SALE_REFUSAL)
    const refusal = error.hint ? (PACKAGE_REFUSALS[error.hint] ?? UNIT_REFUSALS[error.hint]) : undefined
    if (refusal) {
      refresh()
      return fail(`${t(refusal)} ${t('Open the checkout to complete this visit.')}`)
    }
    return fail(error.message)
  }

  refresh()
  const label: Record<VisitStatus, string> = {
    checked_in: msg('Marked as checked in.'),
    in_progress: msg('Service started (in progress).'),
    completed: msg('Visit marked as completed.'),
    cancelled: msg('Visit cancelled (not counted).'),
  }
  return ok(t(label[status]))
}

export async function redeemWinbackOfferAction(offerId: string, visitId?: string | null): Promise<ActionResult> {
  const supabase = await staffClient()
  if ('ok' in supabase) return supabase
  const id = uuid.safeParse(offerId)
  if (!id.success) return fail(msg('Offer not found.'))
  const vId = visitId ? uuid.safeParse(visitId) : null
  const { data, error } = await supabase.rpc('redeem_winback_offer', {
    p_offer_id: id.data,
    p_visit_id: vId?.success ? vId.data : null,
  })
  if (error) return fail(error.message)
  if (!data) return fail(msg('This offer is already used or has expired.'))
  refresh()
  return ok(msg('Offer marked as used.'))
}



/** A customer's packages they can pay with, for a visit recorded at once (no visit loaded yet). */
export async function customerPackagesAction(contactId: string): Promise<ActionResult<CustomerPackage[]>> {
  const supabase = await staffClient()
  if ('ok' in supabase) return supabase
  if (!uuid.safeParse(contactId).success) return fail(msg('Customer not found.'))
  try {
    const list = await contactPackages(supabase, contactId)
    return ok('', list.filter((p) => p.state === 'active'))
  } catch (error) {
    return fail(error instanceof Error ? error.message : msg('Could not load the packages.'))
  }
}
