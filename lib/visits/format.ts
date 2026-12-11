import { formatXaf } from '@/lib/plans'
import type { Database } from '@/lib/supabase/database.types'
import { formatDateTime } from '@/lib/time'

export type VisitStatus = Database['public']['Enums']['visit_status']
export type VisitSource = Database['public']['Enums']['visit_source']
export type VisitPaymentMethod = Database['public']['Enums']['visit_payment_method']
export type WinbackOfferStatus = Database['public']['Enums']['winback_offer_status']
export type VisitItemRow = Database['public']['Tables']['visit_items']['Row']
export type WinbackOfferRow = Database['public']['Tables']['winback_offers']['Row']

export const VISIT_PAYMENT_METHODS: VisitPaymentMethod[] = [
  'cash',
  'mtn_momo',
  'orange_money',
  'card',
  'bank_transfer',
  'other',
]

export const VISIT_PAYMENT_LABELS: Record<VisitPaymentMethod, string> = {
  cash: 'Cash',
  mtn_momo: 'MTN Mobile Money',
  orange_money: 'Orange Money',
  card: 'Card / POS',
  bank_transfer: 'Bank transfer',
  other: 'Other',
}

export const VISIT_STATUS_LABELS: Record<VisitStatus, string> = {
  checked_in: 'Checked in',
  in_progress: 'In progress',
  completed: 'Completed',
  cancelled: 'Cancelled',
}

export const VISIT_STATUS_STYLES: Record<VisitStatus, string> = {
  checked_in: 'border-sky-500/50 bg-sky-500/15 text-sky-950 dark:text-sky-100',
  in_progress: 'border-violet-500/50 bg-violet-500/15 text-violet-950 dark:text-violet-100',
  completed: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-900 dark:text-emerald-100',
  cancelled: 'border-border bg-muted text-muted-foreground line-through',
}

export const VISIT_SOURCE_LABELS: Record<VisitSource, string> = {
  appointment: 'Booked appointment',
  checkin_form: 'Check-in form',
  manual: 'Recorded by staff',
}

export function buildVisitReceiptText(input: {
  businessName: string
  customerName: string
  completedAt: string
  timeZone: string
  /** detail: a line under the item (a unit's serial number and warranty). */
  items: { item_name: string; quantity: number; unit_price: number | null; detail?: string | null }[]
  subtotalAmount: number | null
  /** What prepaid packages paid for on the visit. */
  packageAmount?: number
  /** What is left of each package used (packageReceiptLine). */
  packageLines?: string[]
  discountAmount: number
  offerCode?: string | null
  amountPaid: number | null
  paymentMethod: VisitPaymentMethod | null
  aftercareNotes?: string[]
  /** The products that go well with the visit, not bought (AFTERCARE_TEXTS.receipt). */
  suggestionLine?: string | null
  /** The loyalty card after this visit (when the business has one on). */
  loyalty?: LoyaltyCard | null
  language?: string
}): string {
  const fr = input.language === 'fr'
  const lines: string[] = [
    fr ? `Reçu — ${input.businessName}` : `Receipt — ${input.businessName}`,
    `${input.customerName} · ${formatDateTime(input.completedAt, input.timeZone)}`,
    '',
  ]

  if (input.items.length > 0) {
    for (const item of input.items) {
      const qty = item.quantity > 1 ? ` ×${item.quantity}` : ''
      const lineTotal = item.unit_price !== null ? ` — ${formatXaf(item.unit_price * item.quantity)}` : ''
      lines.push(`• ${item.item_name}${qty}${lineTotal}`)
      if (item.detail) lines.push(`  ${item.detail}`)
    }
    lines.push('')
  }

  const packageAmount = input.packageAmount ?? 0
  if (input.subtotalAmount !== null && (input.discountAmount > 0 || packageAmount > 0)) {
    lines.push(`${fr ? 'Sous-total' : 'Subtotal'}: ${formatXaf(input.subtotalAmount)}`)
    if (packageAmount > 0) lines.push(`${fr ? 'Réglé par forfait' : 'Paid by package'}: -${formatXaf(packageAmount)}`)
    if (input.discountAmount > 0) {
      lines.push(`${fr ? 'Remise' : 'Discount'}${input.offerCode ? ` (${input.offerCode})` : ''}: -${formatXaf(input.discountAmount)}`)
    }
  }

  if (input.amountPaid !== null) {
    const method = input.paymentMethod ? ` (${VISIT_PAYMENT_LABELS[input.paymentMethod]})` : ''
    lines.push(`${fr ? 'Total réglé' : 'Total paid'}: ${formatXaf(input.amountPaid)}${method}`)
  }

  const care = (input.aftercareNotes ?? []).map((n) => n.trim()).filter(Boolean)
  if (care.length > 0) {
    lines.push('')
    lines.push(fr ? 'Conseils d’entretien :' : 'Aftercare tips:')
    for (const note of care) lines.push(note)
  }

  if (input.suggestionLine) {
    lines.push('')
    lines.push(input.suggestionLine)
  }

  const packageLines = (input.packageLines ?? []).filter(Boolean)
  if (packageLines.length > 0) {
    lines.push('')
    lines.push(...packageLines)
  }

  const card = input.loyalty ? loyaltyLine(input.loyalty, fr) : null
  if (card) {
    lines.push('')
    lines.push(card)
  }

  lines.push('')
  lines.push(fr ? 'Merci de votre visite !' : 'Thank you for visiting us!')
  return lines.join('\n')
}

/** A customer's loyalty card (public.contact_loyalty). */
export interface LoyaltyCard {
  enabled: boolean
  every: number
  discount_percent: number
  /** Visits counted toward the next reward; null while one waits. */
  visits: number | null
  reward_code: string | null
  reward_valid_until: string | null
}

const ordinal = (n: number, fr: boolean) =>
  fr ? `${n}${n === 1 ? 're' : 'e'}` : `${n}${[11, 12, 13].includes(n % 100) ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th')}`

const shortDate = (date: string, fr: boolean) =>
  new Date(`${date}T12:00:00Z`).toLocaleDateString(fr ? 'fr-FR' : 'en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' })

/** The card in one line: a reward waiting, or how far the customer is. Null when the card is off and nothing waits. */
export function loyaltyLine(card: LoyaltyCard, fr: boolean): string | null {
  if (card.reward_code && card.reward_valid_until) {
    return fr
      ? `🎁 Votre prochaine visite : -${card.discount_percent} % (code ${card.reward_code}, jusqu’au ${shortDate(card.reward_valid_until, true)}).`
      : `🎁 Your next visit: ${card.discount_percent}% off (code ${card.reward_code}, until ${shortDate(card.reward_valid_until, false)}).`
  }
  if (!card.enabled || card.visits === null) return null
  const needed = card.every - 1
  // A full card without its reward (switched back on, N lowered, or the reward expired): given at the next check-in.
  if (card.visits >= needed) {
    return fr
      ? `Carte de fidélité complète : votre prochaine visite, -${card.discount_percent} %.`
      : `Loyalty card full: your next visit gets ${card.discount_percent}% off.`
  }
  return fr
    ? `Carte de fidélité : ${card.visits}/${needed} visites. Votre ${ordinal(card.every, true)} visite : -${card.discount_percent} %.`
    : `Loyalty card: ${card.visits}/${needed} visits. Your ${ordinal(card.every, false)} visit: ${card.discount_percent}% off.`
}


