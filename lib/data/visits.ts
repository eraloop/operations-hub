import 'server-only'

import { localTime } from '@/lib/appointments/calendar'
import { contactDisplayName } from '@/lib/data/contacts'
import { owedByVisit, type VisitOwed } from '@/lib/data/owes'
import { packagesForCustomers } from '@/lib/data/packages'
import { rewardsForFloor } from '@/lib/data/rewards'
import { unitsById } from '@/lib/data/units'
import { makeTranslator, type Translator } from '@/lib/i18n'
import { unitSummary } from '@/lib/units/format'

/** The words of the screen (English when none is given). */
const ENGLISH = makeTranslator('en', null)
import type { CustomerPackage } from '@/lib/packages/format'
import type { CheckoutReward } from '@/lib/rewards/checkout'
import type { ServerClient } from '@/lib/supabase/server'
import { saleIsOver, type VisitItemRow, type VisitPaymentMethod, type VisitSource, type VisitStatus, type WinbackOfferRow } from '@/lib/visits/format'
import { CLIENT_PHOTO_BUCKET, PHOTO_LINK_SECONDS, thumbnailPath, type PhotoKind, type VisitPhotoView } from '@/lib/visits/photos'

export interface FloorVisit {
  id: string
  contactId: string
  displayName: string
  phone: string | null
  appointmentId: string | null
  status: VisitStatus
  source: VisitSource
  servedBy: string | null
  stylistId: string | null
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
  /** On the visits screen: a sale finished on an earlier day, which only the owner changes now. */
  pastSale?: boolean
  items: VisitItemRow[]
  /**
   * An offer the visit can use: the customer's, on an open visit; on a completed
   * one (when editing it), only one given before it ended and none used on it yet.
   */
  activeOffer: WinbackOfferRow | null
  redeemedOffer: WinbackOfferRow | null
  /**
   * The rewards the customer has earned and not used: all for an open visit; for a completed one (when editing it),
   * those earned before it ended.
   */
  rewards: CheckoutReward[]
  /** The reward used on this visit. */
  usedReward: CheckoutReward | null
  /** The reseller who sold it, for the shop. */
  soldBy: { id: string; name: string } | null
  /** The Mobile Money payment (through the business's Fapshi account) that paid it. */
  checkoutPayment: { id: string; amount: number; method: string; reference: string | null } | null
  /** What the visit left owing (for a reopened visit: what it will owe again once completed); null when it left nothing. */
  owed: VisitOwed | null
  /** False when what it left owing could not be read: the checkout then leaves it as it is. */
  owedKnown: boolean
  /** Checked in before today in the business's time zone and still left open. */
  isFromEarlierDay: boolean
  photos: VisitPhotoView[]
  /** The customer agreed that this visit's photos may be used in posts. */
  photosShareable: boolean
  /** When that was noted: it covers the photos taken by then. */
  photosShareableAt: string | null
  /** For the team serving them (open visits): care notes, who usually serves them, their last visit. */
  passport: ClientPassportSummary | null
  /** The booking's deposit, already paid (online or by hand): it comes off what is collected at checkout. */
  depositPaid: { amount: number; online: boolean } | null
  /** The deposit paid ahead for this visit's booking, whatever the visit's state (what a Mobile Money payment at checkout is less than the bill by). */
  depositAheadAmount: number
  /** The customer's packages this visit can pay with: active ones, and those already on it. */
  packages: CustomerPackage[]
  /** What packages paid for on this visit (not collected). */
  packageAmount: number
  /** The units its lines sell, in words ("Grade A · battery 92% · … · S/N …"), by unit id. */
  unitLabels: Record<string, string>
}

/** The units a set of visit lines sell, in words. */
async function unitLabelsFor(supabase: ServerClient, items: { product_unit_id: string | null }[], words: Pick<Translator, 't'>): Promise<Record<string, string>> {
  const units = await unitsById(
    supabase,
    items.map((i) => i.product_unit_id).filter((id): id is string => Boolean(id)),
  )
  return Object.fromEntries([...units.entries()].map(([id, unit]) => [id, unitSummary(unit, words)]))
}

export interface ClientPassportSummary {
  careNotes: string | null
  preferredMemberId: string | null
  last: { at: string; services: string; photoUrl: string | null } | null
}

/**
 * Signed links made in this server process, reused for most of their life: a
 * page refreshed on every change then shows the same links, and the browser
 * its cached photos. Keyed by path, so only for photos a member already read
 * (Row-Level Security decided which), and only those of their business.
 */
const signedLinks = new Map<string, { url: string; madeAt: number }>()
const REUSE_MS = ((PHOTO_LINK_SECONDS * 3) / 4) * 1000

/** Signed links to photos, by path (null where one could not be made). */
async function photoLinks(supabase: ServerClient, paths: string[]): Promise<Map<string, string | null>> {
  const now = Date.now()
  const links = new Map<string, string | null>()
  const missing: string[] = []
  for (const path of new Set(paths)) {
    const known = signedLinks.get(path)
    if (known && now - known.madeAt < REUSE_MS) links.set(path, known.url)
    else missing.push(path)
  }
  if (missing.length === 0) return links
  const { data } = await supabase.storage.from(CLIENT_PHOTO_BUCKET).createSignedUrls(missing, PHOTO_LINK_SECONDS)
  for (const path of missing) {
    const url = data?.find((link) => link.path === path)?.signedUrl ?? null
    links.set(path, url)
    if (url) signedLinks.set(path, { url, madeAt: now })
  }
  if (signedLinks.size > 5000) {
    for (const [path, link] of signedLinks) if (now - link.madeAt >= REUSE_MS) signedLinks.delete(path)
  }
  return links
}

/** The files to link for these photos: each one and its small version. */
const photoFiles = (paths: string[]) => paths.flatMap((path) => [path, thumbnailPath(path)])

type PhotoRow = { id: string; visit_id: string; kind: string; path: string; created_at: string }
const photoView = (row: PhotoRow, links: Map<string, string | null>): VisitPhotoView => ({
  id: row.id,
  kind: row.kind as PhotoKind,
  url: links.get(thumbnailPath(row.path)) ?? links.get(row.path) ?? null,
  fullUrl: links.get(row.path) ?? null,
  createdAt: row.created_at,
})

function readIntakeAnswers(raw: unknown): Record<string, string> {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return {}
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(raw)) {
    if (typeof v === 'string' && v.trim()) out[k] = v.trim()
  }
  return out
}

/**
 * Who sold each visit, for the shop (a reseller): by visit id. Their names are read in a second step. A failure to read it is
 * not the floor's failure: the visits show without it (and editing one leaves who sold it as it is).
 */
async function soldByFor(supabase: ServerClient, visitIds: string[]): Promise<Map<string, { id: string; name: string }>> {
  if (visitIds.length === 0) return new Map()
  try {
    const sold = await supabase.from('attributions').select('visit_id, referrer_id').eq('kind', 'sale').in('visit_id', visitIds)
    if (sold.error) throw new Error(sold.error.message)
    const sellerIds = [...new Set((sold.data ?? []).map((a) => a.referrer_id))]
    if (sellerIds.length === 0) return new Map()
    const sellers = await supabase.from('contacts').select('id, full_name, whatsapp_profile_name, phone_e164, whatsapp_username').in('id', sellerIds)
    if (sellers.error) throw new Error(sellers.error.message)
    const name = new Map((sellers.data ?? []).map((c) => [c.id, contactDisplayName(c)]))
    return new Map((sold.data ?? []).flatMap((a): [string, { id: string; name: string }][] => (a.visit_id ? [[a.visit_id, { id: a.referrer_id, name: name.get(a.referrer_id) ?? 'A reseller' }]] : [])))
  } catch (error) {
    console.error('[visits] could not read who sold', { error: error instanceof Error ? error.message : error })
    return new Map()
  }
}

/** The Mobile Money payments taken at checkout that paid these visits (a failed read shows none: saving a visit finds its payment again). */
async function checkoutPaymentsFor(supabase: ServerClient, visitIds: string[]): Promise<Map<string, NonNullable<FloorVisit['checkoutPayment']>>> {
  if (visitIds.length === 0) return new Map()
  const { data, error } = await supabase.rpc('visit_checkout_payments', { p_visit_ids: visitIds })
  if (error) {
    console.error('[visits] could not read the Mobile Money payments', { error: error.message })
    return new Map()
  }
  return new Map((data ?? []).map((row) => [row.visit_id, { id: row.payment_id, amount: row.amount, method: row.method, reference: row.reference }]))
}

export async function listFloorAndRecentVisits(
  supabase: ServerClient,
  timeZone: string,
  { recentLimit = 25 }: { recentLimit?: number } = {},
  words: Pick<Translator, 't'> = ENGLISH,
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
        '*, contact:contacts(id, full_name, whatsapp_profile_name, phone_e164, whatsapp_username, care_notes, preferred_member_id), items:visit_items(*)',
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
  const unitLabels = await unitLabelsFor(supabase, allRows.flatMap((r) => r.items ?? []), words)
  const completedIds = (completedRes.data ?? []).map((r) => r.id)

  const [activeOffersRes, redeemedOffersRes, packagesByContact, floorRewards, soldByVisit, paymentsByVisit, owedVisits] = await Promise.all([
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
    packagesForCustomers(supabase, contactIds),
    rewardsForFloor(supabase, contactIds, completedIds, today),
    soldByFor(supabase, allRows.map((r) => r.id)),
    checkoutPaymentsFor(supabase, allRows.map((r) => r.id)),
    owedByVisit(supabase, allRows.map((r) => r.id)),
  ])

  // Photos of the visits being served now (the recent ones on this page show none), and each
  // of those customers' last visit and latest after photo.
  const openIds = (openRes.data ?? []).map((r) => r.id)
  const openContactIds = [...new Set((openRes.data ?? []).map((r) => r.contact_id))]
  // (the completed ones too: a finished visit edited again still has its deposit to take off a payment asked at checkout)
  const bookingIds = [...new Set([...(openRes.data ?? []), ...(completedRes.data ?? [])].map((r) => r.appointment_id).filter((id): id is string => Boolean(id)))]
  const [photosRes, previousRes, bookingsRes, onlineRes] = await Promise.all([
    openIds.length > 0
      ? supabase.from('visit_photos').select('id, visit_id, kind, path, created_at').in('visit_id', openIds).order('created_at')
      : Promise.resolve({ data: [] as PhotoRow[] }),
    openContactIds.length > 0
      ? supabase.rpc('client_last_visits', { p_contact_ids: openContactIds })
      : Promise.resolve({ data: [] as { contact_id: string; completed_at: string | null; services: string | null; photo_path: string | null }[] }),
    bookingIds.length > 0
      ? supabase.from('appointments').select('id, deposit_amount, deposit_paid').in('id', bookingIds)
      : Promise.resolve({ data: [] as { id: string; deposit_amount: number | null; deposit_paid: boolean }[] }),
    bookingIds.length > 0
      ? supabase.from('appointment_deposits').select('appointment_id, amount').in('appointment_id', bookingIds).eq('status', 'paid').eq('mode', 'live')
      : Promise.resolve({ data: [] as { appointment_id: string | null; amount: number }[] }),
  ])
  // What was paid online (real money), else the booking's deposit ticked as received by hand.
  const paidOnline = new Map<string, number>()
  for (const d of onlineRes.data ?? []) if (d.appointment_id) paidOnline.set(d.appointment_id, (paidOnline.get(d.appointment_id) ?? 0) + d.amount)
  const depositByBooking = new Map<string, { amount: number; online: boolean }>()
  for (const b of bookingsRes.data ?? []) {
    const online = paidOnline.get(b.id)
    if (online) depositByBooking.set(b.id, { amount: online, online: true })
    else if (b.deposit_paid && (b.deposit_amount ?? 0) > 0) depositByBooking.set(b.id, { amount: b.deposit_amount!, online: false })
  }
  const lastByContact = new Map<string, { at: string; services: string; photoPath: string | null }>()
  for (const last of previousRes.data ?? []) {
    if (!last.completed_at) continue
    lastByContact.set(last.contact_id, { at: last.completed_at, services: last.services ?? '', photoPath: last.photo_path })
  }
  const links = await photoLinks(supabase, [
    ...photoFiles((photosRes.data ?? []).map((p) => p.path)),
    ...[...lastByContact.values()].map((l) => (l.photoPath ? thumbnailPath(l.photoPath) : null)).filter((p): p is string => Boolean(p)),
  ])
  const photosByVisit = new Map<string, VisitPhotoView[]>()
  for (const row of photosRes.data ?? []) photosByVisit.set(row.visit_id, [...(photosByVisit.get(row.visit_id) ?? []), photoView(row, links)])

  const offerByContact = new Map<string, WinbackOfferRow>()
  for (const offer of activeOffersRes.data ?? []) {
    if (!offerByContact.has(offer.contact_id)) offerByContact.set(offer.contact_id, offer)
  }
  const redeemedByVisit = new Map<string, WinbackOfferRow>()
  for (const offer of redeemedOffersRes.data ?? []) {
    if (offer.redeemed_visit_id) redeemedByVisit.set(offer.redeemed_visit_id, offer)
  }
  // Never the visit that earned a loyalty reward, nor an older one (the database refuses those too).
  const usableOffer = (row: (typeof allRows)[number]) => {
    const offer = offerByContact.get(row.contact_id)
    if (!offer || redeemedByVisit.has(row.id)) return null
    if (row.status !== 'completed') return offer
    return row.completed_at && Date.parse(row.completed_at) > Date.parse(offer.created_at) ? offer : null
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
      stylistId: row.stylist_id,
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
      pastSale: saleIsOver(row.first_completed_at ?? row.completed_at, timeZone, Date.now()),
      items: row.items ?? [],
      activeOffer: usableOffer(row),
      redeemedOffer: redeemedByVisit.get(row.id) ?? null,
      // A completed visit takes only what was earned before it ended (never the reward its own visits earned).
      rewards: (floorRewards.waiting.get(row.contact_id) ?? []).filter(
        (reward) => row.status !== 'completed' || (row.completed_at !== null && Date.parse(reward.earnedAt) < Date.parse(row.completed_at)),
      ),
      usedReward: floorRewards.usedOn.get(row.id) ?? null,
      soldBy: soldByVisit.get(row.id) ?? null,
      checkoutPayment: paymentsByVisit.get(row.id) ?? null,
      owed: owedVisits?.get(row.id) ?? null,
      owedKnown: owedVisits !== null,
      isFromEarlierDay: (row.status === 'checked_in' || row.status === 'in_progress') && checkinDay < today,
      photos: photosByVisit.get(row.id) ?? [],
      photosShareable: row.photos_shareable,
      photosShareableAt: row.photos_shareable_at,
      depositPaid: row.status !== 'completed' && row.appointment_id ? (depositByBooking.get(row.appointment_id) ?? null) : null,
      depositAheadAmount: row.appointment_id ? (depositByBooking.get(row.appointment_id)?.amount ?? 0) : 0,
      packages: (packagesByContact.get(row.contact_id) ?? []).filter((p) => {
        // Already on this visit: shown as it is, whatever its state.
        if ((row.items ?? []).some((i) => i.customer_package_id === p.id)) return true
        if (p.state !== 'active') return false
        // A completed visit can only use a package sold by its day.
        return !row.completed_at || localTime(p.soldAt, timeZone).date <= localTime(row.completed_at, timeZone).date
      }),
      packageAmount: row.package_amount ?? 0,
      unitLabels,
      passport:
        row.status === 'completed'
          ? null
          : {
              careNotes: (contact as { care_notes?: string | null } | null)?.care_notes ?? null,
              preferredMemberId: (contact as { preferred_member_id?: string | null } | null)?.preferred_member_id ?? null,
              last: (() => {
                const last = lastByContact.get(row.contact_id)
                return last ? { at: last.at, services: last.services, photoUrl: last.photoPath ? (links.get(thumbnailPath(last.photoPath)) ?? null) : null } : null
              })(),
            },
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
  words: Pick<Translator, 't'> = ENGLISH,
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
  // The photos of the visits shown (12 at most each).
  const shownIds = (visitsRes.data ?? []).map((row) => row.id)
  const photosRes =
    shownIds.length > 0
      ? await supabase.from('visit_photos').select('id, visit_id, kind, path, created_at').in('visit_id', shownIds).order('created_at')
      : { data: [] as PhotoRow[] }
  const [links, unitLabels, usedRewards, soldByVisit, paymentsByVisit, owedVisits] = await Promise.all([
    photoLinks(supabase, photoFiles((photosRes.data ?? []).map((p) => p.path))),
    unitLabelsFor(supabase, (visitsRes.data ?? []).flatMap((r) => r.items ?? []), words),
    rewardsForFloor(supabase, [], shownIds, today),
    soldByFor(supabase, shownIds),
    checkoutPaymentsFor(supabase, shownIds),
    owedByVisit(supabase, shownIds),
  ])
  const photosByVisit = new Map<string, VisitPhotoView[]>()
  for (const row of photosRes.data ?? []) photosByVisit.set(row.visit_id, [...(photosByVisit.get(row.visit_id) ?? []), photoView(row, links)])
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
    stylistId: row.stylist_id,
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
    rewards: [],
    usedReward: usedRewards.usedOn.get(row.id) ?? null,
    soldBy: soldByVisit.get(row.id) ?? null,
    checkoutPayment: paymentsByVisit.get(row.id) ?? null,
    owed: owedVisits?.get(row.id) ?? null,
    owedKnown: owedVisits !== null,
    isFromEarlierDay: false,
    photos: photosByVisit.get(row.id) ?? [],
    photosShareable: row.photos_shareable,
    photosShareableAt: row.photos_shareable_at,
    passport: null,
    depositPaid: null,
    depositAheadAmount: 0,
    packages: [],
    packageAmount: row.package_amount ?? 0,
    unitLabels,
  }))

  return { visits, offers }
}

