'use server'

import { z } from 'zod'

import { deadlineText } from '@/lib/appointments/deposits'
import type { PriceDisplay } from '@/lib/catalog/format'
import { EMAIL_PATTERN } from '@/lib/contacts/csv'
import { customerLanguage, type CustomerLanguage } from '@/lib/customer-language.mjs'
import { fail, invalid, ok, type ActionResult } from '@/lib/forms'
import { normalizePhone } from '@/lib/phone'
import { notifyAppointment } from '@/lib/server/appointment-notify'
import { requestDeposit, siteOrigin } from '@/lib/server/deposits'
import { captureInviteFromCookie, contactIdOfAppointment } from '@/lib/server/invites'
import { requestOrigin } from '@/lib/server/origin'
import { supabaseAdmin } from '@/lib/server/supabase-admin'

const SLUG_PATTERN = /^[a-z0-9]([a-z0-9-]{1,62}[a-z0-9])?$/

export interface PublicBookingService {
  id: string
  category_id: string
  name: string
  description: string | null
  image_urls: string[]
  price_amount: number | null
  price_display: PriceDisplay
  duration_mins: number | null
  deposit_amount: number | null
}

export interface PublicBookingCatalog {
  businessId: string
  businessName: string
  timeZone: string
  defaultPhoneRegion: string
  language: CustomerLanguage
  privacyPolicyUrl: string | null
  horizonDays: number
  autoConfirm: boolean
  depositInstructions: string | null
  whatsappNumber: string | null
  categories: { id: string; name: string; description: string | null }[]
  services: PublicBookingService[]
  stylists: { id: string; name: string }[]
}

export interface PublicSlot {
  slot_start: string
  slot_end: string
  local_date: string
  local_time: string
  duration_mins: number
}

const cleanSlug = (slug: string) => {
  const clean = slug.trim().toLowerCase()
  return SLUG_PATTERN.test(clean) ? clean : null
}

export async function loadPublicBookingCatalog(slug: string): Promise<PublicBookingCatalog | null> {
  const clean = cleanSlug(slug)
  if (!clean) return null
  const [{ data, error }, stylistsRes] = await Promise.all([
    supabaseAdmin().rpc('public_booking_catalog', { p_slug: clean }),
    supabaseAdmin().rpc('public_booking_stylists', { p_slug: clean }),
  ])
  if (error || !data || typeof data !== 'object' || Array.isArray(data)) return null
  const o = data as Record<string, unknown>
  const stylists = Array.isArray(stylistsRes.data)
    ? (stylistsRes.data as { id?: unknown; name?: unknown }[]).flatMap((s) =>
        typeof s?.id === 'string' && typeof s?.name === 'string' ? [{ id: s.id, name: s.name }] : [],
      )
    : []
  return {
    businessId: String(o.business_id ?? ''),
    businessName: String(o.business_name ?? 'Business'),
    timeZone: String(o.timezone ?? 'UTC'),
    defaultPhoneRegion: String(o.default_phone_region ?? 'CM'),
    language: customerLanguage(typeof o.customer_language === 'string' ? o.customer_language : 'en'),
    privacyPolicyUrl: typeof o.privacy_policy_url === 'string' ? o.privacy_policy_url : null,
    horizonDays: typeof o.booking_horizon_days === 'number' ? o.booking_horizon_days : 30,
    autoConfirm: Boolean(o.booking_auto_confirm),
    depositInstructions: typeof o.deposit_instructions === 'string' && o.deposit_instructions.trim() ? o.deposit_instructions : null,
    whatsappNumber: typeof o.whatsapp_number === 'string' && o.whatsapp_number.trim() ? o.whatsapp_number : null,
    categories: Array.isArray(o.categories) ? (o.categories as PublicBookingCatalog['categories']) : [],
    services: Array.isArray(o.services)
      ? (o.services as PublicBookingService[]).map((s) => ({ ...s, image_urls: Array.isArray(s.image_urls) ? s.image_urls : [] }))
      : [],
    stylists,
  }
}

const slotsSchema = z.object({
  slug: z.string().trim().min(2).max(64),
  from: z.iso.date(),
  days: z.number().int().min(1).max(31),
  durationMins: z.number().int().min(5).max(480).nullable(),
  stylistId: z.uuid().nullable().optional(),
})

export async function loadPublicBookingSlotsAction(input: z.input<typeof slotsSchema>): Promise<PublicSlot[]> {
  const parsed = slotsSchema.safeParse(input)
  if (!parsed.success) return []
  const slug = cleanSlug(parsed.data.slug)
  if (!slug) return []
  const { data, error } = await supabaseAdmin().rpc('public_booking_slots', {
    p_slug: slug,
    p_from: parsed.data.from,
    p_days: parsed.data.days,
    p_duration_mins: parsed.data.durationMins ?? undefined,
    p_stylist_id: parsed.data.stylistId ?? undefined,
  })
  if (error) {
    console.error('[book] could not load slots', { slug, error })
    return []
  }
  return Array.isArray(data) ? (data as unknown as PublicSlot[]) : []
}

const bookingSchema = z.object({
  slug: z.string().trim().min(2).max(64),
  serviceId: z.uuid().nullable(),
  stylistId: z.uuid().nullable().optional(),
  slotStart: z.iso.datetime({ offset: true }),
  fullName: z.string().trim().min(1, 'Enter your name').max(160, 'At most 160 characters'),
  phone: z.string().trim().min(1, 'Enter your phone / WhatsApp number').max(40),
  phoneRegion: z.string().trim().max(4),
  email: z.string().trim().max(254),
  notes: z.string().trim().max(1000, 'At most 1,000 characters'),
  marketingOptIn: z.boolean(),
  source: z.string().trim().max(40).optional(),
  /** Anti-bot honeypot: real visitors never fill this. */
  website: z.string().max(200).optional(),
})

export type PublicBookingInput = z.input<typeof bookingSchema>

export interface PublicBookingResult {
  appointmentId: string
  status: 'pending' | 'confirmed'
  startTime: string
  endTime: string
  serviceName: string | null
  stylist: string | null
  quotedPrice: number | null
  depositAmount: number | null
  depositReason: 'no_show' | null
  depositInstructions: string | null
  /** A payment page of the business's own Fapshi account, and by when to pay (online deposits on). */
  depositLink: string | null
  depositDueAt: string | null
  /** The deadline in words, in the business's language and time zone. */
  depositPayBy: string | null
  /** Unpaid by then, the booking is released. */
  depositReleases: boolean
  /** This app's own page for the deposit (pay later from it; it shows whether it arrived). */
  depositPage: string | null
}

export async function submitPublicBookingAction(input: PublicBookingInput): Promise<ActionResult<PublicBookingResult>> {
  const parsed = bookingSchema.safeParse(input)
  if (!parsed.success) return invalid(parsed.error)
  if (parsed.data.website) return fail('Could not complete booking.')

  const catalog = await loadPublicBookingCatalog(parsed.data.slug)
  if (!catalog) return fail('Online booking is not available right now.')
  const fr = catalog.language === 'fr'

  const phone = normalizePhone(parsed.data.phone, parsed.data.phoneRegion || catalog.defaultPhoneRegion)
  if (!phone.ok) return fail(phone.error, { phone: phone.error })
  if (parsed.data.email && !EMAIL_PATTERN.test(parsed.data.email)) {
    return fail(fr ? 'Adresse e-mail invalide.' : 'Enter a valid email address.', { email: fr ? 'E-mail invalide' : 'Invalid email' })
  }
  if (catalog.services.length > 0 && !parsed.data.serviceId) {
    return fail(fr ? 'Choisissez une prestation.' : 'Choose a service.', { serviceId: fr ? 'Choisissez une prestation' : 'Choose a service' })
  }

  const { data, error } = await supabaseAdmin().rpc('submit_public_booking', {
    p_slug: parsed.data.slug.toLowerCase(),
    p_full_name: parsed.data.fullName,
    p_phone_e164: phone.e164,
    p_slot_start: parsed.data.slotStart,
    p_service_id: parsed.data.serviceId ?? undefined,
    p_email: parsed.data.email || undefined,
    p_notes: parsed.data.notes || undefined,
    p_marketing_opt_in: parsed.data.marketingOptIn,
    p_source: parsed.data.source || undefined,
    p_stylist_id: parsed.data.stylistId ?? undefined,
  })

  if (error) {
    if (error.code === '23505') {
      return fail(
        fr
          ? 'Vous avez déjà un rendez-vous à venir chez nous. Contactez-nous pour le modifier.'
          : 'You already have an upcoming appointment with us. Contact us to change it.',
      )
    }
    if (error.code === '23P01') {
      return fail(fr ? 'Ce créneau vient d’être réservé. Choisissez un autre horaire.' : 'That time was just taken. Please pick another time.', {
        slotStart: 'taken',
      })
    }
    console.error('[book] submission failed', { slug: parsed.data.slug, error })
    return fail(fr ? 'Impossible de finaliser la réservation. Réessayez.' : 'Could not complete your booking. Please try again.')
  }

  const out = typeof data === 'object' && data !== null && !Array.isArray(data) ? (data as Record<string, unknown>) : {}
  const appointmentId = String(out.appointment_id ?? '')
  const status = out.status === 'confirmed' ? 'confirmed' : 'pending'

  // Who brought them, when they came through a friend's link (a new person only; never blocks the booking).
  if (appointmentId) {
    const contactId = await contactIdOfAppointment(appointmentId).catch(() => null)
    if (contactId) await captureInviteFromCookie(catalog.businessId, contactId, 'booking')
  }

  // WhatsApp confirmation (template outside the 24h window, short text inside). Never throws.
  if (appointmentId && status === 'confirmed') {
    await notifyAppointment(catalog.businessId, appointmentId, 'booked')
  }
  // The deposit, paid now on Fapshi's page (the business's own account), when the owner turned online deposits on.
  const depositAmount = typeof out.deposit_amount === 'number' ? out.deposit_amount : null
  const deposit =
    appointmentId && depositAmount
      ? await requestDeposit(catalog.businessId, appointmentId, { customerBooking: true }).catch((problem: unknown) => {
          console.error('[book] no deposit link', { appointmentId, error: problem instanceof Error ? problem.message : problem })
          return null
        })
      : null
  const releases = deposit?.ok
    ? ((await supabaseAdmin().from('business_settings').select('deposit_release').eq('business_id', catalog.businessId).maybeSingle()).data?.deposit_release ?? true)
    : true

  return ok(undefined, {
    appointmentId,
    status,
    startTime: String(out.start_time ?? parsed.data.slotStart),
    endTime: String(out.end_time ?? parsed.data.slotStart),
    serviceName: typeof out.service_name === 'string' ? out.service_name : null,
    stylist: typeof out.stylist === 'string' ? out.stylist : null,
    quotedPrice: typeof out.quoted_price === 'number' ? out.quoted_price : null,
    depositAmount,
    depositReason: out.deposit_reason === 'no_show' ? 'no_show' : null,
    depositInstructions: typeof out.deposit_instructions === 'string' ? out.deposit_instructions : null,
    depositLink: deposit?.ok ? deposit.link : null,
    depositDueAt: deposit?.ok ? deposit.deposit.due_at : null,
    depositPayBy: deposit?.ok ? deadlineText(deposit.deposit.due_at, catalog.timeZone, fr) : null,
    depositReleases: releases,
    depositPage: deposit?.ok ? `${(await siteOrigin().catch(() => null)) ?? (await requestOrigin())}/deposit/${deposit.deposit.id}` : null,
  })
}

