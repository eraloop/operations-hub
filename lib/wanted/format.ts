/**
 * The wanted list: what customers asked to be told about when it arrives, the
 * message about a unit that fits (its buttons and texts, in the customer's
 * language), and how the team reads a search. Client-safe.
 */
import { customerAmount } from '@/lib/aftercare/format'
import { longDay } from '@/lib/appointments/calendar'
import type { CustomerLanguage } from '@/lib/customer-language.mjs'
import type { MetaTemplateComponent } from '@/lib/meta/templates'
import { makeTranslator, msg, type Translator } from '@/lib/i18n'
import { formatXaf } from '@/lib/plans'
import { customerUnitDetails, unitPrice, type UnitGrade } from '@/lib/units/format'

export type WantedStatus = 'open' | 'found' | 'stopped' | 'expired' | 'ended'

export const WANTED_STATUS_LABELS: Record<WantedStatus, string> = {
  open: msg('Looking'),
  found: msg('Found: held for them'),
  stopped: msg('Stopped by the customer'),
  expired: msg('Expired'),
  ended: msg('Ended by the team'),
}

/** Days a search lasts (the database sets it: 60 days from the day it is added or asked again). */
export const WANTED_DAYS = 60
/** Words a search may have. */
export const MAX_WANTED_TERMS = 4

export type WantedAnswer = 'held' | 'passed' | 'missed' | 'stopped'

/** A search as the app reads it. */
export interface WantedRequest {
  id: string
  contactId: string
  /** The customer, as the team reads their name (lists of every search). */
  customer?: string
  productId: string | null
  productName: string | null
  /** As matched: folded ("16gb", "i7"). */
  terms: string[]
  maxPrice: number | null
  minGrade: UnitGrade | null
  status: WantedStatus
  source: 'assistant' | 'staff'
  note: string | null
  expiresOn: string
  alerts: number
  lastAlertAt: string | null
  createdAt: string
  /** Units for sale that fit it now (open searches). */
  matches?: number
  /** The latest message about a unit: which, when, and the answer (on its way: not sent yet). */
  lastAlert?: { unit: string; sentAt: string | null; answer: WantedAnswer | null; failed: string | null; onItsWay: boolean } | null
  /** Why no message could go out yet (the template waits for Meta…), tried again later. */
  waiting?: string | null
}

const GRADE_WORDS: Record<UnitGrade, string> = { new: msg('new only'), a: msg('grade A or better'), b: msg('grade B or better'), c: msg('any grade') }

/** "Lenovo ThinkPad T480 · “16gb”, “i7” · up to 200,000 XAF · grade A or better" (for the team). */
export function describeWanted(
  w: Pick<WantedRequest, 'productName' | 'terms' | 'maxPrice' | 'minGrade'>,
  { t, lang }: Pick<Translator, 't' | 'lang'> = makeTranslator('en', null),
): string {
  return [
    w.productName ?? t('Any model'),
    w.terms.length ? w.terms.map((term) => `“${term}”`).join(', ') : null,
    w.maxPrice !== null ? t('up to {amount}', { amount: formatXaf(w.maxPrice, lang) }) : null,
    w.minGrade ? t(GRADE_WORDS[w.minGrade]) : null,
  ]
    .filter(Boolean)
    .join(' · ')
}

/**
 * A unit as the message about it reads: "HP EliteBook 840 G5, Grade A (like
 * new) · battery 92% · i7 · 16 GB, 185,000 XAF" (never its serial number; a
 * price the team quotes is "price on request"; a "from" price stays one).
 */
export function wantedItem(
  unit: { grade: UnitGrade; batteryHealth: number | null; specs: string | null; priceAmount: number | null },
  product: { name: string; price_amount: number | null; price_display: 'fixed' | 'from' | 'hidden' },
  language: CustomerLanguage,
): string {
  const price = unitPrice(unit.priceAmount, product)
  const shown = price
    ? `${price.from ? (language === 'fr' ? 'dès ' : 'from ') : ''}${customerAmount(price.amount, language)}`
    : language === 'fr'
      ? 'prix sur demande'
      : 'price on request'
  return `${product.name.trim()}, ${customerUnitDetails(unit, language)}, ${shown}`
}

// ---------------------------------------------------------------------------
// Buttons: "Hold it", "Not this one", "Stop looking"
// ---------------------------------------------------------------------------

export type WantedTap = 'hold' | 'pass' | 'stop'

const TAP_CODES: Record<WantedTap, string> = { hold: 'h', pass: 'p', stop: 's' }
const PATTERN = /^want:([hps]):([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/

export function encodeWantedReply(tap: WantedTap, alertId: string): string {
  return `want:${TAP_CODES[tap]}:${alertId}`
}

export function decodeWantedReply(payload: string | null | undefined): { tap: WantedTap; alertId: string } | null {
  const match = payload ? PATTERN.exec(payload) : null
  if (!match) return null
  return { tap: match[1] === 'h' ? 'hold' : match[1] === 'p' ? 'pass' : 'stop', alertId: match[2] }
}

/** Payloads of the template's quick replies, by position: hold it, not this one, stop looking. */
export function wantedButtonPayloads(components: MetaTemplateComponent[], alertId: string): Record<string, string> {
  const payloads: Record<string, string> = {}
  const order: WantedTap[] = ['hold', 'pass', 'stop']
  const buttons = components.find((c) => c.type.toUpperCase() === 'BUTTONS')?.buttons ?? []
  let next = 0
  buttons.forEach((button, index) => {
    if (button.type.toUpperCase() !== 'QUICK_REPLY' || next >= order.length) return
    payloads[String(index)] = encodeWantedReply(order[next], alertId)
    next++
  })
  return payloads
}

// ---------------------------------------------------------------------------
// What the customer reads (no French booking word such as « réserver »: a
// one-word reply would start a booking)
// ---------------------------------------------------------------------------

export const WANTED_TEXTS = {
  en: {
    alert: (item: string, business: string | null) =>
      `Good news: something you asked us to look out for has arrived: ${item}. Shall we keep it for you? We hold it 3 days; you pay when you pick it up.${business ? ` — ${business}` : ''}`,
    hold: 'Hold it',
    pass: 'Not this one',
    stop: 'Stop looking',
    held: (until: string) => `Done! We keep it for you until ${longDay(until, 'en')}. You pay when you pick it up.`,
    heldAlready: 'It is already kept for you. You pay when you pick it up.',
    gone: 'Sorry, it is no longer available. We keep looking for you.',
    heldByOther: 'Sorry, another customer is holding it now. We keep looking for you.',
    tooMany: 'Two items are already kept for you: reply here to tell us which one to let go.',
    passed: 'OK, we keep looking for you.',
    stopped: 'Done, we stopped looking. Reply here any time.',
    /** "Not this one" or "Stop looking" on a search that is over (found, ended, expired). */
    ended: 'This search is over. Reply here if you are looking for something.',
    problem: 'Sorry, that did not work. Reply here and we will help you.',
  },
  fr: {
    alert: (item: string, business: string | null) =>
      `Bonne nouvelle : ce que vous nous aviez demandé de guetter est arrivé : ${item}. Voulez-vous que nous vous le gardions ? Nous le gardons 3 jours ; vous payez au retrait.${business ? ` — ${business}` : ''}`,
    hold: 'Le garder',
    pass: 'Pas celui-ci',
    stop: 'Arrêter la recherche',
    held: (until: string) => `C’est fait ! Nous vous le gardons jusqu’au ${longDay(until, 'fr')}. Vous payez au retrait.`,
    heldAlready: 'Il vous est déjà gardé. Vous payez au retrait.',
    gone: 'Désolé, il n’est plus disponible. Nous continuons à chercher pour vous.',
    heldByOther: 'Désolé, un autre client le garde en ce moment. Nous continuons à chercher pour vous.',
    tooMany: 'Deux articles vous sont déjà gardés : répondez ici pour nous dire lequel libérer.',
    passed: 'D’accord, nous continuons à chercher pour vous.',
    stopped: 'C’est noté, nous arrêtons de chercher. Répondez ici quand vous voulez.',
    ended: 'Cette recherche est terminée. Répondez ici si vous cherchez quelque chose.',
    problem: 'Désolé, cela n’a pas fonctionné. Répondez ici et nous vous aiderons.',
  },
} satisfies Record<CustomerLanguage, unknown>
