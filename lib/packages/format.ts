/**
 * Prepaid packages: what a salon sells ahead ("5 knotless braids"), and the
 * words around them (the team's, and the customer's in English or French).
 * Client-safe.
 */
import type { CustomerLanguage } from '@/lib/customer-language.mjs'
import { formatXaf } from '@/lib/plans'

import { makeTranslator, msg, type Translator } from '@/lib/i18n'

/** The words of the screen (English when none is given). */
type Words = Pick<Translator, 't' | 'tn' | 'lang'>
const ENGLISH: Words = makeTranslator('en', null)

export type PackageState = 'active' | 'used_up' | 'expired' | 'cancelled'

export const PACKAGE_STATE_LABELS: Record<PackageState, string> = {
  active: msg('Active'),
  used_up: msg('Used up'),
  expired: msg('Expired'),
  cancelled: msg('Cancelled'),
}

/** A package of the catalogue (what the salon sells). */
export interface PackageOffer {
  id: string
  name: string
  catalogItemId: string | null
  categoryId: string | null
  /** The service or category it pays for. */
  covers: string
  uses: number
  priceAmount: number
  validDays: number
  isActive: boolean
}

/** A package a customer bought (public.contact_packages). */
export interface CustomerPackage {
  id: string
  name: string
  catalogItemId: string | null
  categoryId: string | null
  covers: string | null
  usesTotal: number
  usesUsed: number
  usesLeft: number
  expiresOn: string
  state: PackageState
  pricePaid: number
  /** How it was paid (cash, mtn_momo, ...): the refund goes back that way unless the owner says otherwise. */
  paymentMethod: string | null
  soldAt: string
  cancelledAt: string | null
  cancelNote: string | null
  /** What the customer got back when it was cancelled. */
  refundedAmount: number | null
}

/** What a package covers, in the language of the screen (the loader writes "Any <category>" in English). */
export function coversText(pkg: { categoryId: string | null; covers: string | null }, { t }: Pick<Words, 't'>): string | null {
  return pkg.categoryId && pkg.covers?.startsWith('Any ') ? t('Any {name}', { name: pkg.covers.slice(4) }) : pkg.covers
}

/** Default refund when cancelling: the unused part of the price. */
export function unusedValue(pkg: Pick<CustomerPackage, 'pricePaid' | 'usesLeft' | 'usesTotal'>): number {
  return pkg.usesTotal > 0 ? Math.round((pkg.pricePaid * pkg.usesLeft) / pkg.usesTotal) : 0
}

/** A package's state, as public.contact_packages tells it (`today`: the business's date). */
export function packageState(p: { cancelledAt: string | null; usesUsed: number; usesTotal: number; expiresOn: string }, today: string): PackageState {
  if (p.cancelledAt) return 'cancelled'
  if (p.usesUsed >= p.usesTotal) return 'used_up'
  if (p.expiresOn < today) return 'expired'
  return 'active'
}

/** Whether a package pays for a visit line: a service, its own one or one of its category. */
export function packageCovers(
  pkg: Pick<CustomerPackage, 'catalogItemId' | 'categoryId'>,
  line: { item_type: string; catalog_item_id: string | null; category_id: string | null },
): boolean {
  if (line.item_type !== 'service') return false
  if (pkg.catalogItemId) return line.catalog_item_id === pkg.catalogItemId
  return Boolean(pkg.categoryId) && line.category_id === pkg.categoryId
}

/** "5 uses · 80,000 XAF · 6 months" */
export function offerSummary(offer: Pick<PackageOffer, 'uses' | 'priceAmount' | 'validDays'>, words: Words = ENGLISH): string {
  const { tn, lang } = words
  return `${tn(offer.uses, '{n} use', '{n} uses')} · ${formatXaf(offer.priceAmount, lang)} · ${validity(offer.validDays, words)}`
}

/** "6 months", "90 days", "1 year" */
export function validity(days: number, { t, tn }: Words = ENGLISH): string {
  if (days % 365 === 0) return tn(days / 365, '{n} year', '{n} years')
  if (days % 30 === 0) return tn(days / 30, '{n} month', '{n} months')
  return t('{n} days', { n: days })
}

/** The validity choices of the editor (in days). */
export const VALIDITY_CHOICES = [30, 60, 90, 180, 365, 730]

/** An amount as the customer reads it: "80,000 XAF", "80 000 FCFA". */
const customerAmount = (amount: number, language: CustomerLanguage) =>
  language === 'fr' ? `${new Intl.NumberFormat('fr-FR').format(amount).replace(/\u202f|\u00a0/g, ' ')} FCFA` : formatXaf(amount)

const longDate = (date: string, language: CustomerLanguage) =>
  new Date(`${date}T12:00:00Z`).toLocaleDateString(language === 'fr' ? 'fr-FR' : 'en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })

/** The receipt's line for a package used on the visit: what is left of it. */
export function packageReceiptLine(pkg: Pick<CustomerPackage, 'name' | 'usesLeft' | 'usesTotal' | 'expiresOn'>, language: CustomerLanguage): string {
  if (language === 'fr') {
    return pkg.usesLeft > 0
      ? `Forfait « ${pkg.name} » : il vous reste ${pkg.usesLeft} sur ${pkg.usesTotal}, jusqu’au ${longDate(pkg.expiresOn, 'fr')}.`
      : `Forfait « ${pkg.name} » : entièrement utilisé. Merci !`
  }
  return pkg.usesLeft > 0
    ? `Package “${pkg.name}”: ${pkg.usesLeft} of ${pkg.usesTotal} left, until ${longDate(pkg.expiresOn, 'en')}.`
    : `Package “${pkg.name}”: all used. Thank you!`
}

/** The message a customer gets for a package they bought. */
export function packageSoldText(
  pkg: { name: string; usesTotal: number; expiresOn: string; pricePaid: number },
  businessName: string | null,
  language: CustomerLanguage,
): string {
  const from = businessName ? ` — ${businessName}` : ''
  if (language === 'fr') {
    return (
      `Merci ! Votre forfait « ${pkg.name} » est prêt : ${pkg.usesTotal} séance${pkg.usesTotal === 1 ? '' : 's'}, ` +
      `valable jusqu’au ${longDate(pkg.expiresOn, 'fr')} (${customerAmount(pkg.pricePaid, 'fr')} payés). Vos séances sont déjà réglées.${from}`
    )
  }
  return (
    `Thank you! Your package “${pkg.name}” is ready: ${pkg.usesTotal} visit${pkg.usesTotal === 1 ? '' : 's'}, ` +
    `valid until ${longDate(pkg.expiresOn, 'en')} (${customerAmount(pkg.pricePaid, 'en')} paid). Those visits are already paid for.${from}`
  )
}

/** Why checkout refused a line paid by a package (the database's hint), for the team. */
export const PACKAGE_REFUSALS: Record<string, string> = {
  package_unusable: msg('A package on this visit cannot be used (another customer’s, or cancelled). Choose again.'),
  package_not_covering: msg('A package can only pay for its own service. Choose again.'),
  package_expired: msg('A package on this visit has expired. Take it off the line, or ask the owner to extend it.'),
  package_used_up: msg('A package on this visit has no uses left for that. Take it off a line.'),
  package_later: msg('A package sold after this visit can’t pay for it. Take it off the line.'),
}
