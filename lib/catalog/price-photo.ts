/** What the price-list photo flow shares between the browser and the server: limits, and the row the owner reviews. Plain code. */

/** The photo as sent: base64 of a JPEG, PNG or WebP, small enough for the action (the browser makes it small first). */
export const PRICE_PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const

/** The most characters of base64 the page sends (about 700 KB of picture): under what a server action takes (1 MB). */
export const PRICE_PHOTO_MAX_CHARS = 950_000

export const MAX_READ_ITEMS = 150

/** The first characters of the base64 of each kind of picture: what the bytes really are, whatever the sender says. */
export const PRICE_PHOTO_MAGIC: Record<(typeof PRICE_PHOTO_TYPES)[number], string> = {
  'image/jpeg': '/9j/',
  'image/png': 'iVBOR',
  'image/webp': 'UklGR',
}

/** One row the owner reviews. */
export interface ReadItem {
  name: string
  category: string
  kind: 'service' | 'product'
  /** Whole francs; null when the sheet gave no price. */
  price: number | null
  from: boolean
  /** Whole minutes (5 to 480) for a service, when the sheet said. */
  minutes: number | null
  /** The catalog has an item of this name in this category already. */
  exists: boolean
}

/**
 * What is taken out of a name: angle brackets, control characters, half-formed characters, invisible ones that change how text reads or hides
 * (zero-width spaces, direction marks, blank fillers, line and paragraph separators). The two joiners stay: emoji and some scripts need them.
 */
const HIDDEN = /(?:(?![\u200c\u200d])\p{Cf})|[\p{Cc}\p{Cs}<>\u2028\u2029\u2800\u3164\u115f\u1160\uffa0]/u

/**
 * Text that goes in the catalog: no angle brackets (a name is read back to the AI between tags), no control, invisible or half-formed characters
 * (the database refuses some, and they hide), spaces collapsed, cut to a length in whole characters. Names written by the owner pass the same check.
 */
export function cleanCatalogText(text: string, max: number): string {
  const plain = text.replace(new RegExp(HIDDEN, 'gu'), ' ').replace(/\s+/g, ' ').trim()
  return [...plain].slice(0, max).join('').trim()
}

/** Whether a name is fit to be added as it stands: nothing that cleaning would remove. */
export const isCleanCatalogText = (text: string): boolean => !HIDDEN.test(text)
