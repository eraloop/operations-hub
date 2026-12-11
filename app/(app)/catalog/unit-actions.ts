'use server'

import { refresh } from 'next/cache'
import { z } from 'zod'

import { customerAmount } from '@/lib/aftercare/format'
import { longDay } from '@/lib/appointments/calendar'
import { authorize, isActionResult } from '@/lib/auth'
import { customerLanguage } from '@/lib/customer-language.mjs'
import { fail, invalid, ok, type ActionResult } from '@/lib/forms'
import { supabaseUrl } from '@/lib/server/env'
import { SOCIAL_BUCKET, socialObjectPath } from '@/lib/social/format'
import { createSupabaseServerClient, staffClient } from '@/lib/supabase/server'
import { customerUnitDetails, UNIT_GRADES, unitPrice, type UnitGrade } from '@/lib/units/format'

/** Photos uploaded for the business's catalog (its own public folder), nothing else. */
const ownPhoto = (businessId: string, url: string) =>
  url.startsWith(`${supabaseUrl().replace(/\/+$/, '')}/storage/v1/object/public/${SOCIAL_BUCKET}/${businessId}/catalog/`) && !/[\s?#]/.test(url)

const unitSchema = z.object({
  id: z.uuid().optional(),
  productId: z.uuid({ message: 'Choose a product' }),
  serial: z.string().trim().max(60, 'At most 60 characters'),
  grade: z.enum(UNIT_GRADES as [string, ...string[]]),
  batteryHealth: z.number().int('Whole numbers only').min(0, 'Not below 0').max(100, 'At most 100').nullable(),
  specs: z.string().trim().max(200, 'At most 200 characters'),
  notes: z.string().trim().max(1000, 'At most 1,000 characters'),
  priceAmount: z.number().int().min(0, 'Not below 0').max(100_000_000).nullable(),
  imageUrls: z.array(z.url()).max(6, 'At most 6 photos'),
  receivedOn: z.iso.date({ message: 'Choose a day' }),
})

export type UnitInput = z.input<typeof unitSchema>

/** The team adds a unit to stock, or corrects one. */
export async function saveUnitAction(input: UnitInput): Promise<ActionResult<{ id: string }>> {
  const supabase = await staffClient()
  if ('ok' in supabase) return supabase
  const parsed = unitSchema.safeParse(input)
  if (!parsed.success) return invalid(parsed.error)
  const v = parsed.data
  if (v.imageUrls.some((url) => !ownPhoto(supabase.businessId, url))) return fail('Add the photos with the photo button.', { imageUrls: 'Photos from elsewhere' })
  const row = {
    catalog_item_id: v.productId,
    serial: v.serial || null,
    grade: v.grade,
    battery_health: v.batteryHealth,
    specs: v.specs || null,
    notes: v.notes || null,
    price_amount: v.priceAmount,
    image_urls: v.imageUrls,
    received_on: v.receivedOn,
  }
  const result = v.id
    ? await supabase.from('product_units').update(row).eq('id', v.id).select('id').maybeSingle()
    : await supabase.from('product_units').insert(row).select('id').single()
  if (result.error) {
    if (result.error.code === '23505') return fail('Another unit has this serial number.', { serial: 'Already in stock or sold' })
    if (result.error.hint === 'not_tracked') return fail('This product is not tracked by unit: tick “Track stock by unit” on it first.', { productId: 'Not tracked by unit' })
    if (result.error.hint === 'unit_sold') return fail('A unit sold stays with its product.', { productId: 'Sold' })
    if (result.error.hint === 'unit_sold_locked') return fail('What a unit was sold as is kept: only the owner corrects it.')
    return fail(result.error.message)
  }
  if (!result.data) return fail('Unit not found. Reload the page.')
  refresh()
  return ok(v.id ? 'Unit saved.' : 'Unit added to stock.', { id: result.data.id })
}

/** Kept back (in repair, not for sale), or for sale again. */
export async function setUnitWithdrawnAction(id: string, withdrawn: boolean): Promise<ActionResult> {
  const supabase = await staffClient()
  if ('ok' in supabase) return supabase
  if (!z.uuid().safeParse(id).success) return fail('Unit not found.')
  // Not one sold: it comes back as it was if its sale is undone.
  const { data, error } = await supabase.from('product_units').update({ withdrawn }).eq('id', id).is('sold_at', null).select('status').maybeSingle()
  if (error) return fail(error.message)
  refresh()
  if (!data) return fail('This unit was sold meanwhile, or is gone.')
  return ok(withdrawn ? 'Kept back: not offered for sale.' : 'For sale again.')
}

/** The owner deletes a unit added by mistake (never one sold, nor one on a visit). */
export async function deleteUnitAction(id: string): Promise<ActionResult> {
  const user = await authorize('owner')
  if (isActionResult(user)) return user
  if (!z.uuid().safeParse(id).success) return fail('Unit not found.')
  const supabase = await createSupabaseServerClient(user.business.id)
  const { data, error } = await supabase.from('product_units').delete().eq('id', id).select('id')
  if (error) {
    if (error.code === '23001' || error.code === '23503') return fail('This unit is on a visit: keep it back instead of deleting it.')
    return fail(error.message)
  }
  refresh()
  if (!data?.length) {
    const { data: still } = await supabase.from('product_units').select('status').eq('id', id).maybeSingle()
    return still ? fail('A unit sold is kept with its sale.') : ok('This unit was already deleted.')
  }
  return ok('Unit deleted.')
}

const holdSchema = z.object({ unitId: z.uuid(), contactId: z.uuid({ message: 'Choose a customer' }) })

/** The team holds one unit for a customer (that one, 3 days, paid when picked up). */
export async function holdUnitAction(input: z.input<typeof holdSchema>): Promise<ActionResult> {
  const supabase = await staffClient()
  if ('ok' in supabase) return supabase
  const parsed = holdSchema.safeParse(input)
  if (!parsed.success) return invalid(parsed.error)
  const { data, error } = await supabase.rpc('reserve_unit', { p_contact_id: parsed.data.contactId, p_unit_id: parsed.data.unitId })
  if (error) {
    refresh()
    if (error.hint === 'unit_held') return fail('This unit is held for another customer: end that hold first.')
    if (error.hint === 'unit_sold') return fail('This unit was sold meanwhile.')
    if (error.hint === 'unit_withdrawn') return fail('This unit is kept back: put it on sale first.')
    if (error.hint === 'out_of_stock') return fail('Every unit of this product for sale is set aside for other customers.')
    if (error.hint === 'held_for_you') return fail('What is left of this product is already set aside for this customer.')
    if (error.code === 'P0002') return fail(/customer/i.test(error.message) ? 'Customer not found.' : 'This unit is not for sale any more. Reload the page.')
    return fail(error.message)
  }
  refresh()
  return ok(`Held until ${longDay(data.reserved_until, 'en')}. Paid when picked up.`)
}

/**
 * A draft post offering one unit: its photos copied into the posts' own folder
 * (they stay with the post whatever happens to the unit's), its details and price as a
 * first text (Write with AI does better), linked to the unit: once it is sold,
 * a post still waiting to go out is not published.
 */
export async function makePostFromUnitAction(unitId: string): Promise<ActionResult<{ postId: string }>> {
  const supabase = await staffClient()
  if ('ok' in supabase) return supabase
  if (!z.uuid().safeParse(unitId).success) return fail('Unit not found.')
  const [unitRes, settingsRes] = await Promise.all([
    supabase
      .from('product_units')
      .select(
        'id, status, grade, battery_health, specs, price_amount, image_urls, warranty_until, product:catalog_items(name, price_amount, price_display, warranty_days, is_active, archived_at)',
      )
      .eq('id', unitId)
      .maybeSingle(),
    supabase.from('business_settings').select('customer_language').maybeSingle(),
  ])
  if (unitRes.error) return fail(unitRes.error.message)
  const unit = unitRes.data
  if (!unit) return fail('Unit not found.')
  if (unit.status === 'sold') return fail('This unit is sold.')
  if (unit.status !== 'available') return fail('This unit is kept back: put it on sale first.')
  const language = customerLanguage(settingsRes.data?.customer_language)
  const product = unit.product as {
    name: string
    price_amount: number | null
    price_display: 'fixed' | 'from' | 'hidden'
    warranty_days: number | null
    is_active: boolean
    archived_at: string | null
  } | null
  if (!product || !product.is_active || product.archived_at) return fail('This unit’s product is not sold any more: no post for it.')

  // The photos, copied (a post's files are its own: deleting the post never touches the unit's).
  const storage = supabase.storage.from(SOCIAL_BUCKET)
  const prefix = `${supabaseUrl().replace(/\/+$/, '')}/storage/v1/object/public/${SOCIAL_BUCKET}/`
  const urls: string[] = []
  const pathOf = (url: string) => {
    try {
      return decodeURIComponent(url.slice(prefix.length))
    } catch {
      return null
    }
  }
  for (const url of unit.image_urls ?? []) {
    const from = url.startsWith(`${prefix}${supabase.businessId}/catalog/`) ? pathOf(url) : null
    if (!from) continue
    const to = socialObjectPath(supabase.businessId, 'jpg')
    const { error } = await storage.copy(from, to)
    if (error) {
      if (urls.length > 0) await storage.remove(urls.map(pathOf).filter((p): p is string => Boolean(p)))
      return fail(`A photo could not be copied: ${error.message}`)
    }
    urls.push(storage.getPublicUrl(to).data.publicUrl)
  }

  // A price the team quotes stays out; a "from" price stays one.
  const shown = unitPrice(unit.price_amount, product)
  const price = shown ? `${shown.from ? (language === 'fr' ? 'Dès ' : 'From ') : ''}${customerAmount(shown.amount, language)}.` : null
  const details = customerUnitDetails({ grade: unit.grade as UnitGrade, batteryHealth: unit.battery_health, specs: unit.specs }, language)
  const warranty = product?.warranty_days ? (language === 'fr' ? ` Garantie ${product.warranty_days} jours.` : ` ${product.warranty_days}-day warranty.`) : ''
  const caption =
    language === 'fr'
      ? `${product?.name ?? 'Disponible'} : ${details}.${price ? ` ${price}` : ''}${warranty} Écrivez-nous sur WhatsApp pour l’avoir.`
      : `${product?.name ?? 'Available'}: ${details}.${price ? ` ${price}` : ''}${warranty} Message us on WhatsApp to get it.`
  const { data: post, error } = await supabase
    .from('social_posts')
    .insert({
      status: 'draft',
      platforms: [],
      media_urls: urls,
      caption,
      source_unit_id: unit.id,
      team_note: 'Offers one unit for sale: once it is sold, this post is not published if it has not gone out yet.',
    })
    .select('id')
    .single()
  if (error) {
    if (urls.length > 0) await storage.remove(urls.map(pathOf).filter((p): p is string => Boolean(p)))
    return fail(`The draft could not be made: ${error.message}`)
  }
  refresh()
  return ok(urls.length ? 'Draft post made from the unit.' : 'Draft post made from the unit (it has no photos: add some).', { postId: post.id })
}
