/**
 * The two pages a customer opens from WhatsApp: the receipt of a visit and a quote. What the database says (public_receipt, public_quote) is read
 * defensively here, and the pages' words are here too, in the customers' language. Plain code; nothing here decides what somebody paid or owes.
 */
import { longDay } from '@/lib/appointments/calendar'
import { customerLanguage, type CustomerLanguage } from '@/lib/customer-language.mjs'
import { greetingName } from '@/lib/today/format'
import { VISIT_PAYMENT_METHODS, type VisitPaymentMethod } from '@/lib/visits/format'

export interface ReceiptLine {
  name: string
  quantity: number
  unitPrice: number | null
  /** A prepaid package paid for it. */
  byPackage: boolean
  serial: string | null
  /** The last day of the unit's warranty (YYYY-MM-DD). */
  warrantyUntil: string | null
}

interface From {
  businessId: string
  businessName: string
  language: CustomerLanguage
}

export type PublicReceipt =
  | (From & { valid: false })
  | (From & {
      valid: true
      timeZone: string
      number: string
      customer: string | null
      completedAt: string
      items: ReceiptLine[]
      subtotal: number | null
      packageAmount: number
      discount: number
      paid: number | null
      method: VisitPaymentMethod | null
      leftToPay: number
    })

export type QuoteState = 'open' | 'expired' | 'cancelled' | 'accepted'

export interface PublicQuote extends From {
  state: QuoteState
  timeZone: string
  number: string
  customer: string | null
  createdAt: string
  validUntil: string
  items: { name: string; quantity: number; unitPrice: number }[]
  total: number
  note: string | null
}

const object = (value: unknown): Record<string, unknown> | null => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null)
const text = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value : null)
const amount = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.floor(value) : null)
const DAY = /^\d{4}-\d{2}-\d{2}$/
const day = (value: unknown): string | null => (typeof value === 'string' && DAY.test(value) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value ? value : null)
const instant = (value: unknown): string | null => (typeof value === 'string' && Number.isFinite(Date.parse(value)) ? value : null)

function from(d: Record<string, unknown>): From | null {
  const businessId = text(d.business_id)
  if (!businessId) return null
  return { businessId, businessName: text(d.business_name) ?? '', language: customerLanguage(text(d.language)) }
}

function zone(value: unknown): string {
  const name = text(value) ?? 'UTC'
  try {
    new Intl.DateTimeFormat('en', { timeZone: name })
    return name
  } catch {
    return 'UTC'
  }
}

/** A day with its year, for a warranty that may run into another year: "16 June 2027", "16 juin 2027". */
export function dayWithYear(date: string, language: CustomerLanguage): string {
  return new Intl.DateTimeFormat(language === 'fr' ? 'fr-FR' : 'en-GB', { timeZone: 'UTC', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(`${date}T12:00:00Z`))
}

/** What public_receipt() says; null when it is not a receipt. */
export function parsePublicReceipt(data: unknown): PublicReceipt | null {
  const d = object(data)
  const who = d ? from(d) : null
  if (!d || !who) return null
  if (d.valid === false) return { ...who, valid: false }
  const completedAt = instant(d.completed_at)
  if (d.valid !== true || !completedAt) return null
  const items = (Array.isArray(d.items) ? d.items : []).flatMap((row): ReceiptLine[] => {
    const r = object(row)
    const name = text(r?.name)
    if (!r || !name) return []
    return [{ name, quantity: Math.max(1, amount(r.quantity) ?? 1), unitPrice: amount(r.unit_price), byPackage: r.package === true, serial: text(r.serial), warrantyUntil: day(r.warranty_until) }]
  })
  return {
    ...who,
    valid: true,
    timeZone: zone(d.time_zone),
    number: text(d.number) ?? '',
    customer: text(d.customer),
    completedAt,
    items,
    subtotal: amount(d.subtotal),
    packageAmount: amount(d.package_amount) ?? 0,
    discount: amount(d.discount) ?? 0,
    paid: amount(d.paid),
    method: VISIT_PAYMENT_METHODS.find((m) => m === d.method) ?? null,
    leftToPay: amount(d.left_to_pay) ?? 0,
  }
}

/** What public_quote() says; null when it is not a quote. */
export function parsePublicQuote(data: unknown): PublicQuote | null {
  const d = object(data)
  const who = d ? from(d) : null
  if (!d || !who) return null
  const state = (['open', 'expired', 'cancelled', 'accepted'] as const).find((s) => s === d.state)
  const createdAt = instant(d.created_at)
  const validUntil = day(d.valid_until)
  const total = amount(d.total)
  if (!state || !createdAt || !validUntil || total === null) return null
  const items = (Array.isArray(d.items) ? d.items : []).flatMap((row): PublicQuote['items'] => {
    const r = object(row)
    const name = text(r?.name)
    const unitPrice = amount(r?.unit_price)
    if (!r || !name || unitPrice === null) return []
    return [{ name, quantity: Math.max(1, amount(r.quantity) ?? 1), unitPrice }]
  })
  return { ...who, state, timeZone: zone(d.time_zone), number: text(d.number) ?? '', customer: text(d.customer), createdAt, validUntil, items, total, note: text(d.note) }
}

export const METHOD_WORDS: Record<CustomerLanguage, Record<VisitPaymentMethod, string>> = {
  en: { cash: 'Cash', mtn_momo: 'MTN Mobile Money', orange_money: 'Orange Money', card: 'Card', bank_transfer: 'Bank transfer', other: 'Other' },
  fr: { cash: 'Espèces', mtn_momo: 'MTN Mobile Money', orange_money: 'Orange Money', card: 'Carte', bank_transfer: 'Virement bancaire', other: 'Autre' },
}

export const RECEIPT_WORDS = {
  en: {
    title: 'Receipt',
    subtotal: 'Subtotal',
    byPackage: 'Paid by package',
    discount: 'Discount',
    paid: 'Paid',
    leftToPay: 'Left to pay',
    paidInFull: 'Nothing left to pay. Thank you!',
    serial: 'Serial number',
    warranty: (date: string) => `Warranty until ${date}`,
    package: 'from your package',
    foot: 'This receipt shows a sale and what was paid for it. It is not a tax invoice.',
    print: 'Print or save',
    gone: (business: string) => `This receipt is no longer valid. Ask ${business || 'the business'} for a new one.`,
  },
  fr: {
    title: 'Reçu',
    subtotal: 'Sous-total',
    byPackage: 'Réglé par forfait',
    discount: 'Remise',
    paid: 'Réglé',
    leftToPay: 'Reste à payer',
    paidInFull: 'Plus rien à payer. Merci !',
    serial: 'Numéro de série',
    warranty: (date: string) => `Garantie jusqu’au ${date}`,
    package: 'compris dans votre forfait',
    foot: 'Ce reçu atteste d’une vente et de ce qui a été payé. Ce n’est pas une facture fiscale.',
    print: 'Imprimer ou enregistrer',
    gone: (business: string) => `Ce reçu n’est plus valable. Demandez-en un nouveau à ${business || 'l’établissement'}.`,
  },
} as const

export const QUOTE_WORDS = {
  en: {
    title: 'Quote',
    total: 'Total',
    open: (date: string, business: string) => `This price is good until ${date}. To go ahead, or to ask anything, reply to ${business || 'the business'} on WhatsApp.`,
    expired: (date: string, business: string) => `This price was good until ${date}. Ask ${business || 'the business'} for a new quote.`,
    cancelled: (business: string) => `This quote is no longer offered. Ask ${business || 'the business'} for a new one.`,
    accepted: 'This quote has been accepted. Thank you!',
    print: 'Print or save',
  },
  fr: {
    title: 'Devis',
    total: 'Total',
    open: (date: string, business: string) => `Ce prix est valable jusqu’au ${date}. Pour confirmer ou poser une question, répondez à ${business || 'l’établissement'} sur WhatsApp.`,
    expired: (date: string, business: string) => `Ce prix était valable jusqu’au ${date}. Demandez un nouveau devis à ${business || 'l’établissement'}.`,
    cancelled: (business: string) => `Ce devis n’est plus proposé. Demandez-en un nouveau à ${business || 'l’établissement'}.`,
    accepted: 'Ce devis a été accepté. Merci !',
    print: 'Imprimer ou enregistrer',
  },
} as const

/** What a quote's state says to the customer. */
export function quoteNotice(quote: Pick<PublicQuote, 'state' | 'validUntil' | 'businessName' | 'language'>): string {
  const words = QUOTE_WORDS[quote.language]
  const date = longDay(quote.validUntil, quote.language)
  if (quote.state === 'open') return words.open(date, quote.businessName)
  if (quote.state === 'expired') return words.expired(date, quote.businessName)
  if (quote.state === 'cancelled') return words.cancelled(quote.businessName)
  return words.accepted
}

/** The message that goes with a quote's link, in the customers' language. */
export function quoteMessage(input: { name: string; businessName: string; total: string; url: string; validUntil: string; language: CustomerLanguage }): string {
  const first = greetingName(input.name)
  const date = longDay(input.validUntil, input.language)
  if (input.language === 'fr') return `Bonjour${first ? ` ${first}` : ''} ! Voici votre devis de ${input.businessName} : ${input.total}, valable jusqu’au ${date}.\n${input.url}`
  return `Hi${first ? ` ${first}` : ''}! Here is your quote from ${input.businessName}: ${input.total}, good until ${date}.\n${input.url}`
}

/** A key as it stands in a page's address. */
export const isKey = (value: string): boolean => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value)
