import 'server-only'

import { readCheckinQuestions, type CatalogCategory, type CatalogItem, type CheckinQuestion } from '@/lib/catalog/format'
import type { ServerClient } from '@/lib/supabase/server'

export interface CheckinSettings {
  businessName: string
  slug: string
  enabled: boolean
  webBookingEnabled: boolean
  headline: string
  matchHours: number
  questions: CheckinQuestion[]
}

export async function listCatalog(
  supabase: ServerClient,
  { includeArchived = false }: { includeArchived?: boolean } = {},
): Promise<{ categories: CatalogCategory[]; items: CatalogItem[] }> {
  const itemsQuery = supabase.from('catalog_items').select('*').order('sort_order').order('name')
  if (!includeArchived) itemsQuery.is('archived_at', null)

  const [categories, items] = await Promise.all([
    supabase.from('catalog_categories').select('*').order('sort_order').order('name'),
    itemsQuery,
  ])
  if (categories.error) throw new Error(`Could not load catalog categories: ${categories.error.message}`)
  if (items.error) throw new Error(`Could not load catalog items: ${items.error.message}`)
  return { categories: categories.data ?? [], items: items.data ?? [] }
}

export async function getCheckinSettings(supabase: ServerClient): Promise<CheckinSettings> {
  const { data, error } = await supabase
    .from('business_settings')
    .select('business_name, checkin_slug, checkin_enabled, web_booking_enabled, checkin_headline, checkin_match_hours, checkin_questions')
    .single()
  if (error) throw new Error(`Could not load check-in settings: ${error.message}`)
  return {
    businessName: data.business_name ?? 'Your business',
    slug: data.checkin_slug,
    enabled: data.checkin_enabled,
    webBookingEnabled: data.web_booking_enabled,
    headline: data.checkin_headline ?? '',
    matchHours: data.checkin_match_hours,
    questions: readCheckinQuestions(data.checkin_questions),
  }
}

