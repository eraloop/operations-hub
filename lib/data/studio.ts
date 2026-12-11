import { aiWritesLeft } from '@/lib/plans'
import type { ServerClient } from '@/lib/supabase/server'

import { loadPlanOverview } from './billing'

export interface StudioSetup {
  /** The platform has an AI key. */
  available: boolean
  /** Posts the AI may still write this month (null: no limit). */
  left: number | null
  /** The business's language for customers: the studio's first choice. */
  language: 'fr' | 'en'
  /** Catalog items a post can feature. */
  items: { id: string; label: string }[]
}

/** What the content studio needs on a page (as the signed-in member: RLS applies). Never fails the page. */
export async function loadStudioSetup(supabase: ServerClient, businessId: string): Promise<StudioSetup> {
  const [overview, settings, categories, items] = await Promise.all([
    loadPlanOverview(supabase, businessId).catch(() => null),
    supabase.from('business_settings').select('customer_language').maybeSingle(),
    supabase.from('catalog_categories').select('id').eq('is_active', true),
    supabase.from('catalog_items').select('id, name, item_type, category_id').eq('is_active', true).is('archived_at', null).order('sort_order').order('name').limit(200),
  ])
  // Items of a hidden category are not offered (the studio does not see them either).
  const shown = new Set((categories.data ?? []).map((c) => c.id))
  return {
    // Without the plan (it could not be read), the studio stays hidden rather than guess the allowance.
    available: Boolean(overview?.aiReady),
    left: overview ? aiWritesLeft(overview) : 0,
    language: settings.data?.customer_language === 'fr' ? 'fr' : 'en',
    items: (items.data ?? [])
      .filter((item) => shown.has(item.category_id))
      .map((item) => ({ id: item.id, label: `${item.name}${item.item_type === 'product' ? ' (product)' : ''}` })),
  }
}
