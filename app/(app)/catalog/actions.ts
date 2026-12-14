'use server'

import { refresh } from 'next/cache'
import { z } from 'zod'

import { authorize, isActionResult } from '@/lib/auth'
import { fail, invalid, ok, type ActionResult } from '@/lib/forms'
import type { Json } from '@/lib/supabase/database.types'
import { createSupabaseServerClient } from '@/lib/supabase/server'

const uuid = z.uuid()

const categorySchema = z.object({
  id: z.uuid().optional(),
  name: z.string().trim().min(1, 'Give the category a name').max(80, 'At most 80 characters'),
  kind: z.enum(['service', 'product', 'mixed']),
  messageLabel: z.string().trim().max(80, 'At most 80 characters'),
  description: z.string().trim().max(500, 'At most 500 characters'),
  imageUrl: z.string().trim().max(500, 'At most 500 characters'),
  inactivityDays: z.number().int().min(7, 'At least 7 days').max(365, 'At most 365 days').nullable(),
  winbackEligible: z.boolean(),
  sortOrder: z.number().int().min(0).max(9999),
  isActive: z.boolean(),
})

export type CategoryInput = z.input<typeof categorySchema>

export async function saveCatalogCategory(input: CategoryInput): Promise<ActionResult<{ id: string }>> {
  const user = await authorize('owner')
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
    return ok('Category updated.', { id: parsed.data.id })
  }

  const { data, error } = await supabase.from('catalog_categories').insert(row).select('id').single()
  if (error) return fail(error.message)
  refresh()
  return ok('Category added.', { id: data.id })
}

export async function deleteCatalogCategory(categoryId: string): Promise<ActionResult> {
  const user = await authorize('owner')
  if (isActionResult(user)) return user
  const id = uuid.safeParse(categoryId)
  if (!id.success) return fail('Category not found.')
  const supabase = await createSupabaseServerClient(user.business.id)
  const { error } = await supabase.from('catalog_categories').delete().eq('id', id.data)
  if (error) {
    // Still in use: a restrict violation on Postgres 18, a foreign-key violation before.
    if (error.code === '23001' || error.code === '23503') {
      return fail('This category still has items, packages or reward rules, or packages were sold for it (those keep it): move or remove its items, packages and rules, or switch it off instead.')
    }
    return fail(error.message)
  }
  refresh()
  return ok('Category deleted.')
}

const itemSchema = z
  .object({
    id: z.uuid().optional(),
    categoryId: z.uuid({ message: 'Choose a category' }),
    itemType: z.enum(['service', 'product']),
    name: z.string().trim().min(1, 'Give the item a name').max(100, 'At most 100 characters'),
    description: z.string().trim().max(1000, 'At most 1,000 characters'),
    imageUrls: z.array(z.string().url()).max(4, 'At most 4 photos'),
    priceDisplay: z.enum(['fixed', 'from', 'hidden']),
    priceAmount: z.number().int().min(0, 'Cannot be negative').max(100_000_000).nullable(),
    durationMins: z.number().int().min(5, 'At least 5 minutes').max(480, 'At most 8 hours').nullable(),
    bufferMins: z.number().int().min(0).max(240, 'At most 4 hours'),
    visibleOnCheckin: z.boolean(),
    bookableOnWhatsapp: z.boolean(),
    inStock: z.boolean(),
    stockQuantity: z.number().int().min(0, 'Cannot be negative').max(1_000_000).nullable().optional(),
    lowStockThreshold: z.number().int().min(0).max(10_000).optional(),
    depositAmount: z.number().int().min(0, 'Cannot be negative').max(100_000_000).nullable().optional(),
    aftercareNotes: z.string().trim().max(1000, 'At most 1,000 characters').optional(),
    rebookDays: z.number().int().min(3, 'At least 3 days').max(365, 'At most 365 days').nullable().optional(),
    /** Products: each item in stock its own record (Units); the stock count is then the units for sale. */
    trackedByUnit: z.boolean().optional(),
    warrantyDays: z.number().int('Whole days').min(0, 'Not below 0').max(1825, 'At most 5 years').nullable().optional(),
    sortOrder: z.number().int().min(0).max(9999),
    isActive: z.boolean(),
  })
  .refine((v) => v.priceDisplay === 'hidden' || v.priceAmount !== null, {
    message: 'Enter a price, or hide the price',
    path: ['priceAmount'],
  })

export type CatalogItemInput = z.input<typeof itemSchema>

export async function saveCatalogItem(input: CatalogItemInput): Promise<ActionResult<{ id: string }>> {
  const user = await authorize('owner')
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
        return fail('This product has units (sold ones too: their warranties refer to them), so it stays tracked by unit. Archive it instead, and add a new product to count stock by hand.', {
          trackedByUnit: 'Has units',
        })
      }
      return fail(error.message)
    }
    refresh()
    return ok('Catalog item updated.', { id: parsed.data.id })
  }

  const { data, error } = await supabase.from('catalog_items').insert(row).select('id').single()
  if (error) return fail(error.message)
  refresh()
  return ok(isService ? 'Service added.' : 'Product added.', { id: data.id })
}

export async function setCatalogItemArchived(itemId: string, archived: boolean): Promise<ActionResult> {
  const user = await authorize('owner')
  if (isActionResult(user)) return user
  const id = uuid.safeParse(itemId)
  if (!id.success) return fail('Item not found.')
  const supabase = await createSupabaseServerClient(user.business.id)
  const { error } = await supabase
    .from('catalog_items')
    .update({ archived_at: archived ? new Date().toISOString() : null, is_active: !archived })
    .eq('id', id.data)
  if (error) return fail(error.message)
  refresh()
  return ok(archived ? 'Item archived. Past customer visits keep their history.' : 'Item restored.')
}

export async function toggleCatalogItemFlag(
  itemId: string,
  field: 'is_active' | 'in_stock',
  value: boolean,
): Promise<ActionResult> {
  const user = await authorize('owner')
  if (isActionResult(user)) return user
  const id = uuid.safeParse(itemId)
  if (!id.success) return fail('Item not found.')
  const supabase = await createSupabaseServerClient(user.business.id)
  const patch = field === 'is_active' ? { is_active: value } : { in_stock: value }
  const { error } = await supabase.from('catalog_items').update(patch).eq('id', id.data)
  if (error) return fail(error.message)
  refresh()
  return ok('Updated.')
}

const checkinSettingsSchema = z.object({
  slug: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9]([a-z0-9-]{1,62}[a-z0-9])?$/, 'Use lowercase letters, numbers and hyphens (3–64 characters)'),
  enabled: z.boolean(),
  headline: z.string().trim().max(280, 'At most 280 characters'),
  matchHours: z.number().int().min(1).max(12),
  questions: z
    .array(
      z.object({
        id: z.string().trim().min(1).max(40),
        label: z.string().trim().min(1, 'Write the question').max(160, 'At most 160 characters'),
        required: z.boolean(),
      }),
    )
    .max(10, 'At most 10 custom questions'),
})

export type CheckinSettingsInput = z.input<typeof checkinSettingsSchema>

export async function saveCheckinSettings(input: CheckinSettingsInput): Promise<ActionResult> {
  const user = await authorize('owner')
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
    if (error.code === '23505') return fail('That check-in link address is already used by another business.', { slug: 'Already taken' })
    return fail(error.message)
  }
  refresh()
  return ok('Check-in form settings saved.')
}
