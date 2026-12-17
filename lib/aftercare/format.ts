/**
 * Aftercare that sells: the products that go well with a service, set aside
 * for a customer, and the words around them (the customer's, in English or
 * French). Client-safe.
 */
import { longDay } from '@/lib/appointments/calendar'
import type { PriceDisplay } from '@/lib/catalog/format'
import type { CustomerLanguage } from '@/lib/customer-language.mjs'
import { formatXaf } from '@/lib/plans'
import { msg } from '@/lib/i18n'

export type ReservationStatus = 'reserved' | 'collected' | 'cancelled'
export type ReservationSource = 'whatsapp' | 'assistant' | 'staff'

export const RESERVATION_SOURCE_LABELS: Record<ReservationSource, string> = { whatsapp: msg('WhatsApp button'), assistant: msg('Assistant'), staff: msg('Team') }

/** A product set aside for a customer. */
export interface Reservation {
  id: string
  contactId: string
  customer: string | null
  productId: string
  productName: string
  quantity: number
  status: ReservationStatus
  source: ReservationSource
  reservedUntil: string
  createdAt: string
  /** A hold of one unit (that laptop), and the unit in words; null for a hold of the product. */
  unitId?: string | null
  unit?: string | null
}

/** A product that goes well with a service, as checkout and the receipt suggest it. */
export interface Suggestion {
  productId: string
  name: string
  priceAmount: number | null
  priceDisplay: PriceDisplay
}

/** An amount as the customer reads it: "3,500 XAF", "3 500 FCFA". */
export function customerAmount(amount: number, language: CustomerLanguage): string {
  return language === 'fr' ? `${new Intl.NumberFormat('fr-FR').format(amount).replace(/ | /g, ' ')} FCFA` : formatXaf(amount)
}

/**
 * "Braid spray (3,500 XAF), Edge control (from 2,000 XAF), Comb": prices as
 * the catalogue shows them (none where it hides them), as the aftercare
 * message's value has them.
 */
export function productList(products: { name: string; priceAmount: number | null; priceDisplay?: PriceDisplay }[], language: CustomerLanguage): string {
  return products
    .map((p) => {
      if (p.priceAmount === null || p.priceDisplay === 'hidden') return p.name
      const from = p.priceDisplay === 'from' ? (language === 'fr' ? 'dès ' : 'from ') : ''
      return `${p.name} (${from}${customerAmount(p.priceAmount, language)})`
    })
    .join(', ')
}

/** Whether a reservation still holds (reserved, its last day not passed). `today`: the business's date. */
export function reservationOpen(r: Pick<Reservation, 'status' | 'reservedUntil'>, today: string): boolean {
  return r.status === 'reserved' && r.reservedUntil >= today
}

export const AFTERCARE_TEXTS = {
  en: {
    reserved: (list: string, until: string) => `Done! We have set aside ${list} for you until ${longDay(until, 'en')}. You pay at pickup.`,
    /** After the confirmation, when not everything could be set aside. */
    partly: 'We could not set aside everything: reply here and we will help you.',
    nothingLeft: 'Sorry, that is not available right now. Reply here and we will help you.',
    /** What they asked for is held for them already (a unit they hold). */
    theirsAlready: 'It is already set aside for you. You pay at pickup.',
    declined: 'No problem! Reply here any time if you need anything.',
    problem: 'Sorry, that did not work. Reply here and we will help you.',
    receipt: (list: string) => `Goes well with your visit: ${list}. Ask us, or reply here to reserve.`,
  },
  fr: {
    reserved: (list: string, until: string) => `C’est fait ! Nous vous mettons de côté ${list} jusqu’au ${longDay(until, 'fr')}. Vous payez au retrait.`,
    partly: 'Nous n’avons pas pu tout mettre de côté : répondez ici et nous vous aiderons.',
    nothingLeft: 'Désolé, ce n’est pas disponible pour le moment. Répondez ici et nous vous aiderons.',
    theirsAlready: 'C’est déjà mis de côté pour vous. Vous payez au retrait.',
    declined: 'Pas de souci ! Répondez ici quand vous voulez si vous avez besoin de quoi que ce soit.',
    problem: 'Désolé, cela n’a pas fonctionné. Répondez ici et nous vous aiderons.',
    // (Not « réserver »: a French booking word, which a reply of one word would start a booking with.)
    receipt: (list: string) => `Pour accompagner votre visite : ${list}. Demandez-nous, ou répondez ici pour une mise de côté.`,
  },
} satisfies Record<CustomerLanguage, unknown>
