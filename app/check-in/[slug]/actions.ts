'use server'

import { z } from 'zod'

import { readCheckinQuestions, type CatalogCategory, type CatalogItemType, type CheckinQuestion, type PriceDisplay } from '@/lib/catalog/format'
import { EMAIL_PATTERN } from '@/lib/contacts/csv'
import { customerLanguage, type CustomerLanguage } from '@/lib/customer-language.mjs'
import { fail, invalid, ok, type ActionResult } from '@/lib/forms'
import { normalizePhone } from '@/lib/phone'
import { supabaseAdmin } from '@/lib/server/supabase-admin'
import type { Json } from '@/lib/supabase/database.types'
import { captureInviteFromCookie, contactIdByPhone } from '@/lib/server/invites'

export interface PublicCheckinCatalog {
  businessId: string
  businessName: string
  defaultPhoneRegion: string
  language: CustomerLanguage
  privacyPolicyUrl: string | null
  headline: string | null
  questions: CheckinQuestion[]
  categories: Pick<CatalogCategory, 'id' | 'name' | 'kind' | 'description' | 'image_url'>[]
  items: {
    id: string
    category_id: string
    item_type: CatalogItemType
    name: string
    description: string | null
    image_urls: string[]
    price_amount: number | null
    price_display: PriceDisplay
    duration_mins: number | null
    in_stock: boolean
  }[]
}

export async function loadPublicCheckinCatalog(slug: string): Promise<PublicCheckinCatalog | null> {
  const clean = slug.trim().toLowerCase()
  if (!/^[a-z0-9]([a-z0-9-]{1,62}[a-z0-9])?$/.test(clean)) return null
  const { data, error } = await supabaseAdmin().rpc('public_checkin_catalog', { p_slug: clean })
  if (error || !data || typeof data !== 'object' || Array.isArray(data)) return null
  const o = data as Record<string, unknown>
  return {
    businessId: String(o.business_id ?? ''),
    businessName: String(o.business_name ?? 'Business'),
    defaultPhoneRegion: String(o.default_phone_region ?? 'US'),
    language: customerLanguage(typeof o.customer_language === 'string' ? o.customer_language : 'en'),
    privacyPolicyUrl: typeof o.privacy_policy_url === 'string' ? o.privacy_policy_url : null,
    headline: typeof o.headline === 'string' ? o.headline : null,
    questions: readCheckinQuestions(o.questions),
    // (a heading with nothing under it, such as an example the owner has not switched on, is no heading to show)
    categories: Array.isArray(o.categories)
      ? (o.categories as PublicCheckinCatalog['categories']).filter((c) => (Array.isArray(o.items) ? (o.items as PublicCheckinCatalog['items']) : []).some((i) => i.category_id === c.id))
      : [],
    items: Array.isArray(o.items) ? (o.items as PublicCheckinCatalog['items']) : [],
  }
}

const checkinSubmissionSchema = z.object({
  slug: z.string().trim().min(2).max(64),
  fullName: z.string().trim().min(1, 'Enter your name').max(160, 'At most 160 characters'),
  phone: z.string().trim().min(1, 'Enter your phone / WhatsApp number').max(40),
  phoneRegion: z.string().trim().max(4),
  email: z.string().trim().max(254),
  birthDate: z.string().trim().max(10),
  marketingOptIn: z.boolean(),
  items: z.array(z.object({ item_id: z.uuid(), quantity: z.number().int().min(1).max(50) })).max(30),
  requestNotes: z.string().trim().max(1500),
  intakeAnswers: z.record(z.string().max(40), z.string().max(500)),
  /** Acquisition attribution (?utm_source / ?source). */
  source: z.string().trim().max(40).optional(),
  /** Anti-bot honeypot: real visitors never fill this. */
  website: z.string().max(200).optional(),
})

export type PublicCheckinInput = z.input<typeof checkinSubmissionSchema>

export async function submitPublicCheckinAction(
  input: PublicCheckinInput,
): Promise<ActionResult<{ matchedAppointment: boolean }>> {
  const parsed = checkinSubmissionSchema.safeParse(input)
  if (!parsed.success) return invalid(parsed.error)
  if (parsed.data.website) return ok('Checked in.', { matchedAppointment: false })

  const catalog = await loadPublicCheckinCatalog(parsed.data.slug)
  if (!catalog) return fail('Check-in is not available right now.')

  const phone = normalizePhone(parsed.data.phone, parsed.data.phoneRegion || catalog.defaultPhoneRegion)
  if (!phone.ok) return fail(phone.error, { phone: phone.error })

  if (parsed.data.email && !EMAIL_PATTERN.test(parsed.data.email)) {
    return fail('Enter a valid email address.', { email: 'Invalid email' })
  }
  if (parsed.data.birthDate && !/^\d{4}-\d{2}-\d{2}$/.test(parsed.data.birthDate)) {
    return fail('Use a valid date.', { birthDate: 'Invalid date' })
  }

  if (catalog.items.length > 0 && parsed.data.items.length === 0 && !parsed.data.requestNotes) {
    const msg =
      catalog.language === 'fr'
        ? 'Choisissez au moins un service ou produit, ou précisez votre demande.'
        : 'Select at least one service or product, or add a note below.'
    return fail(msg, { items: msg })
  }

  for (const q of catalog.questions) {
    if (q.required && !parsed.data.intakeAnswers[q.id]?.trim()) {
      const msg = catalog.language === 'fr' ? 'Ce champ est requis' : 'Required'
      return fail(msg, { [`q.${q.id}`]: msg })
    }
  }

  const cleanAnswers: Record<string, string> = {}
  for (const q of catalog.questions) {
    const val = parsed.data.intakeAnswers[q.id]?.trim()
    if (val) cleanAnswers[q.id] = val
  }

  const { data, error } = await supabaseAdmin().rpc('submit_public_checkin', {
    p_slug: parsed.data.slug.toLowerCase(),
    p_full_name: parsed.data.fullName,
    p_phone_e164: phone.e164,
    p_email: parsed.data.email || null,
    p_birth_date: parsed.data.birthDate || null,
    p_marketing_opt_in: parsed.data.marketingOptIn,
    p_items: parsed.data.items as unknown as Json,
    p_request_notes: parsed.data.requestNotes || null,
    p_intake_answers: cleanAnswers as unknown as Json,
    p_source: parsed.data.source || null,
  })

  if (error) {
    console.error('[checkin] submission failed', { slug: parsed.data.slug, error })
    return fail(catalog.language === 'fr' ? 'Impossible d’enregistrer votre arrivée. Réessayez.' : 'Could not complete check-in. Please try again.')
  }

  // Who brought them, when they came through a friend's link (a new person only; never blocks the check-in).
  const contactId = await contactIdByPhone(catalog.businessId, phone.e164).catch(() => null)
  if (contactId) await captureInviteFromCookie(catalog.businessId, contactId, 'check_in')

  const out = typeof data === 'object' && data !== null ? (data as Record<string, unknown>) : {}
  return ok(undefined, { matchedAppointment: Boolean(out.matched_appointment) })
}

