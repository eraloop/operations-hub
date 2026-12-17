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
import { msg } from '@/lib/i18n'
import { getT } from '@/lib/i18n/server'

/** Photos uploaded for the business's catalog (its own public folder), nothing else. */
const ownPhoto = (businessId: string, url: string) =>
  url.startsWith(`${supabaseUrl().replace(/\/+$/, '')}/storage/v1/object/public/${SOCIAL_BUCKET}/${businessId}/catalog/`) && !/[\s?#]/.test(url)

const unitSchema = z.object({
  id: z.uuid().optional(),
  productId: z.uuid({ message: msg('Choose a product') }),
  serial: z.string().trim().max(60, msg('At most 60 characters')),
  grade: z.enum(UNIT_GRADES as [string, ...string[]]),
  batteryHealth: z.number().int(msg('Whole numbers only')).min(0, msg('Not below 0')).max(100, msg('At most 100')).nullable(),
  specs: z.string().trim().max(200, msg('At most 200 characters')),
  notes: z.string().trim().max(1000, msg('At most 1,000 characters')),
  priceAmount: z.number().int(msg('Whole numbers only')).min(0, msg('Not below 0')).max(100_000_000, msg('Too big')).nullable(),
  imageUrls: z.array(z.url()).max(6, msg('At most 6 photos')),
  receivedOn: z.iso.date({ message: msg('Choose a day') }),
})

export type UnitInput = z.input<typeof unitSchema>

/** The team adds a unit to stock, or corrects one. */
export async function saveUnitAction(input: UnitInput): Promise<ActionResult<{ id: string }>> {
  const supabase = await staffClient()
  if ('ok' in supabase) return supabase
  const parsed = unitSchema.safeParse(input)
  if (!parsed.success) return invalid(parsed.error)
  const v = parsed.data
  if (v.imageUrls.some((url) => !ownPhoto(supabase.businessId, url))) return fail(msg('Add the photos with the photo button.'), { imageUrls: msg('Photos from elsewhere') })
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
    if (result.error.code === '23505') return fail(msg('Another unit has this serial number.'), { serial: msg('Already in stock or sold') })
    if (result.error.hint === 'not_tracked') return fail(msg('This product is not tracked by unit: tick “Track stock by unit” on it first.'), { productId: msg('Not tracked by unit') })
    if (result.error.hint === 'unit_sold') return fail(msg('A unit sold stays with its product.'), { productId: msg('Sold') })
    if (result.error.hint === 'unit_sold_locked') return fail(msg('What a unit was sold as is kept: only the owner or a manager corrects it.'))
    return fail(result.error.message)
  }
  if (!result.data) return fail(msg('Unit not found. Reload the page.'))
  refresh()
  return ok(v.id ? msg('Unit saved.') : msg('Unit added to stock.'), { id: result.data.id })
}

/** Kept back (in repair, not for sale), or for sale again. */
export async function setUnitWithdrawnAction(id: string, withdrawn: boolean): Promise<ActionResult> {
  const supabase = await staffClient()
  if ('ok' in supabase) return supabase
  if (!z.uuid().safeParse(id).success) return fail(msg('Unit not found.'))
  // Not one sold: it comes back as it was if its sale is undone.
  const { data, error } = await supabase.from('product_units').update({ withdrawn }).eq('id', id).is('sold_at', null).select('status').maybeSingle()
  if (error) return fail(error.message)
  refresh()
  if (!data) return fail(msg('This unit was sold meanwhile, or is gone.'))
  return ok(withdrawn ? msg('Kept back: not offered for sale.') : msg('For sale again.'))
}

/** The owner deletes a unit added by mistake (never one sold, nor one on a visit). */
export async function deleteUnitAction(id: string): Promise<ActionResult> {
  const user = await authorize('manager')
  if (isActionResult(user)) return user
  if (!z.uuid().safeParse(id).success) return fail(msg('Unit not found.'))
  const supabase = await createSupabaseServerClient(user.business.id)
  const { data, error } = await supabase.from('product_units').delete().eq('id', id).select('id')
  if (error) {
    if (error.code === '23001' || error.code === '23503') return fail(msg('This unit is on a visit: keep it back instead of deleting it.'))
    return fail(error.message)
  }
  refresh()
  if (!data?.length) {
    const { data: still } = await supabase.from('product_units').select('status').eq('id', id).maybeSingle()
    return still ? fail(msg('A unit sold is kept with its sale.')) : ok(msg('This unit was already deleted.'))
  }
  return ok(msg('Unit deleted.'))
}

const holdSchema = z.object({ unitId: z.uuid(), contactId: z.uuid({ message: msg('Choose a customer') }) })

/** The team holds one unit for a customer (that one, 3 days, paid when picked up). */
export async function holdUnitAction(input: z.input<typeof holdSchema>): Promise<ActionResult> {
  const supabase = await staffClient()
  if ('ok' in supabase) return supabase
  const parsed = holdSchema.safeParse(input)
  if (!parsed.success) return invalid(parsed.error)
  const { data, error } = await supabase.rpc('reserve_unit', { p_contact_id: parsed.data.contactId, p_unit_id: parsed.data.unitId })
  if (error) {
    refresh()
    if (error.hint === 'unit_held') return fail(msg('This unit is held for another customer: end that hold first.'))
    if (error.hint === 'unit_sold') return fail(msg('This unit was sold meanwhile.'))
    if (error.hint === 'unit_withdrawn') return fail(msg('This unit is kept back: put it on sale first.'))
    if (error.hint === 'out_of_stock') return fail(msg('Every unit of this product for sale is set aside for other customers.'))
    if (error.hint === 'held_for_you') return fail(msg('What is left of this product is already set aside for this customer.'))
    if (error.code === 'P0002') return fail(/customer/i.test(error.message) ? msg('Customer not found.') : msg('This unit is not for sale any more. Reload the page.'))
    return fail(error.message)
  }
  refresh()
  const { t, lang } = await getT()
  return ok(t('Held until {day}. Paid when picked up.', { day: longDay(data.reserved_until, lang) }))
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
  if (!z.uuid().safeParse(unitId).success) return fail(msg('Unit not found.'))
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
  if (!unit) return fail(msg('Unit not found.'))
  if (unit.status === 'sold') return fail(msg('This unit is sold.'))
  if (unit.status !== 'available') return fail(msg('This unit is kept back: put it on sale first.'))
  const language = customerLanguage(settingsRes.data?.customer_language)
  const product = unit.product as {
    name: string
    price_amount: number | null
    price_display: 'fixed' | 'from' | 'hidden'
    warranty_days: number | null
    is_active: boolean
    archived_at: string | null
  } | null
  if (!product || !product.is_active || product.archived_at) return fail(msg('This unit’s product is not sold any more: no post for it.'))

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
      const { t } = await getT()
      return fail(t('A photo could not be copied: {reason}', { reason: error.message }))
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
      team_note: msg('Offers one unit for sale: once it is sold, this post is not published if it has not gone out yet.'),
    })
    .select('id')
    .single()
  if (error) {
    if (urls.length > 0) await storage.remove(urls.map(pathOf).filter((p): p is string => Boolean(p)))
    const { t } = await getT()
    return fail(t('The draft could not be made: {reason}', { reason: error.message }))
  }
  refresh()
  return ok(urls.length ? msg('Draft post made from the unit.') : msg('Draft post made from the unit (it has no photos: add some).'), { postId: post.id })
}
