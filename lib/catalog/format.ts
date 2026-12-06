import type { Database } from '@/lib/supabase/database.types'
import { formatXaf } from '@/lib/plans'

export type CatalogCategory = Database['public']['Tables']['catalog_categories']['Row']
export type CatalogItem = Database['public']['Tables']['catalog_items']['Row']
export type CatalogKind = Database['public']['Enums']['catalog_kind']
export type CatalogItemType = Database['public']['Enums']['catalog_item_type']
export type PriceDisplay = Database['public']['Enums']['price_display']

export interface CheckinQuestion {
  id: string
  label: string
  required: boolean
}

export const CATALOG_KIND_LABELS: Record<CatalogKind, string> = {
  service: 'Services',
  product: 'Products',
  mixed: 'Services & products',
}

export const ITEM_TYPE_LABELS: Record<CatalogItemType, string> = {
  service: 'Service',
  product: 'Product',
}

export function formatCatalogPrice(
  priceDisplay: PriceDisplay,
  priceAmount: number | null,
  language: 'en' | 'fr' = 'en',
): string | null {
  if (priceDisplay === 'hidden' || priceAmount === null) return null
  const formatted = formatXaf(priceAmount)
  if (priceDisplay === 'from') return language === 'fr' ? `Dès ${formatted}` : `From ${formatted}`
  return formatted
}

export function formatDuration(mins: number | null | undefined): string | null {
  if (!mins || mins <= 0) return null
  if (mins < 60) return `${mins} min`
  const h = Math.floor(mins / 60)
  const rem = mins % 60
  return rem ? `${h} h ${rem} min` : `${h} h`
}

export function readCheckinQuestions(raw: unknown): CheckinQuestion[] {
  if (!Array.isArray(raw)) return []
  const result: CheckinQuestion[] = []
  for (const item of raw) {
    if (typeof item !== 'object' || item === null) continue
    const o = item as Record<string, unknown>
    if (typeof o.id === 'string' && typeof o.label === 'string' && o.id.trim() && o.label.trim()) {
      result.push({ id: o.id.trim(), label: o.label.trim(), required: Boolean(o.required) })
    }
  }
  return result
}

export function catalogObjectPath(businessId: string): string {
  return `${businessId}/catalog/${crypto.randomUUID()}.jpg`
}

