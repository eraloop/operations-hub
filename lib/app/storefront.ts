/**
 * Pure helpers and customer-facing copy for the Link-in-Bio storefront on /c/[key].
 * Client-safe, zero database or browser dependencies.
 */
import type { PriceDisplay } from '@/lib/catalog/format'
import type { CustomerLanguage } from '@/lib/customer-language.mjs'

export interface StorefrontItem {
  id: string
  categoryId: string
  categoryName: string
  itemType: 'service' | 'product'
  name: string
  description: string | null
  imageUrl: string | null
  priceAmount: number | null
  priceDisplay: PriceDisplay
  durationMins: number | null
  bookable: boolean
  inStock: boolean
}

export interface StorefrontPhoto {
  id: string
  kind: 'before' | 'after'
  url: string
}

export interface StorefrontReview {
  id: string
  rating: number
  comment: string
  author: string
}

export interface StorefrontData {
  items: StorefrontItem[]
  photos: StorefrontPhoto[]
  reviews: StorefrontReview[]
}

/** First name only for public review display; falls back to "Client" when blank. */
export function firstNameOnly(fullName: string | null | undefined, fallback = 'Client'): string {
  const first = (fullName ?? '').trim().split(/\s+/)[0] ?? ''
  return first ? first.slice(0, 30) : fallback
}

/**
 * Prefilled WhatsApp link to order a product or ask about a service on the business's own number.
 * Returns null when the business has no WhatsApp number configured.
 */
export function whatsappItemLink(
  whatsappNumber: string | null,
  item: { name: string; itemType: 'service' | 'product'; priceText: string | null },
  language: CustomerLanguage,
): string | null {
  const digits = (whatsappNumber ?? '').replace(/\D/g, '')
  if (!digits) return null
  const price = item.priceText ? ` (${item.priceText})` : ''
  const text =
    language === 'fr'
      ? item.itemType === 'product'
        ? `Bonjour, je souhaite commander : ${item.name}${price}. Est-ce disponible ?`
        : `Bonjour, je suis intéressé(e) par : ${item.name}${price}. Quels créneaux avez-vous ?`
      : item.itemType === 'product'
        ? `Hi, I would like to order: ${item.name}${price}. Is it available?`
        : `Hi, I'm interested in: ${item.name}${price}. What times do you have?`
  return `https://wa.me/${digits}?text=${encodeURIComponent(text)}`
}

export const STOREFRONT_COPY: Record<
  CustomerLanguage,
  {
    menuTitle: string
    all: string
    services: string
    products: string
    book: string
    order: string
    ask: string
    outOfStock: string
    galleryTitle: string
    before: string
    after: string
    reviewsTitle: string
    clientFallback: string
  }
> = {
  en: {
    menuTitle: 'Services & products',
    all: 'All',
    services: 'Services',
    products: 'Products',
    book: 'Book',
    order: 'Order on WhatsApp',
    ask: 'Ask on WhatsApp',
    outOfStock: 'Out of stock',
    galleryTitle: 'Our work',
    before: 'Before',
    after: 'After',
    reviewsTitle: 'What clients say',
    clientFallback: 'Client',
  },
  fr: {
    menuTitle: 'Prestations & produits',
    all: 'Tout',
    services: 'Prestations',
    products: 'Produits',
    book: 'Réserver',
    order: 'Commander sur WhatsApp',
    ask: 'Demander sur WhatsApp',
    outOfStock: 'Rupture de stock',
    galleryTitle: 'Nos réalisations',
    before: 'Avant',
    after: 'Après',
    reviewsTitle: 'Avis clients',
    clientFallback: 'Client',
  },
}

