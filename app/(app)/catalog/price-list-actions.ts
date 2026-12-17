'use server'

import { refresh } from 'next/cache'
import { z } from 'zod'

import { authorize, isActionResult } from '@/lib/auth'
import { missingFromCatalog, sameName, type StarterCategory } from '@/lib/business/starter'
import { readItems } from '@/lib/catalog/price-list'
import { isCleanCatalogText, MAX_READ_ITEMS, PRICE_PHOTO_MAGIC, PRICE_PHOTO_MAX_CHARS, PRICE_PHOTO_TYPES, type ReadItem } from '@/lib/catalog/price-photo'
import { customerLanguage } from '@/lib/customer-language.mjs'
import { fail, invalid, ok, type ActionResult } from '@/lib/forms'
import { forgetAiCredentials } from '@/lib/server/assistant/credentials'
import { settleAi, takeAi } from '@/lib/server/ai-allowance'
import { readPriceListPhoto } from '@/lib/server/price-list'
import { StudioUnavailableError } from '@/lib/server/studio'
import { StudioError } from '@/lib/studio/claude'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { msg } from '@/lib/i18n'
import { getT } from '@/lib/i18n/server'

/** Time Claude has, from the start of the action (the Catalog page allows 120 s: the rest is margin to settle the allowance and answer). */
const READ_BUDGET_MS = 100_000

const photoSchema = z.object({
  /** base64 of the picture (the browser has made it small). */
  image: z.string().min(100, msg('Choose a photo of your price list.')).max(PRICE_PHOTO_MAX_CHARS, msg('The photo is too big. Take it again from a little further away, or crop it.')),
  mediaType: z.enum(PRICE_PHOTO_TYPES),
})

export type PriceListPhotoInput = z.input<typeof photoSchema>

/** What went wrong, in words about a price list (the Studio's own words are about posts), and never the AI's raw text. */
function failure(error: unknown): string {
  if (error instanceof StudioUnavailableError) return msg('Reading a photo is not set up on this platform yet.')
  if (error instanceof StudioError) {
    if (error.cause) forgetAiCredentials()
    if (/took too long/.test(error.message)) return msg('Reading the photo took too long. Try again, with a closer photo of the sheet.')
    if (/cut off|too long/.test(error.message)) return msg('That list is too long to read in one go. Take a photo of one part of it at a time.')
    if (/key is not accepted/.test(error.message)) return msg('Reading a photo is not available now. Try again later.')
    return msg('The photo could not be read. Try again in a moment, with the sheet straight on and in good light.')
  }
  console.error('[price-list] reading failed', error)
  return msg('The photo could not be read. Try again in a moment.')
}

/**
 * The owner sends a photo of their price list; Claude reads what is written on it, and the rows come back to be reviewed (nothing is added to
 * the catalog here). One use of the month's AI allowance; given back only when the AI could not answer at all. The photo is not kept.
 */
export async function readPriceList(input: PriceListPhotoInput): Promise<ActionResult<{ items: ReadItem[]; left: number; allowance: number | null }>> {
  const started = Date.now()
  const user = await authorize('manager')
  if (isActionResult(user)) return user
  const parsed = photoSchema.safeParse(input)
  if (!parsed.success) return fail(parsed.error.issues[0].message)
  // The bytes must be what the sender says: a picture of that kind (the AI refuses anything else, and the use would be spent).
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(parsed.data.image) || parsed.data.image.length % 4 !== 0) return fail(msg('That is not a photo.'))
  if (!parsed.data.image.startsWith(PRICE_PHOTO_MAGIC[parsed.data.mediaType])) return fail(msg('That is not a photo this page can read. Take it again.'))
  const businessId = user.business.id
  const supabase = await createSupabaseServerClient(businessId)
  const [settings, categories, items] = await Promise.all([
    supabase.from('business_settings').select('customer_language').maybeSingle(),
    supabase.from('catalog_categories').select('id, name').limit(1000),
    supabase.from('catalog_items').select('category_id, name').limit(5000),
  ])
  if (settings.error || categories.error || items.error) return fail(msg('The catalog could not be read. Try again in a moment.'))
  const language = customerLanguage(settings.data?.customer_language ?? 'en')

  const took = await takeAi(businessId, 1)
  if (!took.ok) {
    if (!took.planLimit) return fail(took.message)
    // (the database says it in terms of posts: here a use is also a price list read)
    const { t } = await getT()
    const limit = /^Your (.+) plan includes (\d+) AI-written posts a month(?: and they are used up| and (\d+) are left)\. Choose a bigger plan in Plan & billing for more\.$/.exec(took.message)
    if (!limit) return fail(took.message.replace('AI-written posts', 'AI uses (posts written, price lists read)'))
    const [, plan, included, left] = limit
    return fail(
      left === undefined
        ? t('Your {plan} plan includes {n} AI uses (posts written, price lists read) a month and they are used up. Choose a bigger plan in Plan & billing for more.', { plan, n: included })
        : t('Your {plan} plan includes {n} AI uses (posts written, price lists read) a month and {left} are left. Choose a bigger plan in Plan & billing for more.', { plan, n: included, left }),
    )
  }
  try {
    const read = await readPriceListPhoto({ businessId, userId: user.id, image: parsed.data.image, mediaType: parsed.data.mediaType, language, deadline: started + READ_BUDGET_MS })
    const nameOf = new Map(categories.data.map((c) => [c.id, c.name]))
    const existing = items.data.flatMap((i) => {
      const category = nameOf.get(i.category_id)
      return category ? [{ category, name: i.name }] : []
    })
    const result = readItems(read.output, existing, language)
    // Claude answered, so the use is spent, whatever was on the photo (only a failure to answer gives it back): nobody can read garbage for free.
    await settleAi(businessId, took.taken, 1, read.costUsd)
    if (result.items.length === 0) {
      return fail(read.output.readable ? msg('Nothing could be read on that photo. Take it again, closer and in good light.') : msg('That does not look like a price list. Take a photo of the sheet itself, straight on.'))
    }
    return ok(undefined, { items: result.items, left: result.left, allowance: took.taken.left })
  } catch (error) {
    await settleAi(businessId, took.taken, 0, error instanceof StudioError ? error.spent.costUsd : 0)
    return fail(failure(error))
  }
}

const rowSchema = z
  .object({
    name: z.string().trim().min(1, msg('Every row needs a name.')).refine((v) => [...v].length <= 100, msg('A name is at most 100 characters.')).refine(isCleanCatalogText, msg('A name cannot have < or > in it, or hidden characters.')),
    category: z.string().trim().min(1, msg('Every row needs a category.')).refine((v) => [...v].length <= 80, msg('A category is at most 80 characters.')).refine(isCleanCatalogText, msg('A heading cannot have < or > in it, or hidden characters.')),
    kind: z.enum(['service', 'product']),
    price: z.number().int(msg('A price is a whole number.')).min(0, msg('A price cannot be negative.')).max(100_000_000, msg('That price is too big.')).nullable(),
    from: z.boolean(),
    minutes: z.number().int(msg('Whole numbers only')).min(5, msg('A service takes at least 5 minutes.')).max(480, msg('A service takes at most 8 hours.')).nullable(),
  })
  .strict()

const addSchema = z.object({
  items: z.array(rowSchema).min(1, msg('Choose at least one row.')).max(MAX_READ_ITEMS),
  /** Switch them on at once (the owner has seen every row), or leave them off. */
  activate: z.boolean(),
})

export type AddReadItemsInput = z.input<typeof addSchema>

/**
 * The owner adds the rows they reviewed to the catalog: new categories are made (a heading that is there already, in any case, is used),
 * and an item that is in its category already is left as it is, so that adding twice adds nothing. A price becomes "from" or a fixed price;
 * none, a hidden one. A service takes the time on the sheet, or an hour.
 */
export async function addReadItems(input: AddReadItemsInput): Promise<ActionResult<{ categories: number; items: number }>> {
  const user = await authorize('manager')
  if (isActionResult(user)) return user
  const parsed = addSchema.safeParse(input)
  if (!parsed.success) return invalid(parsed.error)
  const supabase = await createSupabaseServerClient(user.business.id)
  const [categories, items] = await Promise.all([
    supabase.from('catalog_categories').select('id, name').limit(1000),
    supabase.from('catalog_items').select('category_id, name').limit(5000),
  ])
  if (categories.error || items.error) return fail(msg('The catalog could not be read. Try again in a moment.'))

  // The rows as categories of items, so that the same "only what is missing" rule as for the examples applies.
  const key = (name: string) => name.normalize('NFD').replace(/\p{M}/gu, '').replace(/[’‘`´]/g, "'").replace(/\s+/g, ' ').trim().toLowerCase()
  const byCategory = new Map<string, { kinds: Set<'service' | 'product'>; rows: typeof parsed.data.items }>()
  const seen = new Set<string>()
  for (const row of parsed.data.items) {
    // (the same item twice in the rows, as the owner may have edited them to be: once)
    const identity = `${key(row.category)}|${key(row.name)}`
    if (seen.has(identity)) continue
    seen.add(identity)
    const categoryKey = key(row.category)
    const group = byCategory.get(categoryKey) ?? { kinds: new Set(), rows: [] }
    group.kinds.add(row.kind)
    group.rows.push(row)
    byCategory.set(categoryKey, group)
  }
  const rowsToAdd = [...byCategory.values()].flatMap((g) => g.rows)
  const wanted: StarterCategory[] = [...byCategory.values()].map((g) => ({ name: g.rows[0].category, kind: g.kinds.size > 1 ? 'service' : [...g.kinds][0], items: g.rows.map((r) => ({ name: r.name })) }))
  const { newCategories } = missingFromCatalog(wanted, { categories: categories.data, items: items.data.map((i) => ({ categoryId: i.category_id, name: i.name })) })

  const same = sameName
  const ids = new Map<string, string>(categories.data.map((c) => [key(c.name), c.id]))
  let madeCategories = 0
  if (newCategories.length > 0) {
    const { data, error } = await supabase
      .from('catalog_categories')
      .insert(
        newCategories.map((c, index) => {
          const kinds = byCategory.get(key(c.name))?.kinds ?? new Set<'service' | 'product'>()
          return { name: c.name, kind: kinds.size > 1 ? ('mixed' as const) : c.kind, sort_order: 200 + index }
        }),
      )
      .select('id, name')
    if (error) return fail(msg('The catalog could not be changed. Try again in a moment.'))
    madeCategories = data.length
    for (const c of data) ids.set(key(c.name), c.id)
  }
  const there = items.data.map((i) => ({ categoryId: i.category_id, name: i.name }))
  const rows = rowsToAdd.flatMap((row, index) => {
    const categoryId = ids.get(key(row.category))
    if (!categoryId) return []
    if (there.some((i) => i.categoryId === categoryId && same(i.name, row.name))) return []
    return [
      {
        category_id: categoryId,
        item_type: row.kind,
        name: row.name,
        price_display: row.price === null ? ('hidden' as const) : row.from ? ('from' as const) : ('fixed' as const),
        price_amount: row.price,
        duration_mins: row.kind === 'service' ? (row.minutes ?? 60) : null,
        // (only a service is booked on WhatsApp)
        bookable_on_whatsapp: row.kind === 'service',
        is_active: parsed.data.activate,
        sort_order: 300 + index,
      },
    ]
  })
  if (rows.length === 0) {
    if (madeCategories > 0) refresh()
    return ok(msg('Everything on your list is in your catalog already.'), { categories: madeCategories, items: 0 })
  }
  const { error } = await supabase.from('catalog_items').insert(rows)
  // (what was written stays, and shows: a second try adds what is missing, never twice)
  refresh()
  if (error) return fail(msg('Some of the rows could not be added. Try again: what was added is kept, and nothing is added twice.'))
  const { tn } = await getT()
  const added = parsed.data.activate
    ? tn(rows.length, 'Added {n} item to your catalog.', 'Added {n} items to your catalog.')
    : tn(rows.length, 'Added {n} item to your catalog (switched off: turn on what you offer).', 'Added {n} items to your catalog (switched off: turn on what you offer).')
  return ok(added, { categories: madeCategories, items: rows.length })
}
