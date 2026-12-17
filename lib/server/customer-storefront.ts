import 'server-only'

import { firstNameOnly, type StorefrontData, type StorefrontItem, type StorefrontPhoto, type StorefrontReview } from '@/lib/app/storefront'
import type { PriceDisplay } from '@/lib/catalog/format'
import type { CustomerLanguage } from '@/lib/customer-language.mjs'
import { CLIENT_PHOTO_BUCKET, PHOTO_LINK_SECONDS, thumbnailPath } from '@/lib/visits/photos'

import { supabaseAdmin } from './supabase-admin'

/**
 * Public Link-in-Bio storefront data for a business's /c/[key] page:
 * active catalog items, consented before/after photos, and 4–5 star reviews.
 * Never throws or leaks customer PII: a failed sub-query simply omits that section.
 */
export async function loadStorefront(businessId: string, language: CustomerLanguage): Promise<StorefrontData> {
  const admin = supabaseAdmin()
  const fallbackName = language === 'fr' ? 'Client' : 'Client'

  const [categoriesRes, itemsRes, shareableVisitsRes, reviewsRes] = await Promise.all([
    admin
      .from('catalog_categories')
      .select('id, name, sort_order')
      .eq('business_id', businessId)
      .eq('is_active', true)
      .order('sort_order')
      .order('name'),
    admin
      .from('catalog_items')
      .select('id, category_id, item_type, name, description, image_urls, price_amount, price_display, duration_mins, bookable_on_whatsapp, stock_quantity, sort_order')
      .eq('business_id', businessId)
      .eq('is_active', true)
      .is('archived_at', null)
      .order('sort_order')
      .order('name')
      .limit(80),
    admin
      .from('visits')
      .select('id')
      .eq('business_id', businessId)
      .eq('photos_shareable', true)
      .order('photos_shareable_at', { ascending: false, nullsFirst: false })
      .limit(12),
    admin
      .from('reviews')
      .select('id, rating, comment, contact:contacts(full_name, whatsapp_profile_name)')
      .eq('business_id', businessId)
      .gte('rating', 4)
      .not('comment', 'is', null)
      .order('created_at', { ascending: false })
      .limit(10),
  ])

  const catName = new Map((categoriesRes.data ?? []).map((c) => [c.id, c.name]))
  const items: StorefrontItem[] = (itemsRes.data ?? [])
    .filter((i) => catName.has(i.category_id))
    .map((i) => ({
      id: i.id,
      categoryId: i.category_id,
      categoryName: catName.get(i.category_id) ?? '',
      itemType: i.item_type === 'product' ? 'product' : 'service',
      name: i.name,
      description: i.description,
      imageUrl: Array.isArray(i.image_urls) && typeof i.image_urls[0] === 'string' ? i.image_urls[0] : null,
      priceAmount: i.price_amount,
      priceDisplay: (i.price_display as PriceDisplay) ?? 'fixed',
      durationMins: i.duration_mins,
      bookable: i.bookable_on_whatsapp,
      inStock: i.stock_quantity === null || i.stock_quantity > 0,
    }))

  let photos: StorefrontPhoto[] = []
  const visitIds = (shareableVisitsRes.data ?? []).map((v) => v.id)
  if (visitIds.length > 0) {
    const { data: rawPhotos } = await admin
      .from('visit_photos')
      .select('id, kind, path')
      .eq('business_id', businessId)
      .in('visit_id', visitIds)
      .order('created_at', { ascending: false })
      .limit(8)
    const list = rawPhotos ?? []
    if (list.length > 0) {
      const paths = list.map((p) => thumbnailPath(p.path))
      const { data: signed } = await admin.storage.from(CLIENT_PHOTO_BUCKET).createSignedUrls(paths, PHOTO_LINK_SECONDS)
      const urlByPath = new Map((signed ?? []).filter((s) => s.path && s.signedUrl).map((s) => [s.path!, s.signedUrl]))
      photos = list.flatMap((p): StorefrontPhoto[] => {
        const url = urlByPath.get(thumbnailPath(p.path))
        return url ? [{ id: p.id, kind: p.kind === 'before' ? 'before' : 'after', url }] : []
      })
    }
  }

  const reviews: StorefrontReview[] = (reviewsRes.data ?? [])
    .filter((r) => typeof r.comment === 'string' && r.comment.trim().length > 0)
    .slice(0, 5)
    .map((r) => {
      const contact = Array.isArray(r.contact) ? r.contact[0] : r.contact
      return {
        id: r.id,
        rating: r.rating,
        comment: r.comment!.trim(),
        author: firstNameOnly(contact?.full_name || contact?.whatsapp_profile_name, fallbackName),
      }
    })

  return { items, photos, reviews }
}
