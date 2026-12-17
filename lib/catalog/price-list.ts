/**
 * Reading a price list from a photo: what Claude is asked for, and how its answer is cleaned before the owner sees it. Plain code.
 * Claude only reads what is written on the photo; nothing it gives is trusted: names, categories, prices and times are made to fit
 * what the catalog accepts, doubles are dropped, and what the catalog has already is marked. The owner reviews every row before anything
 * is added.
 */
import { z } from 'zod'

import { sameName as same } from '@/lib/business/starter'
import type { CustomerLanguage } from '@/lib/customer-language.mjs'

import { cleanCatalogText, MAX_READ_ITEMS, type ReadItem } from './price-photo'

export { MAX_READ_ITEMS, PRICE_PHOTO_MAX_CHARS, PRICE_PHOTO_TYPES, type ReadItem } from './price-photo'

/** The answer Claude is held to (the shape only: the app checks the values itself). */
export const priceListSchema = z.object({
  /** False when the photo is not a price list, or nothing can be read on it. */
  readable: z.boolean(),
  items: z.array(
    z.object({
      /** The heading it is listed under on the sheet, as written; null when the sheet has no headings. */
      category: z.string().nullable(),
      name: z.string(),
      kind: z.enum(['service', 'product']),
      /** The price as a whole number of francs, without separators; null when none is written. */
      price: z.number().nullable(),
      /** The sheet says "from" / "à partir de" / "dès" before the price. */
      from: z.boolean(),
      /** The time a service takes, when the sheet says (in minutes); null otherwise. */
      minutes: z.number().nullable(),
    }),
  ),
})

export const PRICE_LIST_INSTRUCTIONS = `You read a photo of a business's price list (a menu of services, or a list of products with prices) and list what is written on it, so that its owner can add it to their catalog.

Rules
- Copy only what is written. Never invent an item, a price, a time or a heading. If a price or a time is not written, give null.
- Names as written (keep the language and the spelling of the sheet; only fix an obvious typo of a letter that is cut off by the photo). One line of the sheet is one item. Do not list the same item twice.
- Prices are in Central African francs (XAF, FCFA, F). Give a whole number without separators: "15.000", "15 000", "15,000 F" and "15k" are all 15000. A price range ("10 000 - 15 000"): give the lower one and set "from" to true. "From", "à partir de", "dès", "+" after a price: set "from" to true.
- "kind": "service" for something the business does for a customer (braids, a haircut, a repair, a manicure), "product" for something it sells (a phone, a bottle of oil, a charger).
- "category": the heading the item is listed under on the sheet, as written; null when the sheet has no heading for it.
- "minutes": only when the sheet says how long the service takes ("2h" is 120, "45 min" is 45); otherwise null.
- Ignore phone numbers, addresses, opening hours, social media names, slogans and advertisements. Ignore anything you cannot read: do not guess.
- If the photo is not a price list, or nothing on it can be read, set "readable" to false and give no items.`


const words = {
  en: { services: 'Services', products: 'Products' },
  fr: { services: 'Services', products: 'Produits' },
} satisfies Record<CustomerLanguage, { services: string; products: string }>


/**
 * What Claude read, made fit for the catalog: names up to 100 characters and headings up to 80; a price a whole number of francs from 0 to
 * 100,000,000 (anything else: no price); a time of 5 to 480 minutes and only for a service; "from" only where there is a price; an item
 * with no heading goes under "Services" or "Products"; the same item twice (same heading, any case) once; at most 150. `existing` marks
 * what the catalog has already. Returns the rows and how many it left out.
 */
export function readItems(
  output: z.infer<typeof priceListSchema>,
  existing: { category: string; name: string }[],
  language: CustomerLanguage,
): { items: ReadItem[]; left: number } {
  const w = words[language === 'fr' ? 'fr' : 'en']
  const items: ReadItem[] = []
  let left = 0
  for (const raw of output.readable ? output.items : []) {
    const name = cleanCatalogText(raw.name, 100)
    if (!name) {
      left++
      continue
    }
    const category = cleanCatalogText(raw.category ?? '', 80) || (raw.kind === 'product' ? w.products : w.services)
    if (items.some((i) => same(i.category, category) && same(i.name, name))) {
      left++
      continue
    }
    if (items.length >= MAX_READ_ITEMS) {
      left++
      continue
    }
    const price = typeof raw.price === 'number' && Number.isFinite(raw.price) && raw.price >= 0 && raw.price <= 100_000_000 ? Math.round(raw.price) : null
    const minutes =
      raw.kind === 'service' && typeof raw.minutes === 'number' && Number.isFinite(raw.minutes) && Math.round(raw.minutes) >= 5 && Math.round(raw.minutes) <= 480
        ? Math.round(raw.minutes)
        : null
    items.push({
      name,
      category,
      kind: raw.kind,
      price,
      from: price !== null && raw.from,
      minutes,
      exists: existing.some((e) => same(e.category, category) && same(e.name, name)),
    })
  }
  return { items, left }
}
