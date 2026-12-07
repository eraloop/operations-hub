import 'server-only'

import { customerLanguage } from '@/lib/customer-language.mjs'
import type { InboundMessageEvent } from '@/lib/meta/webhook'
import { messages, type WhatsAppRecipient } from '@/lib/meta/whatsapp'
import { thankYouDedupeKey, thankYouText } from '@/lib/reviews/messages'
import { decodeReviewPayload, type ReviewPayload } from '@/supabase/functions/_shared/review-payloads'

import { businessDb } from './business-db'
import { supabaseAdmin } from './supabase-admin'
import { sendAndRecord } from './whatsapp-outbox'

export type RatingOutcome = 'created' | 'updated' | 'unchanged' | 'duplicate'

/** The rating a tap carries: a review template's quick reply, or a row of the rating list. */
export function ratingOf(event: InboundMessageEvent): ReviewPayload | null {
  if (event.reply?.kind !== 'template_button' && event.reply?.kind !== 'list' && event.reply?.kind !== 'button') return null
  return decodeReviewPayload(event.reply.id)
}

/**
 * Stores the rating (one review per appointment or request; tapping again
 * changes it). Throws on database errors so the webhook answers 5xx and Meta
 * redelivers; a redelivered tap is recognised and changes nothing.
 */
export async function recordRating(
  event: InboundMessageEvent,
  rating: ReviewPayload,
  target: { contactId: string; messageId: string },
): Promise<{ reviewId: string; outcome: RatingOutcome }> {
  const { data, error } = await supabaseAdmin()
    .rpc('record_whatsapp_review', {
      p_contact_id: target.contactId,
      p_message_id: target.messageId,
      p_rating: rating.rating,
      p_appointment_id: rating.appointmentId ?? undefined,
      p_request_wamid: event.contextWamid ?? undefined,
    })
    .single()
  if (error) throw new Error(`record_whatsapp_review failed: ${error.message}`)
  return { reviewId: data.review_id, outcome: data.outcome as RatingOutcome }
}

/**
 * Thanks the customer once per review and invites a comment. A free-form
 * text is allowed: they have just written to us. Errors are logged (this runs
 * after the webhook has answered).
 */
export async function thankForRating(input: {
  businessId: string
  reviewId: string
  rating: number
  conversationId: string
  recipient: WhatsAppRecipient
}): Promise<void> {
  try {
    const { data: settings } = await businessDb(input.businessId)
      .from('business_settings')
      .select('customer_language, google_review_url')
      .maybeSingle()
    const text = thankYouText(input.rating, customerLanguage(settings?.customer_language), settings?.google_review_url)
    const sent = await sendAndRecord({
      businessId: input.businessId,
      conversationId: input.conversationId,
      recipient: input.recipient,
      message: messages.text(text),
      type: 'text',
      content: text,
      dedupeKey: thankYouDedupeKey(input.reviewId),
    })
    if (!sent.ok && !sent.duplicate) console.warn('[reviews] thank-you not delivered', { reviewId: input.reviewId, error: sent.error })
  } catch (error) {
    console.error('[reviews] thank-you failed', { reviewId: input.reviewId, error })
  }
}

/** A text sent within an hour of rating becomes the review's comment (see capture_review_comment). */
export async function captureComment(messageId: string): Promise<void> {
  const { error } = await supabaseAdmin().rpc('capture_review_comment', { p_message_id: messageId })
  if (error) console.error('[reviews] could not save the comment', { messageId, error: error.message })
}
