import 'server-only'

import { localTime } from '@/lib/appointments/calendar'
import { contactDisplayName } from '@/lib/data/contacts'
import type { ServerClient } from '@/lib/supabase/server'
import type { VisitItemRow, VisitPaymentMethod, VisitSource, VisitStatus, WinbackOfferRow } from '@/lib/visits/format'

export interface FloorVisit {
  id: string
  contactId: string
  displayName: string
  phone: string | null
  appointmentId: string | null
  status: VisitStatus
  source: VisitSource
  servedBy: string | null
  requestNotes: string | null
  staffNotes: string | null
  intakeAnswers: Record<string, string>
  subtotalAmount: number | null
  discountAmount: number
  amountPaid: number | null
  paymentMethod: VisitPaymentMethod | null
  paymentReference: string | null
  checkedOutAt: string | null
  receiptSentAt: string | null
  checkedInAt: string
  startedAt: string | null
  completedAt: string | null
  items: VisitItemRow[]
  activeOffer: WinbackOfferRow | null
  redeemedOffer: WinbackOfferRow | null
  /** Checked in before today in the business's time zone and still left open. */
  isFromEarlierDay: boolean
}

function readIntakeAnswers(raw: unknown): Record<string, string> {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return {}
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(raw)) {
    if (typeof v === 'string' && v.trim()) out[k] = v.trim()
  }
  return out
}

export async function listFloorAndRecentVisits(
  supabase: ServerClient,
  timeZone: string,
  { recentLimit = 25 }: { recentLimit?: number } = {},
): Promise<{
  todayFloor: FloorVisit[]
  unfinishedEarlier: FloorVisit[]
  recentCompleted: FloorVisit[]
}> {
  const today = localTime(Date.now(), timeZone).date

  const [openRes, completedRes] = await Promise.all([
    supabase
      .from('visits')
      .select(
        '*, contact:contacts(id, full_name, whatsapp_profile_name, phone_e164, whatsapp_username), items:visit_items(*)',
      )
      .in('status', ['checked_in', 'in_progress'])
      .order('checked_in_at', { ascending: true }),
    supabase
      .from('visits')
      .select(
        '*, contact:contacts(id, full_name, whatsapp_profile_name, phone_e164, whatsapp_username), items:visit_items(*)',
      )
      .eq('status', 'completed')
      .order('completed_at', { ascending: false })
      .limit(recentLimit),
  ])

  if (openRes.error) throw new Error(`Could not load active visits: ${openRes.error.message}`)
  if (completedRes.error) throw new Error(`Could not load completed visits: ${completedRes.error.message}`)

  const allRows = [...(openRes.data ?? []), ...(completedRes.data ?? [])]
  const contactIds = [...new Set(allRows.map((r) => r.contact_id))]
  const completedIds = (completedRes.data ?? []).map((r) => r.id)

  const [activeOffersRes, redeemedOffersRes] = await Promise.all([
    contactIds.length > 0
      ? supabase
          .from('winback_offers')
          .select('*')
          .in('contact_id', contactIds)
          .eq('status', 'issued')
          .gte('valid_until', today)
          .order('discount_percent', { ascending: false })
      : Promise.resolve({ data: [] as WinbackOfferRow[], error: null }),
    completedIds.length > 0
      ? supabase.from('winback_offers').select('*').in('redeemed_visit_id', completedIds)
      : Promise.resolve({ data: [] as WinbackOfferRow[], error: null }),
  ])

  const offerByContact = new Map<string, WinbackOfferRow>()
  for (const offer of activeOffersRes.data ?? []) {
    if (!offerByContact.has(offer.contact_id)) offerByContact.set(offer.contact_id, offer)
  }
  const redeemedByVisit = new Map<string, WinbackOfferRow>()
  for (const offer of redeemedOffersRes.data ?? []) {
    if (offer.redeemed_visit_id) redeemedByVisit.set(offer.redeemed_visit_id, offer)
  }

  const toView = (row: (typeof allRows)[number]): FloorVisit => {
    const contact = row.contact
    const checkinDay = localTime(row.checked_in_at, timeZone).date
    return {
      id: row.id,
      contactId: row.contact_id,
      displayName: contact ? contactDisplayName(contact) : 'Unknown client',
      phone: contact?.phone_e164 ?? null,
      appointmentId: row.appointment_id,
      status: row.status,
      source: row.source,
      servedBy: row.served_by,
      requestNotes: row.request_notes,
      staffNotes: row.staff_notes,
      intakeAnswers: readIntakeAnswers(row.intake_answers),
      subtotalAmount: row.subtotal_amount,
      discountAmount: row.discount_amount ?? 0,
      amountPaid: row.amount_paid,
      paymentMethod: row.payment_method,
      paymentReference: row.payment_reference,
      checkedOutAt: row.checked_out_at,
      receiptSentAt: row.receipt_sent_at,
      checkedInAt: row.checked_in_at,
      startedAt: row.started_at,
      completedAt: row.completed_at,
      items: row.items ?? [],
      activeOffer: offerByContact.get(row.contact_id) ?? null,
      redeemedOffer: redeemedByVisit.get(row.id) ?? null,
      isFromEarlierDay: (row.status === 'checked_in' || row.status === 'in_progress') && checkinDay < today,
    }
  }

  const openViews = (openRes.data ?? []).map(toView)
  return {
    todayFloor: openViews.filter((v) => !v.isFromEarlierDay),
    unfinishedEarlier: openViews.filter((v) => v.isFromEarlierDay),
    recentCompleted: (completedRes.data ?? []).map(toView),
  }
}

export async function listContactVisitHistory(
  supabase: ServerClient,
  contactId: string,
  timeZone: string,
): Promise<{
  visits: FloorVisit[]
  offers: (WinbackOfferRow & { effectiveStatus: WinbackOfferRow['status'] })[]
}> {
  const today = localTime(Date.now(), timeZone).date
  const [visitsRes, offersRes] = await Promise.all([
    supabase
      .from('visits')
      .select('*, items:visit_items(*)')
      .eq('contact_id', contactId)
      .order('checked_in_at', { ascending: false })
      .limit(20),
    supabase
      .from('winback_offers')
      .select('*')
      .eq('contact_id', contactId)
      .order('created_at', { ascending: false })
      .limit(10),
  ])
  if (visitsRes.error) throw new Error(`Could not load visit history: ${visitsRes.error.message}`)
  if (offersRes.error) throw new Error(`Could not load win-back offers: ${offersRes.error.message}`)

  const redeemedByVisit = new Map<string, WinbackOfferRow>()
  const offers = (offersRes.data ?? []).map((offer) => {
    if (offer.redeemed_visit_id) redeemedByVisit.set(offer.redeemed_visit_id, offer)
    const effectiveStatus = offer.status === 'issued' && offer.valid_until < today ? 'expired' : offer.status
    return { ...offer, effectiveStatus }
  })

  const visits: FloorVisit[] = (visitsRes.data ?? []).map((row) => ({
    id: row.id,
    contactId: row.contact_id,
    displayName: '',
    phone: null,
    appointmentId: row.appointment_id,
    status: row.status,
    source: row.source,
    servedBy: row.served_by,
    requestNotes: row.request_notes,
    staffNotes: row.staff_notes,
    intakeAnswers: readIntakeAnswers(row.intake_answers),
    subtotalAmount: row.subtotal_amount,
    discountAmount: row.discount_amount ?? 0,
    amountPaid: row.amount_paid,
    paymentMethod: row.payment_method,
    paymentReference: row.payment_reference,
    checkedOutAt: row.checked_out_at,
    receiptSentAt: row.receipt_sent_at,
    checkedInAt: row.checked_in_at,
    startedAt: row.started_at,
    completedAt: row.completed_at,
    items: row.items ?? [],
    activeOffer: null,
    redeemedOffer: redeemedByVisit.get(row.id) ?? null,
    isFromEarlierDay: false,
  }))

  return { visits, offers }
}

