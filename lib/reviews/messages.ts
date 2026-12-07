/**
 * What customers see on WhatsApp around a review: the rating list sent inside
 * the 24-hour window (templates are used outside it) and the thank-you that
 * invites a comment. Rating choices carry the same payload as the template
 * quick replies ("review:<appointment id>:<rating>"), so the webhook treats
 * both alike.
 */
import type { CustomerLanguage } from '@/lib/customer-language.mjs'
import { messages, type OutboundMessage } from '@/lib/meta/whatsapp'
import { encodeReviewPayload } from '@/supabase/functions/_shared/review-payloads'

import { ATTENTION_MAX_RATING, RATING_LABELS, RATINGS } from './format'

/** The rating names customers see under the stars. */
export const CUSTOMER_RATING_LABELS: Record<CustomerLanguage, Record<number, string>> = {
  en: RATING_LABELS,
  fr: { 5: 'Excellent', 4: 'Bien', 3: 'Correct', 2: 'Décevant', 1: 'Très décevant' },
}

/** "How was your Manicure appointment on Friday 4 December? …" */
export function ratingRequestText(input: {
  businessName: string | null
  serviceName?: string | null
  date?: string | null
  language?: CustomerLanguage
}): string {
  if (input.language === 'fr') {
    const ask = 'Appuyez ci-dessous pour donner une note de 1 à 5 étoiles.'
    if (input.date) {
      const what = input.serviceName ? `votre rendez-vous « ${input.serviceName} »` : 'votre rendez-vous'
      return `Comment s’est passé ${what} du ${input.date} ? ${ask}`
    }
    const name = input.businessName?.trim()
    return `Comment s’est passée votre expérience ${name ? `chez ${name}` : 'avec nous'} ? ${ask}`
  }
  const ask = 'Tap below to rate it from 1 to 5 stars.'
  if (input.date) {
    const what = input.serviceName ? `${input.serviceName} appointment` : 'appointment'
    return `How was your ${what} on ${input.date}? ${ask}`
  }
  return `How was your experience with ${input.businessName?.trim() || 'us'}? ${ask}`
}

/** A WhatsApp list with one row per rating, 5 stars first. */
export function ratingList(input: { appointmentId: string | null; body: string; language?: CustomerLanguage }): OutboundMessage {
  const language = input.language ?? 'en'
  return messages.list({
    body: input.body,
    buttonText: language === 'fr' ? 'Donner une note' : 'Rate us',
    sections: [
      {
        rows: RATINGS.map((rating) => ({
          id: encodeReviewPayload({ appointmentId: input.appointmentId, rating }),
          title: '★'.repeat(rating),
          description: CUSTOMER_RATING_LABELS[language][rating],
        })),
      },
    ],
  })
}

/** Sent once per review, right after the first rating; 4–5★ reviews also get an optional Google review invite. */
export function thankYouText(rating: number, language: CustomerLanguage = 'en', googleReviewUrl?: string | null): string {
  const reviewUrl = googleReviewUrl?.trim() || null
  if (language === 'fr') {
    if (rating > ATTENTION_MAX_RATING) {
      const base = `Merci pour votre note de ${rating}★ ! Si vous voulez nous en dire plus, répondez simplement à ce message.`
      return reviewUrl
        ? `${base}\n\nSi vous avez 30 secondes, partager votre avis sur Google nous aide beaucoup : ${reviewUrl}`
        : base
    }
    return 'Merci pour votre retour. Nous sommes désolés que votre expérience n’ait pas été meilleure. Qu’aurions-nous pu faire autrement ? Répondez simplement à ce message.'
  }
  if (rating > ATTENTION_MAX_RATING) {
    const base = `Thank you for the ${rating}★ rating! If you'd like to tell us more, just reply to this message.`
    return reviewUrl
      ? `${base}\n\nIf you have 30 seconds, sharing your review on Google helps other clients find us: ${reviewUrl}`
      : base
  }
  return "Thank you for your feedback. We're sorry your experience wasn't better. What could we have done differently? Just reply to this message."
}

/** One thank-you per review, however often the customer taps. */
export const thankYouDedupeKey = (reviewId: string) => `review-thanks:${reviewId}`

/** Marks a request staff sent by hand; the automatic routine skips visits asked about this way. */
export const manualRequestDedupeKey = (requestId: string) => `review:manual:${requestId}`
