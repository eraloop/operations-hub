/**
 * Stock by unit: items in stock one by one (a laptop: serial number, grade,
 * battery health, specs, its own price and photos), and how the team and
 * customers read them. Client-safe.
 */
import { longDay } from '@/lib/appointments/calendar'
import type { CustomerLanguage } from '@/lib/customer-language.mjs'
import { formatXaf } from '@/lib/plans'
import { makeTranslator, msg, type Translator } from '@/lib/i18n'

/** The words of the screen (English when none is given). */
type Words = Pick<Translator, 't' | 'lang'>
const ENGLISH: Words = makeTranslator('en', null)

export type UnitGrade = 'new' | 'a' | 'b' | 'c'
export type UnitStatus = 'available' | 'withdrawn' | 'sold'

export const UNIT_GRADES: UnitGrade[] = ['new', 'a', 'b', 'c']

export const GRADE_LABELS: Record<UnitGrade, string> = {
  new: msg('New'),
  a: msg('Grade A (like new)'),
  b: msg('Grade B (light signs of use)'),
  c: msg('Grade C (visible wear)'),
}

/** What a grade is called on a screen of the team ("Neuf" in French, where the inbox's "New" button is "Nouvelle"). */
export const gradeLabel = (grade: UnitGrade, t: Words['t']): string => (grade === 'new' ? t('New|condition of an item') : t(GRADE_LABELS[grade]))

/** Short, for lists and chips. */
export const GRADE_SHORT: Record<UnitGrade, string> = { new: msg('New'), a: 'A', b: 'B', c: 'C' }

export const UNIT_STATUS_LABELS: Record<UnitStatus, string> = { available: msg('For sale'), withdrawn: msg('Kept back'), sold: msg('Sold') }

/** A unit as the app reads it. */
export interface ProductUnit {
  id: string
  productId: string
  productName: string
  serial: string | null
  grade: UnitGrade
  batteryHealth: number | null
  specs: string | null
  notes: string | null
  /** Its own price; null: the product's. */
  priceAmount: number | null
  /** What it sells for: its own price, else the product's. */
  price: number | null
  imageUrls: string[]
  withdrawn: boolean
  status: UnitStatus
  receivedOn: string
  soldAt: string | null
  soldPrice: number | null
  soldContactId: string | null
  soldVisitId: string | null
  warrantyUntil: string | null
  /** Held for a customer now (a hold of that unit, not past its day). */
  hold?: { reservationId: string; contactId: string; customer: string; until: string } | null
}

/** "Grade A · battery 92% · i7 · 16 GB · 512 GB · S/N 5CG1234XYZ" (for the team). */
export function unitSummary(u: Pick<ProductUnit, 'grade' | 'batteryHealth' | 'specs' | 'serial'>, { t }: Pick<Words, 't'> = ENGLISH): string {
  return [
    u.grade === 'new' ? t('New|condition of an item') : t('Grade {grade}', { grade: GRADE_SHORT[u.grade] }),
    u.batteryHealth !== null ? t('battery {n}%', { n: u.batteryHealth }) : null,
    u.specs,
    u.serial ? t('S/N {serial}', { serial: u.serial }) : null,
  ]
    .filter(Boolean)
    .join(' · ')
}

/** "HP EliteBook 840 G5 · Grade A · battery 92% · … · 185,000 XAF" (an option to sell). */
export function unitOption(u: Pick<ProductUnit, 'productName' | 'grade' | 'batteryHealth' | 'specs' | 'serial' | 'price'>, words: Words = ENGLISH): string {
  return `${u.productName} · ${unitSummary(u, words)}${u.price !== null ? ` · ${formatXaf(u.price, words.lang)}` : ''}`
}

/** Whether a warranty still runs on that day (its last day included). */
export function underWarranty(warrantyUntil: string | null, today: string): boolean {
  return warrantyUntil !== null && warrantyUntil >= today
}

/** The receipt's line under a unit sold: "S/N 5CG1234XYZ · warranty until Wednesday 10 March". */
export function unitReceiptLine(u: { serial: string | null; warrantyUntil: string | null }, language: CustomerLanguage): string | null {
  const parts = [
    u.serial ? (language === 'fr' ? `N° de série ${u.serial}` : `S/N ${u.serial}`) : null,
    u.warrantyUntil ? (language === 'fr' ? `garantie jusqu’au ${longDay(u.warrantyUntil, 'fr')} ${u.warrantyUntil.slice(0, 4)}` : `warranty until ${longDay(u.warrantyUntil, 'en')} ${u.warrantyUntil.slice(0, 4)}`) : null,
  ].filter(Boolean)
  return parts.length ? parts.join(' · ') : null
}

/** Grades as customers read them, in their language. */
export const CUSTOMER_GRADES: Record<CustomerLanguage, Record<UnitGrade, string>> = {
  en: { new: 'New', a: 'Grade A (like new)', b: 'Grade B (light signs of use)', c: 'Grade C (visible wear)' },
  fr: { new: 'Neuf', a: 'Grade A (comme neuf)', b: 'Grade B (légères traces d’usage)', c: 'Grade C (traces visibles)' },
}

/** A unit as a customer reads it: "Grade A (like new) · battery 92% · i7 · 16 GB" (never its serial number). */
export function customerUnitDetails(u: { grade: UnitGrade; batteryHealth: number | null; specs: string | null }, language: CustomerLanguage): string {
  return [
    CUSTOMER_GRADES[language][u.grade],
    u.batteryHealth !== null ? (language === 'fr' ? `batterie ${u.batteryHealth} %` : `battery ${u.batteryHealth}%`) : null,
    u.specs?.replace(/\s+/g, ' ').trim() || null,
  ]
    .filter(Boolean)
    .join(' · ')
}

/**
 * What a unit's price is for customers: its own; else its product's as the
 * catalogue shows it ("from" stays a "from" price; one the team quotes is none).
 */
export function unitPrice(own: number | null, product: { price_amount: number | null; price_display: 'fixed' | 'from' | 'hidden' } | null): { amount: number; from: boolean } | null {
  if (own !== null) return { amount: own, from: false }
  if (!product || product.price_amount === null || product.price_display === 'hidden') return null
  return { amount: product.price_amount, from: product.price_display === 'from' }
}

/** Why the database refused a checkout's units (hints), in the team's words. */
export const UNIT_REFUSALS: Record<string, string> = {
  unit_sold: msg('A unit on this visit was just sold at another visit: choose another one.'),
  unit_withdrawn: msg('A unit on this visit is kept back (not for sale): choose another one, or put it back on sale.'),
  unit_mismatch: msg('A unit does not belong to its line’s product: remove the line and add the unit again.'),
  unit_twice: msg('The same unit is on two lines: remove one.'),
  unit_required: msg('Choose which unit is sold on each line of a product tracked by unit (its line asks which).'),
}
