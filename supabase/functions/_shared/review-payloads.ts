/**
 * Quick-reply payloads of review-request templates, e.g. "review:<appointment id>:5".
 * The worker writes them when it sends a review request; the webhook reads them
 * back when the customer taps a rating.
 */
import type { MetaTemplateComponent } from './meta/templates.ts'

export interface ReviewPayload {
  appointmentId: string | null
  rating: number
}

export function encodeReviewPayload({ appointmentId, rating }: ReviewPayload): string {
  return `review:${appointmentId ?? ''}:${rating}`
}

export function decodeReviewPayload(payload: string | null | undefined): ReviewPayload | null {
  const match = payload?.match(/^review:([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})?:([1-5])$/i)
  return match ? { appointmentId: match[1] || null, rating: Number(match[2]) } : null
}

/** The rating a button label announces: "5", "5★", "⭐⭐⭐" … or null for other buttons. */
export function ratingFromLabel(label: string | undefined): number | null {
  if (!label) return null
  const digit = label.match(/[1-5]/)
  if (digit) return Number(digit[0])
  const stars = label.match(/[★⭐]/gu)?.length ?? 0
  return stars >= 1 && stars <= 5 ? stars : null
}

/** Payload for every rating quick-reply button of a template, keyed by button index. */
export function reviewButtonPayloads(
  components: MetaTemplateComponent[],
  appointmentId: string | null,
): Record<string, string> {
  const payloads: Record<string, string> = {}
  const buttons = components.find((c) => c.type.toUpperCase() === 'BUTTONS')?.buttons ?? []
  buttons.forEach((button, index) => {
    const rating = button.type.toUpperCase() === 'QUICK_REPLY' ? ratingFromLabel(button.text) : null
    if (rating) payloads[String(index)] = encodeReviewPayload({ appointmentId, rating })
  })
  return payloads
}
