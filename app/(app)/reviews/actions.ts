'use server'

import { refresh } from 'next/cache'
import { z } from 'zod'

import { authorize, isActionResult } from '@/lib/auth'
import { fail, invalid, ok, type ActionResult } from '@/lib/forms'
import { msg } from '@/lib/i18n'
import { getT } from '@/lib/i18n/server'
import { sendReviewRequest } from '@/lib/server/review-request'
import { createSupabaseServerClient, staffClient } from '@/lib/supabase/server'

const uuid = z.uuid()

/** Asks the customer for a 1–5 star rating on WhatsApp, optionally about one visit. */
export async function requestReview(contactId: string, appointmentId: string | null): Promise<ActionResult> {
  const user = await authorize()
  if (isActionResult(user)) return user
  const contact = uuid.safeParse(contactId)
  const visit = appointmentId === null ? null : uuid.safeParse(appointmentId)
  if (!contact.success || (visit && !visit.success)) return fail(msg('Contact or visit not found.'))

  const words = await getT()
  const { t } = words
  const result = await sendReviewRequest(user.business.id, contact.data, visit?.data ?? null, words)
  if (!result.sent) return fail(t('Review request not sent: {reason}.', { reason: result.reason }))
  refresh()
  return ok(result.via === 'template' ? msg('Review request sent with your review template.') : msg('Review request sent as a WhatsApp list.'))
}

/** Marks feedback as dealt with (or opens it again). */
export async function setReviewResolved(reviewId: string, resolved: boolean): Promise<ActionResult> {
  const supabase = await staffClient()
  if ('ok' in supabase) return supabase
  const id = uuid.safeParse(reviewId)
  if (!id.success) return fail('Review not found.')
  const { data, error } = await supabase
    .from('reviews')
    .update({ resolved_at: resolved ? new Date().toISOString() : null })
    .eq('id', id.data)
    .select('id')
  if (error) return fail(error.message)
  if (!data?.length) return fail('Review not found.')
  refresh()
  return ok(resolved ? 'Marked as resolved.' : 'Opened again.')
}

const reviewSchema = z.object({
  contactId: z.uuid({ message: 'Choose a contact' }),
  rating: z.number().int().min(1, 'Choose a rating').max(5, 'Choose a rating'),
  comment: z.string().trim().max(2000, 'At most 2,000 characters'),
  appointmentId: z.uuid().nullable(),
})

export type ReviewInput = z.input<typeof reviewSchema>

/** Feedback given in person or by phone (source "manual"). */
export async function addReview(input: ReviewInput): Promise<ActionResult> {
  const supabase = await staffClient()
  if ('ok' in supabase) return supabase
  const parsed = reviewSchema.safeParse(input)
  if (!parsed.success) return invalid(parsed.error)
  const { contactId, rating, comment, appointmentId } = parsed.data

  if (appointmentId) {
    const { data: visit, error } = await supabase.from('appointments').select('contact_id').eq('id', appointmentId).maybeSingle()
    if (error) return fail(error.message)
    if (!visit || visit.contact_id !== contactId) return fail('That visit is not this contact’s.', { appointmentId: 'Choose one of their visits' })
  }
  const { error } = await supabase
    .from('reviews')
    .insert({ contact_id: contactId, rating, comment: comment || null, appointment_id: appointmentId, source: 'manual' })
  if (error) {
    if (error.code === '23505') return fail('That visit already has a review.', { appointmentId: 'Already reviewed' })
    if (error.code === '23503') return fail('That contact no longer exists.', { contactId: 'Choose a contact' })
    return fail(error.message)
  }
  refresh()
  return ok('Review added.')
}

/** Owner or manager: removes a review (e.g. entered for the wrong customer). */
export async function deleteReview(reviewId: string): Promise<ActionResult> {
  const user = await authorize('manager')
  if (isActionResult(user)) return user
  const id = uuid.safeParse(reviewId)
  if (!id.success) return fail('Review not found.')
  const supabase = await createSupabaseServerClient(user.business.id)
  const { data, error } = await supabase.from('reviews').delete().eq('id', id.data).select('id')
  if (error) return fail(error.message)
  if (!data?.length) return fail('Review not found.')
  refresh()
  return ok('Review deleted.')
}
