'use server'

import { refresh } from 'next/cache'
import { z } from 'zod'

import { authorize, isActionResult } from '@/lib/auth'
import { missingFromCatalog, starterCatalog, type StarterSet } from '@/lib/business/starter'
import { customerLanguage } from '@/lib/customer-language.mjs'
import { fail, invalid, ok, type ActionResult } from '@/lib/forms'
import type { Json } from '@/lib/supabase/database.types'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { msg } from '@/lib/i18n'
import { getT } from '@/lib/i18n/server'

const uuid = z.uuid()

const categorySchema = z.object({
  id: z.uuid().optional(),
  name: z.string().trim().min(1, msg('Give the category a name')).max(80, msg('At most 80 characters')),
  kind: z.enum(['service', 'product', 'mixed']),
  messageLabel: z.string().trim().max(80, msg('At most 80 characters')),
  description: z.string().trim().max(500, msg('At most 500 characters')),
  imageUrl: z.string().trim().max(500, msg('At most 500 characters')),
  inactivityDays: z.number().int(msg('Whole numbers only')).min(7, msg('At least 7 days')).max(365, msg('At most 365 days')).nullable(),
  winbackEligible: z.boolean(),
  sortOrder: z.number().int(msg('Whole numbers only')).min(0, msg('Too small')).max(9999, msg('Too big')),
  isActive: z.boolean(),
})

export type CategoryInput = z.input<typeof categorySchema>

export async function saveCatalogCategory(input: CategoryInput): Promise<ActionResult<{ id: string }>> {
  const user = await authorize('manager')
  if (isActionResult(user)) return user
  const parsed = categorySchema.safeParse(input)
  if (!parsed.success) return invalid(parsed.error)
  const supabase = await createSupabaseServerClient(user.business.id)

  const row = {
    name: parsed.data.name,
    kind: parsed.data.kind,
    message_label: parsed.data.messageLabel || null,
    description: parsed.data.description || null,
    image_url: parsed.data.imageUrl || null,
    inactivity_days: parsed.data.inactivityDays,
    winback_eligible: parsed.data.winbackEligible,
    sort_order: parsed.data.sortOrder,
    is_active: parsed.data.isActive,
  }

  if (parsed.data.id) {
    const { error } = await supabase.from('catalog_categories').update(row).eq('id', parsed.data.id)
    if (error) return fail(error.message)
    refresh()
    return ok(msg('Category updated.'), { id: parsed.data.id })
  }

  const { data, error } = await supabase.from('catalog_categories').insert(row).select('id').single()
  if (error) return fail(error.message)
  refresh()
  return ok(msg('Category added.'), { id: data.id })
}

export async function deleteCatalogCategory(categoryId: string): Promise<ActionResult> {
  const user = await authorize('manager')
  if (isActionResult(user)) return user
  const id = uuid.safeParse(categoryId)
  if (!id.success) return fail(msg('Category not found.'))
  const supabase = await createSupabaseServerClient(user.business.id)
  const { error } = await supabase.from('catalog_categories').delete().eq('id', id.data)
  if (error) {
    // Still in use: a restrict violation on Postgres 18, a foreign-key violation before.
    if (error.code === '23001' || error.code === '23503') {
      return fail(msg('This category still has items, packages or reward rules, or packages were sold for it (those keep it): move or remove its items, packages and rules, or switch it off instead.'))
    }
    return fail(error.message)
  }
  refresh()
  return ok(msg('Category deleted.'))
}

const itemSchema = z
  .object({
    id: z.uuid().optional(),
    categoryId: z.uuid({ message: msg('Choose a category') }),
    itemType: z.enum(['service', 'product']),
    name: z.string().trim().min(1, msg('Give the item a name')).max(100, msg('At most 100 characters')),
    description: z.string().trim().max(1000, msg('At most 1,000 characters')),
    imageUrls: z.array(z.string().url()).max(4, msg('At most 4 photos')),
    priceDisplay: z.enum(['fixed', 'from', 'hidden']),
    priceAmount: z.number().int(msg('Whole numbers only')).min(0, msg('Cannot be negative')).max(100_000_000, msg('Too big')).nullable(),
    durationMins: z.number().int(msg('Whole numbers only')).min(5, msg('At least 5 minutes')).max(480, msg('At most 8 hours')).nullable(),
    bufferMins: z.number().int(msg('Whole numbers only')).min(0, msg('Too small')).max(240, msg('At most 4 hours')),
    visibleOnCheckin: z.boolean(),
    bookableOnWhatsapp: z.boolean(),
    inStock: z.boolean(),
    stockQuantity: z.number().int(msg('Whole numbers only')).min(0, msg('Cannot be negative')).max(1_000_000, msg('Too big')).nullable().optional(),
    lowStockThreshold: z.number().int(msg('Whole numbers only')).min(0, msg('Too small')).max(10_000, msg('Too big')).optional(),
    depositAmount: z.number().int(msg('Whole numbers only')).min(0, msg('Cannot be negative')).max(100_000_000, msg('Too big')).nullable().optional(),
    aftercareNotes: z.string().trim().max(1000, msg('At most 1,000 characters')).optional(),
    rebookDays: z.number().int(msg('Whole numbers only')).min(3, msg('At least 3 days')).max(365, msg('At most 365 days')).nullable().optional(),
    /** Products: each item in stock its own record (Units); the stock count is then the units for sale. */
    trackedByUnit: z.boolean().optional(),
    warrantyDays: z.number().int(msg('Whole days')).min(0, msg('Not below 0')).max(1825, msg('At most 5 years')).nullable().optional(),
    sortOrder: z.number().int(msg('Whole numbers only')).min(0, msg('Too small')).max(9999, msg('Too big')),
    isActive: z.boolean(),
  })
  .refine((v) => v.priceDisplay === 'hidden' || v.priceAmount !== null, {
    message: msg('Enter a price, or hide the price'),
    path: ['priceAmount'],
  })

export type CatalogItemInput = z.input<typeof itemSchema>

export async function saveCatalogItem(input: CatalogItemInput): Promise<ActionResult<{ id: string }>> {
  const user = await authorize('manager')
  if (isActionResult(user)) return user
  const parsed = itemSchema.safeParse(input)
  if (!parsed.success) return invalid(parsed.error)
  const supabase = await createSupabaseServerClient(user.business.id)

  const isService = parsed.data.itemType === 'service'
  const byUnit = !isService && Boolean(parsed.data.trackedByUnit)
  const trackedStock = isService ? null : (parsed.data.stockQuantity ?? null)
  const row = {
    category_id: parsed.data.categoryId,
    item_type: parsed.data.itemType,
    name: parsed.data.name,
    description: parsed.data.description || null,
    image_urls: parsed.data.imageUrls,
    price_display: parsed.data.priceDisplay,
    price_amount: parsed.data.priceDisplay === 'hidden' ? null : parsed.data.priceAmount,
    duration_mins: isService ? parsed.data.durationMins : null,
    buffer_mins: isService ? parsed.data.bufferMins : 0,
    visible_on_checkin: parsed.data.visibleOnCheckin,
    bookable_on_whatsapp: isService ? parsed.data.bookableOnWhatsapp : false,
    // By unit: the database counts the units for sale.
    in_stock: isService || byUnit ? true : trackedStock !== null ? trackedStock > 0 : parsed.data.inStock,
    stock_quantity: byUnit ? null : trackedStock,
    tracked_by_unit: byUnit,
    warranty_days: byUnit ? (parsed.data.warrantyDays ?? null) : null,
    low_stock_threshold: parsed.data.lowStockThreshold ?? 3,
    deposit_amount: isService ? (parsed.data.depositAmount ?? null) : null,
    aftercare_notes: parsed.data.aftercareNotes?.trim() || null,
    rebook_days: parsed.data.rebookDays ?? null,
    sort_order: parsed.data.sortOrder,
    is_active: parsed.data.isActive,
  }

  if (parsed.data.id) {
    const { error } = await supabase.from('catalog_items').update(row).eq('id', parsed.data.id)
    if (error) {
      if (error.hint === 'has_units') {
        return fail(msg('This product has units (sold ones too: their warranties refer to them), so it stays tracked by unit. Archive it instead, and add a new product to count stock by hand.'), {
          trackedByUnit: msg('Has units'),
        })
      }
      return fail(error.message)
    }
    refresh()
    return ok(msg('Catalog item updated.'), { id: parsed.data.id })
  }

  const { data, error } = await supabase.from('catalog_items').insert(row).select('id').single()
  if (error) return fail(error.message)
  refresh()
  return ok(isService ? msg('Service added.') : msg('Product added.'), { id: data.id })
}

export async function setCatalogItemArchived(itemId: string, archived: boolean): Promise<ActionResult> {
  const user = await authorize('manager')
  if (isActionResult(user)) return user
  const id = uuid.safeParse(itemId)
  if (!id.success) return fail(msg('Item not found.'))
  const supabase = await createSupabaseServerClient(user.business.id)
  const { error } = await supabase
    .from('catalog_items')
    .update({ archived_at: archived ? new Date().toISOString() : null, is_active: !archived })
    .eq('id', id.data)
  if (error) return fail(error.message)
  refresh()
  return ok(archived ? msg('Item archived. Past customer visits keep their history.') : msg('Item restored.'))
}

export async function toggleCatalogItemFlag(
  itemId: string,
  field: 'is_active' | 'in_stock',
  value: boolean,
): Promise<ActionResult> {
  const user = await authorize('manager')
  if (isActionResult(user)) return user
  const id = uuid.safeParse(itemId)
  if (!id.success) return fail(msg('Item not found.'))
  const supabase = await createSupabaseServerClient(user.business.id)
  const patch = field === 'is_active' ? { is_active: value } : { in_stock: value }
  const { error } = await supabase.from('catalog_items').update(patch).eq('id', id.data)
  if (error) return fail(error.message)
  refresh()
  return ok(msg('Updated.'))
}

const checkinSettingsSchema = z.object({
  slug: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9]([a-z0-9-]{1,62}[a-z0-9])?$/, msg('Use lowercase letters, numbers and hyphens (3–64 characters)')),
  enabled: z.boolean(),
  headline: z.string().trim().max(280, msg('At most 280 characters')),
  matchHours: z.number().int(msg('Whole numbers only')).min(1, msg('Too small')).max(12, msg('Too big')),
  questions: z
    .array(
      z.object({
        id: z.string().trim().min(1, msg('Too small')).max(40, msg('Too big')),
        label: z.string().trim().min(1, msg('Write the question')).max(160, msg('At most 160 characters')),
        required: z.boolean(),
      }),
    )
    .max(10, msg('At most 10 custom questions')),
})

export type CheckinSettingsInput = z.input<typeof checkinSettingsSchema>

export async function saveCheckinSettings(input: CheckinSettingsInput): Promise<ActionResult> {
  const user = await authorize('manager')
  if (isActionResult(user)) return user
  const parsed = checkinSettingsSchema.safeParse(input)
  if (!parsed.success) return invalid(parsed.error)
  const supabase = await createSupabaseServerClient(user.business.id)
  const { error } = await supabase
    .from('business_settings')
    .update({
      checkin_slug: parsed.data.slug,
      checkin_enabled: parsed.data.enabled,
      checkin_headline: parsed.data.headline || null,
      checkin_match_hours: parsed.data.matchHours,
      checkin_questions: parsed.data.questions as unknown as Json,
    })
    .eq('business_id', user.business.id)
  if (error) {
    if (error.code === '23505') return fail(msg('That check-in link address is already used by another business.'), { slug: msg('Already taken') })
    return fail(error.message)
  }
  refresh()
  return ok(msg('Check-in form settings saved.'))
}

const startersSchema = z.object({ sets: z.array(z.enum(['beauty', 'shop'])).min(1, msg('Choose what to add')).max(2, msg('Too big')) })

/**
 * Adds ready-made examples to the catalog (the owner): the services of a salon and/or the products of a shop, in the language the business
 * writes to its customers in. Only names and times: no price (hidden until set), and every example is switched OFF, so nothing a business
 * does not offer shows to customers. What is there already (by name, in any case) is left as it is: adding twice adds nothing.
 */
export async function addStarterCatalog(input: z.input<typeof startersSchema>): Promise<ActionResult<{ categories: number; items: number }>> {
  const user = await authorize('manager')
  if (isActionResult(user)) return user
  const parsed = startersSchema.safeParse(input)
  if (!parsed.success) return invalid(parsed.error)
  const supabase = await createSupabaseServerClient(user.business.id)
  const [settings, categories, items] = await Promise.all([
    supabase.from('business_settings').select('customer_language').maybeSingle(),
    supabase.from('catalog_categories').select('id, name').limit(1000),
    supabase.from('catalog_items').select('category_id, name').limit(5000),
  ])
  if (settings.error || categories.error || items.error) return fail(msg('The catalog could not be read. Try again in a moment.'))
  const language = customerLanguage(settings.data?.customer_language ?? 'en')
  const wanted = [...new Set(parsed.data.sets)].flatMap((set: StarterSet) => starterCatalog(set, language))
  const { newCategories, moreItems } = missingFromCatalog(wanted, {
    categories: categories.data,
    items: items.data.map((i) => ({ categoryId: i.category_id, name: i.name })),
  })

  let madeCategories = 0
  let madeItems = 0
  const itemRows = (categoryId: string, kind: 'service' | 'product', list: { name: string; minutes?: number }[], first: number) =>
    list.map((item, index) => ({
      category_id: categoryId,
      item_type: kind,
      name: item.name,
      price_display: 'hidden' as const,
      price_amount: null,
      duration_mins: kind === 'service' ? (item.minutes ?? 60) : null,
      // Off until the owner turns it on: customers never see an example.
      is_active: false,
      bookable_on_whatsapp: kind === 'service',
      sort_order: first + index,
    }))
  if (newCategories.length > 0) {
    const { data, error } = await supabase
      .from('catalog_categories')
      .insert(newCategories.map((c, index) => ({ name: c.name, kind: c.kind, sort_order: 100 + index })))
      .select('id, name')
    if (error) return fail(msg('The catalog could not be changed. Try again in a moment.'))
    madeCategories = data.length
    const rows = newCategories.flatMap((c) => {
      const made = data.find((d) => d.name === c.name)
      return made ? itemRows(made.id, c.kind, c.items, 0) : []
    })
    if (rows.length > 0) {
      const { error: itemError } = await supabase.from('catalog_items').insert(rows)
      if (itemError) {
        refresh()
        return fail(msg('Some examples could not be added. Try again: what was added is kept, and nothing is added twice.'))
      }
      madeItems += rows.length
    }
  }
  const more = moreItems.flatMap((entry) => itemRows(entry.categoryId, entry.kind, entry.items, 100))
  if (more.length > 0) {
    const { error } = await supabase.from('catalog_items').insert(more)
    if (error) {
      refresh()
      return fail(msg('Some examples could not be added. Try again: what was added is kept, and nothing is added twice.'))
    }
    madeItems += more.length
  }
  refresh()
  if (madeItems === 0 && madeCategories === 0) return ok(msg('Everything in these examples is in your catalog already.'), { categories: 0, items: 0 })
  const { t } = await getT()
  return ok(t('Added {items} examples in {categories} new categories. They are switched off: turn on what you offer and set the prices.', { items: madeItems, categories: madeCategories }), { categories: madeCategories, items: madeItems })
}
